// Meso review (GLOSSARY: Meso review, Mesocycle, Deload, Meso goal).
// Read-only over history: detects when a Mesocycle is done (Deload included),
// builds a factual plain-text review brief for that Mesocycle only, and tracks
// device-local card dismissal and early-deload records in localStorage.
import type { LoggedExercise, Mesocycle, Settings, Workout } from './types'
import { deloadWeekOf, muscleGroupName } from './mesoEngine'
import { mesoGoalType, type MesoGoalType } from './mesoGoal'
import {
  beatsRecord,
  estimate1RM,
  hardSetValue,
  isScoringSet,
  isScoringWorkout,
  type RecordSet,
} from './records'
import { splitTopSet } from './topSet'

const DISMISS_KEY = 'wt.meso-review-dismiss.v1'
const EARLY_DELOAD_KEY = 'wt.early-deload-log.v1'

export interface EarlyDeloadRecord {
  fromWeeksPlanned: number
  /** 0-based week index that became the Deload week. */
  deloadWeek: number
}

export interface LiftComparison {
  name: string
  week1: RecordSet | null
  lastNormal: RecordSet | null
}

export interface MuscleVolumeSummary {
  muscleGroupId: number
  muscle: string
  /** Hard sets per 0-based non-deload week index. */
  byWeek: Record<number, number>
  /** Average hard sets per normal week across the Mesocycle's normal weeks. */
  normalAvg: number
  deloadSets: number
}

export interface ExerciseCheckinTrend {
  name: string
  stillSore: number
  jointPain: number
  easy: number
  tooMuch: number
}

export interface SkippedDayEntry {
  week: number
  name: string
  reason?: string
}

export interface SkippedExerciseEntry {
  week: number
  name: string
  reason: string
}

export interface MesoReviewFacts {
  mesoName: string
  goalType: MesoGoalType
  goal?: string
  weeksPlanned: number
  deloadWeek: number
  /** 0-based index of the last normal (non-deload) week with performed sessions, or null. */
  lastNormalWeek: number | null
  lifts: LiftComparison[]
  muscleHardSets: MuscleVolumeSummary[]
  checkins: ExerciseCheckinTrend[]
  skippedDays: SkippedDayEntry[]
  skippedExercises: SkippedExerciseEntry[]
  earlyDeloadNote: string | null
}

/** True once every planned Meso day of `meso`, Deload included, has been logged or skipped.
 *  Quick workouts (no mesoId) and deleted workouts never count. */
export function isMesoDone(meso: Mesocycle | null | undefined, workouts: Workout[]): boolean {
  if (!meso || meso.deleted || meso.imported || meso.status !== 'active') return false
  const daysPerWeek = meso.days.length
  if (daysPerWeek < 1 || !Number.isFinite(meso.weeksPlanned) || meso.weeksPlanned < 1) return false
  const totalSlots = Math.floor(meso.weeksPlanned) * daysPerWeek
  const loggedSlots = workouts.filter((w) => w.mesoId === meso.id && !w.deleted).length
  return loggedSlots >= totalSlots
}

function bestWorkSet(ex: LoggedExercise): RecordSet | null {
  if (ex.skipReason) return null
  const { work } = splitTopSet(ex.sets)
  let best: RecordSet | undefined
  for (const s of work) {
    if (!isScoringSet(s)) continue
    const cand: RecordSet = {
      weight: s.weight!,
      reps: s.reps!,
      e1rm: estimate1RM(s.weight!, s.reps!),
    }
    if (beatsRecord(cand, best)) best = cand
  }
  return best ?? null
}

function resolveMuscleGroupId(meso: Mesocycle, ex: LoggedExercise): number | undefined {
  if (ex.muscleGroupId != null) return ex.muscleGroupId
  if (ex.templateExerciseId) {
    const bySlot = meso.days.flatMap((d) => d.exercises).find((t) => t.id === ex.templateExerciseId)
    if (bySlot?.muscleGroupId != null) return bySlot.muscleGroupId
  }
  const lower = ex.name.trim().toLowerCase()
  const byName = meso.days.flatMap((d) => d.exercises).find((t) => t.name.trim().toLowerCase() === lower)
  return byName?.muscleGroupId
}

