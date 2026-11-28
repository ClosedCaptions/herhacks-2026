import { Canvas, useFrame } from '@react-three/fiber'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { HAND_CONNECTIONS, distance3D } from './geometry'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

export interface Hand3DViewProps {
  hand: TrackedHand | null
  className?: string
}

const JOINT_COLORS = [
  '#f3eee3', '#f7c981', '#f7c981', '#f7c981', '#f7c981',
  '#58c9b7', '#58c9b7', '#58c9b7', '#58c9b7', '#78d7c8',
  '#78d7c8', '#78d7c8', '#78d7c8', '#9be1d5', '#9be1d5',
  '#9be1d5', '#9be1d5', '#c2ece5', '#c2ece5', '#c2ece5', '#c2ece5',
]

const PALM_CONNECTIONS = new Set(['5-9', '9-13', '13-17'])
const BONE_SPECS = HAND_CONNECTIONS.map(([start, end]) => {
  const palm = start === 0 || PALM_CONNECTIONS.has(`${start}-${end}`)
  const radius = palm ? 0.062 : start === 0 ? 0.052 : 0.044
  return { start, end, startRadius: radius, endRadius: radius * 0.7, palm }
})

const SMOOTHING = 0.2
const SCALE_SMOOTHING = 0.08
const DEFAULT_SCALE = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toScenePoint(point: HandPoint, scale: number): THREE.Vector3 {
  // World coordinates are metric, y-down, and camera-facing z. Flip axes for the studio scene.
  // X is also flipped so the 3D hand follows the mirrored webcam preview.
  return new THREE.Vector3(-point.x * scale, -point.y * scale, -point.z * scale)
}

function HandModel({ hand }: { hand: TrackedHand }) {
  const joints = useRef<(THREE.Mesh | null)[]>([])
  const bones = useRef<(THREE.Mesh | null)[]>([])
  const palm = useRef<THREE.Mesh | null>(null)
  const smoothed = useRef<THREE.Vector3[]>([])
  const sceneScale = useRef(DEFAULT_SCALE)
  const targets = useMemo(() => Array.from({ length: 21 }, () => new THREE.Vector3()), [])
  const fallbackLandmarks = hand.landmarks

  useFrame(() => {
    const landmarks = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : fallbackLandmarks
    const palmLength = landmarks.length === 21 ? distance3D(landmarks[0], landmarks[9]) : 0
    const targetScale = palmLength > 0.01 ? clamp(0.62 / palmLength, 5.5, 10.5) : DEFAULT_SCALE
    sceneScale.current += (targetScale - sceneScale.current) * SCALE_SMOOTHING

    for (let index = 0; index < 21; index += 1) {
      const joint = joints.current[index]
      const source = landmarks[index]
      if (!joint || !source) continue
      const target = targets[index].copy(toScenePoint(source, sceneScale.current))
      const previous = smoothed.current[index] ?? target.clone()
      smoothed.current[index] = previous.lerp(target, SMOOTHING)
      joint.position.copy(smoothed.current[index])
    }

    const palmMesh = palm.current
    if (palmMesh) {
      const mcpPoints = [5, 9, 13, 17]
        .map((index) => joints.current[index]?.position)
        .filter((point): point is THREE.Vector3 => Boolean(point))
      if (mcpPoints.length === 4) {
        const center = mcpPoints.reduce((sum, point) => sum.add(point.clone()), new THREE.Vector3()).multiplyScalar(0.25)
        palmMesh.position.lerp(center, SMOOTHING)
        palmMesh.scale.lerp(new THREE.Vector3(0.5, 0.34, 0.11), SMOOTHING)
      }
    }

    const axis = new THREE.Vector3(0, 1, 0)
    const direction = new THREE.Vector3()
    const midpoint = new THREE.Vector3()
    for (let index = 0; index < BONE_SPECS.length; index += 1) {
      const bone = bones.current[index]
      const spec = BONE_SPECS[index]
      const start = joints.current[spec.start]?.position
      const end = joints.current[spec.end]?.position
      if (!bone || !start || !end) continue
      direction.subVectors(end, start)
      const length = direction.length()
      if (length === 0) continue
      midpoint.addVectors(start, end).multiplyScalar(0.5)
      bone.position.copy(midpoint)
      bone.quaternion.setFromUnitVectors(axis, direction.normalize())
      bone.scale.set(1, length, 1)
    }
  })

  return (
    <group>
      <mesh ref={palm}>
        <sphereGeometry args={[1, 32, 20]} />
        <meshStandardMaterial color="#eee9dd" roughness={0.48} metalness={0.03} transparent opacity={0.72} />
      </mesh>
      {BONE_SPECS.map(({ start, end, startRadius, endRadius, palm: isPalm }, index) => (
        <mesh
          key={`bone-${start}-${end}`}
          ref={(node) => {
            bones.current[index] = node
          }}
        >
          <cylinderGeometry args={[endRadius, startRadius, 1, 16, 1]} />
          <meshStandardMaterial
            color={isPalm ? '#f3eee3' : '#59c9b8'}
            roughness={isPalm ? 0.4 : 0.32}
            metalness={0.06}
          />
        </mesh>
      ))}
      {Array.from({ length: 21 }, (_, index) => (
        <mesh
          key={`joint-${index}`}
          ref={(node) => {
            joints.current[index] = node
          }}
        >
          <sphereGeometry args={[index === 0 ? 0.105 : index === 5 || index === 9 || index === 13 || index === 17 ? 0.09 : 0.072, 18, 18]} />
          <meshStandardMaterial color={JOINT_COLORS[index]} roughness={0.3} metalness={0.12} />
        </mesh>
      ))}
    </group>
  )
}

