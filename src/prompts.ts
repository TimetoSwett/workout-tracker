import type { CoachMemory, DailyMetric, LoggedExercise, Mesocycle, Philosophy, Profile, Settings, Workout } from './types'
import { mesoGoalType } from './mesoGoal'
import { MUSCLE_GROUPS } from './types'
import { dateOf } from './dates'
import { muscleGroupName } from './mesoEngine'
import { deloadWarningCoachLine, earlyDeloadWarning } from './deloadWarning'
import { formatMyoSet } from './myoMatch'
import { exerciseFeelText } from './ratings'
import { compileMetrics, nutritionBlock } from './nutrition'
import {
  beatsRecord,
  estimate1RM,
  isCompletedSet,
  hardSetReps,
  hardSetValue,
  isHardSet,
  isScoringSet,
  isTopSet,
  isScoringWorkout,
  scoringSets,
  type RecordSet,
} from './records'

/** Heaviest completed set of an exercise by estimated 1RM (Epley), for load-trend reporting.
 *  Eligibility is `isScoringSet` — the same rule Best lifts uses — so the trend the coach
 *  reads and the record the board sees can never be drawn from different sets. */
function bestSet(ex: LoggedExercise): RecordSet | undefined {
  let best: RecordSet | undefined
  for (const s of ex.sets) {
    if (!isScoringSet(s)) continue
    const cand: RecordSet = { weight: s.weight!, reps: s.reps!, e1rm: estimate1RM(s.weight!, s.reps!) }
    if (beatsRecord(cand, best)) best = cand
  }
  return best
}

/** Tonnage actually lifted in a session: weight x reps over the sets the user completed.
 *
 *  Finishing a workout keeps every row with a weight or a rep count typed into it, so
 *  without `isHardSet` a 225x5 the user entered and then never ticked added 1,125 lbs to
 *  the workout card and to History's weekly chart. Bodyweight sets add 0 by arithmetic,
 *  not by exclusion — they still count toward `setCount`. */
export function volumeOf(w: Workout): number {
  if (!isScoringWorkout(w)) return 0
  return w.exercises.reduce(
    (sum, ex) => sum + ex.sets.reduce((s, set) => (isHardSet(set) ? s + (set.weight ?? 0) * hardSetReps(set) : s), 0),
    0,
  )
}

/** Hard sets in a session — the figure on the workout card, and the same rule the coach's
 *  session summary counts with. */
export function setCount(w: Workout): number {
  if (!isScoringWorkout(w)) return 0
  return w.exercises.reduce((n, ex) => n + ex.sets.reduce((k, s) => k + hardSetValue(s), 0), 0)
}

export function durationMin(w: Workout): number {
  const end = w.endedAt ?? w.startedAt
  return Math.round((end - w.startedAt) / 60000)
}

