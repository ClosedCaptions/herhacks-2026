import { Canvas, useFrame, useLoader } from '@react-three/fiber'
import { Grid, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { TrackedHand } from './types'

const MODEL_URL = '/models/hand-posable.glb'
const MODEL_HEIGHT = 1.72
const MOTION_SMOOTHING = 0.24

export type RiggedHandVariant = 'live' | 'reference' | 'ghost'

export interface RiggedHandViewProps {
  hand: TrackedHand | null
  variant?: RiggedHandVariant
  ghostHand?: TrackedHand | null
  jointColors?: Partial<Record<number, string>>
  replayToken?: number
  replayFrom?: TrackedHand | null
  onReplay?: () => void
  onUseFallback?: () => void
  onLoad?: () => void
  onError?: () => void
}

export const RIG_BONE_MAP = [
  { name: 'index_01_r', start: 5, end: 6 },
  { name: 'index_02_r', start: 6, end: 7 },
  { name: 'index_03_r', start: 7, end: 8 },
  { name: 'middle_01_r', start: 9, end: 10 },
  { name: 'middle_02_r', start: 10, end: 11 },
  { name: 'middle_03_r', start: 11, end: 12 },
  { name: 'ring_01_r', start: 13, end: 14 },
  { name: 'ring_02_r', start: 14, end: 15 },
  { name: 'ring_03_r', start: 15, end: 16 },
  { name: 'pinky_01_r', start: 17, end: 18 },
  { name: 'pinky_02_r', start: 18, end: 19 },
  { name: 'pinky_03_r', start: 19, end: 20 },
  { name: 'thumb_01_r', start: 1, end: 2 },
  { name: 'thumb_02_r', start: 2, end: 3 },
  { name: 'thumb_03_r', start: 3, end: 4 },
] as const

function asPoints(hand: TrackedHand, mirrorLeft = true): THREE.Vector3[] {
  const source = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
  const mirror = mirrorLeft && hand.handedness === 'Left'
  return source.map((point) => new THREE.Vector3(
    -(mirror ? -point.x : point.x),
    -point.y,
    -point.z,
  ))
}

function makeBasis(xAxis: THREE.Vector3, zAxis: THREE.Vector3): THREE.Quaternion {
  const x = xAxis.clone().normalize()
  const z = zAxis.clone().normalize()
  const y = z.clone().cross(x).normalize()
  z.copy(x).cross(y).normalize()
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
}

function blendPoints(from: THREE.Vector3[], to: THREE.Vector3[], progress: number): THREE.Vector3[] {
  return to.map((point, index) => from[index]?.clone().lerp(point, progress) ?? point.clone())
}

interface RigState {
  scene: THREE.Object3D
  root: THREE.Bone
  bones: { bone: THREE.Bone; start: number; end: number; restChildDirection: THREE.Vector3 }[]
  restRootQuaternion: THREE.Quaternion
  restBasis: THREE.Quaternion
  scale: number
}

function prepareRig(gltf: GLTF): RigState {
  const scene = SkeletonUtils.clone(gltf.scene)
  const root = scene.getObjectByName('hand_r') as THREE.Bone | undefined
  if (!root) throw new Error('Rigged hand model is missing hand_r root bone')
  scene.updateMatrixWorld(true)
  const rootPosition = root.getWorldPosition(new THREE.Vector3())
  scene.position.sub(rootPosition)
  scene.updateMatrixWorld(true)

  const findBone = (name: string) => {
    const bone = scene.getObjectByName(name)
    if (!(bone instanceof THREE.Bone)) throw new Error(`Rigged hand model is missing ${name}`)
    return bone
  }
  const bones = RIG_BONE_MAP.map(({ name, start, end }) => {
    const bone = findBone(name)
    const child = bone.children.find((candidate): candidate is THREE.Bone => candidate instanceof THREE.Bone)
    if (!child) throw new Error(`Rigged hand model is missing child for ${name}`)
    return { bone, start, end, restChildDirection: child.position.clone().normalize() }
  })

  const restRoot = root.getWorldPosition(new THREE.Vector3())
  const restIndex = findBone('index_01_r').getWorldPosition(new THREE.Vector3())
  const restMiddle = findBone('middle_01_r').getWorldPosition(new THREE.Vector3())
  const restPinky = findBone('pinky_01_r').getWorldPosition(new THREE.Vector3())
  const restBasis = makeBasis(restIndex.clone().sub(restPinky), restMiddle.clone().sub(restRoot))
  const bounds = new THREE.Box3().setFromObject(scene)
  const height = Math.max(bounds.getSize(new THREE.Vector3()).y, 0.001)

  return {
    scene,
    root,
    bones,
    restRootQuaternion: root.quaternion.clone(),
    restBasis,
    scale: MODEL_HEIGHT / height,
  }
}

function updateRig(rig: RigState, group: THREE.Group, hand: TrackedHand, variant: RiggedHandVariant, replayFrom?: THREE.Vector3[], replayProgress = 1): void {
  const current = asPoints(hand)
  const points = replayFrom && replayProgress < 1 ? blendPoints(replayFrom, current, replayProgress) : current
  const targetAcross = points[5].clone().sub(points[17])
  const targetForward = points[9].clone().sub(points[0])
  const targetBasis = makeBasis(targetAcross, targetForward)
  const targetGroupQuaternion = targetBasis.multiply(rig.restBasis.clone().invert())
  group.quaternion.slerp(targetGroupQuaternion, MOTION_SMOOTHING)
  const mirrored = hand.handedness === 'Left'
  group.scale.set(mirrored ? -rig.scale : rig.scale, rig.scale, rig.scale)

  rig.root.quaternion.slerp(rig.restRootQuaternion, MOTION_SMOOTHING)
  group.updateMatrixWorld(true)
  for (const { bone, start, end, restChildDirection } of rig.bones) {
    const parentQuaternion = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion()
    const targetDirection = points[end].clone().sub(points[start]).normalize().applyQuaternion(parentQuaternion.invert())
    const desired = new THREE.Quaternion().setFromUnitVectors(restChildDirection, targetDirection)
    bone.quaternion.slerp(desired, MOTION_SMOOTHING)
    group.updateMatrixWorld(true)
  }

  group.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const material = mesh.material as THREE.MeshStandardMaterial
    if (!material?.color) return
    if (variant === 'reference') {
      material.color.set('#d8efe8')
      material.roughness = 0.72
      material.transparent = false
      material.opacity = 1
    } else if (variant === 'ghost') {
      material.color.set('#55c9bd')
      material.transparent = true
      material.opacity = 0.2
      material.depthWrite = false
    } else {
      material.color.set('#197f79')
      material.roughness = 0.72
      material.transparent = false
      material.opacity = 1
    }
  })
}

