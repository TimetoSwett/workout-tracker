import type { AISettings, Mesocycle, Workout } from './types'
import { aiChat } from './ai'
import {
  acceptCoachGuesses,
  coachGuessBrief,
  exercisesToGuess,
  filterChangedAdjustments,
  guessNextTargets,
  guessesToMap,
  type TargetGuess,
} from './predictions'
import { saveCoachAdjustments } from './targetStore'

const SYSTEM = `You review a finished workout and optionally adjust the next Baseline target for any exercise that needs a change.
Reply with ONLY a JSON array. Each item is {"name": string, "weight": number, "reps": number, "note": string}.
Copy each name exactly from the plan lines. Weight is in the unit given.
"note" is a required one-line Coach note (max 120 characters) explaining why you changed this target.
Use that exercise's own history and what just happened for its muscle. Do not copy one lift's weight onto a different lift.
Weight and reps are for the work sets. A set marked "top set" is a heavy warm-up the app handles on its own; never base the work weight on it.
If an exercise has no history or needs no change from its Baseline target, omit it. One item per exercise you adjust. No prose.`

/** Reads the finished workout and stores Coach adjustments separately from Baseline targets.
 *  No chat message is produced. Only adjustments that carry a note and actually differ from
 *  the Baseline target are saved. */
export async function refineGuesses(
  ai: AISettings,
  workouts: Workout[],
  finished: Workout,
  meso: Mesocycle | null,
  unit: 'lbs' | 'kg',
  baselines?: TargetGuess[],
): Promise<void> {
  const plan = exercisesToGuess(meso, finished)
  if (plan.length === 0) return
  const baselineList = baselines ?? guessNextTargets({ workouts, finished, meso, unit })
  try {
    const reply = await aiChat(
      ai,
      SYSTEM,
      [{ role: 'user', content: coachGuessBrief(workouts, finished, plan, unit, baselineList) }],
      { timeoutMs: 25_000 },
    )
    const accepted = acceptCoachGuesses(reply, plan, workouts)
    const changed = filterChangedAdjustments(accepted, guessesToMap(baselineList))
    if (changed.length > 0) saveCoachAdjustments(changed)
  } catch {
    // Finish already stored the Baseline target. Silence is the point of this call.
  }
}