/** Extracts structured review facts from `workouts` for `meso` only.
 *  Quick workouts, other Mesocycles, deleted workouts, skipped days, skipped exercises,
 *  and top sets are excluded from performance and volume numbers. */
export function buildMesoReviewFacts(
  meso: Mesocycle,
  workouts: Workout[],
  settings: Pick<Settings, 'units' | 'muscleGroupNames'>,
  earlyDeload?: EarlyDeloadRecord | null,
): MesoReviewFacts {
  const deloadWeek = deloadWeekOf(meso)
  const mesoAll = workouts
    .filter((w) => w.mesoId === meso.id && !w.deleted)
    .sort((a, b) => a.startedAt - b.startedAt)
  const performed = mesoAll.filter(isScoringWorkout)

  // Determine the last normal (non-deload) week with performed sessions.
  const normalWeeks = new Set<number>()
  for (const w of performed) {
    if (w.mesoWeek != null && w.mesoWeek !== deloadWeek) normalWeeks.add(w.mesoWeek)
  }
  const sortedNormalWeeks = [...normalWeeks].sort((a, b) => a - b)
  const lastNormalWeek = sortedNormalWeeks.length > 0 ? sortedNormalWeeks[sortedNormalWeeks.length - 1] : null

  // 1. Per-Lift best work set in week 1 (index 0) and in the last normal week (skipping top sets).
  const liftMap = new Map<string, LiftComparison>()
  for (const w of performed) {
    if (w.mesoWeek === deloadWeek) continue
    for (const ex of w.exercises) {
      const best = bestWorkSet(ex)
      if (!best) continue
      const key = ex.name.trim().toLowerCase()
      if (!key) continue
      let entry = liftMap.get(key)
      if (!entry) {
        entry = { name: ex.name.trim(), week1: null, lastNormal: null }
        liftMap.set(key, entry)
      }
      if (w.mesoWeek === 0 && beatsRecord(best, entry.week1 ?? undefined)) {
        entry.week1 = best
      }
      if (lastNormalWeek != null && w.mesoWeek === lastNormalWeek && beatsRecord(best, entry.lastNormal ?? undefined)) {
        entry.lastNormal = best
      }
    }
  }
  const lifts = [...liftMap.values()].filter((l) => l.week1 != null || l.lastNormal != null)

  // 2. Hard sets per week for each muscle group using `hardSetValue` from records.ts.
  const muscleMap = new Map<number, { byWeek: Record<number, number>; deloadSets: number }>()
  for (const w of performed) {
    const wk = w.mesoWeek ?? 0
    for (const ex of w.exercises) {
      if (ex.skipReason) continue
      const hard = ex.sets.reduce((sum, s) => sum + hardSetValue(s), 0)
      if (hard <= 0) continue
      const mgId = resolveMuscleGroupId(meso, ex)
      if (mgId == null) continue
      let rec = muscleMap.get(mgId)
      if (!rec) {
        rec = { byWeek: {}, deloadSets: 0 }
        muscleMap.set(mgId, rec)
      }
      if (wk === deloadWeek) rec.deloadSets += hard
      else rec.byWeek[wk] = (rec.byWeek[wk] ?? 0) + hard
    }
  }
  const normalWeekCount = Math.max(1, sortedNormalWeeks.length)
  const muscleHardSets: MuscleVolumeSummary[] = [...muscleMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([muscleGroupId, rec]) => {
      const normalTotal = Object.values(rec.byWeek).reduce((a, b) => a + b, 0)
      return {
        muscleGroupId,
        muscle: muscleGroupName(muscleGroupId, settings.muscleGroupNames),
        byWeek: rec.byWeek,
        normalAvg: Math.round((normalTotal / normalWeekCount) * 10) / 10,
        deloadSets: rec.deloadSets,
      }
    })

  // 3. Check-in trends per exercise (performed non-skipped exercises of this meso).
  const checkinMap = new Map<string, ExerciseCheckinTrend>()
  for (const w of performed) {
    for (const ex of w.exercises) {
      if (ex.skipReason) continue
      const key = ex.name.trim().toLowerCase()
      if (!key) continue
      let trend = checkinMap.get(key)
      if (!trend) {
        trend = { name: ex.name.trim(), stillSore: 0, jointPain: 0, easy: 0, tooMuch: 0 }
        checkinMap.set(key, trend)
      }
      if (ex.soreness === 3) trend.stillSore++
      if (ex.jointPain != null && ex.jointPain >= 2) trend.jointPain++
      if (ex.workload === 0) trend.easy++
      if (ex.workload === 3) trend.tooMuch++
    }
  }
  const checkins = [...checkinMap.values()].filter(
    (c) => c.stillSore > 0 || c.jointPain > 0 || c.easy > 0 || c.tooMuch > 0,
  )

  // 4. Skipped days, skipped exercises, and early deload.
  const skippedDays: SkippedDayEntry[] = []
  const skippedExercises: SkippedExerciseEntry[] = []
  for (const w of mesoAll) {
    const wk = w.mesoWeek ?? 0
    if (w.status === 'skipped') {
      skippedDays.push({ week: wk, name: w.name ?? 'Meso day', reason: w.skipReason })
      continue
    }
    for (const ex of w.exercises) {
      if (ex.skipReason) skippedExercises.push({ week: wk, name: ex.name, reason: ex.skipReason })
    }
  }

  let earlyDeloadNote: string | null = null
  if (earlyDeload) {
    earlyDeloadNote = `Early deload taken: moved Deload to week ${earlyDeload.deloadWeek + 1} (shortened from ${earlyDeload.fromWeeksPlanned} weeks).`
  } else if (deloadWeek < meso.weeksPlanned - 1) {
    earlyDeloadNote = `Early deload scheduled on week ${deloadWeek + 1} of ${meso.weeksPlanned}.`
  }

  return {
    mesoName: meso.name,
    goalType: mesoGoalType(meso),
    goal: meso.goal,
    weeksPlanned: meso.weeksPlanned,
    deloadWeek,
    lastNormalWeek,
    lifts,
    muscleHardSets,
    checkins,
    skippedDays,
    skippedExercises,
    earlyDeloadNote,
  }
}

