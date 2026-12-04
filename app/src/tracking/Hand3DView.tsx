import { Canvas, useFrame } from '@react-three/fiber'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { HAND_CONNECTIONS } from './geometry'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

export interface Hand3DViewProps {
  hand: TrackedHand | null
  className?: string
  variant?: 'live' | 'reference' | 'ghost'
  ghostHand?: TrackedHand | null
  jointColors?: Partial<Record<number, string>>
  replayToken?: number
  replayFrom?: TrackedHand | null
  onReplay?: () => void
  fitKey?: string | number
}

const TARGET_HAND_HEIGHT = 1.58
const DEFAULT_SCALE = 6
const LANDMARK_SMOOTHING = 0.24
const JOINT_INDICES = new Set([5, 9, 13, 17])
const PALM_CONNECTIONS = new Set(['0-5', '5-9', '9-13', '13-17'])
const WORLD_UP = new THREE.Vector3(0, 1, 0)

interface SceneFrame {
  scale: number
  center: THREE.Vector3
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function sourceLandmarks(hand: TrackedHand): HandPoint[] {
  return hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
}

function rawScenePoint(point: HandPoint, handedness: TrackedHand['handedness']): THREE.Vector3 {
  // MediaPipe world landmarks use camera-facing, y-down coordinates. The
  // handedness-aware x conversion keeps live and mirrored reference hands
  // consistent without introducing a negative object scale.
  const xSign = handedness === 'Left' ? 1 : -1
  return new THREE.Vector3(xSign * point.x, -point.y, -point.z)
}

function getSceneFrame(hand: TrackedHand): SceneFrame {
  const points = sourceLandmarks(hand)
    .slice(0, 21)
    .filter((point): point is HandPoint => Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number.isFinite(point?.z ?? 0))
    .map((point) => rawScenePoint(point, hand.handedness))
  if (!points.length) return { scale: DEFAULT_SCALE, center: new THREE.Vector3() }

  const min = points.reduce((value, point) => value.min(point), points[0].clone())
  const max = points.reduce((value, point) => value.max(point), points[0].clone())
  const size = max.clone().sub(min)
  // Leave a fixed margin around the posed geometry. The frame is calculated
  // once per hand/pose, not continuously, so live tracking cannot auto-zoom
  // or shift the hand as fingers move.
  const framingHeight = Math.max(size.y, size.x * 0.88, size.z * 0.9, 0.05) * 1.2
  return {
    scale: clamp(TARGET_HAND_HEIGHT / framingHeight, 3.5, 14),
    center: min.add(max).multiplyScalar(0.5),
  }
}

function toScenePoint(point: HandPoint, hand: TrackedHand, frame: SceneFrame): THREE.Vector3 {
  return rawScenePoint(point, hand.handedness).sub(frame.center).multiplyScalar(frame.scale)
}

function radiusForConnection(start: number, end: number): number {
  if (PALM_CONNECTIONS.has(`${start}-${end}`)) return 0.135
  if (start === 0) return 0.12
  if (JOINT_INDICES.has(start)) return 0.095
  return 0.078
}

function setPalmTransform(mesh: THREE.Mesh, points: THREE.Vector3[]): void {
  const wrist = points[0]
  const index = points[5]
  const middle = points[9]
  const ring = points[13]
  const little = points[17]
  if (!wrist || !index || !middle || !ring || !little) return

  const across = index.clone().sub(little)
  const forward = middle.clone().sub(wrist)
  const width = across.length()
  const length = forward.length()
  if (width < 0.01 || length < 0.01) return

  const xAxis = across.normalize()
  const yAxis = forward.sub(xAxis.clone().multiplyScalar(forward.dot(xAxis)))
  if (yAxis.lengthSq() < 0.0001) return
  yAxis.normalize()
  const zAxis = xAxis.clone().cross(yAxis).normalize()
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis)
  const palmCenter = [wrist, index, middle, ring, little]
    .reduce((sum, point) => sum.add(point), new THREE.Vector3())
    .multiplyScalar(1 / 5)

