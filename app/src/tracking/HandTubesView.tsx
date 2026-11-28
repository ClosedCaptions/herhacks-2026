import { Canvas, useFrame } from '@react-three/fiber'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { HAND_CONNECTIONS, distance3D } from './geometry'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

export interface HandTubesViewProps {
  hand: TrackedHand | null
  className?: string
  onUseFallback?: () => void
  variant?: 'live' | 'reference' | 'ghost'
  ghostHand?: TrackedHand | null
  jointColors?: Partial<Record<number, string>>
  replayToken?: number
  replayFrom?: TrackedHand | null
  onReplay?: () => void
}

const DEFAULT_SCALE = 8
const LANDMARK_SMOOTHING = 0.28
const SCALE_SMOOTHING = 0.1
const JOINT_INDICES = [5, 9, 13, 17]
const PALM_CONNECTIONS = new Set(['0-5', '0-9', '0-13', '0-17', '5-9', '9-13', '13-17'])

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toScenePoint(point: HandPoint, scale: number): THREE.Vector3 {
  return new THREE.Vector3(-point.x * scale, -point.y * scale, -point.z * scale)
}

function segmentRadii(start: number, end: number): [number, number] {
  if (PALM_CONNECTIONS.has(`${start}-${end}`)) return [0.09, 0.075]
  if (start === 0) return [0.065, 0.05]
  if (JOINT_INDICES.includes(start)) return [0.047, 0.034]
  return [0.035, 0.025]
}

function createPalmGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3))
  geometry.setIndex([
    10, 0, 1, 10, 1, 2, 10, 2, 3, 10, 3, 4,
    11, 6, 5, 11, 7, 6, 11, 8, 7, 11, 9, 8,
    0, 5, 6, 0, 6, 1, 1, 6, 7, 1, 7, 2,
    2, 7, 8, 2, 8, 3, 3, 8, 9, 3, 9, 4,
  ])
  return geometry
}

function updatePalmGeometry(geometry: THREE.BufferGeometry, points: THREE.Vector3[]): void {
  const anchors = [points[0], points[17], points[13], points[9], points[5]]
  if (anchors.some((point) => !point)) return
  const center = anchors.reduce((sum, point) => sum.add(point.clone()), new THREE.Vector3()).multiplyScalar(0.2)
  const normal = new THREE.Vector3().crossVectors(anchors[3].clone().sub(anchors[0]), anchors[1].clone().sub(anchors[0])).normalize()
  if (normal.lengthSq() === 0) normal.set(0, 0, 1)
  const thickness = 0.065
  const positions = geometry.getAttribute('position').array as Float32Array
  anchors.forEach((point, index) => {
    const top = point.clone().addScaledVector(normal, thickness)
    const bottom = point.clone().addScaledVector(normal, -thickness)
    positions[index * 3] = top.x
    positions[index * 3 + 1] = top.y
    positions[index * 3 + 2] = top.z
    positions[(index + 5) * 3] = bottom.x
    positions[(index + 5) * 3 + 1] = bottom.y
    positions[(index + 5) * 3 + 2] = bottom.z
  })
  positions[30] = center.x + normal.x * thickness
  positions[31] = center.y + normal.y * thickness
  positions[32] = center.z + normal.z * thickness
  positions[33] = center.x - normal.x * thickness
  positions[34] = center.y - normal.y * thickness
  positions[35] = center.z - normal.z * thickness
  geometry.getAttribute('position').needsUpdate = true
  geometry.computeVertexNormals()
}

interface HandTubesModelProps {
  hand: TrackedHand
  variant: 'live' | 'reference' | 'ghost'
  jointColors?: Partial<Record<number, string>>
  replayToken?: number
  replayFrom?: TrackedHand | null
}

