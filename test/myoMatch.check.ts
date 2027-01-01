// Myo-rep match sets: marking rules, mini-set progress & defaults, Finish cleanup,
// display formatting in log/History/prompts, unchanged targets & progression, and
// wire/backup round-trips across unit pairings.
import assert from 'node:assert/strict'
import type { ActiveWorkout, LoggedSet, Mesocycle, Workout } from '../src/types'

const {
  addMiniSet,
  canMarkMyoMatch,
  completesMatch,
  cleanMyoRepsForFinish,
  defaultMiniSetReps,
  formatMyoSet,
  isMyoMatch,
  myoProgress,
  removeMiniSet,
  toggleMyoMatch,
} = require('../src/myoMatch') as typeof import('../src/myoMatch')
const { prepareWorkoutForFinish } = require('../src/skipExercise') as typeof import('../src/skipExercise')
const { generateWorkoutExercises, mesoPosition } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { guessNextTargets } = require('../src/predictions') as typeof import('../src/predictions')
const { compileWorkouts, setCount, volumeOf } = require('../src/prompts') as typeof import('../src/prompts')
const { hardSetReps, hardSetValue, isHardSet, isScoringSet, liftRecords } = require('../src/records') as typeof import('../src/records')
const { decodeWorkout, encodeWorkout } = require('../src/weightWire') as typeof import('../src/weightWire')
const { exportWorkoutBackup, importWorkoutBackup } = require('../src/workoutBackup') as typeof import('../src/workoutBackup')

