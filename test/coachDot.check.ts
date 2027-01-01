// Coach dot and undo (ADR 0002): Baseline targets stay in wt.targets.v1 while Coach
// adjustments live in wt.coach-targets.v1 with a one-line Coach note. Covers layer
// separation, note parsing & sanity limits, undo on untouched sets only, staleness on
// finishing a new session, and offline behavior with no dots.
import assert from 'node:assert/strict'
import type { LoggedExercise, LoggedSet, Mesocycle, Workout } from '../src/types'
import { install, makeEnv } from './idbEnv'

const {
  MAX_COACH_NOTE_LENGTH,
  acceptCoachGuesses,
  activeCoachAdjustment,
  applyCoachAdjustments,
  coachGuessBrief,
  filterChangedAdjustments,
  guessNextTargets,
  guessesToMap,
  mergeGuesses,
  revertExerciseToBaseline,
} = require('../src/predictions') as typeof import('../src/predictions')
const {
  clearCoachAdjustment,
  clearCoachAdjustments,
  loadCoachAdjustments,
  loadGuesses,
  saveCoachAdjustments,
  saveGuesses,
} = require('../src/targetStore') as typeof import('../src/targetStore')
const { generateWorkoutExercises } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')

const doneSet = (weight: number, reps: number, extra: Partial<LoggedSet> = {}): LoggedSet => ({
  weight,
  reps,
  done: true,
  ...extra,
})

const meso: Mesocycle = {
  id: 'm1',
  name: 'Upper Hypertrophy',
  unit: 'lbs',
  weeksPlanned: 4,
  status: 'active',
  createdAt: 1,
  updatedAt: 1,
  priorities: [],
  days: [
    {
      id: 'd1',
      label: 'Monday — Push',
      exercises: [
        { id: 'tex-bench', name: 'Bench Press', muscleGroupId: 1, sets: 3, repTarget: [8, 10] },
        { id: 'tex-row', name: 'Barbell Row', muscleGroupId: 2, sets: 2, repTarget: [8, 12] },
      ],
    },
  ],
}

