import type { ActiveWorkout, Workout } from './types'

export const DEFAULT_QUICK_WORKOUT_NAME = 'Quick workout'

/** Starts a one-off lifting session outside any Mesocycle. It carries no meso fields,
 *  so it never counts as a Meso day and never moves the Next meso day. */
export function startQuickWorkout(
  id: string,
  date: string,
  startedAt: number,
  name: string = DEFAULT_QUICK_WORKOUT_NAME,
): ActiveWorkout {
  return {
    id,
    date,
    startedAt,
    name: quickWorkoutTitle(name),
    exercises: [],
  }
}

/** True for a lifting session outside any Mesocycle (and not a non-lifting activity). */
export function isQuickWorkout(w: Pick<Workout, 'mesoId' | 'activity'> | Pick<ActiveWorkout, 'mesoId'>): boolean {
  return !w.mesoId && !('activity' in w && w.activity)
}

/** Normalizes a Quick workout's title on start or finish, falling back to "Quick workout". */
export function quickWorkoutTitle(name: string | undefined): string {
  const trimmed = name?.trim()
  return trimmed || DEFAULT_QUICK_WORKOUT_NAME
}
