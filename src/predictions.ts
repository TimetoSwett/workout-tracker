import type { LoggedExercise, Mesocycle, MesoTemplateExercise, Workout } from './types'
import { deloadWeekOf, mesoPosition } from './mesoEngine'
import { isCompletedSet, isScoringWorkout } from './records'
import { splitTopSet, topSetIndex, type TopTarget } from './topSet'
import { lastPrescribedSets } from './setCount'

export interface TargetGuess {
  name: string
  weight: number | null
  reps: number | null
  /** The heavy opener to suggest before the work sets, when the last session had one. */
  top?: TopTarget | null
}

/** A Coach adjustment parsed from the AI coach reply. Always carries a one-line Coach note. */
export interface CoachGuess {
  name: string
  weight: number | null
  reps: number | null
  note: string
}

/** Device-local Coach adjustment stored separately from the Baseline target. */
export interface CoachAdjustment {
  weight: number | null
  reps: number | null
  note: string
}

export const MAX_COACH_NOTE_LENGTH = 120

/** A guess as the plan engine reads it. `top` is always worked out live from history. */
export type GuessForPlan = { weight: number | null; reps: number | null; top?: TopTarget | null }

const PLATE = 2.5
const DELOAD = 0.6

function norm(name: string): string {
  return name.trim().toLowerCase()
}

function roundPlate(weight: number): number {
  return Math.round(weight / PLATE) * PLATE
}

function increment(unit: 'lbs' | 'kg'): number {
  return unit === 'kg' ? 2.5 : 5
}

interface Performed {
  /** Heaviest work set. A top set is left out: it would make it every set's target. */
  weight: number
  /** Reps of each work set. */
  reps: number[]
  /** Completed sets including the top set, to compare with the planned set count. */
  setCount: number
  top: TopTarget | null
}

function performed(ex: Workout['exercises'][number]): Performed | null {
  if (ex.skipReason) return null
  const loaded = (s: Workout['exercises'][number]['sets'][number]) => isCompletedSet(s) && s.weight != null && s.weight > 0
  const { top, work } = splitTopSet(ex.sets)
  const sets = work.filter(loaded)
  if (sets.length === 0) return null
  const topDone = top && loaded(top) ? { weight: top.weight as number, reps: top.reps } : null
  return {
    weight: Math.max(...sets.map((s) => s.weight as number)),
    reps: sets.map((s) => s.reps ?? 0),
    setCount: sets.length + (topDone ? 1 : 0),
    top: topDone,
  }
}

/** Newest completed session of this exact exercise name. */
function lastPerformed(workouts: Workout[], name: string): Performed | null {
  const key = norm(name)
  const ordered = workouts.filter(isScoringWorkout).sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt)
  for (const w of ordered) {
    for (const ex of w.exercises) {
      if (norm(ex.name) !== key) continue
      const done = performed(ex)
      if (done) return done
    }
  }
  return null
}

function repGoal(ex: MesoTemplateExercise, last: Performed | null): number | null {
  if (ex.repTarget) return ex.repTarget[1]
  if (!last || last.reps.length === 0) return null
  return Math.max(...last.reps)
}

function earnedIncrease(last: Performed, plannedSets: number, goal: number): boolean {
  return last.setCount >= Math.max(1, plannedSets) && last.reps.every((r) => r >= goal)
}

/** The set count to judge the last session against: what check-ins prescribed for that slot,
 *  or the plan's count for exercises outside the plan. */
function plannedSetsFor(meso: Mesocycle | null, ex: MesoTemplateExercise, workouts: Workout[]): number {
  if (!meso || !meso.days.some((d) => d.exercises.some((t) => t.id === ex.id))) return ex.sets
  return lastPrescribedSets(meso, ex, workouts)
}

