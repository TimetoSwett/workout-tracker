import type { CoachAdjustment, CoachGuess, TargetGuess } from './predictions'

const KEY = 'wt.targets.v1'
const COACH_KEY = 'wt.coach-targets.v1'

function norm(name: string): string {
  return name.trim().toLowerCase()
}

/** Baseline targets saved when a workout is finished. Keyed by the normalized exercise name. */
export function loadGuesses(): Record<string, { weight: number | null; reps: number | null }> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, { weight: number | null; reps: number | null }>
  } catch {
    return {}
  }
}

export function saveGuesses(guesses: TargetGuess[]) {
  const next = loadGuesses()
  for (const g of guesses) {
    if (g.weight == null && g.reps == null) continue
    next[norm(g.name)] = { weight: g.weight, reps: g.reps }
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // The next session can still be guessed from history if this write fails.
  }
}

function isValidAdjustment(v: unknown): v is CoachAdjustment {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const rec = v as { weight?: unknown; reps?: unknown; note?: unknown }
  if (typeof rec.note !== 'string' || !rec.note.trim()) return false
  const okNum = (x: unknown) => x == null || (typeof x === 'number' && Number.isFinite(x))
  if (!okNum(rec.weight) || !okNum(rec.reps)) return false
  return rec.weight != null || rec.reps != null
}

/** Device-local Coach adjustments, stored separately from Baseline targets. */
export function loadCoachAdjustments(): Record<string, CoachAdjustment> {
  try {
    const raw = localStorage.getItem(COACH_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, CoachAdjustment> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidAdjustment(v)) out[k] = { weight: v.weight ?? null, reps: v.reps ?? null, note: v.note.trim() }
    }
    return out
  } catch {
    return {}
  }
}

function writeCoachAdjustments(next: Record<string, CoachAdjustment>) {
  try {
    localStorage.setItem(COACH_KEY, JSON.stringify(next))
  } catch {
    // Baseline targets remain intact even if Coach adjustments cannot be stored.
  }
}

/** Saves Coach adjustments on top of the Baseline layer without touching `wt.targets.v1`. */
export function saveCoachAdjustments(adjustments: CoachGuess[]) {
  const next = loadCoachAdjustments()
  let changed = false
  for (const g of adjustments) {
    const note = g.note.trim()
    if (!note || (g.weight == null && g.reps == null)) continue
    next[norm(g.name)] = { weight: g.weight, reps: g.reps, note }
    changed = true
  }
  if (changed) writeCoachAdjustments(next)
}

/** Clears stale or undone Coach adjustments for the given exercise names. */
export function clearCoachAdjustments(names: string[]) {
  if (names.length === 0) return
  const next = loadCoachAdjustments()
  let changed = false
  for (const name of names) {
    const key = norm(name)
    if (key in next) {
      delete next[key]
      changed = true
    }
  }
  if (changed) writeCoachAdjustments(next)
}

export function clearCoachAdjustment(name: string) {
  clearCoachAdjustments([name])
}
