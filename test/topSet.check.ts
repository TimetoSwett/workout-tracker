// A top set is a heavy warm-up before the work sets. It keeps strength up but is not
// hypertrophy work, so it must not count as volume, and it must not drive the targets
// for the work sets: a 135x4 opener used to make every back-off set's target 135x8,
// and its 4 reps blocked every weight increase.
//
// Rep targets follow the weight: lifting heavier than suggested lowers the rep target,
// lighter raises it, so the effort stays about the same.
import assert from 'node:assert/strict'
import type { LoggedSet, Mesocycle, Workout } from '../src/types'
const { isHardSet, isScoringSet, isTopSet } = require('../src/records') as typeof import('../src/records')
const { topSetIndex } = require('../src/topSet') as typeof import('../src/topSet')
const { adjustedRepsTarget, shownReps, weightsFilledForward, exerciseHistory } =
  require('../src/setEntry') as typeof import('../src/setEntry')
const { guessNextTargets, mergeGuesses, coachGuessBrief } =
  require('../src/predictions') as typeof import('../src/predictions')
const { generateWorkoutExercises } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { compileWorkouts, volumeOf, setCount } = require('../src/prompts') as typeof import('../src/prompts')
const { findLogEdits } = require('../src/logReview') as typeof import('../src/logReview')

const done = (weight: number, reps: number, extra: Partial<LoggedSet> = {}): LoggedSet => ({ weight, reps, done: true, ...extra })

const meso: Mesocycle = {
  id: 'm1',
  name: 'Upper',
  unit: 'lbs',
  weeksPlanned: 5,
  deloadWeek: 4,
  days: [{ id: 'd1', label: 'Press', exercises: [{ id: 'tex-bench', name: 'Smith Machine Bench Press', sets: 4, repTarget: [8, 12] }] }],
  priorities: [],
  status: 'active',
  createdAt: 0,
  updatedAt: 0,
}

