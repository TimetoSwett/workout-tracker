import type { LoggedSet } from './types'
import { isCompletedSet, isTopSet } from './records'

/** How much heavier than every later set an unlabelled opener must be to count as a top set. */
const INFERRED_TOP_RATIO = 1.15

/** Index of the session's top set, or -1.
 *
 *  A set labelled `kind: 'top'` wins. Sessions logged before the label existed have no
 *  label, so a first completed set that is at least 15% heavier than, and has fewer reps
 *  than, every completed set after it is read as one. That inference is only for working
 *  out targets; volume and hard-set counts go by the label alone. */
export function topSetIndex(sets: LoggedSet[]): number {
  const labelled = sets.findIndex(isTopSet)
  if (labelled !== -1) return labelled
  const performed = sets
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => isCompletedSet(s) && (s.weight ?? 0) > 0 && (s.reps ?? 0) > 0)
  if (performed.length < 2) return -1
  const [first, ...rest] = performed
  const heaviestLater = Math.max(...rest.map(({ s }) => s.weight as number))
  const fewestLaterReps = Math.min(...rest.map(({ s }) => s.reps as number))
  const isTop = (first.s.weight as number) >= heaviestLater * INFERRED_TOP_RATIO && (first.s.reps as number) < fewestLaterReps
  return isTop ? first.i : -1
}

export interface TopTarget {
  weight: number
  reps: number | null
}

/** The top set and the work sets of one session. */
export function splitTopSet(sets: LoggedSet[]): { top: LoggedSet | null; work: LoggedSet[] } {
  const i = topSetIndex(sets)
  if (i === -1) return { top: null, work: sets }
  return { top: sets[i], work: sets.filter((_, j) => j !== i) }
}

/** What the next top set should be: the last one performed, carried forward as it was.
 *  It is there to hold strength, not to progress. */
export function topTargetOf(sets: LoggedSet[]): TopTarget | null {
  const { top } = splitTopSet(sets)
  if (!top || !isCompletedSet(top) || top.weight == null || top.weight <= 0) return null
  return { weight: top.weight, reps: top.reps }
}
