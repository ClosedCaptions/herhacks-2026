import { parseCsv, parseExercise } from '../data/csv'
import type { RangeOfMotion, TendonPosition } from '../shared/types'

/**
 * Joint-angle targets for the five tendon-gliding positions.
 * Source of truth: app/server/data/CTS exercise angle thresholds - Exercises.csv (served by /api/thresholds).
 * The built-in defaults below mirror that file so the app still works if it cannot be read.
 * Angles are flexion: 0° = straight, bigger = more bent.
 */

export interface Rule {
  op: '<' | '>'
  value: number
}

export interface PositionThreshold {
  mcp: Rule
  pip: Rule
  dip: Rule
  /** What to tell the user when a joint is off. */
  cue: string
  /** Extra degrees of "close" tolerance on the DIP joint (the CSV flags DIP as hard to track). */
  dipExtraTolerance: number
}

export interface Thresholds {
  /** Degrees within which a miss counts as "close" (yellow). */
  closeBand: number
  positions: Record<TendonPosition, PositionThreshold>
  source: 'csv' | 'default'
}

const lt = (value: number): Rule => ({ op: '<', value })
const gt = (value: number): Rule => ({ op: '>', value })

export const DEFAULT_THRESHOLDS: Thresholds = {
  closeBand: 15,
  source: 'default',
  positions: {
    STRAIGHT: { mcp: lt(20), pip: lt(20), dip: lt(20), cue: 'Straighten all your fingers', dipExtraTolerance: 0 },
    HOOK: { mcp: lt(30), pip: gt(70), dip: gt(45), cue: 'Keep your big knuckles straight — bend only the top two joints', dipExtraTolerance: 0 },
    FULL_FIST: { mcp: gt(60), pip: gt(70), dip: gt(45), cue: 'Curl your fingertips all the way into your palm', dipExtraTolerance: 0 },
    TABLETOP: { mcp: gt(60), pip: lt(30), dip: lt(30), cue: 'Keep your fingers straight — bend only at the big knuckles', dipExtraTolerance: 0 },
    STRAIGHT_FIST: { mcp: gt(60), pip: gt(70), dip: lt(30), cue: 'Keep your fingertips straight while the other knuckles bend', dipExtraTolerance: 10 },
  },
}

function parseRule(text: string | undefined): Rule | null {
  const m = /^\s*([<>])\s*(\d+(?:\.\d+)?)/.exec(text ?? '')
  return m ? { op: m[1] as '<' | '>', value: Number(m[2]) } : null
}

/** Reads the thresholds spreadsheet. Anything missing falls back to the defaults. */
export function parseThresholdsCsv(text: string): Thresholds {
  const rows = parseCsv(text)
  const out: Thresholds = {
    closeBand: DEFAULT_THRESHOLDS.closeBand,
    source: 'csv',
    positions: { ...DEFAULT_THRESHOLDS.positions },
  }

  const band = rows.find((r) => r[0]?.toLowerCase().includes('close band'))
  const bandValue = Number(/(\d+(?:\.\d+)?)/.exec(band?.[1] ?? '')?.[1])
  if (Number.isFinite(bandValue) && bandValue > 0) out.closeBand = bandValue

  const headerIndex = rows.findIndex((r) => r[0]?.trim().toLowerCase() === 'exercise')
  if (headerIndex < 0) return out
  const header = rows[headerIndex].map((h) => h.trim().toLowerCase())
  const col = (prefix: string) => header.findIndex((h) => h.startsWith(prefix))
  const [cExercise, cStep, cMcp, cPip, cDip, cCue, cNotes] = [
    col('exercise'),
    col('position'),
    col('mcp'),
    col('pip'),
    col('dip'),
    col('cue'),
    col('notes'),
  ]

  for (const r of rows.slice(headerIndex + 1)) {
    if (r[cExercise]?.trim().toLowerCase() !== 'tendon gliding') continue
    const position = parseExercise((r[cStep] ?? '').replace(/^\s*\d+\s*[.)]\s*/, ''))
    if (!position) continue
    const base = out.positions[position]
    out.positions[position] = {
      mcp: parseRule(r[cMcp]) ?? base.mcp,
      pip: parseRule(r[cPip]) ?? base.pip,
      dip: parseRule(r[cDip]) ?? base.dip,
      cue: r[cCue]?.trim() || base.cue,
      dipExtraTolerance: /extra tolerance/i.test(r[cNotes] ?? '') ? 10 : base.dipExtraTolerance,
    }
  }
  return out
}