const meso: Mesocycle = {
  id: 'm1',
  name: 'Hypertrophy',
  unit: 'lbs',
  weeksPlanned: 4,
  status: 'active',
  createdAt: 1,
  updatedAt: 1,
  priorities: [],
  days: [
    {
      id: 'd1',
      label: 'Arms',
      exercises: [
        { id: 'tex-curl', name: 'Dumbbell Curl', muscleGroupId: 4, sets: 2, repTarget: [8, 12] },
      ],
    },
  ],
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Marking rules: undone work sets only; never together with kind: 'top'; turning off clears myoReps
  check(() => {
    const undoneWork: LoggedSet = { weight: 50, reps: 12, done: false }
    const doneWork: LoggedSet = { weight: 50, reps: 12, done: true }
    const topSet: LoggedSet = { weight: 70, reps: 4, done: false, kind: 'top' }

    assert.equal(canMarkMyoMatch(undoneWork), true)
    assert.equal(canMarkMyoMatch(doneWork), false)
    assert.equal(canMarkMyoMatch(topSet), false)

    const marked = toggleMyoMatch(undoneWork)
    assert.equal(isMyoMatch(marked), true)
    assert.deepEqual(marked.myoReps, [])
    assert.equal(marked.kind, undefined)

    const cleared = toggleMyoMatch({ ...marked, myoReps: [4, 4] })
    assert.equal(isMyoMatch(cleared), false)
    assert.equal('myoReps' in cleared, false)

    // Done work set and top set refuse toggle-on.
    assert.equal(toggleMyoMatch(doneWork), doneWork)
    assert.equal(toggleMyoMatch(topSet), topSet)

    // Even if corrupt data carried both kind: 'top' and myoReps, top wins and finish cleans it.
    const corrupt = { weight: 70, reps: 4, done: true, kind: 'top' as const, myoReps: [2, 2] }
    assert.equal(isMyoMatch(corrupt), false)
    const cleaned = cleanMyoRepsForFinish(corrupt)
    assert.equal(cleaned.kind, 'top')
    assert.equal('myoReps' in cleaned, false)
  })

  // 2. Mini-set tracking: progress, default reps capped at activation reps, matching & going over
  check(() => {
    let s: LoggedSet = { weight: 50, reps: 12, done: true, myoReps: [] }
    assert.deepEqual(myoProgress(s), { target: 12, done: 0, remaining: 12, matched: false })
    assert.equal(defaultMiniSetReps(s), 12)
    assert.equal(formatMyoSet(s, 'lbs'), null, 'no mini-sets logged yet')

    s = addMiniSet(s, 4)
    s = addMiniSet(s, 4)
    assert.deepEqual(myoProgress(s), { target: 12, done: 8, remaining: 4, matched: false })
    assert.equal(defaultMiniSetReps(s), 4)
    assert.equal(formatMyoSet(s, 'lbs'), '12 + 4·4 @ 50 lbs')

    s = addMiniSet(s, 4)
    assert.deepEqual(myoProgress(s), { target: 12, done: 12, remaining: 0, matched: true })
    assert.equal(defaultMiniSetReps(s), null, 'matched stops the prompt')
    assert.equal(formatMyoSet(s, 'lbs'), '12 + 4·4·4 @ 50 lbs')

    // Going over is allowed and stops the prompt.
    let over: LoggedSet = { weight: 50, reps: 12, done: true, myoReps: [5, 5] }
    over = addMiniSet(over, 4)
    assert.deepEqual(myoProgress(over), { target: 12, done: 14, remaining: 0, matched: true })
    assert.equal(defaultMiniSetReps(over), null)
    assert.equal(formatMyoSet(over, 'lbs'), '12 + 5·5·4 @ 50 lbs')

    // Removing a mini-set restores remaining reps; non-positive/non-integer values are ignored.
    const removed = removeMiniSet(s, 2)
    assert.deepEqual(removed.myoReps, [4, 4])
    assert.equal(defaultMiniSetReps(removed), 4)
    assert.equal(addMiniSet(removed, 0), removed)
    assert.equal(addMiniSet(removed, -2), removed)
    assert.equal(addMiniSet(removed, 2.5), removed)
  })

  // 3. Empty myoReps: [] is removed on Finish; non-empty myoReps is kept
  check(() => {
    const active: ActiveWorkout = {
      id: 'a1',
      date: '2026-10-20',
      startedAt: 1000,
      name: 'Arms',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'e1',
          name: 'Dumbbell Curl',
          muscleGroupId: 4,
          templateExerciseId: 'tex-curl',
          sets: [
            { weight: 50, reps: 12, done: true, myoReps: [] },
            { weight: 50, reps: 12, done: true, myoReps: [4, 4, 4] },
          ],
        },
      ],
    }
    const finished = prepareWorkoutForFinish(active, 2000)!
    assert.equal('myoReps' in finished.exercises[0].sets[0], false, 'empty [] removed on Finish')
    assert.deepEqual(finished.exercises[0].sets[1].myoReps, [4, 4, 4])
  })

  // 4. Coach text (prompts.ts) displays "12 + 4·4·4 @ 50 lbs" without changing set counts or volume
  check(() => {
    const plain: Workout = {
      id: 'w-plain',
      date: '2026-10-20',
      startedAt: 1000,
      endedAt: 3000,
      updatedAt: 3000,
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'e1',
          name: 'Dumbbell Curl',
          muscleGroupId: 4,
          templateExerciseId: 'tex-curl',
          sets: [
            { weight: 50, reps: 12, done: true },
            { weight: 50, reps: 12, done: true },
          ],
        },
      ],
    }
    const withMyo: Workout = {
      ...plain,
      id: 'w-myo',
      exercises: [
        {
          ...plain.exercises[0],
          sets: [
            { weight: 50, reps: 12, done: true },
            { weight: 50, reps: 12, done: true, myoReps: [4, 4, 4] },
          ],
        },
      ],
    }

    const settings = { units: 'lbs', restSeconds: 90, philosophy: 'hypertrophy' } as const
    const coachText = compileWorkouts([withMyo], settings, [meso])
    assert.match(coachText, /12 \+ 4·4·4 @ 50 lbs/)
    assert.match(coachText, /Session summary: 3 hard sets/)

    // Targets, Set count and records stay identical to a plain work set. Stats count the
    // myo-match set as 2 hard sets (3 mini-sets) and add the mini-set reps to volume.
    assert.equal(setCount(withMyo), setCount(plain) + 1)
    assert.equal(volumeOf(withMyo), volumeOf(plain) + 50 * 12)
    assert.equal(isHardSet(withMyo.exercises[0].sets[1]), isHardSet(plain.exercises[0].sets[1]))
    assert.equal(isScoringSet(withMyo.exercises[0].sets[1]), isScoringSet(plain.exercises[0].sets[1]))
    assert.deepEqual(liftRecords([withMyo]), liftRecords([plain]))

    const nextPlain = generateWorkoutExercises(meso, mesoPosition(meso, [plain]), [plain])
    const nextMyo = generateWorkoutExercises(meso, mesoPosition(meso, [withMyo]), [withMyo])
    assert.equal(nextMyo[0].sets.length, nextPlain[0].sets.length)
    assert.equal(nextMyo[0].sets[0].weightTarget, nextPlain[0].sets[0].weightTarget)
    assert.equal(nextMyo[0].sets[0].repsTarget, nextPlain[0].sets[0].repsTarget)
    assert.equal(nextMyo[0].sets[0].weightTarget, 55)

    const guessPlain = guessNextTargets({ workouts: [plain], finished: plain, meso, unit: 'lbs' })
    const guessMyo = guessNextTargets({ workouts: [withMyo], finished: withMyo, meso, unit: 'lbs' })
    assert.deepEqual(guessMyo, guessPlain)
  })

  // 5. Wire & backup round-trips across all unit pairings leave myoReps unchanged, and old data loads fine
  check(() => {
    const workout: Workout = {
      id: 'w-wire',
      date: '2026-10-20',
      startedAt: 1000,
      endedAt: 3000,
      updatedAt: 3000,
      exercises: [
        {
          id: 'e1',
          name: 'Dumbbell Curl',
          sets: [
            { weight: 50, reps: 12, done: true }, // old-style set without myoReps
            { weight: 50, reps: 12, done: true, myoReps: [4, 4, 4] },
          ],
        },
      ],
    }

    const pairs: Array<['lbs' | 'kg', 'lbs' | 'kg']> = [
      ['lbs', 'lbs'],
      ['lbs', 'kg'],
      ['kg', 'lbs'],
      ['kg', 'kg'],
    ]
    for (const [from, to] of pairs) {
      const wire = JSON.parse(JSON.stringify(encodeWorkout(workout, from)))
      const decoded = decodeWorkout(wire, to)
      assert.equal('myoReps' in decoded.exercises[0].sets[0], false, `${from}->${to}: old set stays without myoReps`)
      assert.deepEqual(decoded.exercises[0].sets[1].myoReps, [4, 4, 4], `${from}->${to}: myoReps unchanged`)
      if (from === to) {
        assert.equal(decoded.exercises[0].sets[1].weight, 50)
      } else {
        assert.notEqual(decoded.exercises[0].sets[1].weight, 50, `${from}->${to}: weight converted`)
      }

      const backup = JSON.parse(JSON.stringify(exportWorkoutBackup([workout], from)))
      const [restored] = importWorkoutBackup(backup, to)
      assert.deepEqual(restored.exercises[0].sets[1].myoReps, [4, 4, 4], `backup ${from}->${to}: myoReps unchanged`)
    }
  })

  // 6. The mini-set that completes the match (and only that one) ends the set, so normal rest starts
  check(() => {
    const activation: LoggedSet = { weight: 50, reps: 12, done: true, myoReps: [4, 4] }
    const matched = addMiniSet(activation, 4)
    assert.equal(completesMatch(activation, matched), true, 'last mini-set completes the match')
    assert.equal(completesMatch(activation, addMiniSet(activation, 2)), false, 'still short: no normal rest yet')
    assert.equal(completesMatch(matched, addMiniSet(matched, 3)), false, 'going over after a match does not restart rest')
    const notChecked: LoggedSet = { weight: 50, reps: 12, done: false, myoReps: [4, 4] }
    assert.equal(completesMatch(notChecked, addMiniSet(notChecked, 4)), false, 'activation set not checked off')
  })

  // 7. Stats: a myo-match set with 2+ mini-sets is worth 2 hard sets; its mini-set reps count
  check(() => {
    assert.equal(hardSetValue({ weight: 50, reps: 12, done: true }), 1)
    assert.equal(hardSetValue({ weight: 50, reps: 12, done: true, myoReps: [12] }), 1, 'one mini-set is still one set')
    assert.equal(hardSetValue({ weight: 50, reps: 12, done: true, myoReps: [4, 4, 4] }), 2)
    assert.equal(hardSetValue({ weight: 50, reps: 12, done: false, myoReps: [4, 4, 4] }), 0, 'not checked off counts nothing')
    assert.equal(hardSetValue({ weight: 80, reps: 4, done: true, kind: 'top' }), 0, 'top set still counts nothing')
    assert.equal(hardSetReps({ weight: 50, reps: 12, done: true, myoReps: [4, 4, 4] }), 24)
  })

  console.log(`myoMatch: ${n} checks passed`)
}

main()