  mesh.position.copy(palmCenter)
  mesh.quaternion.setFromRotationMatrix(basis)
  // A flattened rounded box reads as a palm; unlike the previous sphere it
  // does not balloon around curled fingertips. Its size is derived only from
  // the wrist and MCP knuckles, so finger flexion cannot resize the palm.
  mesh.scale.set(width * 0.92, length * 1.12, clamp(width * 0.2, 0.14, 0.28))
}

function HandModel({ hand, variant, jointColors, replayToken = 0, replayFrom, fitKey }: { hand: TrackedHand; variant: 'live' | 'reference' | 'ghost'; jointColors?: Partial<Record<number, string>>; replayToken?: number; replayFrom?: TrackedHand | null; fitKey?: string | number }) {
  const joints = useRef<(THREE.Mesh | null)[]>([])
  const bones = useRef<(THREE.Mesh | null)[]>([])
  const palm = useRef<THREE.Mesh>(null)
  const smoothed = useRef<THREE.Vector3[]>([])
  const frameScale = useRef(DEFAULT_SCALE)
  const frameCenter = useRef(new THREE.Vector3())
  const hasFrame = useRef(false)
  const targets = useMemo(() => Array.from({ length: 21 }, () => new THREE.Vector3()), [])
  const capsuleGeometries = useMemo(() => HAND_CONNECTIONS.map(() => new THREE.CapsuleGeometry(0.5, 1, 4, 16)), [])
  const palmGeometry = useMemo(() => new RoundedBoxGeometry(1, 1, 1, 0.18, 6), [])
  const replay = useRef<{ from: THREE.Vector3[]; startedAt: number } | null>(null)

  useEffect(() => () => {
    capsuleGeometries.forEach((geometry) => geometry.dispose())
    palmGeometry.dispose()
  }, [capsuleGeometries, palmGeometry])

  useEffect(() => {
    if (!replayToken || !replayFrom) return
    const replayFrame = getSceneFrame(replayFrom)
    replay.current = {
      from: sourceLandmarks(replayFrom).map((point) => toScenePoint(point, replayFrom, replayFrame)),
      startedAt: performance.now(),
    }
    smoothed.current = []
  }, [replayToken, replayFrom])

  useEffect(() => {
    hasFrame.current = false
    smoothed.current = []
  }, [fitKey])

  useFrame(() => {
    const landmarks = sourceLandmarks(hand)
    if (!hasFrame.current) {
      const targetFrame = getSceneFrame(hand)
      frameScale.current = targetFrame.scale
      frameCenter.current.copy(targetFrame.center)
      hasFrame.current = true
    }
    const frame = { scale: frameScale.current, center: frameCenter.current }
    const replayProgress = replay.current ? clamp((performance.now() - replay.current.startedAt) / 700, 0, 1) : 1

    for (let index = 0; index < 21; index += 1) {
      const source = landmarks[index]
      if (!source) continue
      const target = targets[index].copy(toScenePoint(source, hand, frame))
      const desired = replay.current?.from[index]?.clone().lerp(target, replayProgress) ?? target
      const previous = smoothed.current[index] ?? desired.clone()
      smoothed.current[index] = previous.lerp(desired, LANDMARK_SMOOTHING)
    }
    if (replay.current && replayProgress >= 1) replay.current = null
    if (smoothed.current.length < 21) return

    if (palm.current) setPalmTransform(palm.current, smoothed.current)

    const direction = new THREE.Vector3()
    const midpoint = new THREE.Vector3()
    HAND_CONNECTIONS.forEach(([start, end], index) => {
      const bone = bones.current[index]
      const first = smoothed.current[start]
      const second = smoothed.current[end]
      if (!bone || !first || !second) return
      direction.subVectors(second, first)
      const length = direction.length()
      if (length < 0.001) return
      const radius = radiusForConnection(start, end)
      midpoint.addVectors(first, second).multiplyScalar(0.5)
      bone.position.copy(midpoint)
      bone.quaternion.setFromUnitVectors(WORLD_UP, direction.normalize())
      bone.scale.set(radius * 2, (length + radius * 2) / 2, radius * 2)
    })
    smoothed.current.forEach((point, index) => {
      const joint = joints.current[index]
      if (joint) joint.position.copy(point)
    })
  })

  const live = variant === 'live'
  const ghost = variant === 'ghost'
  const materialColor = live ? '#2b9c91' : variant === 'reference' ? '#b4e9dc' : '#6bd5c8'
  // The reference is intentionally solid and light so its shape reads as a
  // hand, rather than a translucent overlay or a floating palm blob.
  const opacity = ghost ? 0.22 : 1

  return (
    <group>
      <mesh ref={palm} geometry={palmGeometry}>
        <meshStandardMaterial color={materialColor} roughness={0.32} metalness={0.04} transparent={opacity < 1} opacity={opacity} depthWrite={!ghost} />
      </mesh>
      {HAND_CONNECTIONS.map(([start, end], index) => (
        <mesh key={`bone-${start}-${end}`} ref={(node) => { bones.current[index] = node }} geometry={capsuleGeometries[index]}>
          <meshStandardMaterial color={materialColor} roughness={0.3} metalness={0.03} transparent={opacity < 1} opacity={opacity} depthWrite={!ghost} />
        </mesh>
      ))}
      {Array.from({ length: 21 }, (_, index) => (
        <mesh key={`joint-${index}`} ref={(node) => { joints.current[index] = node }}>
          <sphereGeometry args={[JOINT_INDICES.has(index) ? 0.11 : index === 0 ? 0.14 : 0.082, 20, 16]} />
          <meshStandardMaterial color={jointColors?.[index] ?? materialColor} roughness={0.28} metalness={0.03} transparent={opacity < 1} opacity={opacity} depthWrite={!ghost} />
        </mesh>
      ))}
    </group>
  )
}

