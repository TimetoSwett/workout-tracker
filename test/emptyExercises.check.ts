// Empty planned exercises on Finish: prompt detection, bulk skip with one reason,
// dropping empty user-added exercises, Quick workouts never prompting, whole-day
// skip when every exercise in a Meso day is skipped, and proof that skipped
// exercises never count as a performance or break next targets / progression.
import assert from 'node:assert/strict'
import type { ActiveWorkout, Mesocycle, Workout } from '../src/types'

const { emptyPlannedExercises, prepareWorkoutForFinish, skipEmptyPlanned } =
  require('../src/skipExercise') as typeof import('../src/skipExercise')
const { startQuickWorkout } = require('../src/quickWorkout') as typeof import('../src/quickWorkout')
const { generateWorkoutExercises, mesoPosition } =
  require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { coachGuessBrief, exercisesToGuess, guessNextTargets, guessesToMap } =
  require('../src/predictions') as typeof import('../src/predictions')
const { exerciseHistory } = require('../src/setEntry') as typeof import('../src/setEntry')
const { isHardSet, isScoringSet, isScoringWorkout } =
  require('../src/records') as typeof import('../src/records')

function makeMeso(): Mesocycle {
  return {
    id: 'meso-1',
    name: 'Upper Hypertrophy',
    unit: 'lbs',
    weeksPlanned: 4,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    priorities: [],
    days: [
      {
        id: 'day-1',
        label: 'Monday — Push',
        exercises: [
          { id: 'tex-bench', name: 'Bench Press', muscleGroupId: 1, sets: 2, repTarget: [8, 10] },
          { id: 'tex-incline', name: 'Incline Dumbbell Press', muscleGroupId: 1, sets: 2, repTarget: [8, 10] },
        ],
      },
    ],
  }
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Detecting empty planned exercises vs done, already skipped, user-added, and Quick workouts
  check(() => {
    const active: ActiveWorkout = {
      id: 'act-1',
      date: '2026-10-20',
      startedAt: 1000,
      name: 'Monday — Push',
      mesoId: 'meso-1',
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'ex-done',
          name: 'Bench Press',
          templateExerciseId: 'tex-bench',
          sets: [{ weight: 185, reps: 10, done: true }, { weight: null, reps: null, done: false }],
        },
        {
          id: 'ex-untouched',
          name: 'Incline Dumbbell Press',
          templateExerciseId: 'tex-incline',
          sets: [{ weight: null, reps: null, done: false, weightTarget: 65, repsTarget: 10 }],
        },
        {
          id: 'ex-typed-not-done',
          name: 'Cable Fly',
          templateExerciseId: 'tex-fly',
          sets: [{ weight: 30, reps: 12, done: false }],
        },
        {
          id: 'ex-already-skipped',
          name: 'Lateral Raise',
          templateExerciseId: 'tex-lat',
          skipReason: 'Still sore',
          sets: [{ weight: null, reps: null, done: false, status: 'skipped' }],
        },
        {
          id: 'ex-user-added-empty',
          name: 'Face Pull',
          sets: [{ weight: null, reps: null, done: false }],
        },
      ],
    }

    assert.deepEqual(
      emptyPlannedExercises(active).map((ex) => ex.id),
      ['ex-untouched', 'ex-typed-not-done'],
    )

    // Quick workouts never prompt, even if exercises are empty.
    const quick: ActiveWorkout = {
      ...startQuickWorkout('q-1', '2026-10-20', 1000),
      exercises: [{ id: 'qe-1', name: 'Bench Press', sets: [{ weight: null, reps: null, done: false }] }],
    }
    assert.deepEqual(emptyPlannedExercises(quick), [])
    assert.equal(prepareWorkoutForFinish(quick, 2000), null)
  })

  // 2. Partial finish: empty planned exercises skipped with one reason; empty user-added drops
  check(() => {
    const active: ActiveWorkout = {
      id: 'act-2',
      date: '2026-10-20',
      startedAt: 1000,
      name: 'Monday — Push',
      mesoId: 'meso-1',
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'ex-done',
          name: 'Bench Press',
          templateExerciseId: 'tex-bench',
          sets: [{ weight: 185, reps: 10, done: true }, { weight: null, reps: null, done: false }],
        },
        {
          id: 'ex-missed',
          name: 'Incline Dumbbell Press',
          templateExerciseId: 'tex-incline',
          sets: [{ weight: 40, reps: null, done: false, weightTarget: 65, repsTarget: 10 }],
        },
        {
          id: 'ex-already-skipped',
          name: 'Lateral Raise',
          templateExerciseId: 'tex-lat',
          skipReason: 'Still sore',
          sets: [{ weight: null, reps: null, done: false, status: 'skipped' }],
        },
        {
          id: 'ex-user-empty',
          name: 'Face Pull',
          sets: [{ weight: null, reps: null, done: false }],
        },
        {
          id: 'ex-user-done',
          name: 'Ab Wheel Rollout',
          sets: [{ weight: 0, reps: 12, done: true }],
        },
      ],
    }

    const snapshot = JSON.stringify(active)
    const finished = prepareWorkoutForFinish(active, 5000, 'No time')
    assert.equal(JSON.stringify(active), snapshot, 'active workout is not mutated')
    assert.ok(finished)
    assert.equal(finished!.status, undefined, 'performed workout is not marked skipped')
    assert.equal(finished!.skipReason, undefined)
    assert.deepEqual(
      finished!.exercises.map((ex) => ex.id),
      ['ex-done', 'ex-missed', 'ex-already-skipped', 'ex-user-done'],
    )
    const missed = finished!.exercises.find((ex) => ex.id === 'ex-missed')!
    assert.equal(missed.skipReason, 'No time')
    assert.equal(missed.sets.every((s) => s.status === 'skipped' && s.done === false), true)
    assert.equal(isScoringSet(missed.sets[0]), false)
    assert.equal(isHardSet(missed.sets[0]), false)
    // Earlier per-exercise skip reason is kept untouched.
    assert.equal(finished!.exercises.find((ex) => ex.id === 'ex-already-skipped')!.skipReason, 'Still sore')
    // Performed exercise trimmed empty trailing set.
    assert.equal(finished!.exercises.find((ex) => ex.id === 'ex-done')!.sets.length, 1)
  })

  // 3. Every exercise in a Meso day left empty -> whole Meso day saved as skipped, keeping exercises
  check(() => {
    const active: ActiveWorkout = {
      id: 'act-3',
      date: '2026-10-20',
      startedAt: 1000,
      name: 'Monday — Push',
      mesoId: 'meso-1',
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'ex-1',
          name: 'Bench Press',
          templateExerciseId: 'tex-bench',
          skipReason: 'Still sore',
          sets: [{ weight: null, reps: null, done: false, status: 'skipped' }],
        },
        {
          id: 'ex-2',
          name: 'Incline Dumbbell Press',
          templateExerciseId: 'tex-incline',
          sets: [{ weight: null, reps: null, done: false }],
        },
        {
          id: 'ex-extra-empty',
          name: 'Face Pull',
          sets: [{ weight: null, reps: null, done: false }],
        },
      ],
    }

    const finished = prepareWorkoutForFinish(active, 6000, 'No time')
    assert.ok(finished)
    assert.equal(finished!.status, 'skipped')
    assert.equal(finished!.skipReason, 'No time')
    assert.equal(isScoringWorkout(finished!), false)
    assert.deepEqual(
      finished!.exercises.map((ex) => [ex.id, ex.skipReason]),
      [
        ['ex-1', 'Still sore'],
        ['ex-2', 'No time'],
      ],
    )
    // skipEmptyPlanned is a no-op when none are empty.
    assert.equal(skipEmptyPlanned({ ...active, exercises: [active.exercises[0]] }, 'No time').exercises[0].skipReason, 'Still sore')
  })

  // 4. Skipped exercises never lower targets, block same-muscle progression, or enter exercise history
  check(() => {
    const meso = makeMeso()
    const week1: Workout = {
      id: 'w1',
      date: '2026-10-12',
      startedAt: 1000,
      endedAt: 4000,
      updatedAt: 4000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'w1-bench',
          name: 'Bench Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-bench',
          sets: [
            { weight: 185, reps: 10, done: true },
            { weight: 185, reps: 10, done: true },
          ],
        },
        {
          id: 'w1-incline',
          name: 'Incline Dumbbell Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-incline',
          sets: [
            { weight: 65, reps: 10, done: true },
            { weight: 65, reps: 10, done: true },
          ],
        },
      ],
    }

    // Week 2: Bench Press performed (190x10x2), Incline left empty (even with a low typed weight) and skipped on Finish.
    const week2Active: ActiveWorkout = {
      id: 'w2',
      date: '2026-10-19',
      startedAt: 5000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 1,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'w2-bench',
          name: 'Bench Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-bench',
          sets: [
            { weight: 190, reps: 10, done: true },
            { weight: 190, reps: 10, done: true },
          ],
        },
        {
          id: 'w2-incline',
          name: 'Incline Dumbbell Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-incline',
          sets: [
            { weight: 40, reps: 3, done: false, weightTarget: 70, repsTarget: 10 },
            { weight: null, reps: null, done: false, weightTarget: 70, repsTarget: 10 },
          ],
        },
      ],
    }

    const week2 = prepareWorkoutForFinish(week2Active, 9000, 'No time')!
    assert.equal(week2.status, undefined)

    // mesoEngine.ts ignores the skipped Incline Dumbbell Press and keeps progression from week 1 (65 -> 70)
    // while advancing Bench Press from week 2 (190 -> 195).
    const workouts = [week1, week2]
    const week3Pos = mesoPosition(meso, workouts)
    assert.equal(week3Pos.weekIndex, 2)
    const week3Ex = generateWorkoutExercises(meso, week3Pos, workouts)
    assert.equal(week3Ex[0].sets[0].weightTarget, 195)
    assert.equal(week3Ex[1].sets[0].weightTarget, 70)

    // predictions.ts ignores the skipped exercise: does not lower Incline (stays 70 from week 1)
    // and does not falsely trigger muscleMissed on Chest (Bench still advances to 195).
    const guesses = guessesToMap(guessNextTargets({ workouts, finished: week2, meso, unit: 'lbs' }))
    assert.equal(guesses['bench press']?.weight, 195)
    assert.equal(guesses['bench press']?.reps, 10)
    assert.equal(guesses['incline dumbbell press']?.weight, 70)
    assert.equal(guesses['incline dumbbell press']?.reps, 10)

    // Coach guess brief omits the skipped exercise from FINISHED.
    const brief = coachGuessBrief(workouts, week2, exercisesToGuess(meso, week2), 'lbs')
    const finishedSection = brief.split('\nHISTORY\n')[0]
    assert.match(finishedSection, /Bench Press: 190x10, 190x10/)
    assert.doesNotMatch(finishedSection, /Incline Dumbbell Press/)

    // Exercise history omits the skipped week 2 entry and keeps week 1.
    const hist = exerciseHistory(workouts, { name: 'Incline Dumbbell Press', templateExerciseId: 'tex-incline' }, 'active-now')
    assert.deepEqual(hist.map((s) => s.workoutId), ['w1'])
  })

  // 5. Whole Meso day skipped on Finish still advances Next meso day and keeps prior progression intact
  check(() => {
    const meso = makeMeso()
    const week1: Workout = {
      id: 'w1',
      date: '2026-10-12',
      startedAt: 1000,
      endedAt: 4000,
      updatedAt: 4000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        {
          id: 'w1-bench',
          name: 'Bench Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-bench',
          sets: [
            { weight: 185, reps: 10, done: true },
            { weight: 185, reps: 10, done: true },
          ],
        },
        {
          id: 'w1-incline',
          name: 'Incline Dumbbell Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-incline',
          sets: [
            { weight: 65, reps: 10, done: true },
            { weight: 65, reps: 10, done: true },
          ],
        },
      ],
    }
    const week2Empty: ActiveWorkout = {
      id: 'w2-skip',
      date: '2026-10-19',
      startedAt: 5000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 1,
      mesoDayPosition: 0,
      exercises: [
        { id: 'w2-b', name: 'Bench Press', muscleGroupId: 1, templateExerciseId: 'tex-bench', sets: [{ weight: null, reps: null, done: false }] },
        { id: 'w2-i', name: 'Incline Dumbbell Press', muscleGroupId: 1, templateExerciseId: 'tex-incline', sets: [{ weight: null, reps: null, done: false }] },
      ],
    }
    const week2 = prepareWorkoutForFinish(week2Empty, 6000, 'Low energy')!
    assert.equal(week2.status, 'skipped')
    assert.equal(week2.skipReason, 'Low energy')

    const workouts = [week1, week2]
    const week3Pos = mesoPosition(meso, workouts)
    assert.equal(week3Pos.weekIndex, 2)
    const week3Ex = generateWorkoutExercises(meso, week3Pos, workouts)
    assert.equal(week3Ex[0].sets[0].weightTarget, 190)
    assert.equal(week3Ex[1].sets[0].weightTarget, 70)

    const guesses = guessesToMap(guessNextTargets({ workouts, finished: null, meso, unit: 'lbs' }))
    assert.equal(guesses['bench press']?.weight, 190)
    assert.equal(guesses['incline dumbbell press']?.weight, 70)
  })

  console.log(`emptyExercises: ${n} checks passed`)
}

main()