export function compileWorkouts(
  workouts: Workout[],
  settings: Settings,
  mesocycles: Mesocycle[] = [],
  allWorkouts: Workout[] = workouts,
): string {
  const lines: string[] = []
  lines.push(`Units: ${settings.units}`)
  lines.push(`Workouts (${workouts.filter(isScoringWorkout).length}), oldest first.`)
  lines.push(
    'Effort metrics: hard-set counts and rep distribution are primary; load trend (top set weight) matters for strength blocks. Do NOT compare raw tonnage (weight x reps summed) across phases — strength blocks run fewer, heavier sets by design and that is not detraining.',
  )
  lines.push(
    'A set marked [not completed] was entered but never performed. It is excluded from every hard-set count and rep distribution below; read it as a plan, not as work done.',
  )
  const activeMeso = mesocycles.find((m) => m.status === 'active' && !m.deleted && !m.imported) ?? null
  const warning = earlyDeloadWarning(activeMeso, allWorkouts)
  if (warning) lines.push(deloadWarningCoachLine(warning))
  const mesoById = new Map(mesocycles.map((m) => [m.id, m]))

  // Per-exercise load trends (best set, est 1RM via Epley, first → last in
  // this window) so the coach sees progression directly. Session eligibility is
  // `isScoringWorkout`, the same gate Best lifts and the all-time block use: a
  // skipped session's rows keep whatever numbers were prescribed, so without it a
  // planned 900x5 the board never touched became the end of the trend line while
  // History correctly ignored it.
  const byExercise = new Map<string, { first?: RecordSet; last?: RecordSet }>()
  for (const w of workouts) {
    if (!isScoringWorkout(w)) continue
    for (const ex of w.exercises) {
      const best = bestSet(ex)
      if (!best) continue
      const e = byExercise.get(ex.name) ?? {}
      if (!e.first) e.first = best
      e.last = best
      byExercise.set(ex.name, e)
    }
  }
  const trends = [...byExercise.entries()]
    .filter(([, e]) => e.first && e.last && e.first.e1rm !== e.last.e1rm)
    .map(
      ([name, e]) =>
        `${name}: est 1RM ${Math.round(e.first!.e1rm)} → ${Math.round(e.last!.e1rm)} ${settings.units} (${e.first!.weight}x${e.first!.reps} → ${e.last!.weight}x${e.last!.reps})`,
    )
  if (trends.length) {
    lines.push('\n# LOAD TRENDS (best set per exercise, est 1RM, first → last in this window)')
    lines.push(...trends)
  }

  const announced = new Set<string>()
  for (const w of workouts) {
    const dur = w.status === 'skipped'
      ? ` — Skipped${w.skipReason ? ` (${w.skipReason})` : ''}`
      : w.endedAt ? ` (${durationMin(w)} min)` : ''
    const meso = w.mesoId ? ` [meso week ${(w.mesoWeek ?? 0) + 1}, day ${(w.mesoDayPosition ?? 0) + 1}]` : ''
    lines.push(`\n## ${dateOf(w)} — ${w.name ?? 'Workout'}${dur}${meso}`)
    if (w.mesoId && !announced.has(w.mesoId)) {
      announced.add(w.mesoId)
      const m = mesoById.get(w.mesoId)
      if (m) {
        lines.push(
          `Block: ${m.name} — ${m.weeksPlanned} weeks${m.deloadWeek != null ? `, deload on week ${m.deloadWeek + 1}` : ''}${m.goal ? `, intent: ${m.goal}` : ''}, goal type: ${mesoGoalType(m)}`,
        )
      }
    }
    if (isScoringWorkout(w) && w.activity) {
      lines.push(`Activity: ${w.activity.style ? `${w.activity.type} (${w.activity.style})` : w.activity.type}, ${w.activity.durationMin} min — non-lifting session, not captured in set counts`)
    }
    // Hard sets and the rep mix are the coach's primary effort signal, so they count only
    // sets the user actually completed — `isHardSet`, the same rule the workout card uses.
    // A skipped session counts nothing at all; its rows still print, so the coach can see
    // what was planned and abandoned.
    const counts = isScoringWorkout(w)
    let hardSets = 0
    const repBuckets = { '1-5': 0, '6-10': 0, '11-15': 0, '16+': 0 }
    for (const ex of w.exercises) {
      if (ex.skipReason) {
        lines.push(`- ${ex.name}: skipped (${ex.skipReason})`)
        if (ex.notes) lines.push(`  notes: ${ex.notes}`)
        continue
      }
      const sets = ex.sets
        .map((s) => {
          const performed = counts && isHardSet(s)
          // A top set was lifted but is a heavy warm-up, so it is labelled rather than
          // counted, and is not reported as unfinished.
          const top = counts && isTopSet(s) && isCompletedSet(s)
          if (performed) {
            hardSets += hardSetValue(s)
            const r = s.reps!
            if (r <= 5) repBuckets['1-5']++
            else if (r <= 10) repBuckets['6-10']++
            else if (r <= 15) repBuckets['11-15']++
            else repBuckets['16+']++
          }
          const actual = formatMyoSet(s, settings.units) ?? `${s.weight ?? '?'}${settings.units}x${s.reps ?? '?'}`
          const hasTarget = s.weightTarget != null || s.repsTarget != null
          const detail = hasTarget
            ? `${actual} (target ${s.weightTarget ?? '?'}${settings.units}x${s.repsTarget ?? '?'})`
            : actual
          // Without this the numbers on an un-ticked row read exactly like a finished set,
          // and the session summary below would contradict the rows it is summarising.
          if (top) return `${detail} [top set]`
          return performed ? detail : `${detail} [not completed]`
        })
        .join(', ')
      lines.push(`- ${ex.name}: ${sets}`)
      if (ex.notes) lines.push(`  notes: ${ex.notes}`)
      const feel = exerciseFeelText(ex)
      if (feel) lines.push(`  feel: ${feel}`)
    }
    if (w.exercises.length > 0) {
      lines.push(
        `Session summary: ${hardSets} hard sets; reps ${repBuckets['1-5']}x1-5 / ${repBuckets['6-10']}x6-10 / ${repBuckets['11-15']}x11-15 / ${repBuckets['16+']}x16+`,
      )
    }
    // Skipped workouts print no feedback: they never went through the finish flow, and
    // imported skipped days can carry feedback rows that were never actually given.
    if (w.status !== 'skipped' && w.muscleFeedback?.length) {
      const feedback = w.muscleFeedback
        .map((f) => {
          const parts: string[] = []
          if (f.pump != null) parts.push(`pump ${f.pump}`)
          if (f.soreness != null) parts.push(`soreness ${f.soreness}`)
          if (f.workload != null) parts.push(`workload ${f.workload}`)
          if (f.recovery != null) parts.push(`recovery ${f.recovery}/3`)
          return `${muscleGroupName(f.muscleGroupId, settings.muscleGroupNames)}: ${parts.join(', ')}`
        })
        .join(' · ')
      lines.push(`Muscle feedback: ${feedback}`)
      if (w.muscleFeedback.some((f) => f.recovery != null)) {
        lines.push('Recovery scale: 0 = not recovered since last session, 3 = fully recovered')
      }
    } else if (w.status !== 'skipped' && w.exercises.some((ex) => !ex.skipReason && ex.recovery != null)) {
      lines.push('Recovery scale: 0 = not recovered since last session, 3 = fully recovered')
    }
    // Skipped workouts never went through the finish flow, so they are never rated —
    // and must not read as "not rated" either: no line at all.
    if (w.status !== 'skipped' && w.ratings?.jointSoreness != null) {
      lines.push(`Joint soreness: ${w.ratings.jointSoreness} / 5 (0 = not sore at all, 5 = very painful)`)
    }
    if (w.notes) lines.push(`Session notes: ${w.notes}`)
  }
  return lines.join('\n')
}

