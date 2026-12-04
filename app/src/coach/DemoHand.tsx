import { Canvas } from '@react-three/fiber'
import { OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import type { TendonPosition } from '../shared/types'
import { DEFAULT_THRESHOLDS, loadThresholds, type Rule, type Thresholds } from './thresholds'

/**
 * A rotatable 3D demo hand posed into the target position, so the user can see what to copy.
 * The finger bends are taken from the thresholds spreadsheet, so the demo matches what is scored.
 * Units are palm lengths. The palm faces +Z (toward the default camera) and the fingers point up.
 */

const NAMES: Record<TendonPosition, string> = {
  STRAIGHT: 'Straight hand',
  HOOK: 'Hook',
  FULL_FIST: 'Full fist',
  TABLETOP: 'Tabletop',
  STRAIGHT_FIST: 'Straight fist',
}

const TIPS: Record<TendonPosition, string> = {
  STRAIGHT: 'Open your hand and straighten all your fingers.',
  HOOK: 'Keep your big knuckles straight and bend only the top two joints of each finger.',
  FULL_FIST: 'Curl all your fingers into your palm.',
  TABLETOP: 'Bend only at your big knuckles and keep the rest of each finger straight.',
  STRAIGHT_FIST: 'Bend your big and middle joints, but keep your fingertips straight.',
}

/** A comfortable example angle (degrees of bend) inside a rule. */
function exampleAngle(rule: Rule): number {
  return rule.op === '<' ? Math.round(rule.value * 0.35) : Math.min(105, Math.round(rule.value + 18))
}

interface FingerDef {
  x: number
  baseY: number
  /** Lengths of the three bones, in palm lengths. */
  bones: [number, number, number]
}

const FINGERS: FingerDef[] = [
  { x: -0.33, baseY: 1.0, bones: [0.55, 0.34, 0.27] }, // index
  { x: -0.11, baseY: 1.03, bones: [0.6, 0.38, 0.29] }, // middle
  { x: 0.11, baseY: 1.0, bones: [0.55, 0.35, 0.27] }, // ring
  { x: 0.32, baseY: 0.93, bones: [0.45, 0.27, 0.24] }, // little
]

type Vec = [number, number, number]

/** Bends toward the palm (+Z). 0° is straight up (+Y). */
function dir(angleDeg: number): Vec {
  const a = (angleDeg * Math.PI) / 180
  return [0, Math.cos(a), Math.sin(a)]
}

type Angles = { mcp: number; pip: number; dip: number }

/** `angles` is one entry per finger (index, middle, ring, little) or a single set used for all four. */
function posedFingers(angleSets: Angles | Angles[]): Vec[][] {
  return FINGERS.map((f, i) => {
    const angles = Array.isArray(angleSets) ? angleSets[i] : angleSets
    const knuckle: Vec = [f.x, f.baseY, 0]
    const d1 = dir(angles.mcp)
    const d2 = dir(angles.mcp + angles.pip)
    const d3 = dir(angles.mcp + angles.pip + angles.dip)
    const pip: Vec = [knuckle[0], knuckle[1] + d1[1] * f.bones[0], knuckle[2] + d1[2] * f.bones[0]]
    const dip: Vec = [pip[0], pip[1] + d2[1] * f.bones[1], pip[2] + d2[2] * f.bones[1]]
    const tip: Vec = [dip[0], dip[1] + d3[1] * f.bones[2], dip[2] + d3[2] * f.bones[2]]
    return [knuckle, pip, dip, tip]
  })
}

type ThumbPoseT = { reach: number; ip: number }

// Three key thumb poses (CMC, MCP, IP, tip), blended by "reach".
const THUMB_ACROSS: Vec[] = [[-0.3, 0.2, 0.08], [-0.06, 0.38, 0.26], [0.12, 0.55, 0.33], [0.25, 0.72, 0.35]]
const THUMB_BESIDE: Vec[] = [[-0.3, 0.2, 0.08], [-0.52, 0.45, 0.14], [-0.66, 0.68, 0.2], [-0.74, 0.88, 0.24]]
const THUMB_OUT: Vec[] = [[-0.3, 0.2, 0.08], [-0.62, 0.38, 0.1], [-0.9, 0.52, 0.12], [-1.12, 0.62, 0.13]]
const DEFAULT_THUMB: ThumbPoseT = { reach: 0.65, ip: 0 }

const lerpVec = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

function posedThumb(pose: ThumbPoseT): Vec[] {
  const r = Math.max(0.3, Math.min(1, pose.reach))
  const [from, to, t] = r >= 0.65 ? [THUMB_BESIDE, THUMB_OUT, (r - 0.65) / 0.35] : [THUMB_ACROSS, THUMB_BESIDE, (r - 0.3) / 0.35]
  const pts = from.map((p, i) => lerpVec(p, to[i], t))
  // Bend the last segment toward the palm (+Z) by the tip-joint angle.
  const a = (Math.max(0, Math.min(90, pose.ip)) * Math.PI) / 180
  const seg: Vec = [pts[3][0] - pts[2][0], pts[3][1] - pts[2][1], pts[3][2] - pts[2][2]]
  const len = Math.hypot(...seg) || 1
  const tip: Vec = [
    pts[2][0] + seg[0] * Math.cos(a),
    pts[2][1] + seg[1] * Math.cos(a),
    pts[2][2] + seg[2] * Math.cos(a) + len * Math.sin(a),
  ]
  return [pts[0], pts[1], pts[2], tip]
}

/**
 * Thumb that reaches for the index fingertip. At touch 0 it is the normal pose; at 1 its tip sits on the
 * index fingertip, with the middle joints arcing out so it looks like a pinch, not a stretched bone.
 */
function thumbToward(open: Vec[], target: Vec, touch: number): Vec[] {
  const t = Math.max(0, Math.min(1, touch))
  const c = open[0]
  const d: Vec = [target[0] - c[0], target[1] - c[1], target[2] - c[2]]
  const at = (f: number, bulge: Vec): Vec => [c[0] + d[0] * f + bulge[0], c[1] + d[1] * f + bulge[1], c[2] + d[2] * f + bulge[2]]
  const goal: Vec[] = [c, at(0.36, [-0.1, 0, 0.04]), at(0.7, [-0.06, 0, 0.06]), target]
  return open.map((p, i) => lerpVec(p, goal[i], t))
}

const SKIN = '#e9b99c'
const JOINT = '#d9a083'

function Bone({ a, b, radius }: { a: Vec; b: Vec; radius: number }) {
  const { position, quaternion, length } = useMemo(() => {
    const va = new THREE.Vector3(...a)
    const vb = new THREE.Vector3(...b)
    const d = vb.clone().sub(va)
    const len = d.length()
    return {
      position: va.clone().add(vb).multiplyScalar(0.5),
      quaternion: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()),
      length: len,
    }
  }, [a, b])
  return (
    <mesh position={position} quaternion={quaternion}>
      <cylinderGeometry args={[radius, radius * 1.1, length, 16]} />
      <meshStandardMaterial color={SKIN} roughness={0.7} />
    </mesh>
  )
}