/** True when the next time this exercise appears on the plan is a deload week. */
export function nextAppearanceIsDeload(meso: Mesocycle, workouts: Workout[], name: string): boolean {
  const days = meso.days.length
  if (days === 0) return false
  const start = mesoPosition(meso, workouts)
  const key = norm(name)
  for (let step = 0; step < days * meso.weeksPlanned; step++) {
    const index = start.weekIndex * days + start.dayIndex + step
    const week = Math.floor(index / days)
    if (week >= meso.weeksPlanned) break
    const day = meso.days[index % days]
    if (day?.exercises.some((ex) => norm(ex.name) === key)) return week === deloadWeekOf(meso)
  }
  return false
}

/** Every plan exercise, plus any extra lift in the workout that just finished. */
export function exercisesToGuess(meso: Mesocycle | null, finished: Workout | null): MesoTemplateExercise[] {
  const out: MesoTemplateExercise[] = []
  const seen = new Set<string>()
  if (meso) {
    for (const day of meso.days) {
      for (const ex of day.exercises) {
        const key = norm(ex.name)
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push(ex)
      }
    }
  }
  for (const ex of finished?.exercises ?? []) {
    const key = norm(ex.name)
    if (!key || seen.has(key) || ex.skipReason) continue
    seen.add(key)
    out.push({
      id: ex.id,
      name: ex.name.trim(),
      muscleGroupId: ex.muscleGroupId,
      sets: Math.max(1, ex.sets.length),
    })
  }
  return out
}

function muscleId(name: string, plan: MesoTemplateExercise[], finished: Workout | null): number | undefined {
  return (
    plan.find((ex) => norm(ex.name) === norm(name))?.muscleGroupId ??
    finished?.exercises.find((ex) => norm(ex.name) === norm(name))?.muscleGroupId
  )
}

/** 'miss' when this muscle was trained and a lift of it did not clear its rep goal. */
function muscleMissed(finished: Workout, muscle: number, plan: MesoTemplateExercise[]): boolean {
  for (const ex of finished.exercises) {
    if (muscleId(ex.name, plan, finished) !== muscle) continue
    const done = performed(ex)
    if (!done) continue
    const planned = plan.find((p) => norm(p.name) === norm(ex.name))
    const goal = planned?.repTarget?.[1]
    if (goal != null && done.reps.some((r) => r < goal)) return true
  }
  return false
}

export function guessNextTargets(input: {
  workouts: Workout[]
  finished: Workout | null
  meso: Mesocycle | null
  unit: 'lbs' | 'kg'
}): TargetGuess[] {
  const list = input.finished && !input.workouts.some((w) => w.id === input.finished!.id)
    ? [...input.workouts, input.finished]
    : input.workouts
  const plan = exercisesToGuess(input.meso, input.finished)
  const guesses: TargetGuess[] = []
  for (const ex of plan) {
    const last = lastPerformed(list, ex.name)
    const goal = repGoal(ex, last)
    if (!last) {
      if (goal != null) guesses.push({ name: ex.name.trim(), weight: null, reps: goal })
      continue
    }
    const muscle = muscleId(ex.name, plan, input.finished)
    const blocked = input.finished != null && muscle != null && muscleMissed(input.finished, muscle, plan)
    const deload = input.meso != null && nextAppearanceIsDeload(input.meso, list, ex.name)
    let weight = last.weight
    if (deload) weight = roundPlate(last.weight * DELOAD)
    else if (!blocked && goal != null && earnedIncrease(last, plannedSetsFor(input.meso, ex, list), goal)) weight = roundPlate(last.weight + increment(input.unit))
    guesses.push({ name: ex.name.trim(), weight, reps: goal, top: deload ? null : last.top })
  }
  return guesses
}

export function guessesToMap(guesses: TargetGuess[]): Record<string, TargetGuess> {
  const map: Record<string, TargetGuess> = {}
  for (const g of guesses) map[norm(g.name)] = g
  return map
}

/** Stored baseline targets win over a live guess only when present; live fills any gap.
 *  The top set always comes from the live guess: stored baselines predate it, and the
 *  coach only sets work weights. */
