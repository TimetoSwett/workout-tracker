// Read-only preview of upcoming Meso days and their exercises, planned sets,
// and targets (Baseline target with Coach adjustment layered on, matching LogView).
// Never mutates workouts, mesocycles, or stored targets.
import type { Mesocycle, Workout } from './types'
import { deloadWeekOf, generateWorkoutExercises, mesoPosition, type MesoPosition } from './mesoEngine'
import {
  activeCoachAdjustment,
  applyCoachAdjustments,
  guessNextTargets,
  mergeGuesses,
  type CoachAdjustment,
} from './predictions'
import { plannedSessions } from './schedule'
import type { Units } from './units'

export interface UpcomingMesoDay {
  slot: number
  weekIndex: number
  dayIndex: number
  label: string
  exerciseCount: number
  isNext: boolean
  isDeload: boolean
  /** Local YYYY-MM-DD when the Mesocycle has a valid schedule. */
  date?: string
  position: MesoPosition
}

export interface UpcomingMesoWeek {
  weekIndex: number
  isDeload: boolean
  days: UpcomingMesoDay[]
}

export interface PreviewExercise {
  id: string
  name: string
  muscleGroupId?: number
  sets: number
  repRange?: [number, number]
  topSet: { weight: number | null; reps: number | null } | null
  workSets: number
  target: { weight: number | null; reps: number | null } | null
  baselineTarget: { weight: number | null; reps: number | null } | null
  coachAdjustment: CoachAdjustment | null
}

export interface UpcomingDayPreview {
  day: UpcomingMesoDay
  exercises: PreviewExercise[]
}

/** Remaining Meso days of an active, non-imported Mesocycle, grouped by week.
 *  Runs in slot order from the Next meso day through the end of the Mesocycle,
 *  attaching scheduled calendar dates when available. */
export function upcomingMesoWeeks(
  meso: Mesocycle,
  workouts: Workout[],
  today?: string,
): UpcomingMesoWeek[] {
  if (meso.deleted || meso.imported || meso.status !== 'active') return []
  const daysPerWeek = meso.days.length
  if (daysPerWeek < 1 || !Number.isFinite(meso.weeksPlanned) || meso.weeksPlanned < 1) return []

  const totalSlots = Math.floor(meso.weeksPlanned) * daysPerWeek
  const loggedCount = workouts.filter((w) => w.mesoId === meso.id && !w.deleted).length
  if (loggedCount >= totalSlots) return []

  const nextPos = mesoPosition(meso, workouts)
  const startSlot = nextPos.weekIndex * daysPerWeek + nextPos.dayIndex
  const deloadWeek = deloadWeekOf(meso)

  const dateBySlot = new Map<number, string>()
  if (today) {
    for (const p of plannedSessions(meso, workouts, { today })) dateBySlot.set(p.slot, p.date)
  }

  const byWeek = new Map<number, UpcomingMesoWeek>()
  for (let slot = startSlot; slot < totalSlots; slot++) {
    const weekIndex = Math.floor(slot / daysPerWeek)
    const dayIndex = slot % daysPerWeek
    const isDeload = weekIndex === deloadWeek
    const day = meso.days[dayIndex]
    const position: MesoPosition = {
      weekIndex,
      dayIndex,
      isDeload,
      isFirstWeek: weekIndex === 0,
    }
    const item: UpcomingMesoDay = {
      slot,
      weekIndex,
      dayIndex,
      label: day?.label ?? `Day ${dayIndex + 1}`,
      exerciseCount: day?.exercises.length ?? 0,
      isNext: slot === startSlot,
      isDeload,
      date: dateBySlot.get(slot),
      position,
    }
    let week = byWeek.get(weekIndex)
    if (!week) {
      week = { weekIndex, isDeload, days: [] }
      byWeek.set(weekIndex, week)
    }
    week.days.push(item)
  }
  return [...byWeek.values()]
}

/** Read-only preview of one upcoming Meso day using `generateWorkoutExercises`.
 *  Non-deload days (and Deload days once the Mesocycle has reached its Deload week)
 *  layer Baseline targets + Coach adjustments just like `LogView.startMesoWorkout`.
 *  A future Deload week previewed ahead of time uses `generateWorkoutExercises`
 *  directly so Deload reductions (and no top sets) are shown instead of normal-week targets. */
export function previewUpcomingDay(input: {
  meso: Mesocycle
  day: UpcomingMesoDay
  workouts: Workout[]
  unit: Units
  storedBaselines: Record<string, { weight: number | null; reps: number | null }>
  coachAdjustments: Record<string, CoachAdjustment>
}): UpcomingDayPreview {
  const { meso, day, workouts, unit, storedBaselines, coachAdjustments } = input
  const currentPos = mesoPosition(meso, workouts)
  const useLayeredGuesses = !day.isDeload || currentPos.isDeload

  const live = guessNextTargets({ workouts, finished: null, meso, unit })
  const baseline = mergeGuesses(live, storedBaselines)
  const effective = useLayeredGuesses ? applyCoachAdjustments(baseline, coachAdjustments) : undefined

  const generated = generateWorkoutExercises(meso, day.position, workouts, effective)
  const templateDay = meso.days[day.dayIndex]

  const exercises: PreviewExercise[] = generated.map((ex, i) => {
    const tex = templateDay?.exercises[i]
    const top = ex.sets.find((s) => s.kind === 'top') ?? null
    const work = ex.sets.filter((s) => s.kind !== 'top')
    const firstWork = work[0] ?? null
    const target =
      firstWork && (firstWork.weightTarget != null || firstWork.repsTarget != null)
        ? { weight: firstWork.weightTarget ?? null, reps: firstWork.repsTarget ?? null }
        : null
    const topSet =
      top && (top.weightTarget != null || top.repsTarget != null)
        ? { weight: top.weightTarget ?? null, reps: top.repsTarget ?? null }
        : null
    const key = ex.name.trim().toLowerCase()
    const baseEntry = baseline[key] ?? null
    const coachAdj = useLayeredGuesses ? activeCoachAdjustment(ex, baseEntry, coachAdjustments[key]) : null
    const baselineTarget =
      baseEntry && (baseEntry.weight != null || baseEntry.reps != null)
        ? { weight: baseEntry.weight, reps: baseEntry.reps }
        : null

    return {
      id: tex?.id ?? ex.id,
      name: ex.name,
      muscleGroupId: ex.muscleGroupId,
      sets: ex.sets.length,
      repRange: tex?.repTarget,
      topSet,
      workSets: work.length,
      target,
      baselineTarget,
      coachAdjustment: coachAdj,
    }
  })

  return { day, exercises }
}
