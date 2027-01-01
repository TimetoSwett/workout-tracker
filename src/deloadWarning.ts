// Early deload warning (GLOSSARY: Early deload warning, Deload, Check-in).
// Read-only over history: suggests an early Deload when 2 of 3 fatigue signals fire
// across the current Meso week and the week before it. Never changes the plan on its own.
import type { LoggedExercise, Mesocycle, Workout } from './types'
import { deloadWeekOf, mesoPosition } from './mesoEngine'
import { beatsRecord, estimate1RM, isScoringSet, isScoringWorkout, type RecordSet } from './records'
import { splitTopSet } from './topSet'

export type DeloadSignalKind = 'performance' | 'recovery' | 'joints'

export interface DeloadSignal {
  kind: DeloadSignalKind
  reason: string
  count: number
}

export interface DeloadWarning {
  /** 0-based current Meso week when the warning fired. */
  currentWeek: number
  signals: DeloadSignal[]
  /** Plain-words comma-separated list of the signals that fired. */
  summary: string
}

const DISMISS_KEY = 'wt.deload-dismiss.v1'

function bestWorkSet(ex: LoggedExercise): RecordSet | null {
  if (ex.skipReason) return null
  const { work } = splitTopSet(ex.sets)
  let best: RecordSet | undefined
  for (const s of work) {
    if (!isScoringSet(s)) continue
    const cand: RecordSet = {
      weight: s.weight!,
      reps: s.reps!,
      e1rm: estimate1RM(s.weight!, s.reps!),
    }
    if (beatsRecord(cand, best)) best = cand
  }
  return best ?? null
}

/** Estimated strength (e1RM) must fall this much before a weight change counts as a drop. */
export const E1RM_DROP = 0.025

/** Fewer reps at the same weight, or a real fall in estimated strength. Adding 5 lbs and
 *  losing two reps is normal progression (the e1RM holds), not fatigue. */
export function isPerformanceDrop(prev: RecordSet, cur: RecordSet): boolean {
  if (cur.weight === prev.weight) return cur.reps < prev.reps
  return cur.e1rm < prev.e1rm * (1 - E1RM_DROP)
}

/** Evaluates the three fatigue signals across `currentWeek` and `currentWeek - 1`,
 *  counting only performed sessions of `meso` (ignoring Quick workouts, skipped days,
 *  and skipped exercises). */
export function earlyDeloadSignals(
  meso: Mesocycle,
  workouts: Workout[],
  currentWeek: number = mesoPosition(meso, workouts).weekIndex,
): DeloadSignal[] {
  const mesoWorkouts = workouts
    .filter((w) => w.mesoId === meso.id && isScoringWorkout(w))
    .sort((a, b) => a.startedAt - b.startedAt)

  const inWindow = (w: Workout) => w.mesoWeek === currentWeek || w.mesoWeek === currentWeek - 1

  // 1. Performance drop: 2+ different Lifts whose best work set (skip top sets) fell against
  //    that Lift's previous session (`isPerformanceDrop`).
  const byLift = new Map<string, { week: number | undefined; best: RecordSet }[]>()
  for (const w of mesoWorkouts) {
    for (const ex of w.exercises) {
      const best = bestWorkSet(ex)
      if (!best) continue
      const key = ex.name.trim().toLowerCase()
      if (!key) continue
      let list = byLift.get(key)
      if (!list) byLift.set(key, (list = []))
      list.push({ week: w.mesoWeek, best })
    }
  }
  let perfDrops = 0
  for (const entries of byLift.values()) {
    let latestIdx = -1
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].week === currentWeek || entries[i].week === currentWeek - 1) {
        latestIdx = i
        break
      }
    }
    if (latestIdx <= 0) continue
    const cur = entries[latestIdx].best
    const prev = entries[latestIdx - 1].best
    if (isPerformanceDrop(prev, cur)) perfDrops++
  }

  // 2. Recovery: 2+ exercises rated "I'm still sore" (soreness === 3) or workload "Too much" (workload === 3).
  // 3. Joints: 2+ exercises with joint pain "Moderate" or worse (jointPain >= 2).
  let recoveryHits = 0
  let jointHits = 0
  for (const w of mesoWorkouts) {
    if (!inWindow(w)) continue
    for (const ex of w.exercises) {
      if (ex.skipReason) continue
      if (ex.soreness === 3 || ex.workload === 3) recoveryHits++
      if (ex.jointPain != null && ex.jointPain >= 2) jointHits++
    }
  }

  const signals: DeloadSignal[] = []
  if (perfDrops >= 2) {
    signals.push({ kind: 'performance', count: perfDrops, reason: `reps dropped on ${perfDrops} lifts` })
  }
  if (recoveryHits >= 2) {
    signals.push({ kind: 'recovery', count: recoveryHits, reason: `still sore or workload too much on ${recoveryHits} exercises` })
  }
  if (jointHits >= 2) {
    signals.push({ kind: 'joints', count: jointHits, reason: `joint pain on ${jointHits} exercises` })
  }
  return signals
}

/** Returns an Early deload warning when 2+ of the 3 signals fire, or null when not active
 *  (week 1, the Deload week itself, the last normal week before the planned Deload, or
 *  fewer than 2 signals). */
export function earlyDeloadWarning(
  meso: Mesocycle | null | undefined,
  workouts: Workout[],
): DeloadWarning | null {
  if (!meso || meso.deleted || meso.imported || meso.status !== 'active') return null
  const currentWeek = mesoPosition(meso, workouts).weekIndex
  const deloadWeek = deloadWeekOf(meso)
  if (currentWeek <= 0 || currentWeek >= deloadWeek - 1) return null
  const signals = earlyDeloadSignals(meso, workouts, currentWeek)
  if (signals.length < 2) return null
  return {
    currentWeek,
    signals,
    summary: signals.map((s) => s.reason).join(', '),
  }
}

/** Returns an updated Mesocycle where this week finishes as normal, next week is the
 *  Deload week, and the Mesocycle ends after it. Uses only existing Mesocycle fields. */
export function scheduleEarlyDeload(meso: Mesocycle, currentWeek: number, now: number): Mesocycle {
  return {
    ...meso,
    deloadWeek: currentWeek + 1,
    weeksPlanned: currentWeek + 2,
    updatedAt: now,
  }
}

/** One-line status included in the coach prompt whenever the warning is active. */
export function deloadWarningCoachLine(warning: DeloadWarning): string {
  return `Early deload warning active (week ${warning.currentWeek + 1}): fatigue is building — ${warning.summary}.`
}

function loadDismissals(): Record<string, number> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(DISMISS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

/** True when Tucker tapped "Not now" for `mesoId` during `currentWeek`. Clears automatically
 *  on the next Meso week. */
export function isDeloadWarningDismissed(mesoId: string, currentWeek: number): boolean {
  return loadDismissals()[mesoId] === currentWeek
}

/** Hides the Early deload warning card on this device until the next Meso week. */
export function dismissDeloadWarning(mesoId: string, currentWeek: number): void {
  if (typeof localStorage === 'undefined') return
  const next = loadDismissals()
  next[mesoId] = currentWeek
  try {
    localStorage.setItem(DISMISS_KEY, JSON.stringify(next))
  } catch {
    // Non-fatal: the card simply remains visible if storage is full.
  }
}