let cached: Promise<Thresholds> | null = null

/** Loads the CSV once through the local server; resolves to the defaults on any failure. */
export function loadThresholds(): Promise<Thresholds> {
  cached ??= fetch('/api/thresholds')
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { exists?: boolean; text?: string } | null) =>
      d?.exists && typeof d.text === 'string' ? parseThresholdsCsv(d.text) : DEFAULT_THRESHOLDS,
    )
    .catch(() => DEFAULT_THRESHOLDS)
  return cached
}

// ---------- Scoring ----------

export type JointName = 'mcp' | 'pip' | 'dip'
export type JointStatus = 'ok' | 'close' | 'off'

export interface JointCheck {
  joint: JointName
  value: number
  rule: Rule
  status: JointStatus
  /** 0-100 */
  score: number
}

export interface PositionCheck {
  joints: JointCheck[]
  /** Mean joint score, 0-100. */
  matchScore: number
  /** Cue from the spreadsheet when any joint is off or close; otherwise null. */
  cue: string | null
}

/**
 * Score one joint against its rule. 100 when in target, falls to 50 at the edge of the close band, and to 0 at twice the band.
 */
export function checkJoint(joint: JointName, value: number, rule: Rule, band: number): JointCheck {
  const passes = rule.op === '<' ? value < rule.value : value > rule.value
  const distance = passes ? 0 : Math.abs(value - rule.value)
  let score: number
  let status: JointStatus
  if (distance === 0) {
    score = 100
    status = 'ok'
  } else if (distance <= band) {
    score = 100 - 50 * (distance / band)
    status = 'close'
  } else {
    score = Math.max(0, 50 - 50 * ((distance - band) / band))
    status = 'off'
  }
  return { joint, value, rule, status, score: Math.round(score) }
}

export interface JointRules {
  mcp: Rule
  pip: Rule
  dip: Rule
}

/** Scores averaged joint angles against any set of rules (built-in or custom exercise). */
export function checkAgainst(
  rules: JointRules,
  rom: RangeOfMotion,
  band: number,
  cue: string | null = null,
  dipExtraTolerance = 0,
): PositionCheck {
  const joints: JointCheck[] = [
    checkJoint('mcp', rom.mcp, rules.mcp, band),
    checkJoint('pip', rom.pip, rules.pip, band),
    checkJoint('dip', rom.dip, rules.dip, band + dipExtraTolerance),
  ]
  const matchScore = Math.round(joints.reduce((n, j) => n + j.score, 0) / joints.length)
  return { joints, matchScore, cue: joints.some((j) => j.status !== 'ok') ? cue : null }
}

/** Scores averaged joint angles for a position against the spreadsheet thresholds. */
export function checkPosition(thresholds: Thresholds, position: TendonPosition, rom: RangeOfMotion): PositionCheck {
  const t = thresholds.positions[position]
  return checkAgainst(t, rom, thresholds.closeBand, t.cue, t.dipExtraTolerance)
}

/** Turns one measured bend (degrees) into a target rule, in the same style as the spreadsheet. */
export function ruleFromAngle(angle: number): Rule {
  return angle < 30 ? { op: '<', value: Math.max(20, Math.round(angle + 15)) } : { op: '>', value: Math.max(25, Math.round(angle - 20)) }
}

export type FingerKey = 'index' | 'middle' | 'ring' | 'little'
export const FINGER_KEYS: FingerKey[] = ['index', 'middle', 'ring', 'little']
export const FINGER_NAMES: Record<FingerKey, string> = {
  index: 'Index finger',
  middle: 'Middle finger',
  ring: 'Ring finger',
  little: 'Little finger',
}

export interface FingerCheck extends PositionCheck {
  finger: FingerKey
}

export interface HandCheck {
  fingers: FingerCheck[]
  /** Mean of all twelve joint scores, 0-100. */
  matchScore: number
}

/** Scores each finger separately against its own rules (used by custom exercises such as a V sign). */
export function checkFingers(
  rules: Record<FingerKey, JointRules>,
  measured: Record<FingerKey, RangeOfMotion>,
  band: number,
): HandCheck {
  const fingers = FINGER_KEYS.map((finger) => ({ finger, ...checkAgainst(rules[finger], measured[finger], band) }))
  const matchScore = Math.round(fingers.reduce((n, f) => n + f.matchScore, 0) / fingers.length)
  return { fingers, matchScore }
}