function HandTubesModel({ hand, variant, jointColors, replayToken = 0, replayFrom }: HandTubesModelProps) {
  const segments = useRef<(THREE.Mesh | null)[]>([])
  const joints = useRef<(THREE.Mesh | null)[]>([])
  const smoothed = useRef<THREE.Vector3[]>([])
  const scale = useRef(DEFAULT_SCALE)
  const targets = useMemo(() => Array.from({ length: 21 }, () => new THREE.Vector3()), [])
  const palmGeometry = useMemo(() => createPalmGeometry(), [])
  const replay = useRef<{ from: THREE.Vector3[]; startedAt: number } | null>(null)

  useEffect(() => () => palmGeometry.dispose(), [palmGeometry])

  useEffect(() => {
    if (!replayToken || !replayFrom) return
    const source = replayFrom.worldLandmarks.length === 21 ? replayFrom.worldLandmarks : replayFrom.landmarks
    const palmLength = source.length === 21 ? distance3D(source[0], source[9]) : 0
    const replayScale = palmLength > 0.01 ? clamp(0.82 / palmLength, 6, 12) : DEFAULT_SCALE
    replay.current = { from: source.map((point) => toScenePoint(point, replayScale)), startedAt: performance.now() }
    smoothed.current = []
  }, [replayToken, replayFrom])

  useFrame(() => {
    const landmarks = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
    const palmLength = landmarks.length === 21 ? distance3D(landmarks[0], landmarks[9]) : 0
    const targetScale = palmLength > 0.01 ? clamp(0.82 / palmLength, 6, 12) : DEFAULT_SCALE
    scale.current += (targetScale - scale.current) * SCALE_SMOOTHING

    const now = performance.now()
    const replayProgress = replay.current ? clamp((now - replay.current.startedAt) / 900, 0, 1) : 1
    for (let index = 0; index < 21; index += 1) {
      const source = landmarks[index]
      if (!source) continue
      const target = targets[index].copy(toScenePoint(source, scale.current))
      const desired = replay.current && replay.current.from[index]
        ? replay.current.from[index].clone().lerp(target, replayProgress)
        : target
      const previous = smoothed.current[index] ?? desired.clone()
      smoothed.current[index] = previous.lerp(desired, LANDMARK_SMOOTHING)
    }
    if (replay.current && replayProgress >= 1) replay.current = null
    if (smoothed.current.length < 21) return

    updatePalmGeometry(palmGeometry, smoothed.current)
    const axis = new THREE.Vector3(0, 1, 0)
    const direction = new THREE.Vector3()
    const midpoint = new THREE.Vector3()
    HAND_CONNECTIONS.forEach(([start, end], index) => {
      const segment = segments.current[index]
      const a = smoothed.current[start]
      const b = smoothed.current[end]
      if (!segment || !a || !b) return
      direction.subVectors(b, a)
      const length = direction.length()
      if (length === 0) return
      midpoint.addVectors(a, b).multiplyScalar(0.5)
      segment.position.copy(midpoint)
      segment.quaternion.setFromUnitVectors(axis, direction.normalize())
      segment.scale.set(1, length, 1)
    })
    smoothed.current.forEach((point, index) => {
      const joint = joints.current[index]
      if (joint) joint.position.copy(point)
    })
  })

  return (
    <group>
      <mesh geometry={palmGeometry}>
        <meshStandardMaterial
          color={variant === 'live' ? '#197f79' : variant === 'reference' ? '#78bcb1' : '#4dbeb2'}
          roughness={0.8}
          metalness={0.02}
          transparent={variant !== 'live'}
          opacity={variant === 'reference' ? 0.56 : variant === 'ghost' ? 0.18 : 1}
          side={THREE.DoubleSide}
        />
      </mesh>
      {HAND_CONNECTIONS.map(([start, end], index) => {
        const [startRadius, endRadius] = segmentRadii(start, end)
        return (
          <mesh key={`segment-${start}-${end}`} ref={(node) => { segments.current[index] = node }}>
            <cylinderGeometry args={[endRadius, startRadius, 1, 18, 4]} />
            <meshStandardMaterial
              color={variant === 'live' ? '#258e86' : variant === 'reference' ? '#a8d7cf' : '#74d9cf'}
              roughness={0.78}
              metalness={0.02}
              transparent={variant !== 'live'}
              opacity={variant === 'reference' ? 0.62 : variant === 'ghost' ? 0.2 : 1}
            />
          </mesh>
        )
      })}
      {Array.from({ length: 21 }, (_, index) => (
        <mesh key={`joint-${index}`} ref={(node) => { joints.current[index] = node }}>
          <sphereGeometry args={[index === 0 ? 0.075 : JOINT_INDICES.includes(index) ? 0.058 : 0.044, 18, 18]} />
          <meshStandardMaterial
            color={jointColors?.[index] ?? (variant === 'live' ? '#287f7a' : variant === 'reference' ? '#eff8ee' : '#9bf0e4')}
            roughness={0.7}
            metalness={0.02}
            transparent={variant !== 'live'}
            opacity={variant === 'reference' ? 0.78 : variant === 'ghost' ? 0.28 : 1}
          />
        </mesh>
      ))}
    </group>
  )
}

export function HandTubesView({ hand, className = '', onUseFallback, variant = 'live', ghostHand, jointColors, replayToken = 0, replayFrom, onReplay }: HandTubesViewProps) {
  const [resetKey, setResetKey] = useState(0)
  const isReference = variant === 'reference'
  return (
    <section className={`rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`} aria-label={isReference ? 'Reference 3D hand visualization' : 'Continuous 3D hand visualization'}>
      <header className="flex items-center justify-between gap-3 px-1 pb-3">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">{isReference ? 'Target demonstration' : 'Motion map'}</p><p className="mt-1 text-base font-semibold text-teal-950">{isReference ? 'Reference hand' : 'Digital hand'}</p></div>
        <div className="flex items-center gap-2">
          {onUseFallback && <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={onUseFallback}>Landmark fallback</button>}
          {onReplay && <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={onReplay}>Replay</button>}
          <button type="button" className="rounded-lg px-3 py-2 text-sm font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={() => setResetKey((value) => value + 1)}>Reset view</button>
        </div>
      </header>
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#102f33] ring-1 ring-teal-900/15">
        <Canvas key={resetKey} dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={[0, 0.02, 4.1]} fov={32} />
          <color attach="background" args={['#102f33']} />
          <hemisphereLight args={['#effdfa', '#17393c', 2.1]} />
          <directionalLight position={[2.5, 3.5, 4]} intensity={2.2} color="#fffaf0" />
          <directionalLight position={[-3, 1.5, -2]} intensity={1.1} color="#72d7c7" />
          <Grid position={[0, -1.08, 0]} args={[5, 5]} cellSize={0.25} cellThickness={0.4} cellColor="#2b5e60" sectionSize={1} sectionThickness={0.85} sectionColor="#4b8580" fadeDistance={4.5} fadeStrength={1.25} infiniteGrid />
          {hand && <HandTubesModel hand={hand} variant={variant} jointColors={jointColors} replayToken={replayToken} replayFrom={replayFrom} />}
          {!isReference && ghostHand && <HandTubesModel hand={ghostHand} variant="ghost" />}
          <OrbitControls enablePan={false} enableDamping dampingFactor={0.08} minDistance={2.6} maxDistance={6.5} target={[0, 0.04, 0]} />
        </Canvas>
        {!hand && !isReference && <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">Tracking paused — place one hand in the webcam view.</div>}
      </div>
      <p className="px-1 pt-2 text-xs text-slate-500">Drag to orbit · Scroll to zoom · {isReference ? 'Follow the demonstrated position' : 'Live articulated hand'}</p>
    </section>
  )
}
