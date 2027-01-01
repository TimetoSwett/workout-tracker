import type { LoggedExercise, Mesocycle, MesoTemplateExercise, Workout } from './types'
import { isScoringWorkout } from './records'
import { isMainLift, isStrengthMeso } from './mesoGoal'

/**
 * Check-ins set next week's set count for each plan slot, the RP Strength way.
 * The count is worked out from history every time (nothing extra is stored): it starts at the
 * planned sets and each past session of the slot moves it by at most one set.
 *
 * Rules (GLOSSARY: Check-in, Set count):
 * - joint pain moderate or worse, still sore, or workload Too much → one set fewer
 * - healed just in time or pushed my limits → keep
 * - healed early (never sore / healed a while ago) with pump below Amazing and workload
 *   Easy or Pretty good → one set more
 * - anything else, including an unanswered check-in → keep
 * Limits: min 2 (or the plan, if it plans fewer), max planned + 2; a strength block's main
 * lifts (first exercise of each Meso day) max planned + 1.
 */

export type SetChange = -1 | 0 | 1

export interface CheckinVerdict {
  change: SetChange
  reason: string | null
}

type Rated = Pick<LoggedExercise, 'soreness' | 'jointPain' | 'pump' | 'workload'>

export function checkinSetChange(ex: Rated): CheckinVerdict {
  if (ex.jointPain != null && ex.jointPain >= 2) return { change: -1, reason: 'joint pain' }
  if (ex.soreness === 3) return { change: -1, reason: 'still sore' }
  if (ex.workload === 3) return { change: -1, reason: 'workload too much' }
  if (ex.soreness === 2 || ex.workload === 2) return { change: 0, reason: null }
  if (
    ex.soreness != null && ex.soreness <= 1 &&
    ex.pump != null && ex.pump < 2 &&
    ex.workload != null && ex.workload <= 1
  ) {
    return { change: 1, reason: 'recovered early and workload easy' }
  }
  return { change: 0, reason: null }
}

export const MAX_EXTRA_SETS = 2
export const MIN_SETS = 2

export function setLimits(planned: number, strengthMainLift = false): { min: number; max: number } {
  const p = Math.max(1, planned)
  return { min: Math.min(MIN_SETS, p), max: p + (strengthMainLift ? 1 : MAX_EXTRA_SETS) }
}

export interface SlotSession {
  workout: Workout
  exercise: LoggedExercise
  /** The set count the app prescribed for this session. */
  prescribed: number
}

export interface SetCountResult {
  planned: number
  /** Set count for the next session of this slot (outside a deload). */
  next: number
  /** The check-in that moved it last, when the last session changed it. */
  change: SetChange
  reason: string | null
  /** Moderate or worse joint pain in the last two sessions: suggest a swap. */
  suggestSwap: boolean
  sessions: SlotSession[]
}

function deloadWeek(meso: Pick<Mesocycle, 'deloadWeek' | 'weeksPlanned'>): number {
  const last = Math.max(1, meso.weeksPlanned) - 1
  return Math.min(Math.max(0, meso.deloadWeek ?? last), last)
}

/** Sessions where this plan slot was done with its own exercise, oldest first. Swapped-in
 *  exercises, skipped exercises and deload weeks say nothing about this slot's volume. */
function slotSessions(meso: Mesocycle, tex: Pick<MesoTemplateExercise, 'id' | 'name'>, workouts: Workout[]) {
  const name = tex.name.trim().toLowerCase()
  const deload = deloadWeek(meso)
  const out: { workout: Workout; exercise: LoggedExercise }[] = []
  const ordered = workouts
    .filter((w) => w.mesoId === meso.id && isScoringWorkout(w) && w.mesoWeek !== deload)
    .sort((a, b) => a.startedAt - b.startedAt)
  for (const w of ordered) {
    const ex = w.exercises.find(
      (e) => e.templateExerciseId === tex.id && e.name.trim().toLowerCase() === name && !e.skipReason,
    )
    if (ex) out.push({ workout: w, exercise: ex })
  }
  return out
}

export function slotSetCount(
  meso: Mesocycle,
  tex: Pick<MesoTemplateExercise, 'id' | 'name' | 'sets'>,
  workouts: Workout[],
): SetCountResult {
  const planned = Math.max(1, tex.sets)
  const { min, max } = setLimits(planned, isStrengthMeso(meso) && isMainLift(meso, tex))
  let count = planned
  let change: SetChange = 0
  let reason: string | null = null
  const sessions: SlotSession[] = []
  let lastWeek: number | undefined
  for (const s of slotSessions(meso, tex, workouts)) {
    // One move per week: a second session logged in the same week only restates it.
    if (lastWeek != null && s.workout.mesoWeek != null && s.workout.mesoWeek === lastWeek && sessions.length) {
      sessions.push({ ...s, prescribed: sessions[sessions.length - 1].prescribed })
      continue
    }
    lastWeek = s.workout.mesoWeek
    sessions.push({ ...s, prescribed: count })
    const verdict = checkinSetChange(s.exercise)
    const moved = Math.min(max, Math.max(min, count + verdict.change))
    change = (moved - count) as SetChange
    reason = change !== 0 ? verdict.reason : null
    count = moved
  }
  const lastTwo = sessions.slice(-2)
  const suggestSwap = lastTwo.length === 2 && lastTwo.every((s) => (s.exercise.jointPain ?? 0) >= 2)
  return { planned, next: count, change, reason, suggestSwap, sessions }
}

/** The set count the app prescribed the last time this slot was done; the plan when never done.
 *  Weight only goes up when that many sets were done, so a slot that lost a set can still progress. */
export function lastPrescribedSets(
  meso: Mesocycle,
  tex: Pick<MesoTemplateExercise, 'id' | 'name' | 'sets'>,
  workouts: Workout[],
): number {
  const { sessions, planned } = slotSetCount(meso, tex, workouts)
  return sessions.length ? sessions[sessions.length - 1].prescribed : planned
}

/** "+1 set · recovered early and workload easy", "−1 set · joint pain", or null when unchanged. */
export function setChangeText(r: Pick<SetCountResult, 'next' | 'planned' | 'change' | 'reason'>): string | null {
  if (r.change === 0) return r.next !== r.planned ? `${r.next} sets (planned ${r.planned})` : null
  const sign = r.change > 0 ? '+1 set' : '−1 set'
  return r.reason ? `${sign} · ${r.reason}` : sign
}