/** A short plain label for how one finger is held, from its three bends. */
export function fingerState(a: RangeOfMotion): string {
  if (a.mcp < 25 && a.pip < 25 && a.dip < 25) return 'straight'
  if (a.mcp > 55 && a.pip > 65 && a.dip > 40) return 'curled into the palm'
  if (a.mcp < 40 && a.pip > 55) return 'hooked'
  if (a.mcp > 55 && a.pip < 40) return 'bent at the knuckle'
  return 'partly bent'
}

/** True when the angles look recorded (imported sessions store zeros). */
export const hasAngles = (rom: RangeOfMotion | undefined): rom is RangeOfMotion =>
  !!rom && (rom.mcp > 0 || rom.pip > 0 || rom.dip > 0)

// ---------- Plain-language wording (shared by the session summary and custom exercises) ----------

export const JOINT_NAMES: Record<JointName, { name: string; where: string }> = {
  mcp: { name: 'Big knuckles', where: 'where your fingers meet your hand' },
  pip: { name: 'Middle joints', where: 'the middle joint of each finger' },
  dip: { name: 'Fingertip joints', where: 'the joint closest to your fingertip' },
}

/** What the user is aiming for, in words. */
export function aimText(r: Rule): string {
  if (r.op === '<') return r.value <= 20 ? 'Aim: nearly straight' : `Aim: bend less than ${r.value}°`
  return `Aim: bend more than ${r.value}°`
}

/** 'Bent too much', 'Not bent enough', or '' when the joint passes its rule. */
export function directionText(value: number, r: Rule): string {
  return r.op === '<' ? (value >= r.value ? 'Bent too much' : '') : value <= r.value ? 'Not bent enough' : ''
}

export const STATUS_TEXT: Record<JointStatus, { icon: string; label: string; cls: string }> = {
  ok: { icon: '✓', label: 'Good', cls: 'bg-teal-100 text-teal-950' },
  close: { icon: '~', label: 'Almost there', cls: 'bg-amber-100 text-amber-950' },
  off: { icon: '✕', label: 'Needs work', cls: 'bg-orange-100 text-orange-950' },
}

// ---------- Thumb ----------

/** reach = thumb tip to little-finger base, divided by palm length (about 1.0 out to the side, 0.3 across the palm). */
export interface ThumbPose {
  reach: number
  /** Bend of the thumb tip joint in degrees, 0 = straight. */
  ip: number
}

export const THUMB_PRESETS: { label: string; pose: ThumbPose }[] = [
  { label: 'Out to the side', pose: { reach: 1.0, ip: 0 } },
  { label: 'Beside the hand', pose: { reach: 0.65, ip: 0 } },
  { label: 'Across the palm', pose: { reach: 0.3, ip: 20 } },
]

export function thumbState(p: ThumbPose): string {
  const where = p.reach >= 0.85 ? 'out to the side' : p.reach >= 0.5 ? 'beside the hand' : 'across the palm'
  return p.ip >= 35 ? `${where}, tip bent` : where
}

const REACH_BAND = 0.15
const REACH_TOLERANCE = 0.18

export interface ThumbCheck {
  reach: { value: number; min: number; max: number; status: JointStatus; score: number }
  ip: JointCheck
  /** 0-100 */
  matchScore: number
}

function scoreMiss(distance: number, band: number): { status: JointStatus; score: number } {
  if (distance <= 0) return { status: 'ok', score: 100 }
  if (distance <= band) return { status: 'close', score: Math.round(100 - 50 * (distance / band)) }
  return { status: 'off', score: Math.round(Math.max(0, 50 - 50 * ((distance - band) / band))) }
}

/** Scores the thumb against the target pose: position (reach) and tip bend. */
export function checkThumb(target: ThumbPose, measured: ThumbPose, band = 15): ThumbCheck {
  const min = Math.max(0, target.reach - REACH_TOLERANCE)
  const max = target.reach + REACH_TOLERANCE
  const miss = measured.reach < min ? min - measured.reach : measured.reach > max ? measured.reach - max : 0
  const reach = { value: measured.reach, min, max, ...scoreMiss(miss, REACH_BAND) }
  const ip = checkJoint('dip', measured.ip, ruleFromAngle(target.ip), band)
  return { reach, ip, matchScore: Math.round((reach.score + ip.score) / 2) }
}
