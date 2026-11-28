import { Canvas, useFrame } from '@react-three/fiber'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js'
import { HAND_CONNECTIONS, distance3D } from './geometry'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

export interface HandSurfaceViewProps {
  hand: TrackedHand | null
  className?: string
  onUseFallback?: () => void
}

const RESOLUTION = 34
const FIELD_XY_EXTENT = 2.45
const FIELD_Z_EXTENT = 1.75
const DEFAULT_SCALE = 8
const SCALE_SMOOTHING = 0.08
const LANDMARK_SMOOTHING = 0.22
const FIELD_SMOOTHING = 0.1
const FIELD_SUBTRACT = 12

const JOINT_COLORS = [
  '#f7eee3', '#ffb29f', '#ffb29f', '#ffb29f', '#ffb29f',
  '#70d4c5', '#70d4c5', '#70d4c5', '#70d4c5', '#93e0d4',
  '#93e0d4', '#93e0d4', '#93e0d4', '#b7ebe2', '#b7ebe2',
  '#b7ebe2', '#b7ebe2', '#d3f3ed', '#d3f3ed', '#d3f3ed', '#d3f3ed',
]

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toScenePoint(point: HandPoint, scale: number): THREE.Vector3 {
  return new THREE.Vector3(-point.x * scale, -point.y * scale, -point.z * scale)
}

function surfaceRadius(start: number, end: number): number {
  if (start === 0 || (start === 5 && end === 9) || (start === 9 && end === 13) || (start === 13 && end === 17)) return 0.075
  if ([5, 9, 13, 17].includes(start)) return 0.058
  return 0.042
}

function addTube(surface: MarchingCubes, start: THREE.Vector3, end: THREE.Vector3, radius: number): void {
  const distance = start.distanceTo(end)
  const steps = Math.max(2, Math.ceil(distance / 0.065))
  const strength = FIELD_SUBTRACT * radius * radius
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps
    const point = start.clone().lerp(end, t)
    surface.addBall(point.x, point.y, point.z, strength, FIELD_SUBTRACT)
  }
}

function HandSurfaceModel({ hand }: { hand: TrackedHand }) {
  const surface = useMemo(() => {
    const material = new THREE.MeshPhysicalMaterial({
      color: '#148b84',
      emissive: '#073b3b',
      emissiveIntensity: 0.25,
      roughness: 0.24,
      metalness: 0.08,
      clearcoat: 0.42,
      clearcoatRoughness: 0.18,
      transmission: 0.12,
      thickness: 0.28,
      transparent: true,
      opacity: 0.86,
    })
    const marching = new MarchingCubes(RESOLUTION, material, false, false, 30000)
    marching.isolation = 80
    marching.frustumCulled = false
    return marching
  }, [])
  const joints = useRef<(THREE.Mesh | null)[]>([])
  const smoothed = useRef<THREE.Vector3[]>([])
  const fieldCenter = useRef(new THREE.Vector3())
  const sceneScale = useRef(DEFAULT_SCALE)
  const targets = useMemo(() => Array.from({ length: 21 }, () => new THREE.Vector3()), [])

  useEffect(() => {
    return () => {
      surface.geometry.dispose()
      if (Array.isArray(surface.material)) surface.material.forEach((material) => material.dispose())
      else surface.material.dispose()
    }
  }, [surface])

  useFrame(() => {
    const landmarks = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
    const palmLength = landmarks.length === 21 ? distance3D(landmarks[0], landmarks[9]) : 0
    const targetScale = palmLength > 0.01 ? clamp(0.72 / palmLength, 5.5, 11.5) : DEFAULT_SCALE
    sceneScale.current += (targetScale - sceneScale.current) * SCALE_SMOOTHING

    for (let index = 0; index < 21; index += 1) {
      const source = landmarks[index]
      if (!source) continue
      const target = targets[index].copy(toScenePoint(source, sceneScale.current))
      const previous = smoothed.current[index] ?? target.clone()
      smoothed.current[index] = previous.lerp(target, LANDMARK_SMOOTHING)
    }

    const points = smoothed.current
    if (points.length < 21) return
    const min = new THREE.Vector3(Infinity, Infinity, Infinity)
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
    points.forEach((point) => {
      min.min(point)
      max.max(point)
    })
    const targetCenter = min.clone().add(max).multiplyScalar(0.5)
    fieldCenter.current.lerp(targetCenter, FIELD_SMOOTHING)

    const toField = (point: THREE.Vector3) => ({
      x: clamp(0.5 + (point.x - fieldCenter.current.x) / FIELD_XY_EXTENT, 0.08, 0.92),
      y: clamp(0.5 + (point.y - fieldCenter.current.y) / FIELD_XY_EXTENT, 0.08, 0.92),
      z: clamp(0.5 + (point.z - fieldCenter.current.z) / FIELD_Z_EXTENT, 0.12, 0.88),
    })

    const fieldPoints = points.map(toField)
    surface.reset()

    // A central palm volume plus overlapping tubes creates one continuous surface,
    // while the landmark markers remain available as subtle articulation references.
    const palmCenter = [5, 9, 13, 17]
      .map((index) => fieldPoints[index])
      .reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4, z: sum.z + point.z / 4 }), { x: 0, y: 0, z: 0 })
    surface.addBall(palmCenter.x, palmCenter.y, palmCenter.z, FIELD_SUBTRACT * 0.105 * 0.105, FIELD_SUBTRACT)

    fieldPoints.forEach((point, index) => {
      const radius = index === 0 ? 0.082 : [5, 9, 13, 17].includes(index) ? 0.06 : 0.044
      surface.addBall(point.x, point.y, point.z, FIELD_SUBTRACT * radius * radius, FIELD_SUBTRACT)
    })
    HAND_CONNECTIONS.forEach(([start, end]) => {
      const a = fieldPoints[start]
      const b = fieldPoints[end]
      addTube(surface, new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z), surfaceRadius(start, end))
    })
    surface.update()

    fieldPoints.forEach((fieldPoint, index) => {
      const marker = joints.current[index]
      if (!marker) return
      marker.position.set((fieldPoint.x - 0.5) * 2, (fieldPoint.y - 0.5) * 2, (fieldPoint.z - 0.5) * 2)
    })
  })

  return (
    <group>
      <primitive object={surface} />
      {Array.from({ length: 21 }, (_, index) => (
        <mesh
          key={`joint-marker-${index}`}
          ref={(node) => {
            joints.current[index] = node
          }}
        >
          <sphereGeometry args={[index === 0 ? 0.035 : 0.025, 12, 12]} />
          <meshBasicMaterial color={JOINT_COLORS[index]} transparent opacity={0.92} />
        </mesh>
      ))}
    </group>
  )
}

