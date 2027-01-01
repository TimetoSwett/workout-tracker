import type { Mesocycle, MesoTemplateExercise } from './types'

/**
 * Meso goal (GLOSSARY): each Mesocycle is either a hypertrophy or a strength block.
 * A missing `goalType` is hypertrophy, which is what every plan before this field was.
 */
export type MesoGoalType = 'hypertrophy' | 'strength'

export const MESO_GOAL_LABELS: Record<MesoGoalType, string> = {
  hypertrophy: 'Hypertrophy',
  strength: 'Strength',
}

export function mesoGoalType(meso: Pick<Mesocycle, 'goalType'> | null | undefined): MesoGoalType {
  return meso?.goalType === 'strength' ? 'strength' : 'hypertrophy'
}

export function isStrengthMeso(meso: Pick<Mesocycle, 'goalType'> | null | undefined): boolean {
  return mesoGoalType(meso) === 'strength'
}

/** A main lift is the first exercise of its Meso day: the heavy compound the day is built
 *  around. Strength blocks cap its Set count at planned + 1 instead of planned + 2. */
export function isMainLift(meso: Pick<Mesocycle, 'days'>, tex: Pick<MesoTemplateExercise, 'id'>): boolean {
  return meso.days.some((d) => d.exercises[0]?.id === tex.id)
}

/** Reads a goal type from untrusted JSON (coach drafts, old records). */
export function parseMesoGoalType(v: unknown): MesoGoalType | undefined {
  return v === 'strength' || v === 'hypertrophy' ? v : undefined
}
