// Move an exercise to the next Meso day: eligibility, single carryover without
// stacking, unchanged history / Target / Set count (setCount.ts), Quick workout
// isolation, Deload day, Skip day in between, and end of Mesocycle.
import assert from 'node:assert/strict'
import type { ActiveWorkout, LoggedSet, Mesocycle, Workout } from '../src/types'

const {
  MOVED_TO_NEXT_DAY_REASON,
  buildMesoDayExercises,
  canMoveToNextDay,
  carriedOverExercises,
  moveExerciseToNextDay,
  movedFromDayLabel,
} = require('../src/moveExercise') as typeof import('../src/moveExercise')
const { buildSkippedWorkout, mesoPosition } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { guessNextTargets, guessesToMap } = require('../src/predictions') as typeof import('../src/predictions')
const { exerciseHistory } = require('../src/setEntry') as typeof import('../src/setEntry')
const { startQuickWorkout } = require('../src/quickWorkout') as typeof import('../src/quickWorkout')

const doneSet = (weight: number, reps: number): LoggedSet => ({ weight, reps, done: true })

function makeMeso(over: Partial<Mesocycle> = {}): Mesocycle {
  return {
    id: 'm1',
    name: 'Upper Hypertrophy',
    unit: 'lbs',
    weeksPlanned: 3,
    deloadWeek: 2,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    priorities: [],
    days: [
      {
        id: 'd1',
        label: 'Monday — Push',
        exercises: [
          { id: 'tex-bench', name: 'Bench Press', muscleGroupId: 1, sets: 2, repTarget: [8, 10] },
          { id: 'tex-incline', name: 'Incline Dumbbell Press', muscleGroupId: 1, sets: 2, repTarget: [8, 10] },
        ],
      },
      {
        id: 'd2',
        label: 'Thursday — Pull',
        exercises: [
          { id: 'tex-row', name: 'Barbell Row', muscleGroupId: 2, sets: 2, repTarget: [8, 12] },
        ],
      },
      {
        id: 'd3',
        label: 'Saturday — Legs',
        exercises: [
          { id: 'tex-squat', name: 'Back Squat', muscleGroupId: 6, sets: 3, repTarget: [6, 10] },
        ],
      },
    ],
    ...over,
  }
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Menu eligibility (planned, no done sets, not Quick workout, not already carried over) & Moved-from tag
  check(() => {
    const meso = makeMeso()
    const activeDay1: ActiveWorkout = {
      id: 'a1',
      date: '2026-10-19',
      startedAt: 1000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        { id: 'e1', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [doneSet(185, 10)] },
        { id: 'e2', name: 'Incline Dumbbell Press', templateExerciseId: 'tex-incline', sets: [{ weight: null, reps: null, done: false }] },
        { id: 'e3', name: 'Face Pull', sets: [{ weight: null, reps: null, done: false }] },
        { id: 'e4', name: 'Barbell Row', templateExerciseId: 'tex-row', sets: [{ weight: null, reps: null, done: false }] },
      ],
    }

    assert.equal(canMoveToNextDay(activeDay1, activeDay1.exercises[0], meso), false, 'has done set')
    assert.equal(canMoveToNextDay(activeDay1, activeDay1.exercises[1], meso), true, 'planned with no done sets')
    assert.equal(canMoveToNextDay(activeDay1, activeDay1.exercises[2], meso), false, 'user-added exercise')
    assert.equal(canMoveToNextDay(activeDay1, activeDay1.exercises[3], meso), false, 'already carried over from another day')
    assert.equal(movedFromDayLabel(activeDay1, activeDay1.exercises[1], meso), null)
    assert.equal(movedFromDayLabel(activeDay1, activeDay1.exercises[3], meso), 'Thursday — Pull')

    // After moving, skipReason is set and cannot be moved again.
    const moved = moveExerciseToNextDay(activeDay1.exercises[1])
    assert.equal(moved.skipReason, MOVED_TO_NEXT_DAY_REASON)
    assert.equal(moved.sets.every((s) => s.status === 'skipped' && s.done === false), true)
    assert.equal(canMoveToNextDay(activeDay1, moved, meso), false)

    // Quick workouts never show "Move to next day".
    const quick: ActiveWorkout = {
      ...startQuickWorkout('q1', '2026-10-19', 1000),
      exercises: [{ id: 'qe', name: 'Incline Dumbbell Press', templateExerciseId: 'tex-incline', sets: [{ weight: null, reps: null, done: false }] }],
    }
    assert.equal(canMoveToNextDay(quick, quick.exercises[0], meso), false)
    assert.equal(movedFromDayLabel(quick, quick.exercises[0], meso), null)

    // Still available on the very last Meso day (Meso simply ends after that workout).
    const lastDayActive: ActiveWorkout = {
      ...activeDay1,
      mesoWeek: 2,
      mesoDayPosition: 2,
      exercises: [{ id: 'el', name: 'Back Squat', templateExerciseId: 'tex-squat', sets: [{ weight: null, reps: null, done: false }] }],
    }
    assert.equal(canMoveToNextDay(lastDayActive, lastDayActive.exercises[0], meso), true)
  })

  // 2. Carries over once onto the next Meso day with history, Target, and Set count (setCount.ts) intact
  check(() => {
    const meso = makeMeso({ weeksPlanned: 4, deloadWeek: 3 })
    // Week 1: Incline Dumbbell Press hits 65x10x2 with easy check-in -> earns +1 set (2 -> 3) and +5 lbs (65 -> 70).
    const wk1Push: Workout = {
      id: 'w1-push',
      date: '2026-10-12',
      startedAt: 1000,
      endedAt: 4000,
      updatedAt: 4000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        { id: 'w1-b', name: 'Bench Press', muscleGroupId: 1, templateExerciseId: 'tex-bench', sets: [doneSet(185, 10), doneSet(185, 10)] },
        {
          id: 'w1-i',
          name: 'Incline Dumbbell Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-incline',
          sets: [doneSet(65, 10), doneSet(65, 10)],
          soreness: 0,
          jointPain: 0,
          pump: 1,
          workload: 1,
        },
      ],
    }
    const wk1Pull: Workout = {
      id: 'w1-pull',
      date: '2026-10-15',
      startedAt: 2000,
      endedAt: 5000,
      updatedAt: 5000,
      name: 'Thursday — Pull',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 1,
      exercises: [{ id: 'w1-r', name: 'Barbell Row', muscleGroupId: 2, templateExerciseId: 'tex-row', sets: [doneSet(155, 12), doneSet(155, 12)] }],
    }
    const wk1Legs: Workout = {
      id: 'w1-legs',
      date: '2026-10-17',
      startedAt: 3000,
      endedAt: 6000,
      updatedAt: 6000,
      name: 'Saturday — Legs',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 2,
      exercises: [{ id: 'w1-s', name: 'Back Squat', muscleGroupId: 6, templateExerciseId: 'tex-squat', sets: [doneSet(225, 10), doneSet(225, 10), doneSet(225, 10)] }],
    }

    // Week 2 Day 1 (Push): Bench Press done, Incline Dumbbell Press moved to next day.
    const wk2Push: Workout = {
      id: 'w2-push',
      date: '2026-10-19',
      startedAt: 10_000,
      endedAt: 13_000,
      updatedAt: 13_000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 1,
      mesoDayPosition: 0,
      exercises: [
        { id: 'w2-b', name: 'Bench Press', muscleGroupId: 1, templateExerciseId: 'tex-bench', sets: [doneSet(190, 10), doneSet(190, 10)] },
        moveExerciseToNextDay({
          id: 'w2-i',
          name: 'Incline Dumbbell Press',
          muscleGroupId: 1,
          templateExerciseId: 'tex-incline',
          sets: [{ weight: 40, reps: null, done: false, weightTarget: 70, repsTarget: 10 }],
        }),
      ],
    }

    const workouts = [wk1Push, wk1Pull, wk1Legs, wk2Push]
    const pos = mesoPosition(meso, workouts)
    assert.deepEqual([pos.weekIndex, pos.dayIndex, pos.isDeload], [1, 1, false])

    const guesses = guessesToMap(guessNextTargets({ workouts, finished: wk2Push, meso, unit: 'lbs' }))
    assert.equal(guesses['incline dumbbell press'].weight, 70, 'moving did not lower Baseline target')

    const day2Exercises = buildMesoDayExercises(meso, pos, workouts, guesses)
    assert.deepEqual(
      day2Exercises.map((e) => [e.name, e.templateExerciseId]),
      [
        ['Barbell Row', 'tex-row'],
        ['Incline Dumbbell Press', 'tex-incline'],
      ],
    )
    const carried = day2Exercises[1]
    assert.equal(carried.sets.length, 3, 'Set count from setCount.ts (+1 set from wk1 check-in) still applies')
    assert.equal(carried.sets[0].weightTarget, 70, 'Target unchanged from wk1 progression')
    assert.equal(carried.sets[0].repsTarget, 10)
    assert.equal(
      movedFromDayLabel({ mesoId: meso.id, mesoDayPosition: pos.dayIndex }, carried, meso),
      'Monday — Push',
    )
    // Exercise history still sees Week 1 and omits the moved/skipped Week 2 Day 1 entry.
    const hist = exerciseHistory(workouts, carried, 'active-day2')
    assert.deepEqual(hist.map((s) => s.workoutId), ['w1-push'])

    // Carries over ONLY ONCE: if skipped/moved again on Day 2, it does NOT carry over to Day 3.
    const wk2Pull: Workout = {
      id: 'w2-pull',
      date: '2026-10-22',
      startedAt: 20_000,
      endedAt: 23_000,
      updatedAt: 23_000,
      name: 'Thursday — Pull',
      mesoId: meso.id,
      mesoWeek: 1,
      mesoDayPosition: 1,
      exercises: [
        { id: 'w2-r', name: 'Barbell Row', muscleGroupId: 2, templateExerciseId: 'tex-row', sets: [doneSet(160, 12), doneSet(160, 12)] },
        moveExerciseToNextDay(carried), // skipped/moved a second time on Day 2
      ],
    }
    const day3Pos = mesoPosition(meso, [...workouts, wk2Pull])
    assert.deepEqual([day3Pos.weekIndex, day3Pos.dayIndex], [1, 2])
    const day3Exercises = buildMesoDayExercises(meso, day3Pos, [...workouts, wk2Pull])
    assert.deepEqual(
      day3Exercises.map((e) => e.name),
      ['Back Squat'],
      'carried-over exercise does not carry over a second time or stack up',
    )

    // Even when the exercise's next scheduled appearance in meso.days would be next week's Deload,
    // carrying over onto a non-deload day keeps the non-deload Target (70, not deload 40).
    const preDeloadMeso = makeMeso({ weeksPlanned: 3, deloadWeek: 2 })
    const deloadGuesses = guessesToMap(guessNextTargets({ workouts, finished: wk2Push, meso: preDeloadMeso, unit: 'lbs' }))
    assert.equal(deloadGuesses['incline dumbbell press'].weight, 40)
    const preDeloadDay2 = buildMesoDayExercises(preDeloadMeso, pos, workouts, deloadGuesses)
    assert.equal(preDeloadDay2[1].sets[0].weightTarget, 70, 'non-deload carryover keeps non-deload Target')
    assert.equal(preDeloadDay2[1].sets.length, 3)
  })

  // 3. Quick workouts never carry over anything and never block a Meso carryover
  check(() => {
    const meso = makeMeso()
    const day1: Workout = {
      id: 'd1',
      date: '2026-10-19',
      startedAt: 1000,
      endedAt: 4000,
      updatedAt: 4000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        { id: 'b', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [doneSet(185, 10)] },
        moveExerciseToNextDay({ id: 'i', name: 'Incline Dumbbell Press', templateExerciseId: 'tex-incline', sets: [{ weight: null, reps: null, done: false }] }),
      ],
    }
    const quickBetween: Workout = {
      ...startQuickWorkout('q-mid', '2026-10-20', 5000),
      endedAt: 6000,
      updatedAt: 6000,
      exercises: [
        moveExerciseToNextDay({ id: 'q-ex', name: 'Back Squat', templateExerciseId: 'tex-squat', sets: [{ weight: null, reps: null, done: false }] }),
      ],
    }
    // Quick workout alone carries nothing over.
    assert.deepEqual(carriedOverExercises(meso, mesoPosition(meso, [quickBetween]), [quickBetween]), [])
    // Quick workout between Day 1 and Day 2 does not inject its own exercises and does not wipe Day 1's carryover.
    const pos = mesoPosition(meso, [day1, quickBetween])
    const carried = carriedOverExercises(meso, pos, [day1, quickBetween])
    assert.deepEqual(carried.map((e) => e.name), ['Incline Dumbbell Press'])
  })

  // 4. Deload day never receives carried-over exercises; Skip day in between consumes the carryover; completed meso drops it
  check(() => {
    const meso = makeMeso({ weeksPlanned: 2, deloadWeek: 1 })
    const wk1Push: Workout = {
      id: 'w1-0',
      date: '2026-10-12',
      startedAt: 1000,
      updatedAt: 1000,
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [
        { id: 'b', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [doneSet(185, 10)] },
        moveExerciseToNextDay({ id: 'i', name: 'Incline Dumbbell Press', templateExerciseId: 'tex-incline', sets: [{ weight: null, reps: null, done: false }] }),
      ],
    }

    // Skip day in between (Day 2 skipped) consumes Day 1's carryover so Day 3 gets nothing.
    const skippedDay2 = buildSkippedWorkout(meso, mesoPosition(meso, [wk1Push]), 2000, 'w1-skip', 'No time')
    const day3Pos = mesoPosition(meso, [wk1Push, skippedDay2])
    assert.deepEqual([day3Pos.weekIndex, day3Pos.dayIndex], [0, 2])
    assert.deepEqual(
      carriedOverExercises(meso, day3Pos, [wk1Push, skippedDay2]),
      [],
      'Skip day consumes carryover',
    )

    // Moving an exercise on the last regular day before a Deload week does NOT carry onto Deload.
    const wk1LegsMoved: Workout = {
      id: 'w1-2',
      date: '2026-10-17',
      startedAt: 3000,
      updatedAt: 3000,
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 2,
      exercises: [
        moveExerciseToNextDay({ id: 'sq', name: 'Back Squat', templateExerciseId: 'tex-squat', sets: [{ weight: null, reps: null, done: false }] }),
      ],
    }
    const deloadPos = mesoPosition(meso, [wk1Push, skippedDay2, wk1LegsMoved])
    assert.equal(deloadPos.isDeload, true)
    assert.deepEqual(
      carriedOverExercises(meso, deloadPos, [wk1Push, skippedDay2, wk1LegsMoved]),
      [],
      'never carries over onto a Deload day',
    )

    // Completed Mesocycle carries nothing over.
    const endedMeso: Mesocycle = { ...meso, status: 'complete' }
    assert.deepEqual(carriedOverExercises(endedMeso, { weekIndex: 0, dayIndex: 1, isDeload: false, isFirstWeek: true }, [wk1Push]), [])
  })

  console.log(`moveToNextDay: ${n} checks passed`)
}

main()