function RiggedHandModel({ hand, variant, replayToken = 0, replayFrom }: { hand: TrackedHand; variant: RiggedHandVariant; replayToken?: number; replayFrom?: TrackedHand | null }) {
  const gltf = useLoader(GLTFLoader, MODEL_URL) as GLTF
  const rig = useMemo(() => prepareRig(gltf), [gltf])
  const group = useRef<THREE.Group>(null)
  const replay = useRef<{ from: THREE.Vector3[]; startedAt: number } | null>(null)

  useEffect(() => {
    if (!replayToken || !replayFrom) return
    replay.current = { from: asPoints(replayFrom), startedAt: performance.now() }
  }, [replayToken, replayFrom])

  useFrame(() => {
    if (!group.current) return
    const progress = replay.current ? Math.min(1, (performance.now() - replay.current.startedAt) / 900) : 1
    updateRig(rig, group.current, hand, variant, replay.current?.from, progress)
    if (replay.current && progress >= 1) replay.current = null
  })

  return <group ref={group}><primitive object={rig.scene} /></group>
}

interface RiggedCanvasProps {
  hand: TrackedHand | null
  variant: RiggedHandVariant
  ghostHand?: TrackedHand | null
  replayToken?: number
  replayFrom?: TrackedHand | null
  onLoad?: () => void
}

