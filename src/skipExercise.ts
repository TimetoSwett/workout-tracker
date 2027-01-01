import type { ActiveWorkout, LoggedExercise, Workout } from './types'
import { quickWorkoutTitle, isQuickWorkout } from './quickWorkout'
import { cleanMyoRepsForFinish } from './myoMatch'
import { isCompletedSet } from './records'

export function skipReasonText(choice: string, other: string): string {
  if (choice !== 'Other') return choice
  const note = other.trim()
  return note ? `Other: ${note}` : 'Other'
}

/** Mark every set unperformed and keep the reason on the exercise.
 *  Typed numbers stay, so undoing the skip puts the row back. */
export function skipExercise(ex: LoggedExercise, reason: string): LoggedExercise {
  return {
    ...ex,
    skipReason: reason,
    sets: ex.sets.map((s) => ({ ...s, done: false, status: 'skipped' })),
  }
}

export function unskipExercise(ex: LoggedExercise): LoggedExercise {
  const { skipReason: _reason, ...rest } = ex
  return {
    ...rest,
    sets: rest.sets.map((s) => {
      if (s.status !== 'skipped') return s
      const { status: _status, ...set } = s
      return { ...set, done: false }
    }),
  }
}

/** Planned exercises in a Meso day that have no completed sets and no skip reason yet.
 *  User-added exercises (no templateExerciseId) and Quick workouts never prompt. */
export function emptyPlannedExercises(active: Pick<ActiveWorkout, 'mesoId' | 'exercises'>): LoggedExercise[] {
  if (!active.mesoId) return []
  return active.exercises.filter(
    (ex) => Boolean(ex.templateExerciseId) && !ex.skipReason && !ex.sets.some(isCompletedSet),
  )
}

/** Marks every empty planned exercise in `active` as skipped with one shared reason. */
export function skipEmptyPlanned(active: ActiveWorkout, reason: string): ActiveWorkout {
  const emptyIds = new Set(emptyPlannedExercises(active).map((ex) => ex.id))
  if (emptyIds.size === 0) return active
  return {
    ...active,
    exercises: active.exercises.map((ex) => (emptyIds.has(ex.id) ? skipExercise(ex, reason) : ex)),
  }
}

function wholeDaySkipReason(exercises: LoggedExercise[], fallback?: string): string | undefined {
  if (fallback) return fallback
  const reasons = new Set(exercises.map((ex) => ex.skipReason).filter((r): r is string => Boolean(r)))
  return reasons.size === 1 ? [...reasons][0] : undefined
}

/** Builds the saved Workout when finishing `active`, or null when nothing was logged.
 *  If `skipEmptyReason` is given, empty planned exercises are marked skipped first.
 *  When every remaining exercise in a Meso day is skipped, the whole Meso day is
 *  recorded as skipped while keeping each skipped exercise. */
export function prepareWorkoutForFinish(
  active: ActiveWorkout,
  now: number,
  skipEmptyReason?: string,
): Workout | null {
  const withSkips = skipEmptyReason !== undefined ? skipEmptyPlanned(active, skipEmptyReason) : active
  const exercises = withSkips.exercises
    .map((ex) =>
      ex.skipReason
        ? ex
        : {
            ...ex,
            sets: ex.sets
              .filter((s) => (s.weight ?? 0) > 0 || (s.reps ?? 0) > 0)
              .map(cleanMyoRepsForFinish),
          },
    )
    .filter((ex) => ex.skipReason || ex.sets.length > 0)
  if (exercises.length === 0) return null

  const allSkipped = Boolean(withSkips.mesoId) && exercises.every((ex) => Boolean(ex.skipReason))
  const daySkipReason = allSkipped ? wholeDaySkipReason(exercises, skipEmptyReason) : undefined
  return {
    ...withSkips,
    ...(isQuickWorkout(withSkips) ? { name: quickWorkoutTitle(withSkips.name) } : null),
    exercises,
    ...(allSkipped ? { status: 'skipped' as const, ...(daySkipReason ? { skipReason: daySkipReason } : null) } : null),
    endedAt: now,
    updatedAt: now,
  }
}