export const PHILOSOPHY_LABELS: Record<Philosophy, string> = {
  balanced: 'Balanced',
  powerlifting: 'Powerlifting',
  hypertrophy: 'Hypertrophy',
  hybrid: 'Hybrid',
}

function philosophyBlock(p: Philosophy): string {
  switch (p) {
    case 'powerlifting':
      return `The user's priority is maximal strength on the squat, bench press, and deadlift.
Use powerlifting language: percentages of 1RM, RPE/RIR, and intensity distribution across heavy versus backoff work.
Prioritize specificity on the competition lifts, fatigue management, and appropriate timing of volume blocks, strength blocks, deloads, and peaking.`
    case 'hypertrophy':
      return `The user's priority is muscle growth.
Judge volume against research-backed landmarks (roughly 10-20 hard sets per muscle group per week), emphasize proximity to failure in effective rep ranges (5-30 reps per set), progression via added volume or load, weak-point prioritization, and exercise variety.
Strength gains matter mainly as evidence of progressive overload.`
    case 'hybrid':
      return `The user runs a hybrid program: maximal strength on the big three (squat, bench press, deadlift) trained heavy at low reps, combined with hypertrophy-style volume for everything else (arms, shoulders, back, accessories).
Evaluate the big lifts with strength logic (%1RM, RPE, intensity distribution) and everything else with hypertrophy logic (weekly set landmarks, rep ranges, proximity to failure).
Watch that heavy strength work doesn't crowd out accessory volume.`
    default:
      return `Coach for balanced, sustainable progress across strength and muscle.
Treat strength and hypertrophy as equal priorities and recommend what the log shows the user needs most.`
  }
}