function fmtSet(s: RecordSet | null, unit: string): string {
  if (!s) return '—'
  return `${s.weight}×${s.reps} (est. 1RM ${Math.round(s.e1rm)} ${unit})`
}

/** Builds the plain-text Meso review brief passed into the coach's context. */
export function buildMesoReviewBrief(
  meso: Mesocycle,
  workouts: Workout[],
  settings: Pick<Settings, 'units' | 'muscleGroupNames'>,
  earlyDeload?: EarlyDeloadRecord | null,
): string {
  const f = buildMesoReviewFacts(meso, workouts, settings, earlyDeload)
  const u = settings.units
  const lines: string[] = [
    `# MESO REVIEW BRIEF: ${f.mesoName}`,
    `Meso goal: ${f.goalType}${f.goal ? ` — ${f.goal}` : ''}`,
    `Length: ${f.weeksPlanned} weeks (Deload on week ${f.deloadWeek + 1})`,
  ]
  if (f.earlyDeloadNote) lines.push(f.earlyDeloadNote)

  lines.push(
    '',
    `## Lifts (best work set, week 1 → week ${f.lastNormalWeek != null ? f.lastNormalWeek + 1 : '?'}; top sets excluded)`,
  )
  if (f.lifts.length === 0) {
    lines.push('No performed work sets logged.')
  } else {
    for (const l of f.lifts) {
      lines.push(`- ${l.name}: week 1 ${fmtSet(l.week1, u)} → last normal week ${fmtSet(l.lastNormal, u)}`)
    }
  }

  lines.push('', '## Hard sets per week by muscle group')
  if (f.muscleHardSets.length === 0) {
    lines.push('No muscle-group volume recorded.')
  } else {
    for (const m of f.muscleHardSets) {
      const weekParts = Object.entries(m.byWeek)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([wk, n]) => `wk${Number(wk) + 1} ${n}`)
      const deloadPart = m.deloadSets > 0 ? `; deload ${m.deloadSets}` : ''
      lines.push(`- ${m.muscle}: ${weekParts.length ? weekParts.join(', ') : '0'} (avg ${m.normalAvg}/wk${deloadPart})`)
    }
  }

  lines.push('', '## Check-in trends')
  if (f.checkins.length === 0) {
    lines.push('No notable soreness, joint pain, or Easy/Too much workload check-ins.')
  } else {
    for (const c of f.checkins) {
      const parts: string[] = []
      if (c.stillSore > 0) parts.push(`still sore ${c.stillSore}x`)
      if (c.jointPain > 0) parts.push(`joint pain ${c.jointPain}x`)
      if (c.easy > 0) parts.push(`workload Easy ${c.easy}x`)
      if (c.tooMuch > 0) parts.push(`workload Too much ${c.tooMuch}x`)
      lines.push(`- ${c.name}: ${parts.join(', ')}`)
    }
  }

  lines.push('', '## Skips and early deload')
  if (f.skippedDays.length === 0 && f.skippedExercises.length === 0 && !f.earlyDeloadNote) {
    lines.push('None.')
  } else {
    for (const d of f.skippedDays) {
      lines.push(`- Skipped day (week ${d.week + 1}, ${d.name}): ${d.reason ?? 'no reason'}`)
    }
    for (const ex of f.skippedExercises) {
      lines.push(`- Skipped exercise (week ${ex.week + 1}, ${ex.name}): ${ex.reason}`)
    }
    if (f.earlyDeloadNote) lines.push(`- ${f.earlyDeloadNote}`)
  }

  return lines.join('\n')
}