export function mergeGuesses(live: TargetGuess[], stored: Record<string, { weight: number | null; reps: number | null }>): Record<string, GuessForPlan> {
  const map: Record<string, GuessForPlan> = {}
  for (const g of live) map[norm(g.name)] = { weight: g.weight, reps: g.reps, top: g.top ?? null }
  for (const [key, value] of Object.entries(stored)) map[key] = { weight: value.weight, reps: value.reps, top: map[key]?.top ?? null }
  return map
}

/** True when `adj` actually changes weight or reps compared to `baseline`. */
export function isEffectiveAdjustment(
  adj: Pick<CoachAdjustment, 'weight' | 'reps'>,
  baseline: { weight: number | null; reps: number | null } | null | undefined,
): boolean {
  const weight = adj.weight ?? baseline?.weight ?? null
  const reps = adj.reps ?? baseline?.reps ?? null
  if (weight == null && reps == null) return false
  if (!baseline) return true
  return weight !== baseline.weight || reps !== baseline.reps
}

/** Keeps only Coach adjustments that actually change the Baseline target. */
export function filterChangedAdjustments(
  adjustments: CoachGuess[],
  baselines: Record<string, { weight: number | null; reps: number | null }>,
): CoachGuess[] {
  return adjustments.filter((adj) => isEffectiveAdjustment(adj, baselines[norm(adj.name)]))
}

/** Layers Coach adjustments on top of Baseline targets without mutating the baseline layer.
 *  Top sets always stay from the baseline; no-op adjustments are ignored. */
export function applyCoachAdjustments(
  baselines: Record<string, GuessForPlan>,
  adjustments: Record<string, CoachAdjustment>,
): Record<string, GuessForPlan> {
  const map: Record<string, GuessForPlan> = { ...baselines }
  for (const [key, adj] of Object.entries(adjustments)) {
    const base = map[key]
    if (!isEffectiveAdjustment(adj, base)) continue
    map[key] = {
      weight: adj.weight ?? base?.weight ?? null,
      reps: adj.reps ?? base?.reps ?? null,
      top: base?.top ?? null,
    }
  }
  return map
}

/** The Coach adjustment currently reflected on `ex`'s work-set targets, or null if none applies.
 *  Skipped exercises and exercises with no matching work-set target (e.g. Quick workouts) never show a dot. */
export function activeCoachAdjustment(
  ex: Pick<LoggedExercise, 'skipReason' | 'sets'>,
  baseline: { weight: number | null; reps: number | null } | null | undefined,
  adj: CoachAdjustment | null | undefined,
): CoachAdjustment | null {
  if (!adj || ex.skipReason) return null
  if (!isEffectiveAdjustment(adj, baseline)) return null
  const expectedWeight = adj.weight ?? baseline?.weight ?? null
  const expectedReps = adj.reps ?? baseline?.reps ?? null
  const hasAdjustedWorkSet = ex.sets.some(
    (s) =>
      s.kind !== 'top' &&
      (s.weightTarget != null || s.repsTarget != null) &&
      (s.weightTarget ?? null) === expectedWeight &&
      (s.repsTarget ?? null) === expectedReps,
  )
  return hasAdjustedWorkSet ? adj : null
}

/** Reverts an exercise's untouched work sets back to its Baseline target after Undo.
 *  Top sets and sets already typed or completed are left untouched. */
export function revertExerciseToBaseline(
  ex: LoggedExercise,
  baseline: { weight: number | null; reps: number | null } | null | undefined,
): LoggedExercise {
  const hasBaseline = baseline != null && (baseline.weight != null || baseline.reps != null)
  return {
    ...ex,
    sets: ex.sets.map((s) => {
      if (s.kind === 'top' || s.done || s.weight != null || s.reps != null) return s
      if (hasBaseline) return { ...s, weightTarget: baseline.weight, repsTarget: baseline.reps }
      const { weightTarget: _w, repsTarget: _r, ...rest } = s
      return rest
    }),
  }
}

function cleanCoachNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return null
  if (text.length <= MAX_COACH_NOTE_LENGTH) return text
  return `${text.slice(0, MAX_COACH_NOTE_LENGTH - 1).trimEnd()}…`
}

function lastWeightOf(workouts: Workout[], name: string): number | null {
  return lastPerformed(workouts, name)?.weight ?? null
}

/** Keeps a coach reply only when it names a real plan exercise, stays close to
 *  the weight already logged for that same exercise, and carries a non-empty one-line
 *  Coach note (trimmed and capped at 120 characters). No history means no invented weight. */
export function acceptCoachGuesses(reply: string, plan: { name: string }[], workouts: Workout[]): CoachGuess[] {
  const fenced = reply.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const raw = fenced ? fenced[1] : reply
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const guesses: CoachGuess[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const rec = item as { name?: unknown; weight?: unknown; reps?: unknown; note?: unknown }
    if (typeof rec.name !== 'string') continue
    const note = cleanCoachNote(rec.note)
    if (!note) continue
    const planned = plan.find((ex) => norm(ex.name) === norm(rec.name as string))
    if (!planned) continue
    const known = lastWeightOf(workouts, planned.name)
    if (known == null) continue
    let weight: number | null = null
    if (typeof rec.weight === 'number' && Number.isFinite(rec.weight) && rec.weight > 0 && known != null) {
      if (rec.weight >= known * 0.5 && rec.weight <= known * 1.5) weight = roundPlate(rec.weight)
    }
    let reps: number | null = null
    if (typeof rec.reps === 'number' && Number.isInteger(rec.reps) && rec.reps >= 1 && rec.reps <= 50) reps = rec.reps
    if (weight == null && reps == null) continue
    guesses.push({ name: planned.name, weight, reps, note })
  }
  return guesses
}

/** Compact text for the silent finish call. History is the last few sessions only. */
export function coachGuessBrief(
  workouts: Workout[],
  finished: Workout,
  plan: MesoTemplateExercise[],
  unit: string,
  baselines?: TargetGuess[],
): string {
  const lines: string[] = [`Unit: ${unit}`, '', 'FINISHED']
  for (const ex of finished.exercises) {
    if (ex.skipReason) continue
    const top = topSetIndex(ex.sets)
    const sets = ex.sets
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => isCompletedSet(s))
      .map(({ s, i }) => `${s.weight ?? '?'}x${s.reps ?? '?'}${i === top ? ' (top set)' : ''}`)
      .join(', ')
    if (sets) lines.push(`${ex.name}: ${sets}`)
  }
  lines.push('', 'HISTORY')
  const baselineByKey = new Map((baselines ?? []).map((b) => [norm(b.name), b]))
  const scoring = workouts.filter((w) => isScoringWorkout(w) && w.id !== finished.id)
  for (const ex of plan) {
    const key = norm(ex.name)
    const sessions: string[] = []
    for (const w of [...scoring].sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt)) {
      const logged = w.exercises.find((e) => norm(e.name) === key)
      const done = logged ? performed(logged) : null
      if (!done) continue
      const top = done.top ? ` (top set ${done.top.weight}x${done.top.reps ?? '?'})` : ''
      sessions.push(`${w.date}: ${done.weight}x${done.reps.join('/')}${top}`)
      if (sessions.length === 3) break
    }
    const range = ex.repTarget ? `${ex.sets}x${ex.repTarget[0]}-${ex.repTarget[1]}` : `${ex.sets} sets`
    const b = baselineByKey.get(key)
    const baseText = b && (b.weight != null || b.reps != null) ? ` | baseline ${b.weight ?? '?'}x${b.reps ?? '?'}` : ''
    lines.push(`${ex.name} | ${range}${baseText}${sessions.length ? ` | ${sessions.join('; ')}` : ' | no history'}`)
  }
  return lines.join('\n')
}