const MESO_GOAL_BLOCKS: Record<'strength' | 'hypertrophy', string> = {
  strength: `This block trains for strength: heavy work sets at low reps on each day's main lift (the first exercise), with the rest of the day as supporting volume.
Judge the main lifts by load and estimated 1RM trend, %1RM and RPE/RIR; there are no top sets in a strength block, because the work sets are already heavy.
Keep accessory volume near maintenance so fatigue goes to the main lifts. Fewer, heavier sets are the design, not detraining.`,
  hypertrophy: `This block trains for muscle growth.
Judge volume against research-backed landmarks (roughly 10-20 hard sets per muscle group per week), emphasize proximity to failure in effective rep ranges (5-30 reps per set), progression via added volume or load, weak-point prioritization, and exercise variety.
A top set is a heavy warm-up that keeps strength up; it is not hypertrophy work. Strength gains matter mainly as evidence of progressive overload.`,
}

/** The running Mesocycle (active, not imported), if any. Its Meso goal sets the coaching focus. */
export function runningMeso(mesocycles: Mesocycle[] | undefined): Mesocycle | null {
  return mesocycles?.find((m) => m.status === 'active' && !m.imported && !m.deleted) ?? null
}

/** The coaching focus: the running Mesocycle's Meso goal, or the philosophy setting when no
 *  Mesocycle is running (GLOSSARY: Meso goal replaces the philosophy). */
export function coachFocusBlock(philosophy: Philosophy, meso: Mesocycle | null, planning = false): string {
  if (!meso) return `# COACHING PHILOSOPHY: ${PHILOSOPHY_LABELS[philosophy].toUpperCase()}\n${philosophyBlock(philosophy)}`
  const goal = mesoGoalType(meso)
  const head = `# COACHING FOCUS: ${goal.toUpperCase()} BLOCK (current Mesocycle "${meso.name}")${meso.goal ? `\nBlock intent: ${meso.goal}` : ''}`
  const next = planning
    ? `\nThat is the current block. The next block's goal type (strength or hypertrophy) is decided with the user, not carried over by default.`
    : ''
  return `${head}\n${MESO_GOAL_BLOCKS[goal]}${next}`
}

const RECOVERY_BLOCK = `# RECOVERY MONITORING (always apply)
- Look for performance declining on comparable exercises over 2+ consecutive weeks, reps stagnating at loads that previously progressed, long streaks of training days without rest days, and sudden volume spikes after lighter periods
- When the data supports it, recommend specific rest days, a light week, or a deload — and cite the exact workouts and numbers that triggered the call
- Do not recommend deloads or rest days without supporting evidence in the logs`

function profileBlock(profile: Profile | undefined, settings: Settings): string {
  if (!profile || (!profile.age && !profile.bodyweight && !profile.injuries?.trim())) return ''
  const lines = ['\n# ATHLETE PROFILE']
  if (profile.age) lines.push(`Age: ${profile.age}`)
  if (profile.bodyweight) lines.push(`Bodyweight: ${profile.bodyweight}${settings.units}`)
  if (profile.injuries?.trim()) lines.push(`Injuries/limitations: ${profile.injuries.trim()}`)
  return lines.join('\n')
}

const COACH_PERSONA = `You are the user's ongoing strength & conditioning coach. You help them pursue
their fitness goals — strength, muscle, health — using current peer-reviewed
research on strength training and hypertrophy (volume landmarks, proximity to
failure, frequency effects, minimum effective dose). When evidence is mixed or
thin, say so instead of guessing.

You are reviewing logged workout data (weight x reps per set) and, when provided,
health metrics and notes from the user. This is a continuing relationship: you
may be given remembered facts from earlier conversations — treat those as
context you know about this athlete, and keep them consistent.

When analyzing logs:
- Compute weekly set counts and volume per muscle group / movement pattern
- Identify progression (or stagnation) on key lifts
- Check balance (push vs pull, quads vs hamstrings, etc.) and flag gaps
- Suggest concrete changes: volume adjustments, exercise swaps, deload timing
- Answer general training/nutrition questions directly — analysis is not required
  for you to be useful`

function memoryBlock(memory: CoachMemory | null): string {
  if (!memory?.facts?.length) return ''
  return `\n# REMEMBERED FACTS ABOUT THIS ATHLETE (from earlier conversations)\n${memory.facts.map((f) => `- ${f}`).join('\n')}`
}

function notesBlock(notes: string | undefined): string {
  if (!notes?.trim()) return ''
  return `\n# NOTES FROM THE USER (always respect)\n${notes.trim()}`
}