function Joint({ at, radius }: { at: Vec; radius: number }) {
  return (
    <mesh position={at}>
      <sphereGeometry args={[radius, 16, 12]} />
      <meshStandardMaterial color={JOINT} roughness={0.7} />
    </mesh>
  )
}

function HandModel({ fingers, thumb }: { fingers: Vec[][]; thumb: Vec[] }) {
  return (
    <group>
      {/* palm and wrist */}
      <mesh position={[0, 0.5, 0]}>
        <boxGeometry args={[0.98, 1.02, 0.22]} />
        <meshStandardMaterial color={SKIN} roughness={0.7} />
      </mesh>
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[0.3, 0.34, 0.4, 20]} />
        <meshStandardMaterial color={SKIN} roughness={0.7} />
      </mesh>
      {/* thumb */}
      {thumb.slice(1).map((p, i) => (
        <Bone key={`t${i}`} a={thumb[i]} b={p} radius={0.08 - i * 0.012} />
      ))}
      {thumb.slice(1).map((p, i) => (
        <Joint key={`tj${i}`} at={p} radius={0.085 - i * 0.012} />
      ))}
      {/* fingers */}
      {fingers.map((pts, f) => (
        <group key={f}>
          {pts.slice(1).map((p, i) => (
            <Bone key={`b${i}`} a={pts[i]} b={p} radius={0.075 - i * 0.012 - (f === 3 ? 0.01 : 0)} />
          ))}
          {pts.map((p, i) => (
            <Joint key={`j${i}`} at={p} radius={0.082 - i * 0.012 - (f === 3 ? 0.01 : 0)} />
          ))}
        </group>
      ))}
    </group>
  )
}