const week1: Workout = {
  id: 'w1',
  date: '2026-10-12',
  startedAt: 1000,
  endedAt: 4000,
  updatedAt: 4000,
  mesoId: meso.id,
  mesoWeek: 0,
  mesoDayPosition: 0,
  exercises: [
    {
      id: 'e1',
      name: 'Bench Press',
      muscleGroupId: 1,
      templateExerciseId: 'tex-bench',
      sets: [doneSet(225, 2, { kind: 'top' }), doneSet(185, 10), doneSet(185, 10)],
    },
    {
      id: 'e2',
      name: 'Barbell Row',
      muscleGroupId: 2,
      templateExerciseId: 'tex-row',
      sets: [doneSet(155, 12), doneSet(155, 12)],
    },
  ],
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Separate storage: old wt.targets.v1 stays Baseline, Coach adjustments live in wt.coach-targets.v1
  check(() => {
    const env = makeEnv({
      'wt.targets.v1': JSON.stringify({ 'bench press': { weight: 190, reps: 10 } }),
    })
    install(env)

    // Migrate-free read of existing wt.targets.v1
    assert.deepEqual(loadGuesses(), { 'bench press': { weight: 190, reps: 10 } })
    assert.deepEqual(loadCoachAdjustments(), {})

    // Saving a Coach adjustment writes only to wt.coach-targets.v1 and never overwrites wt.targets.v1.
    saveCoachAdjustments([
      { name: 'Bench Press', weight: 185, reps: 10, note: 'Hold weight steady after shoulder tightness' },
    ])
    assert.deepEqual(loadGuesses(), { 'bench press': { weight: 190, reps: 10 } })
    assert.deepEqual(loadCoachAdjustments(), {
      'bench press': { weight: 185, reps: 10, note: 'Hold weight steady after shoulder tightness' },
    })
    assert.ok(env.mem.has('wt.coach-targets.v1'))

    // Layering preserves top sets from Baseline and does not mutate the baseline map.
    const live = guessNextTargets({ workouts: [week1], finished: null, meso, unit: 'lbs' })
    const baseline = mergeGuesses(live, loadGuesses())
    const baselineSnapshot = JSON.stringify(baseline)
    const effective = applyCoachAdjustments(baseline, loadCoachAdjustments())
    assert.equal(JSON.stringify(baseline), baselineSnapshot)
    assert.equal(effective['bench press'].weight, 185)
    assert.equal(effective['bench press'].reps, 10)
    assert.deepEqual(effective['bench press'].top, { weight: 225, reps: 2 })
    assert.equal(effective['barbell row'].weight, 160)
  })

  // 2. Note parsing, 120-char cap, dropping empty notes, sanity limits, and no-op filtering
  check(() => {
    const plan = meso.days[0].exercises
    const longNote = '  ' + 'Drop weight slightly because last week had heavy fatigue and lingering soreness across every pressing set.\nKeep reps crisp and controlled!  '
    assert.ok(longNote.trim().length > MAX_COACH_NOTE_LENGTH)

    const reply = JSON.stringify([
      // Valid: trimmed, collapsed to one line, capped at 120 chars, weight rounded to plate step.
      { name: 'Bench Press', weight: 182, reps: 9, note: longNote },
      // Rejected: missing note.
      { name: 'Barbell Row', weight: 150, reps: 12 },
      // Rejected: whitespace-only note.
      { name: 'Barbell Row', weight: 150, reps: 12, note: '   \n\t  ' },
      // Rejected: weight outside 0.5x–1.5x (155 * 1.5 = 232.5) and reps outside 1–50.
      { name: 'Barbell Row', weight: 300, reps: 60, note: 'Way too heavy' },
      // Valid partial: weight out of bounds so dropped to null, reps in bounds (1-50) kept.
      { name: 'Barbell Row', weight: 50, reps: 10, note: '  Trim   reps\nonly  ' },
    ])

    const accepted = acceptCoachGuesses(reply, plan, [week1])
    assert.equal(accepted.length, 2)

    assert.equal(accepted[0].name, 'Bench Press')
    assert.equal(accepted[0].weight, 182.5)
    assert.equal(accepted[0].reps, 9)
    assert.ok(accepted[0].note.length <= MAX_COACH_NOTE_LENGTH)
    assert.equal(accepted[0].note.includes('\n'), false)
    assert.equal(accepted[0].note.endsWith('…'), true)

    assert.equal(accepted[1].name, 'Barbell Row')
    assert.equal(accepted[1].weight, null)
    assert.equal(accepted[1].reps, 10)
    assert.equal(accepted[1].note, 'Trim reps only')

    // No-op adjustments matching Baseline targets are filtered out.
    const baselineList = guessNextTargets({ workouts: [week1], finished: week1, meso, unit: 'lbs' })
    const baselineMap = guessesToMap(baselineList)
    assert.equal(baselineMap['bench press'].weight, 190)
    assert.equal(baselineMap['bench press'].reps, 10)
    const filtered = filterChangedAdjustments(
      [
        { name: 'Bench Press', weight: 190, reps: 10, note: 'Matches baseline exactly' },
        { name: 'Barbell Row', weight: 155, reps: 12, note: 'Hold load after long week' },
      ],
      baselineMap,
    )
    assert.deepEqual(filtered.map((g) => g.name), ['Barbell Row'])

    // Brief includes baseline targets when provided.
    const brief = coachGuessBrief([week1], week1, plan, 'lbs', baselineList)
    assert.match(brief, /Bench Press \| 3x8-10 \| baseline 190x10/)
  })

  // 3. Coach dot detection and Undo: updates only untouched work sets back to Baseline target
  check(() => {
    const env = makeEnv()
    install(env)

    const live = guessNextTargets({ workouts: [week1], finished: null, meso, unit: 'lbs' })
    saveGuesses(live)
    saveCoachAdjustments([
      { name: 'Bench Press', weight: 185, reps: 9, note: 'Ease back after sore elbows' },
    ])

    const baseline = mergeGuesses(live, loadGuesses())
    const effective = applyCoachAdjustments(baseline, loadCoachAdjustments())
    const generated = generateWorkoutExercises(
      meso,
      { weekIndex: 1, dayIndex: 0, isDeload: false, isFirstWeek: false },
      [week1],
      effective,
    )
    const bench = generated[0]
    const row = generated[1]

    // Bench Press shows the Coach dot (top set untouched, work sets carry adjusted target 185x9).
    assert.equal(bench.sets[0].kind, 'top')
    assert.equal(bench.sets[0].weightTarget, 225)
    assert.equal(bench.sets[1].weightTarget, 185)
    assert.equal(bench.sets[1].repsTarget, 9)
    assert.equal(
      activeCoachAdjustment(bench, baseline['bench press'], loadCoachAdjustments()['bench press'])?.note,
      'Ease back after sore elbows',
    )
    // Barbell Row has no Coach adjustment -> no dot.
    assert.equal(activeCoachAdjustment(row, baseline['barbell row'], loadCoachAdjustments()['barbell row']), null)

    // Quick workout exercise (no targets) never shows a Coach dot even if an adjustment exists for the same name.
    const quickBench: LoggedExercise = { id: 'q1', name: 'Bench Press', sets: [{ weight: null, reps: null, done: false }] }
    assert.equal(activeCoachAdjustment(quickBench, baseline['bench press'], loadCoachAdjustments()['bench press']), null)

    // Simulate touching set 1 (typed weight) while set 2 stays untouched, then Undo.
    const inProgress: LoggedExercise = {
      ...bench,
      sets: [
        bench.sets[0], // top set
        { ...bench.sets[1], weight: 185, reps: 9, done: true }, // completed work set
        bench.sets[2], // untouched work set
      ],
    }
    clearCoachAdjustment('Bench Press')
    const reverted = revertExerciseToBaseline(inProgress, baseline['bench press'])

    // Coach adjustment dropped; Baseline target still in wt.targets.v1.
    assert.equal(loadCoachAdjustments()['bench press'], undefined)
    assert.deepEqual(loadGuesses()['bench press'], { weight: 190, reps: 10 })
    // Dot disappears after Undo.
    assert.equal(activeCoachAdjustment(reverted, baseline['bench press'], loadCoachAdjustments()['bench press']), null)
    // Top set and completed work set untouched; untouched work set reverted to Baseline 190x10.
    assert.equal(reverted.sets[0].weightTarget, 225)
    assert.equal(reverted.sets[1].weight, 185)
    assert.equal(reverted.sets[1].weightTarget, 185)
    assert.equal(reverted.sets[1].done, true)
    assert.equal(reverted.sets[2].weight, null)
    assert.equal(reverted.sets[2].weightTarget, 190)
    assert.equal(reverted.sets[2].repsTarget, 10)

    // Undo when no baseline existed strips targets cleanly on untouched sets.
    const noBaseEx: LoggedExercise = {
      id: 'nb',
      name: 'Cable Fly',
      sets: [
        { weight: 30, reps: null, done: false, weightTarget: 35, repsTarget: 12 },
        { weight: null, reps: null, done: false, weightTarget: 35, repsTarget: 12 },
      ],
    }
    const stripped = revertExerciseToBaseline(noBaseEx, null)
    assert.equal(stripped.sets[0].weightTarget, 35, 'typed set stays untouched')
    assert.equal('weightTarget' in stripped.sets[1], false)
    assert.equal('repsTarget' in stripped.sets[1], false)
  })

  // 4. Staleness: finishing a new session of an exercise clears its old Coach adjustment
  check(() => {
    const env = makeEnv()
    install(env)

    saveCoachAdjustments([
      { name: 'Bench Press', weight: 185, reps: 10, note: 'Old bench note' },
      { name: 'Barbell Row', weight: 155, reps: 12, note: 'Old row note' },
    ])

    // Finish a new session where only Bench Press was performed (Barbell Row not performed).
    clearCoachAdjustments(['Bench Press'])
    const week2Bench: Workout = {
      id: 'w2',
      date: '2026-10-19',
      startedAt: 5000,
      endedAt: 8000,
      updatedAt: 8000,
      mesoId: meso.id,
      mesoWeek: 1,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'e3',
          name: 'Bench Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-bench',
          sets: [doneSet(190, 10), doneSet(190, 10), doneSet(190, 10)],
        },
      ],
    }
    const newBaselines = guessNextTargets({ workouts: [week1, week2Bench], finished: week2Bench, meso, unit: 'lbs' })
    saveGuesses(newBaselines)

    assert.equal(loadCoachAdjustments()['bench press'], undefined, 'old Bench Press adjustment cleared')
    assert.equal(loadCoachAdjustments()['barbell row']?.note, 'Old row note', 'unperformed exercise kept')
    assert.equal(loadGuesses()['bench press']?.weight, 195, 'new Baseline target saved')

    // A new coach refinement can then replace it without touching wt.targets.v1.
    saveCoachAdjustments([{ name: 'Bench Press', weight: 200, reps: 8, note: 'Ready for a heavier rep range' }])
    assert.equal(loadCoachAdjustments()['bench press']?.weight, 200)
    assert.equal(loadGuesses()['bench press']?.weight, 195)
  })

  // 5. Offline / no API key: Baseline targets work identically with no Coach adjustments and no dots
  check(() => {
    const env = makeEnv()
    install(env)

    const live = guessNextTargets({ workouts: [week1], finished: week1, meso, unit: 'lbs' })
    saveGuesses(live)
    // Offline: refineGuesses does not run (or fails silently), so wt.coach-targets.v1 stays absent.
    assert.equal(env.mem.has('wt.coach-targets.v1'), false)
    const baseline = mergeGuesses(live, loadGuesses())
    const effective = applyCoachAdjustments(baseline, loadCoachAdjustments())
    assert.deepEqual(effective, baseline)

    const generated = generateWorkoutExercises(
      meso,
      { weekIndex: 1, dayIndex: 0, isDeload: false, isFirstWeek: false },
      [week1],
      effective,
    )
    assert.equal(generated[0].sets[1].weightTarget, 190)
    assert.equal(generated[0].sets[1].repsTarget, 10)
    for (const ex of generated) {
      const k = ex.name.trim().toLowerCase()
      assert.equal(activeCoachAdjustment(ex, baseline[k], loadCoachAdjustments()[k]), null)
    }
  })

  console.log(`coachDot: ${n} checks passed`)
}

main()