const session = (sets: LoggedSet[], date = '2026-11-29', id = 'w1'): Workout => ({
  id,
  date,
  startedAt: Date.parse(`${date}T10:00:00Z`),
  updatedAt: 0,
  mesoId: meso.id,
  mesoWeek: 1,
  mesoDayPosition: 0,
  exercises: [{ id: `e-${id}`, name: 'Smith Machine Bench Press', templateExerciseId: 'tex-bench', sets }],
})

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // --- Rep targets follow the weight -------------------------------------------------
  check(() => {
    const t = { weightTarget: 90, repsTarget: 12 }
    assert.equal(adjustedRepsTarget({ ...t, weight: null }), 12, 'nothing typed: the plan stands')
    assert.equal(adjustedRepsTarget({ ...t, weight: 90 }), 12, 'same weight: same reps')
    assert.equal(adjustedRepsTarget({ ...t, weight: 100 }), 8, 'heavier: fewer reps')
    assert.equal(adjustedRepsTarget({ ...t, weight: 80 }), 17, 'lighter: more reps')
    assert.equal(adjustedRepsTarget({ ...t, weight: 300 }), 1, 'never below one rep')
    assert.equal(adjustedRepsTarget({ ...t, weight: 5 }), 50, 'capped at 50')
    assert.equal(adjustedRepsTarget({ ...t, weight: 0 }), 12, 'zero weight is not a load to scale from')
    assert.equal(adjustedRepsTarget({ weight: 100, weightTarget: null, repsTarget: 12 }), 12, 'no weight target: nothing to scale')
    assert.equal(adjustedRepsTarget({ weight: 100, weightTarget: 90, repsTarget: null }), null)
  })

  check(() => {
    // Checking off a set writes the reps that were on screen, which is the adjusted target.
    assert.equal(shownReps({ weight: 100, reps: null, weightTarget: 90, repsTarget: 12 }), 8)
    assert.equal(shownReps({ weight: 100, reps: 10, weightTarget: 90, repsTarget: 12 }), 10, 'typed reps win')
    assert.equal(shownReps({ weight: null, reps: null, weightTarget: 90, repsTarget: 12 }), 12)
  })

  // --- What counts ---------------------------------------------------------------
  check(() => {
    const top = done(135, 4, { kind: 'top' })
    assert.equal(isTopSet(top), true)
    assert.equal(isHardSet(top), false, 'a top set is not a hard set')
    assert.equal(isScoringSet(top), true, 'a top set can still hold a strength record')
    const w = session([top, done(95, 20), done(95, 15)])
    assert.equal(volumeOf(w), 95 * 35, 'volume skips the top set')
    assert.equal(setCount(w), 2)
    const text = compileWorkouts([w], { units: 'lbs', restSeconds: 90, philosophy: 'balanced' })
    assert.match(text, /135lbsx4 \[top set\]/)
    assert.doesNotMatch(text, /135lbsx4[^,]*not completed/)
  })

  // --- Finding the top set --------------------------------------------------------
  check(() => {
    assert.equal(topSetIndex([done(95, 20), done(135, 4, { kind: 'top' })]), 1, 'an explicit label wins')
    // Older sessions were logged before the label existed. A first set that is much
    // heavier and shorter than every set after it is read as a top set.
    assert.equal(topSetIndex([done(135, 4), done(90, 18), done(90, 14)]), 0)
    assert.equal(topSetIndex([done(55, 12), done(55, 11), done(55, 9)]), -1, 'straight sets')
    assert.equal(topSetIndex([done(400, 16), done(360, 16)]), -1, 'heavier but not shorter')
    assert.equal(topSetIndex([done(100, 4), done(95, 10)]), -1, 'not heavy enough to be a different kind of set')
    assert.equal(topSetIndex([done(135, 4)]), -1, 'one set is just a set')
  })

  // --- Targets come from the work sets ---------------------------------------------
  const history = [session([done(135, 4), done(95, 20), done(95, 15), done(95, 13)])]

  check(() => {
    const [g] = guessNextTargets({ workouts: history, finished: null, meso, unit: 'lbs' })
    assert.equal(g.weight, 100, 'work sets hit 12+ on all four planned sets, so the work weight goes up')
    assert.equal(g.reps, 12)
    assert.deepEqual(g.top, { weight: 135, reps: 4 }, 'the top set carries forward as it was')
  })

  check(() => {
    const live = guessNextTargets({ workouts: history, finished: null, meso, unit: 'lbs' })
    // A stored guess (from the coach, say) has no top set. The live one fills it in.
    const merged = mergeGuesses(live, { 'smith machine bench press': { weight: 97.5, reps: 12 } })
    const sets = generateWorkoutExercises(meso, { weekIndex: 2, dayIndex: 0, isDeload: false, isFirstWeek: false }, history, merged)[0].sets
    assert.equal(sets.length, 4)
    assert.deepEqual(
      { kind: sets[0].kind, w: sets[0].weightTarget, r: sets[0].repsTarget },
      { kind: 'top', w: 135, r: 4 },
    )
    for (const s of sets.slice(1)) {
      assert.equal(s.kind, undefined)
      assert.equal(s.weightTarget, 97.5)
      assert.equal(s.repsTarget, 12)
    }
  })

  check(() => {
    // Without any guess, the plan engine reads the last session itself.
    const sets = generateWorkoutExercises(meso, { weekIndex: 2, dayIndex: 0, isDeload: false, isFirstWeek: false }, history)[0].sets
    assert.equal(sets[0].kind, 'top')
    assert.equal(sets[0].weightTarget, 135)
    assert.equal(sets[1].weightTarget, 100, 'the opener no longer blocks the increase')
    assert.equal(sets[1].repsTarget, 12)
  })

  check(() => {
    // A deload week has no heavy opener.
    const sets = generateWorkoutExercises(meso, { weekIndex: 4, dayIndex: 0, isDeload: true, isFirstWeek: false }, history)[0].sets
    assert.ok(sets.every((s) => s.kind === undefined))
    assert.equal(sets[0].weightTarget, 57.5, '60% of the work weight, not of the top set')
  })

  check(() => {
    const finished = session([done(135, 4, { kind: 'top' }), done(100, 12)], '2026-12-06', 'w2')
    const brief = coachGuessBrief([...history, finished], finished, meso.days[0].exercises, 'lbs')
    assert.match(brief, /Smith Machine Bench Press: 135x4 \(top set\), 100x12/)
    assert.match(brief, /95x20\/15\/13 \(top set 135x4\)/, 'older sessions read their unlabelled opener too')
    assert.doesNotMatch(brief, /135x4\/20/)
  })

  // --- Entry ---------------------------------------------------------------------
  check(() => {
    const sets: LoggedSet[] = [
      { weight: 135, reps: null, done: false, kind: 'top' },
      { weight: null, reps: null, done: false },
    ]
    assert.equal(weightsFilledForward(sets, 0, null), sets, 'a top set weight does not spread to the work sets')
    const work: LoggedSet[] = [
      { weight: 95, reps: null, done: false },
      { weight: 150, reps: null, done: false, kind: 'top' },
      { weight: null, reps: null, done: false },
    ]
    const next = weightsFilledForward(work, 0, null)
    assert.deepEqual(next.map((s) => s.weight), [95, 150, 95], 'a work weight skips over a top set')
  })

  check(() => {
    const later = session([done(135, 4, { kind: 'top' }), done(100, 12)], '2026-12-06', 'w2')
    const [newest] = exerciseHistory([...history, later], { name: 'Smith Machine Bench Press', templateExerciseId: 'tex-bench' }, 'active')
    assert.deepEqual(newest.sets, [{ weight: 135, reps: 4, top: true }, { weight: 100, reps: 12 }])
  })

  check(() => {
    // A labelled top set is not a typo, however far it sits from the usual weight.
    const lots = Array.from({ length: 6 }, (_, i) =>
      session([done(300, 2, { kind: 'top' }), done(95, 15), done(95, 14)], `2026-11-${10 + i}`, `r${i}`))
    const edits = findLogEdits(lots, [], 'lbs')
    assert.equal(edits.filter((e) => e.kind === 'weight').length, 0)
  })

  console.log(`topSet: ${n} checks passed`)
}

main()