export function Hand3DView({ hand, className = '', variant = 'live', ghostHand, jointColors, replayToken = 0, replayFrom, onReplay, fitKey }: Hand3DViewProps) {
  const [resetKey, setResetKey] = useState(0)
  const isReference = variant === 'reference'

  return (
    <section className={`flex h-full flex-col rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`} aria-label={isReference ? 'Reference 3D hand visualization' : 'Simple 3D hand visualization'}>
      <header className="flex items-center justify-between gap-3 px-1 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">{isReference ? 'Target demonstration' : 'Motion map'}</p>
          <p className="mt-1 text-base font-semibold text-teal-950">{isReference ? 'Reference hand' : 'Digital hand'}</p>
        </div>
        <div className="flex items-center gap-2">
          {onReplay && <button type="button" aria-label="Replay target hand" title="Replay target hand" className="grid h-8 w-8 place-items-center rounded-lg text-lg font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={onReplay}>↻</button>}
          <button type="button" aria-label="Reset hand view" title="Reset view" className="grid h-8 w-8 place-items-center rounded-lg text-lg font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={() => setResetKey((value) => value + 1)}>↺</button>
        </div>
      </header>
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#102f33] ring-1 ring-teal-900/15">
        <Canvas key={resetKey} dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={[0.32, 0.12, 3.55]} fov={32} />
          <color attach="background" args={['#102f33']} />
          <hemisphereLight args={['#effdfa', '#17393c', 2.25]} />
          <directionalLight position={[2.8, 3.5, 4]} intensity={2.1} color="#fffaf0" />
          <directionalLight position={[-3, 1.5, -2]} intensity={1.15} color="#72d7c7" />
          <Grid position={[0, -1.03, 0]} args={[5, 5]} cellSize={0.25} cellThickness={0.4} cellColor="#2b5e60" sectionSize={1} sectionThickness={0.85} sectionColor="#4b8580" fadeDistance={4.5} fadeStrength={1.25} infiniteGrid />
          {hand && <HandModel hand={hand} variant={variant} jointColors={jointColors} replayToken={replayToken} replayFrom={replayFrom} fitKey={fitKey} />}
          {!isReference && ghostHand && <HandModel hand={ghostHand} variant="ghost" />}
          <OrbitControls enablePan={false} enableDamping dampingFactor={0.08} minDistance={2.3} maxDistance={6.5} target={[0, -0.02, 0]} />
        </Canvas>
        {!hand && !isReference && <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">Tracking paused — place one hand in the webcam view.</div>}
      </div>
      <p className="px-1 pt-2 text-xs text-slate-500">Drag to orbit · Scroll to zoom · {isReference ? 'Follow the demonstrated position' : 'Live articulated hand'}</p>
    </section>
  )
}