function EmptyHandState() {
  return (
    <mesh>
      <sphereGeometry args={[0.08, 16, 16]} />
      <meshStandardMaterial color="#52706d" transparent opacity={0.4} />
    </mesh>
  )
}

export function HandSurfaceView({ hand, className = '', onUseFallback }: HandSurfaceViewProps) {
  const [resetKey, setResetKey] = useState(0)

  return (
    <section className={`rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`} aria-label="Continuous 3D hand visualization">
      <header className="flex items-center justify-between gap-3 px-1 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Motion map</p>
          <p className="mt-1 text-base font-semibold text-teal-950">Digital hand</p>
        </div>
        <div className="flex items-center gap-2">
          {onUseFallback && (
            <button
              type="button"
              className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50"
              onClick={onUseFallback}
            >
              Landmark fallback
            </button>
          )}
          <button
            type="button"
            className="rounded-lg px-3 py-2 text-sm font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            onClick={() => setResetKey((value) => value + 1)}
          >
            Reset view
          </button>
        </div>
      </header>
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#102f33] ring-1 ring-teal-900/15">
        <Canvas key={resetKey} dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={[0, 0.02, 3.8]} fov={34} />
          <color attach="background" args={['#102f33']} />
          <hemisphereLight args={['#effdfa', '#17393c', 2.2]} />
          <directionalLight position={[2.5, 3.5, 4]} intensity={2.3} color="#fffaf0" />
          <directionalLight position={[-3, 1.5, -2]} intensity={1.25} color="#72d7c7" />
          <Grid
            position={[0, -1.05, 0]}
            args={[5, 5]}
            cellSize={0.25}
            cellThickness={0.4}
            cellColor="#2b5e60"
            sectionSize={1}
            sectionThickness={0.85}
            sectionColor="#4b8580"
            fadeDistance={4.5}
            fadeStrength={1.25}
            infiniteGrid
          />
          {hand ? <HandSurfaceModel hand={hand} /> : <EmptyHandState />}
          <OrbitControls enablePan={false} enableDamping dampingFactor={0.08} minDistance={2.5} maxDistance={6} target={[0, 0.04, 0]} />
        </Canvas>
        {!hand && <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">Waiting for a hand in the webcam view…</div>}
      </div>
      <p className="px-1 pt-2 text-xs text-slate-500">Drag to orbit · Scroll to zoom · Live articulated surface</p>
    </section>
  )
}
