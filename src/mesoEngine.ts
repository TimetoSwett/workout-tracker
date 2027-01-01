import type { LoggedExercise, LoggedSet, Mesocycle, MesoTemplateExercise, Workout } from './types'
import { MUSCLE_GROUPS } from './types'
import { dateOf } from './dates'
import { isScoringWorkout } from './records'
import { splitTopSet, topTargetOf, type TopTarget } from './topSet'
import { lastPrescribedSets, slotSetCount } from './setCount'
import { isStrengthMeso } from './mesoGoal'

export function muscleGroupName(id: number, overrides: Record<number, string> | undefined): string {
  return overrides?.[id] ?? MUSCLE_GROUPS.find((g) => g.id === id)?.name ?? `Muscle ${id}`
}

export interface MesoPosition {
  weekIndex: number
  dayIndex: number
  isDeload: boolean
  isFirstWeek: boolean
}

/** Keeps a deload week inside a block of `weeksPlanned` weeks. */
export function clampDeloadWeek(week: number, weeksPlanned: number): number {
  return Math.min(Math.max(0, week), Math.max(1, weeksPlanned) - 1)
}

/** The 0-based week the deload falls on. A missing value means the conventional last
 *  week; a value outside the block is clamped into it. */
export function deloadWeekOf(meso: Pick<Mesocycle, 'deloadWeek' | 'weeksPlanned'>): number {
  return clampDeloadWeek(meso.deloadWeek ?? meso.weeksPlanned - 1, meso.weeksPlanned)
}

/** Where the next workout falls in the meso's repeating template, based on how many
 *  workouts have already been logged against it. No calendar constraint — just the
 *  next slot in sequence, whenever the user next trains. */
export function mesoPosition(meso: Mesocycle, workouts: Workout[]): MesoPosition {
  const count = workouts.filter((w) => w.mesoId === meso.id && !w.deleted).length
  const daysPerWeek = Math.max(1, meso.days.length)
  const weekIndex = Math.min(Math.floor(count / daysPerWeek), Math.max(0, meso.weeksPlanned - 1))
  const dayIndex = count % daysPerWeek
  return { weekIndex, dayIndex, isDeload: weekIndex === deloadWeekOf(meso), isFirstWeek: weekIndex === 0 }
}

/** Records an untrained slot through the normal workout storage and sync path. */
export function buildSkippedWorkout(
  meso: Mesocycle,
  position: MesoPosition,
  now: number,
  id: string,
  reason?: string,
): Workout {
  return {
    id,
    date: dateOf({ startedAt: now })!,
    name: meso.days[position.dayIndex]?.label ?? meso.name,
    status: 'skipped',
    ...(reason ? { skipReason: reason } : {}),
    exercises: [],
    mesoId: meso.id,
    mesoWeek: position.weekIndex,
    mesoDayPosition: position.dayIndex,
    startedAt: now,
    endedAt: now,
    updatedAt: now,
  }
}

const WEIGHT_INCREMENT = 5
const DELOAD_FACTOR = 0.6
const PLATE_STEP = 2.5

function roundToPlate(w: number): number {
  return Math.round(w / PLATE_STEP) * PLATE_STEP
}

/** The last time this plan slot was done with its own exercise. A session where the
 *  slot was swapped for something else (lunges in the leg extension slot, abs in the
 *  incline curl slot) says nothing about this exercise, so it is passed over. */
function lastPerformance(tex: { id: string; name: string }, workouts: Workout[]): LoggedExercise | null {
  const name = tex.name.trim().toLowerCase()
  for (let i = workouts.length - 1; i >= 0; i--) {
    for (const ex of workouts[i].exercises) {
      if (ex.templateExerciseId === tex.id && ex.name.trim().toLowerCase() === name && !ex.skipReason) return ex
    }
  }
  return null
}

function nextTarget(
  tex: MesoTemplateExercise,
  sortedWorkouts: Workout[],
  isDeload: boolean,
  prescribedLast: number,
): { weight: number | null; reps: number | null } {
  const { repTarget } = tex
  const targetReps = repTarget?.[1] ?? repTarget?.[0] ?? null
  const last = lastPerformance(tex, sortedWorkouts)
  if (!last) return { weight: null, reps: targetReps }
  // The work sets set the next work weight. A heavy top set would otherwise become every
  // set's target, and its low reps would block every increase.
  const { work } = splitTopSet(last.sets)
  const lastWeights = work.map((s) => s.weight).filter((w): w is number => w != null)
  const lastWeight = lastWeights.length ? Math.max(...lastWeights) : null
  if (lastWeight == null) return { weight: null, reps: targetReps }
  if (isDeload) return { weight: roundToPlate(lastWeight * DELOAD_FACTOR), reps: repTarget?.[0] ?? targetReps }
  // Finishing a workout drops unlogged sets, so also require the set count prescribed that
  // session (check-ins may have moved it off the plan): one logged set that hit its reps is
  // not a completed prescription.
  const hitAll =
    targetReps != null &&
    last.sets.length >= prescribedLast &&
    work.every((s) => s.status !== 'skipped' && (s.reps ?? 0) >= targetReps)
  return { weight: hitAll ? lastWeight + WEIGHT_INCREMENT : lastWeight, reps: targetReps }
}

/** Builds the pre-filled exercise list for the next workout in a mesocycle.
 *  A stored or computed guess supplies the suggested weight and reps, including in
 *  week 1. Without one, week 1 is blank and later weeks use the last time this
 *  plan slot was done. */
export function generateWorkoutExercises(
  meso: Mesocycle,
  position: MesoPosition,
  allWorkouts: Workout[],
  guesses?: Record<string, { weight: number | null; reps: number | null; top?: TopTarget | null }>,
): LoggedExercise[] {
  const day = meso.days[position.dayIndex]
  if (!day) return []
  const relevant = allWorkouts.filter((w) => w.mesoId === meso.id && isScoringWorkout(w)).sort((a, b) => a.startedAt - b.startedAt)
  return day.exercises.map((tex) => {
    // Check-ins move the set count week to week; a deload keeps the plan's count.
    const setCount = position.isDeload ? Math.max(1, tex.sets) : slotSetCount(meso, tex, relevant).next
    const fromPlan = position.isFirstWeek
      ? { weight: null as number | null, reps: null as number | null }
      : nextTarget(tex, relevant, position.isDeload, lastPrescribedSets(meso, tex, relevant))
    const guess = guesses?.[tex.name.trim().toLowerCase()]
    const weight = guess?.weight ?? fromPlan.weight
    const reps = guess?.reps ?? fromPlan.reps
    const sets: LoggedSet[] = Array.from({ length: setCount }, () =>
      weight == null && reps == null
        ? { weight: null, reps: null, done: false }
        : { weight: null, reps: null, done: false, weightTarget: weight, repsTarget: reps },
    )
    // The last session opened with a top set, so this one does too, at the same load.
    // A deload has no heavy opener, and neither does a strength block: its work sets are heavy.
    if (!position.isDeload && !isStrengthMeso(meso) && setCount >= 2) {
      const last = lastPerformance(tex, relevant)
      const top = guess && guess.top !== undefined ? guess.top : last ? topTargetOf(last.sets) : null
      if (top) sets[0] = { weight: null, reps: null, done: false, kind: 'top', weightTarget: top.weight, repsTarget: top.reps }
    }
    const exercise: LoggedExercise = {
      id: crypto.randomUUID(),
      name: tex.name,
      sets,
      templateExerciseId: tex.id,
    }
    if (tex.muscleGroupId != null) exercise.muscleGroupId = tex.muscleGroupId
    return exercise
  })
}
