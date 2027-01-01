// Move a planned exercise to the next Meso day. Derived strictly from the last Meso
// workout's skipped exercises (`skipReason === 'Moved to next day'`), so nothing extra
// needs storing. Carries over once, never stacks, never carries onto a Deload day, and
// a Skip day in between consumes the carryover.
import type { ActiveWorkout, LoggedExercise, Mesocycle, Workout } from './types'
import { generateWorkoutExercises, type MesoPosition } from './mesoEngine'
import { nextAppearanceIsDeload, type GuessForPlan } from './predictions'
import { isCompletedSet } from './records'
import { skipExercise } from './skipExercise'

export const MOVED_TO_NEXT_DAY_REASON = 'Moved to next day'

/** Marks a planned exercise skipped with the move reason so it carries over to the next Meso day. */
export function moveExerciseToNextDay(ex: LoggedExercise): LoggedExercise {
  return skipExercise(ex, MOVED_TO_NEXT_DAY_REASON)
}

/** Label of the Meso day a carried-over exercise came from, or null for today's own exercises
 *  (and for user-added exercises or Quick workouts). */
export function movedFromDayLabel(
  active: Pick<ActiveWorkout, 'mesoId' | 'mesoDayPosition'>,
  ex: Pick<LoggedExercise, 'templateExerciseId'>,
  meso: Mesocycle | null,
): string | null {
  if (!active.mesoId || !meso || active.mesoId !== meso.id) return null
  if (!ex.templateExerciseId || active.mesoDayPosition == null) return null
  const todayDay = meso.days[active.mesoDayPosition]
  if (todayDay?.exercises.some((t) => t.id === ex.templateExerciseId)) return null
  const origin = meso.days.find((d) => d.exercises.some((t) => t.id === ex.templateExerciseId))
  return origin?.label ?? null
}

/** True when `ex` can show "Move to next day": a planned exercise belonging to today's Meso day
 *  with no completed sets and no skip reason yet. Never shown in Quick workouts or on an
 *  exercise that already carried over from a previous day. */
export function canMoveToNextDay(
  active: Pick<ActiveWorkout, 'mesoId' | 'mesoDayPosition'>,
  ex: Pick<LoggedExercise, 'templateExerciseId' | 'skipReason' | 'sets'>,
  meso: Mesocycle | null,
): boolean {
  if (!active.mesoId || !ex.templateExerciseId || ex.skipReason) return false
  if (ex.sets.some(isCompletedSet)) return false
  if (movedFromDayLabel(active, ex, meso) !== null) return false
  return true
}

/** Most recent non-deleted workout logged against `meso` (including Skip days), or null.
 *  Quick workouts have no `mesoId` and are ignored. */
export function lastMesoWorkout(meso: Mesocycle, workouts: Workout[]): Workout | null {
  const mesoWorkouts = workouts
    .filter((w) => w.mesoId === meso.id && !w.deleted)
    .sort((a, b) => b.startedAt - a.startedAt || b.updatedAt - a.updatedAt)
  return mesoWorkouts[0] ?? null
}

/** Planned exercises moved from the immediately preceding Meso day that should be appended
 *  to `nextPos`.
 *  - Never carries over onto a Deload day.
 *  - A Skip day in between is the last Meso workout and consumes the carryover.
 *  - Only exercises owned by the previous workout's own Meso day can carry over, so an
 *    exercise carries over at most once and never stacks up. */
export function carriedOverExercises(
  meso: Mesocycle,
  nextPos: MesoPosition,
  workouts: Workout[],
  guesses?: Record<string, GuessForPlan>,
): LoggedExercise[] {
  if (meso.deleted || meso.status !== 'active') return []
  if (nextPos.isDeload) return []
  const last = lastMesoWorkout(meso, workouts)
  if (!last || last.status === 'skipped') return []
  const originDayIdx = last.mesoDayPosition
  if (originDayIdx == null) return []
  const originDay = meso.days[originDayIdx]
  if (!originDay) return []

  const originSlotIds = new Set(originDay.exercises.map((t) => t.id))
  const nextDaySlotIds = new Set((meso.days[nextPos.dayIndex]?.exercises ?? []).map((t) => t.id))

  const movedIds: string[] = []
  const seen = new Set<string>()
  for (const ex of last.exercises) {
    if (ex.skipReason !== MOVED_TO_NEXT_DAY_REASON) continue
    const slotId = ex.templateExerciseId
    if (!slotId || seen.has(slotId)) continue
    if (!originSlotIds.has(slotId) || nextDaySlotIds.has(slotId)) continue
    seen.add(slotId)
    movedIds.push(slotId)
  }
  if (movedIds.length === 0) return []

  // Reuse generateWorkoutExercises on the origin day's index so each carried-over exercise
  // keeps its templateExerciseId, Target, Top set, and Set count (setCount.ts).
  // If an exercise's next *scheduled* appearance in `meso.days` is already a Deload week,
  // `guesses` holds its deload weight; omit that entry here because today is NOT a deload day.
  let filteredGuesses = guesses
  if (guesses) {
    const copy: Record<string, GuessForPlan> = { ...guesses }
    for (const tex of originDay.exercises) {
      if (!seen.has(tex.id)) continue
      if (nextAppearanceIsDeload(meso, workouts, tex.name)) delete copy[tex.name.trim().toLowerCase()]
    }
    filteredGuesses = copy
  }
  const generatedOrigin = generateWorkoutExercises(
    meso,
    { weekIndex: nextPos.weekIndex, dayIndex: originDayIdx, isDeload: false, isFirstWeek: nextPos.isFirstWeek },
    workouts,
    filteredGuesses,
  )
  const bySlot = new Map(generatedOrigin.map((ex) => [ex.templateExerciseId, ex]))
  const out: LoggedExercise[] = []
  for (const id of movedIds) {
    const ex = bySlot.get(id)
    if (ex) out.push(ex)
  }
  return out
}

/** Builds the exercise list for a new Meso day: today's planned exercises followed by any
 *  exercises carried over from the previous Meso day. */
export function buildMesoDayExercises(
  meso: Mesocycle,
  pos: MesoPosition,
  workouts: Workout[],
  guesses?: Record<string, GuessForPlan>,
): LoggedExercise[] {
  return [
    ...generateWorkoutExercises(meso, pos, workouts, guesses),
    ...carriedOverExercises(meso, pos, workouts, guesses),
  ]
}