function EmptyHandState() {
  return (
    <mesh position={[0, 0, 0]}>
      <sphereGeometry args={[0.1, 20, 20]} />
      <meshStandardMaterial color="#52706d" transparent opacity={0.4} />
    </mesh>
  )
}

export function Hand3DView({ hand, className = '' }: Hand3DViewProps) {
  const [resetKey, setResetKey] = useState(0)

  return (
    <section className={`rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`} aria-label="3D hand visualization">
      <header className="flex items-center justify-between gap-3 px-1 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Motion map</p>
          <p className="mt-1 text-base font-semibold text-teal-950">3D hand visualization</p>
        </div>
        <button
          type="button"
          className="rounded-lg px-3 py-2 text-sm font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={() => setResetKey((value) => value + 1)}
        >
          Reset view
        </button>
      </header>
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#102f33] ring-1 ring-teal-900/15">
        <Canvas key={resetKey} dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={[0, 0.08, 3.2]} fov={35} />
          <color attach="background" args={['#102f33']} />
          <hemisphereLight args={['#effdfa', '#17393c', 2.1]} />
          <directionalLight position={[2.5, 3.5, 4]} intensity={2.2} color="#fffaf0" />
          <directionalLight position={[-3, 1.5, -2]} intensity={1.2} color="#72d7c7" />
          <Grid
            position={[0, -1.08, 0]}
            args={[5, 5]}
            cellSize={0.25}
            cellThickness={0.45}
            cellColor="#2b5e60"
            sectionSize={1}
            sectionThickness={0.9}
            sectionColor="#4b8580"
            fadeDistance={4.5}
            fadeStrength={1.25}
            infiniteGrid
          />
          {hand ? <HandModel hand={hand} /> : <EmptyHandState />}
          <OrbitControls
            enablePan={false}
            enableDamping
            dampingFactor={0.08}
            minDistance={2.1}
            maxDistance={5.5}
            target={[0, 0, 0]}
          />
        </Canvas>
        {!hand && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">
            Waiting for a hand in the webcam view…
          </div>
        )}
      </div>
      <p className="px-1 pt-2 text-xs text-slate-500">Drag to orbit · Scroll to zoom · World-landmark depth</p>
    </section>
  )
}