function RiggedCanvas({ hand, variant, ghostHand, replayToken, replayFrom, onLoad }: RiggedCanvasProps) {
  useEffect(() => { onLoad?.() }, [onLoad])
  return (
    <Canvas dpr={[1, 2]}>
      <PerspectiveCamera makeDefault position={[0, 0.02, 4.1]} fov={32} />
      <color attach="background" args={['#102f33']} />
      <hemisphereLight args={['#effdfa', '#17393c', 2.1]} />
      <directionalLight position={[2.5, 3.5, 4]} intensity={2.2} color="#fffaf0" />
      <directionalLight position={[-3, 1.5, -2]} intensity={1.1} color="#72d7c7" />
      <Grid position={[0, -1.08, 0]} args={[5, 5]} cellSize={0.25} cellThickness={0.4} cellColor="#2b5e60" sectionSize={1} sectionThickness={0.85} sectionColor="#4b8580" fadeDistance={4.5} fadeStrength={1.25} infiniteGrid />
      {hand && <RiggedHandModel hand={hand} variant={variant} replayToken={replayToken} replayFrom={replayFrom} />}
      {variant === 'live' && ghostHand && <RiggedHandModel hand={ghostHand} variant="ghost" />}
      <OrbitControls enablePan={false} enableDamping dampingFactor={0.08} minDistance={2.6} maxDistance={6.5} target={[0, 0.04, 0]} />
    </Canvas>
  )
}

class RiggedErrorBoundary extends Component<{ onError?: () => void; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onError?.()
  }

  render() {
    if (this.state.hasError) return <div className="absolute inset-0 grid place-items-center p-5 text-center text-sm text-teal-100">The anatomical model could not be loaded. Use the simple view to continue.</div>
    return this.props.children
  }
}

export function RiggedHandView({ hand, variant = 'live', ghostHand, replayToken = 0, replayFrom, onReplay, onUseFallback, onLoad, onError }: RiggedHandViewProps) {
  const [resetKey, setResetKey] = useState(0)
  const title = variant === 'reference' ? 'Reference hand' : 'Anatomical hand'
  return (
    <section className="flex h-full flex-col rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5" aria-label={`${title} 3D visualization`}>
      <header className="flex items-center justify-between gap-3 px-1 pb-3">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">{variant === 'reference' ? 'Target demonstration' : 'Rigged model'}</p><p className="mt-1 text-base font-semibold text-teal-950">{title}</p></div>
        <div className="flex items-center gap-2">
          {onUseFallback && <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={onUseFallback}>Use simple view</button>}
          {onReplay && <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={onReplay}>Replay</button>}
          <button type="button" className="rounded-lg px-3 py-2 text-sm font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50" onClick={() => setResetKey((value) => value + 1)}>Reset view</button>
        </div>
      </header>
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#102f33] ring-1 ring-teal-900/15">
        <RiggedErrorBoundary onError={onError}>
          <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-sm text-teal-100">Loading anatomical hand…</div>}>
            <RiggedCanvas key={resetKey} hand={hand} variant={variant} ghostHand={ghostHand} replayToken={replayToken} replayFrom={replayFrom} onLoad={onLoad} />
          </Suspense>
        </RiggedErrorBoundary>
        {!hand && <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm text-teal-100/80">Tracking paused — place one hand in the webcam view.</div>}
      </div>
      <p className="px-1 pt-2 text-xs text-slate-500">{variant === 'reference' ? 'Prebuilt anatomy · Follow the demonstrated position' : 'Prebuilt anatomy · Live bone articulation'}</p>
    </section>
  )
}

export { MODEL_URL }