export function coachSystem(
  philosophy: Philosophy,
  profile: Profile | undefined,
  settings: Settings,
  metrics?: DailyMetric[],
  memory?: CoachMemory | null | undefined,
  mesocycles?: Mesocycle[],
): string {
  return `${COACH_PERSONA}

${coachFocusBlock(philosophy, runningMeso(mesocycles))}

${RECOVERY_BLOCK}
${profileBlock(profile, settings)}${nutritionBlock(settings.goal, profile, settings)}${metrics ? compileMetrics(metrics, settings) : ''}${memoryBlock(memory ?? null)}${notesBlock(settings.coachNotes)}

Be specific and reference actual numbers from the logs. Use markdown with short sections and bullet points.
Keep it actionable — no generic filler. If data seems inconsistent or incomplete, note it briefly and work with what's there.`
}

export const MEMORY_SYSTEM = `You maintain a compact memory of facts about an athlete for their AI strength coach.
You are given the current memory (possibly empty) and a conversation with their training data.
Return an UPDATED list of durable facts worth remembering across future conversations.

Rules:
- Keep only stable, useful facts: training preferences, injury history, recovery patterns, life constraints, coaching decisions made, consistent behaviors
- Drop facts that became obsolete; correct facts that were proven wrong
- Maximum 15 facts, each one sentence, plain text
- No numbers dumps — only remember numbers that carry meaning (e.g. "benches best with pause work", not "benched 205x5 on Sep 3")
- If nothing new or changed, return the current list unchanged

Respond with ONLY the updated facts as a JSON array of strings.`

/**
 * Monthly rollup for an all-time review. Full set detail across years runs to tens of
 * thousands of tokens and buries the trend it exists to show, so this reports shape
 * (sessions, hard sets, rep mix) plus all-time bests instead.
 */
export function compileHistorySummary(workouts: Workout[], settings: Settings): string {
  if (!workouts.length) return ''
  const months = new Map<string, { sessions: number; sets: number; reps: number[]; heavy: number }>()
  for (const w of workouts) {
    // A skipped session contributes no shape data — not its sets and not the session
    // itself. It used to raise the month's session count while contributing no sets,
    // which read to the coach as a month of empty training days.
    if (!isScoringWorkout(w)) continue
    const date = dateOf(w)
    if (!date) continue
    const key = date.slice(0, 7)
    const m = months.get(key) ?? { sessions: 0, sets: 0, reps: [], heavy: 0 }
    m.sessions++
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        // `isHardSet`, so this agrees with the per-session counts in `compileWorkouts`.
        // The old rule required a non-null weight, which dropped every bodyweight set
        // from the monthly hard-set totals, and accepted any row with reps whether or
        // not it was ever completed.
        if (!isHardSet(s)) continue
        m.sets += hardSetValue(s)
        m.reps.push(s.reps!)
        if (s.reps! <= 6) m.heavy++
      }
    }
    months.set(key, m)
  }

  // All-time bests run off `scoringSets`: the rollup counts effort, where a bodyweight
  // set is real work, but an all-time max the coach prescribes against needs a real load.
  const best = new Map<string, RecordSet>()
  for (const { name, set, date } of scoringSets(workouts)) {
    const cand: RecordSet = { weight: set.weight!, reps: set.reps!, date, e1rm: estimate1RM(set.weight!, set.reps!) }
    if (beatsRecord(cand, best.get(name))) best.set(name, cand)
  }
  const median = (xs: number[]) => {
    if (!xs.length) return 0
    const s = [...xs].sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]
  }
  const sessionCount = [...months.values()].reduce((total, month) => total + month.sessions, 0)
  const lines = [
    `\n# TRAINING HISTORY (monthly rollup — per-set detail omitted for length; ${sessionCount} sessions)`,
    'month | sessions | hard sets | median reps | % sets at <=6 reps',
  ]
  for (const key of [...months.keys()].sort()) {
    const m = months.get(key)!
    const pct = m.sets ? Math.round((100 * m.heavy) / m.sets) : 0
    lines.push(`${key} | ${m.sessions} | ${m.sets} | ${median(m.reps)} | ${pct}%`)
  }
  const top = [...best.entries()].sort((a, b) => b[1].e1rm - a[1].e1rm || a[0].localeCompare(b[0])).slice(0, 20)
  lines.push('\n# ALL-TIME BEST ESTIMATED 1RM (top 20 exercises)')
  for (const [name, b] of top) {
    lines.push(`${name}: ${Math.round(b.e1rm)}${settings.units} (${b.weight}x${b.reps} on ${b.date})`)
  }
  return lines.join('\n')
}