const VIEWS: Record<string, { label: string; cam: Vec }> = {
  front: { label: 'Palm side', cam: [0.6, 1.3, 3.8] },
  side: { label: 'Side', cam: [3.8, 1.2, 0.4] },
  back: { label: 'Back of hand', cam: [-0.4, 1.3, -3.8] },
}

export interface DemoHandProps {
  /** One of the five built-in positions. */
  position?: TendonPosition
  /** Or a custom pose: bend angles in degrees plus a title and tip. */
  custom?: { name: string; fingers: Record<'index' | 'middle' | 'ring' | 'little', Angles>; thumb?: ThumbPoseT; tip: string; /** 0-1: how far the thumb has moved to touch the index fingertip. */ thumbTouch?: number }
  /** A still picture: no rotating, spinning or view buttons. Optional camera position for the picture. */
  fixed?: boolean | { cam: Vec }
  className?: string
}

export function DemoHand({ position, custom, fixed, className = '' }: DemoHandProps) {
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS)
  const [view, setView] = useState<keyof typeof VIEWS>('front')
  const [spin, setSpin] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadThresholds().then((t) => !cancelled && setThresholds(t))
    return () => {
      cancelled = true
    }
  }, [])

  const fingers = useMemo(() => {
    if (custom) return posedFingers([custom.fingers.index, custom.fingers.middle, custom.fingers.ring, custom.fingers.little])
    const t = thresholds.positions[position ?? 'STRAIGHT']
    return posedFingers({ mcp: exampleAngle(t.mcp), pip: exampleAngle(t.pip), dip: exampleAngle(t.dip) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thresholds, position, JSON.stringify(custom?.fingers)])

  const touch = custom?.thumbTouch
  const indexTip = fingers[0][3]
  const thumb = useMemo(
    () => {
      const open = posedThumb(custom?.thumb ?? DEFAULT_THUMB)
      return touch !== undefined ? thumbToward(open, indexTip, touch) : open
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [custom?.thumb?.reach, custom?.thumb?.ip, touch, indexTip[0], indexTip[1], indexTip[2]],
  )

  const title = custom ? custom.name : NAMES[position ?? 'STRAIGHT']
  const tip = custom ? custom.tip : TIPS[position ?? 'STRAIGHT']

  const chip = (active: boolean) =>
    `rounded-xl px-3 py-2 text-sm font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
      active ? 'bg-teal-800 text-white ring-teal-800' : 'bg-white text-teal-900 ring-teal-700/30 hover:bg-teal-50'
    }`

  return (
    <section className={`rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`} aria-label="Hand position demo">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Demo</p>
          <p className="mt-1 text-lg font-semibold text-teal-950">Copy this: {title}</p>
          <p className="mt-1 max-w-md text-sm text-slate-700">{tip}</p>
        </div>
        {!fixed && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Demo hand view">
          {Object.entries(VIEWS).map(([key, v]) => (
            <button key={key} type="button" aria-pressed={view === key} className={chip(view === key)} onClick={() => setView(key)}>
              {v.label}
            </button>
          ))}
          <button type="button" aria-pressed={spin} className={chip(spin)} onClick={() => setSpin((s) => !s)}>
            {spin ? 'Stop spinning' : 'Spin'}
          </button>
        </div>
        )}
      </div>
      <div className="mt-3 h-72 overflow-hidden rounded-2xl bg-gradient-to-b from-teal-50 to-teal-100/60" role="img" aria-label={`3D model of a hand in the ${title} position. ${fixed ? '' : 'Drag to rotate.'}`}>
        <Canvas key={view} dpr={[1, 2]}>
          <PerspectiveCamera makeDefault position={typeof fixed === 'object' ? fixed.cam : VIEWS[view].cam} fov={38} />
          <ambientLight intensity={0.9} />
          <directionalLight position={[3, 4, 5]} intensity={1.4} />
          <directionalLight position={[-3, 2, -4]} intensity={0.6} />
          <HandModel fingers={fingers} thumb={thumb} />
          <OrbitControls enabled={!fixed} enablePan={false} enableDamping dampingFactor={0.08} minDistance={2.4} maxDistance={7} target={[0, 0.9, 0.3]} autoRotate={spin} autoRotateSpeed={3} />
        </Canvas>
      </div>
      {!fixed && <p className="px-1 pt-2 text-xs text-slate-600">Drag to rotate · Scroll or pinch to zoom · Use the buttons for a quick view</p>}
    </section>
  )
}
