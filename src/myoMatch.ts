// Pure helpers for Myo-rep match sets: marking, mini-set tracking, cleanup on Finish,
// and formatting ("12 + 4·4·4 @ 50 lbs"). Logging/display only — never affects targets,
// set counts, or progression.
import type { LoggedSet } from './types'

export const DEFAULT_MYO_REST_SECONDS = 20

/** True when `s` is marked as a Myo-rep match set. Never true together with `kind: 'top'`. */
export function isMyoMatch(s: Pick<LoggedSet, 'kind' | 'myoReps'>): boolean {
  return s.kind !== 'top' && Array.isArray(s.myoReps)
}

/** Only a work set that isn't done yet can be marked as Myo-match. */
export function canMarkMyoMatch(s: Pick<LoggedSet, 'kind' | 'done' | 'myoReps'>): boolean {
  return !s.done && s.kind !== 'top'
}

/** Toggles Myo-match on a set. Turning it off clears `myoReps`. Turning it on requires
 *  an undone work set (never a Top set or an already-completed set). */
export function toggleMyoMatch(s: LoggedSet): LoggedSet {
  if (isMyoMatch(s)) {
    const { myoReps: _myo, ...rest } = s
    return rest
  }
  if (!canMarkMyoMatch(s)) return s
  const { kind: _kind, ...rest } = s
  return { ...rest, myoReps: [] }
}

export interface MyoProgress {
  target: number
  done: number
  remaining: number
  matched: boolean
}

/** Progress of a Myo-rep match set toward matching the activation set's reps. */
export function myoProgress(s: Pick<LoggedSet, 'reps' | 'myoReps'>): MyoProgress {
  const target = Math.max(0, s.reps ?? 0)
  const done = (s.myoReps ?? []).reduce((sum, n) => sum + (Number.isFinite(n) && n > 0 ? n : 0), 0)
  const remaining = Math.max(0, target - done)
  return { target, done, remaining, matched: target > 0 && done >= target }
}

/** True when going from `before` to `after` is the mini-set that completes the match on a
 *  checked-off activation set. That moment ends the myo-match set, so the normal rest starts. */
export function completesMatch(before: Pick<LoggedSet, 'done' | 'reps' | 'myoReps'>, after: Pick<LoggedSet, 'reps' | 'myoReps'>): boolean {
  return before.done === true && !myoProgress(before).matched && myoProgress(after).matched
}

/** Default reps for the next mini-set input: the reps still needed, capped at the
 *  activation reps. Null once matched (or before activation reps exist). */
export function defaultMiniSetReps(s: Pick<LoggedSet, 'reps' | 'myoReps'>): number | null {
  const { target, remaining } = myoProgress(s)
  if (target <= 0 || remaining <= 0) return null
  return Math.min(remaining, target)
}

/** Appends one mini-set to a Myo-rep match set. Ignores non-positive or non-integer values. */
export function addMiniSet(s: LoggedSet, reps: number): LoggedSet {
  if (!isMyoMatch(s) || !Number.isInteger(reps) || reps <= 0) return s
  return { ...s, myoReps: [...(s.myoReps ?? []), reps] }
}

/** Removes one mini-set by index (for fixing a mistyped entry while logging). */
export function removeMiniSet(s: LoggedSet, miniIdx: number): LoggedSet {
  if (!isMyoMatch(s)) return s
  return { ...s, myoReps: (s.myoReps ?? []).filter((_, i) => i !== miniIdx) }
}

/** Cleans `myoReps` when finishing a workout: strips it if empty or if `kind: 'top'`,
 *  and keeps only positive finite rep counts. */
export function cleanMyoRepsForFinish(s: LoggedSet): LoggedSet {
  if (s.myoReps === undefined) return s
  if (s.kind === 'top') {
    const { myoReps: _myo, ...rest } = s
    return rest
  }
  const cleaned = s.myoReps.filter((n) => Number.isFinite(n) && n > 0)
  if (cleaned.length === 0) {
    const { myoReps: _myo, ...rest } = s
    return rest
  }
  return { ...s, myoReps: cleaned }
}

/** Formats a Myo-rep match set with logged mini-sets as one set, e.g. `"12 + 4·4·4 @ 50 lbs"`.
 *  Returns null for ordinary sets or before any mini-sets have been logged. */
export function formatMyoSet(
  s: Pick<LoggedSet, 'weight' | 'reps' | 'kind' | 'myoReps'>,
  unit: string,
): string | null {
  if (!isMyoMatch(s) || !s.myoReps || s.myoReps.length === 0) return null
  const minis = s.myoReps.filter((n) => Number.isFinite(n) && n > 0)
  if (minis.length === 0) return null
  const activation = s.reps ?? '?'
  const load = s.weight != null ? ` @ ${s.weight} ${unit}` : ''
  return `${activation} + ${minis.join('·')}${load}`
}