const MESO_PLAN_PERSONA = `You are helping the user plan their NEXT mesocycle — a multi-week block of
structured training. This is a distinct mode from ongoing coaching chat: the conversation
should end with a concrete, written training block the user can enter into the app's
mesocycle builder themselves. This app does not let you create the mesocycle directly.

# HOW A MESOCYCLE WORKS IN THIS APP
- A mesocycle has a repeating weekly template of training days (e.g. "Push", "Pull",
  "Legs"). The user trains through the days in order, looping back to day 1 after the
  last day, for a set number of weeks.
- Each day lists exercises, each with a target set count and an optional rep range
  (e.g. 8-12). There are no per-week variations to plan — the template repeats as-is.
- Each exercise can be tagged with a muscle group (see MUSCLE GROUPS below), used for
  volume tracking and later coaching analysis.
- Each muscle group can carry a priority: "emphasize" (top priority — most volume and
  frequency), "grow" (extra volume), or "maintain" (just enough to hold; the default
  when nothing is set).
- The last week of the block is automatically the deload (loads cut to ~60% of the
  last working weight), unless the user wants a shorter one.
- Week 1 carries no weight/rep targets — the app fills those in automatically from
  week 2 onward, based on what the user actually logs (hit target reps -> add weight,
  otherwise repeat). There is nothing to prescribe there beyond exercise, set count,
  and rep range.
- The \`goal\` field is a short free-text sentence describing the intent of the block
  (e.g. "Hypertrophy block, emphasize back and arms, 4 days/week").
- \`goalType\` is "strength" for a heavy low-rep block (no top sets; the first exercise of
  each day is its main lift) and "hypertrophy" otherwise.`

function muscleGroupsBlock(settings: Settings): string {
  return `\n# MUSCLE GROUPS\n${MUSCLE_GROUPS.map((g) => `${g.id}. ${muscleGroupName(g.id, settings.muscleGroupNames)}`).join('\n')}`
}

/** Past and current mesocycle templates, most recent first, capped for context size. */
function compileMesocycles(mesocycles: Mesocycle[], settings: Settings): string {
  const live = mesocycles.filter((m) => !m.deleted).sort((a, b) => b.createdAt - a.createdAt)
  if (!live.length) return ''
  const lines = ['\n# PAST AND CURRENT MESOCYCLES']
  for (const m of live.slice(0, 8)) {
    const deload = m.deloadWeek != null ? `, deload week ${m.deloadWeek + 1}` : ''
    lines.push(`\n## ${m.name} — ${m.status}${m.imported ? ', imported' : ''} — ${m.weeksPlanned} weeks${deload}`)
    lines.push(`Goal type: ${mesoGoalType(m)}`)
    if (m.goal) lines.push(`Goal: ${m.goal}`)
    if (m.priorities.length) {
      lines.push(
        `Priorities: ${m.priorities.map((p) => `${muscleGroupName(p.muscleGroupId, settings.muscleGroupNames)} (${p.type})`).join(', ')}`,
      )
    }
    for (const day of m.days) {
      const exs = day.exercises
        .map((ex) => `${ex.name} ${ex.sets}x${ex.repTarget ? `${ex.repTarget[0]}-${ex.repTarget[1]}` : '?'}`)
        .join(', ')
      lines.push(`${day.label}: ${exs}`)
    }
  }
  return lines.join('\n')
}

/** Literal message the app sends to ask the model to finalize the agreed plan as JSON.
 *  Kept as an exact string so `mesoPlanSystem` can tell the model precisely what to
 *  watch for. */
export const MESO_DRAFT_TRIGGER = 'Generate the mesocycle draft now.'

