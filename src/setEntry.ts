import type { LoggedExercise, LoggedSet, Workout } from './types'
import { estimate1RM, isCompletedSet, isScoringWorkout, isTopSet } from './records'
import { topSetIndex } from './topSet'

/** The weight already visible for a set. A typed number wins. Otherwise it is the
 *  suggested weight shown in the empty field. Null when the field is blank. */
export function shownWeight(s: Pick<LoggedSet, 'weight' | 'weightTarget'>): number | null {
  if (s.weight != null) return s.weight
  if (s.weightTarget != null) return s.weightTarget
  return null
}

/** A number typed into a weight or reps field, or null when it is blank or not a number.
 *  Accepts a decimal point or comma ("12.5", "12,5") and a trailing one while typing ("12."). */
export function parseNumberDraft(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return null
  const n = Number(t.endsWith('.') ? t.slice(0, -1) : t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** What a number field should show: the text being typed while it still means the
 *  stored value (so "12." or "12.50" are not snapped back to "12"), otherwise the value. */
export function shownDraft(draft: string | undefined, value: number | null | undefined): string {
  if (draft != null && parseNumberDraft(draft) === (value ?? null)) return draft
  return value == null ? '' : String(value)
}

const MAX_ADJUSTED_REPS = 50

/** The rep target for the weight actually typed in.
 *
 *  The plan says `weightTarget` x `repsTarget`. Typing a different weight keeps the
 *  effort about the same: the estimated 1RM of the plan (Epley, the formula the rest of
 *  the app uses) is held fixed and solved for reps at the new weight. Heavier means fewer
 *  reps, lighter means more, never below 1 or above 50. The stored plan is not changed;
 *  this is only what the field shows and what checking the set writes down. */
export function adjustedRepsTarget(
  s: Pick<LoggedSet, 'weight' | 'weightTarget' | 'repsTarget'>,
): number | null {
  const { weight, weightTarget, repsTarget } = s
  if (repsTarget == null) return null
  if (weight == null || weight <= 0 || weightTarget == null || weightTarget <= 0 || weight === weightTarget) return repsTarget
  const reps = Math.round(30 * (estimate1RM(weightTarget, repsTarget) / weight - 1))
  return Math.min(MAX_ADJUSTED_REPS, Math.max(1, reps))
}

/** The reps already visible for a set. Typed reps win. Otherwise it is the target shown
 *  in the empty field, adjusted for the weight typed in. Null when the field is blank. */
export function shownReps(s: Pick<LoggedSet, 'reps' | 'repsTarget'> & Partial<Pick<LoggedSet, 'weight' | 'weightTarget'>>): number | null {
  if (s.reps != null) return s.reps
  return adjustedRepsTarget({ weight: s.weight ?? null, weightTarget: s.weightTarget ?? null, repsTarget: s.repsTarget ?? null })
}

/** Every planned set of this exercise has been checked off. A skipped exercise
 *  and an exercise with no sets are not done. */
export function allSetsDone(ex: { skipReason?: string; sets: { done?: boolean }[] }): boolean {
  return !ex.skipReason && ex.sets.length > 0 && ex.sets.every((s) => s.done === true)
}

/** A set the user has not finished. Skipped and completed rows are left alone;
 *  a pending or unticked row is still open. */
export function isUnfinishedSet(s: LoggedSet): boolean {
  if (s.status === 'skipped' || s.status === 'complete') return false
  return s.done !== true
}

/** Copy a committed weight onto later unfinished sets of this exercise.
 *
 *  `previous` is the weight when editing started. The same number, or a cleared
 *  field, does not spread: clearing changes only the set that was edited, and a
 *  blur without a change is not an edit. Earlier sets, finished sets, reps, and
 *  every other exercise are untouched. The caller only passes the current exercise.
 */
export function weightsFilledForward(sets: LoggedSet[], index: number, previous: number | null): LoggedSet[] {
  // A top set is heavier than the work on purpose, so its weight never spreads, and a
  // work weight passes over any top set below it.
  if (sets[index] && isTopSet(sets[index])) return sets
  const next = sets[index]?.weight ?? null
  if (next == null || Object.is(next, previous)) return sets
  let changed = false
  const filled = sets.map((s, i) => {
    if (i <= index || isTopSet(s) || !isUnfinishedSet(s) || Object.is(s.weight, next)) return s
    changed = true
    return { ...s, weight: next }
  })
  return changed ? filled : sets
}

export interface HistorySet {
  weight: number | null
  reps: number | null
  /** Present on the session's top set. */
  top?: true
}

export interface ExerciseHistorySession {
  workoutId: string
  date: string
  startedAt: number
  sets: HistorySet[]
}

function sameExercise(ex: LoggedExercise, current: { templateExerciseId?: string; name: string }): boolean {
  // The same template slot is the same exercise, even if it was renamed.
  if (current.templateExerciseId && ex.templateExerciseId === current.templateExerciseId) return true
  // A new plan gets new ids, so past sessions of this lift are found by the exact
  // name. A different spelling, including a longer name, is a different exercise.
  const name = current.name.trim().toLowerCase()
  if (!name) return false
  return ex.name.trim().toLowerCase() === name
}

/** Past sessions for one exercise, newest first.
 *
 *  The workout in progress is excluded, and so is any set that was not actually
 *  performed. A session with nothing completed is omitted. A matching template id
 *  counts, and so does the exact name, so a new plan can see sessions logged
 *  under an older id. A prefix or a similar spelling does not count.
 */
export function exerciseHistory(
  workouts: Workout[],
  current: { templateExerciseId?: string; name: string },
  activeWorkoutId: string,
): ExerciseHistorySession[] {
  const sessions: ExerciseHistorySession[] = []
  for (const w of workouts) {
    if (w.id === activeWorkoutId || !isScoringWorkout(w)) continue
    for (const ex of w.exercises) {
      if (!sameExercise(ex, current)) continue
      const top = topSetIndex(ex.sets)
      const sets: HistorySet[] = ex.sets
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => isCompletedSet(s))
        .map(({ s, i }) => (i === top ? { weight: s.weight, reps: s.reps, top: true as const } : { weight: s.weight, reps: s.reps }))
      if (sets.length === 0) continue
      sessions.push({ workoutId: w.id, date: w.date, startedAt: w.startedAt, sets })
    }
  }
  sessions.sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt)
  return sessions
}