function loadJsonRecord(key: string): Record<string, unknown> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}

/** True when Tucker dismissed the Meso review card for `mesoId` on this device. */
export function isMesoReviewDismissed(mesoId: string): boolean {
  return loadJsonRecord(DISMISS_KEY)[mesoId] === true
}

/** Hides the Meso review card for `mesoId` on this device only. */
export function dismissMesoReview(mesoId: string): void {
  if (typeof localStorage === 'undefined') return
  const next = loadJsonRecord(DISMISS_KEY)
  next[mesoId] = true
  try {
    localStorage.setItem(DISMISS_KEY, JSON.stringify(next))
  } catch {
    // Non-fatal if storage is full.
  }
}

/** Records on this device that Tucker took an early Deload for `mesoId`, so the
 *  Meso review brief can mention it even after `weeksPlanned` was shortened. */
export function recordEarlyDeloadTaken(mesoId: string, record: EarlyDeloadRecord): void {
  if (typeof localStorage === 'undefined') return
  const next = loadJsonRecord(EARLY_DELOAD_KEY)
  next[mesoId] = record
  try {
    localStorage.setItem(EARLY_DELOAD_KEY, JSON.stringify(next))
  } catch {
    // Non-fatal if storage is full.
  }
}

export function getEarlyDeloadRecord(mesoId: string): EarlyDeloadRecord | null {
  const raw = loadJsonRecord(EARLY_DELOAD_KEY)[mesoId]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as { fromWeeksPlanned?: unknown; deloadWeek?: unknown }
  if (typeof r.fromWeeksPlanned === 'number' && typeof r.deloadWeek === 'number') {
    return { fromWeeksPlanned: r.fromWeeksPlanned, deloadWeek: r.deloadWeek }
  }
  return null
}