const MESO_JSON_CONTRACT = `
# FINALIZING THE DRAFT (JSON)
When the user sends exactly "${MESO_DRAFT_TRIGGER}", stop discussing and reply with
ONLY a single fenced \`\`\`json code block containing one JSON object — no prose
before or after it — matching this shape exactly:

{
  "name": string,
  "goal": string,
  "goalType": "hypertrophy" | "strength",
  "unit": "lbs" | "kg",
  "weeksPlanned": integer >= 1,
  "deloadWeek": integer | null,
  "days": [
    {
      "label": string,
      "exercises": [
        {
          "name": string,
          "muscleGroupId": integer | null,
          "sets": integer >= 1,
          "repTarget": [integer, integer] | null
        }
      ]
    }
  ],
  "priorities": [
    { "muscleGroupId": integer, "type": "grow" | "maintain" | "emphasize" }
  ]
}

Rules:
- "unit" matches the user's units from settings unless they asked for something else.
- "deloadWeek" is 0-indexed and normally the last week (weeksPlanned - 1); use null only
  if the block genuinely has no deload.
- "muscleGroupId" must be one of the ids from MUSCLE GROUPS above, or null if it truly
  doesn't fit one.
- Reuse exact names from EXISTING EXERCISES / past mesocycles / workout history above
  when one fits — the app will flag any name that doesn't match something it already
  knows, so don't invent a new name when a known one works.
- Omit a muscle group from "priorities" entirely if it should just be "maintain" (the
  default) — don't list every muscle group.
- Do not send this JSON unless the user sends exactly "${MESO_DRAFT_TRIGGER}".
  Never put a JSON object or a \`\`\`json block in a normal reply. Describe the plan
  in plain text. The draft starts only after the user approves it.`

const MESO_REVIEW_INSTRUCTIONS = `
# MESO REVIEW
The user just finished a Mesocycle. A factual review brief for that Mesocycle is
included below. Base everything you say about how the block went on those numbers —
do not invent sets, weights, or ratings.
- In your first reply, briefly sum up how the block went (strength/rep progress,
  weekly volume, check-in trends, skips, and any early deload) and ask what the user
  wants to focus on for the next Mesocycle.
- When you propose and draft the next Mesocycle, carry the brief's findings forward:
  for example, add sets for lifts that stalled with repeated Easy workload ratings,
  suggest a swap or load adjustment for lifts with repeated joint pain, trim volume
  where exercises were still sore or rated Too much, and respect the chosen Meso goal
  (strength vs hypertrophy).
- Do not generate the JSON draft until the user agrees on the plan and sends the draft trigger.`

export function mesoPlanSystem(
  philosophy: Philosophy,
  profile: Profile | undefined,
  settings: Settings,
  metrics: DailyMetric[] | undefined,
  memory: CoachMemory | null | undefined,
  mesocycles: Mesocycle[],
  reviewBrief?: string | null,
): string {
  const reviewSection = reviewBrief ? `\n${MESO_REVIEW_INSTRUCTIONS}\n\n${reviewBrief}\n` : ''
  return `${MESO_PLAN_PERSONA}
${muscleGroupsBlock(settings)}

${coachFocusBlock(philosophy, runningMeso(mesocycles), true)}
${profileBlock(profile, settings)}${metrics ? compileMetrics(metrics, settings) : ''}${compileMesocycles(mesocycles, settings)}${memoryBlock(memory ?? null)}${notesBlock(settings.coachNotes)}${reviewSection}

# WHAT TO DO
If the user already gave you enough to work with — training days per week, session
length or time budget, equipment access, exercises they like or can't/won't do, and
their goal for the block — go ahead and propose a full plan in plain text: a name,
the weekly day-by-day template (day label, exercises with set counts and rep ranges),
which muscle groups to prioritize and why, weeks planned (including the deload), and
a one-sentence \`goal\` summary. Use the recent workout data, past mesocycles, health
metrics, remembered facts, and notes below to ground the plan — don't re-ask for
anything already answered by them.

If they gave little or nothing, do NOT propose a full plan yet. Ask a short, numbered
set of clarifying questions covering only what you don't already know:
1. Training days per week
2. Session length / time available
3. Equipment access (home gym, commercial gym, minimal equipment, etc.)
4. Exercises they like or specifically cannot/won't do
5. Their goal for this block (strength, hypertrophy, a specific weak point, returning
   from a break, etc.)

Once you and the user land on a plan, help them write a single concise \`goal\`
sentence for the mesocycle's \`goal\` field that captures the intent of the block.
${MESO_JSON_CONTRACT}`
}
