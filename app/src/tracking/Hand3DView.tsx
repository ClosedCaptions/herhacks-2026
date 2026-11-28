import { Canvas, useFrame } from '@react-three/fiber'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { HAND_CONNECTIONS } from './geometry'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

export interface Hand3DViewProps {
  hand: TrackedHand | null
  className?: string
}

const JOINT_COLORS = [
  '#fb725c',
  '#f8b84e',
  '#f8b84e',
  '#f8b84e',
  '#f8b84e',
  '#4ed3c0',
  '#4ed3c0',
  '#4ed3c0',
  '#4ed3c0',
  '#79d9c9',
  '#79d9c9',
  '#79d9c9',
  '#79d9c9',
  '#a3e2d6',
  '#a3e2d6',
  '#a3e2d6',
  '#a3e2d6',
  '#c0ebe2',
  '#c0ebe2',
  '#c0ebe2',
  '#c0ebe2',
]

const WORLD_SCALE = 3.2
const SMOOTHING = 0.24

function toScenePoint(point: HandPoint): THREE.Vector3 {
  // MediaPipe world landmarks use meters, with y down. Flip y for a conventional 3D view.
  return new THREE.Vector3(point.x * WORLD_SCALE, -point.y * WORLD_SCALE, -point.z * WORLD_SCALE)
}

function HandModel({ hand }: { hand: TrackedHand | null }) {
  const joints = useRef<(THREE.Mesh | null)[]>([])
  const bones = useRef<(THREE.Line | null)[]>([])
  const smoothed = useRef<THREE.Vector3[]>([])
  const targets = useMemo(() => Array.from({ length: 21 }, () => new THREE.Vector3()), [])
  const fallbackLandmarks = hand?.landmarks ?? []

  useFrame(() => {
    const landmarks = hand?.worldLandmarks?.length === 21 ? hand.worldLandmarks : fallbackLandmarks
    for (let index = 0; index < 21; index += 1) {
      const joint = joints.current[index]
      if (!joint) continue
      const source = landmarks[index]
      if (!source) continue
      const target = targets[index].copy(toScenePoint(source))
      const previous = smoothed.current[index] ?? joint.position.clone()
      smoothed.current[index] = previous.lerp(target, SMOOTHING)
      joint.position.copy(smoothed.current[index])
    }

    for (let index = 0; index < HAND_CONNECTIONS.length; index += 1) {
      const line = bones.current[index]
      const [start, end] = HAND_CONNECTIONS[index]
      const startJoint = joints.current[start]
      const endJoint = joints.current[end]
      if (!line || !startJoint || !endJoint) continue
      line.geometry.setFromPoints([startJoint.position, endJoint.position])
    }
  })

  return (
    <group>
      {HAND_CONNECTIONS.map(([start, end], index) => (
        <line
          key={`bone-${start}-${end}`}
          ref={(node) => {
            // React's DOM JSX types resolve <line> as SVGLineElement; inside Canvas this is a Three.js line.
            bones.current[index] = node as unknown as THREE.Line
          }}
        >
          <bufferGeometry />
          <lineBasicMaterial color="#64cfc0" linewidth={2} transparent opacity={0.9} />
        </line>
      ))}
      {Array.from({ length: 21 }, (_, index) => (
        <mesh
          key={`joint-${index}`}
          ref={(node) => {
            joints.current[index] = node
          }}
        >
          <sphereGeometry args={[index === 0 ? 0.075 : 0.06, 16, 16]} />
          <meshStandardMaterial color={JOINT_COLORS[index]} roughness={0.35} metalness={0.1} />
        </mesh>
      ))}
    </group>
  )
}

function EmptyHandState() {
  return (
    <group>
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[0.08, 16, 16]} />
        <meshStandardMaterial color="#52706d" transparent opacity={0.45} />
      </mesh>
    </group>
  )
}

export function Hand3DView({ hand, className = '' }: Hand3DViewProps) {
  return (
    <section className={`space-y-3 ${className}`} aria-label="3D hand visualization">
      <div className="relative aspect-video overflow-hidden rounded-3xl bg-[#0d2428] shadow-sm ring-1 ring-teal-900/20">
        <Canvas dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={[0, 0.15, 3.6]} fov={42} />
          <color attach="background" args={['#0d2428']} />
          <ambientLight intensity={1.4} />
          <directionalLight position={[2, 3, 4]} intensity={2.2} color="#d8fffa" />
          <directionalLight position={[-3, 1, -2]} intensity={1.1} color="#ffad9d" />
          <Grid
            position={[0, -1.05, 0]}
            args={[5, 5]}
            cellSize={0.25}
            cellThickness={0.6}
            cellColor="#2b5f61"
            sectionSize={1}
            sectionThickness={1.2}
            sectionColor="#4f8d89"
            fadeDistance={5}
            fadeStrength={1}
            infiniteGrid
          />
          {hand ? <HandModel hand={hand} /> : <EmptyHandState />}
          <OrbitControls
            enablePan={false}
            enableDamping
            dampingFactor={0.08}
            minDistance={2.3}
            maxDistance={6}
            target={[0, 0, 0]}
          />
        </Canvas>
        {!hand && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">
            Waiting for a hand in the webcam view…
          </div>
        )}
      </div>
      <p className="text-sm text-slate-600">Drag to orbit · Scroll to zoom · 21-joint world-landmark view</p>
    </section>
  )
}
