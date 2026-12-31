import type { Mesocycle } from './types'

/** Puts `name` into the plan slot `slotId` for the rest of the mesocycle.
 *
 *  A different exercise is a different slot (glossary: equipment swaps get a new id),
 *  so the slot gets `newSlotId` and the old exercise's history stays with the old id
 *  and does not feed the new exercise's targets. Sets and rep range carry over. The
 *  muscle group carries over too: a swap is almost always for the same muscle, and it
 *  can be corrected in the mesocycle editor when it is not.
 *
 *  Returns null when nothing should change: the slot is not in this plan, or it
 *  already holds that exercise. */
export function swapInPlan(meso: Mesocycle, slotId: string, name: string, newSlotId: string, now: number): Mesocycle | null {
  const trimmed = name.trim()
  if (!trimmed) return null
  let found = false
  const days = meso.days.map((day) => {
    if (!day.exercises.some((ex) => ex.id === slotId)) return day
    return {
      ...day,
      exercises: day.exercises.map((ex) => {
        if (ex.id !== slotId) return ex
        if (ex.name.trim().toLowerCase() === trimmed.toLowerCase()) return ex
        found = true
        return { ...ex, id: newSlotId, name: trimmed }
      }),
    }
  })
  if (!found) return null
  return { ...meso, days, updatedAt: now }
}
