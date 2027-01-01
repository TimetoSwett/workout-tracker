// Read-only preview of upcoming Meso days in MesocyclesView: week grouping from
// mesoPosition, Deload week marking & load reduction, Baseline + Coach adjustment
// layering matching LogView, and strict read-only guarantees.
import assert from 'node:assert/strict'
import type { LoggedSet, Mesocycle, Workout } from '../src/types'
import { install, makeEnv } from './idbEnv'

const { upcomingMesoWeeks, previewUpcomingDay } =
  require('../src/upcomingMeso') as typeof import('../src/upcomingMeso')

const doneSet = (weight: number, reps: number, extra: Partial<LoggedSet> = {}): LoggedSet => ({
  weight,
  reps,
  done: true,
  ...extra,
})

function makeMeso(over: Partial<Mesocycle> = {}): Mesocycle {
  return {
    id: 'm1',
    name: 'Upper Hypertrophy',
    unit: 'lbs',
    weeksPlanned: 3,
    deloadWeek: 2,
    startDate: '2026-10-19', // Monday
    trainingWeekdays: [1, 4], // Mon, Thu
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
          { id: 'tex-fly', name: 'Chest Fly', muscleGroupId: 1, sets: 2, repTarget: [10, 12] },
        ],
      },
      {
        id: 'd2',
        label: 'Thursday — Pull',
        exercises: [
          { id: 'tex-row', name: 'Barbell Row', muscleGroupId: 2, sets: 3, repTarget: [8, 12] },
        ],
      },
    ],
    ...over,
  }
}

const week1Push: Workout = {
  id: 'w1',
  date: '2026-10-19',
  startedAt: 1000,
  endedAt: 4000,
  updatedAt: 4000,
  mesoId: 'm1',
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
      name: 'Chest Fly',
      muscleGroupId: 1,
      templateExerciseId: 'tex-fly',
      sets: [doneSet(30, 12), doneSet(30, 12)],
    },
  ],
}

const week1Pull: Workout = {
  id: 'w2',
  date: '2026-10-22',
  startedAt: 5000,
  endedAt: 8000,
  updatedAt: 8000,
  mesoId: 'm1',
  mesoWeek: 0,
  mesoDayPosition: 1,
  exercises: [
    {
      id: 'e3',
      name: 'Barbell Row',
      muscleGroupId: 2,
      templateExerciseId: 'tex-row',
      sets: [doneSet(155, 12), doneSet(155, 12), doneSet(155, 12)],
    },
  ],
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Week grouping from mesoPosition, Next meso day badge, scheduled dates, Deload flags, and Quick workout isolation
  check(() => {
    const meso = makeMeso()
    const quick: Workout = {
      id: 'q1',
      date: '2026-10-20',
      startedAt: 2000,
      updatedAt: 2000,
      name: 'Quick workout',
      exercises: [{ id: 'qe', name: 'Dumbbell Curl', sets: [doneSet(35, 12)] }],
    }
    // 1 Meso day logged (Mon Wk 1), plus a Quick workout that must not consume a slot.
    const weeks = upcomingMesoWeeks(meso, [week1Push, quick], '2026-10-22')
    assert.deepEqual(weeks.map((w) => [w.weekIndex, w.isDeload, w.days.length]), [
      [0, false, 1], // Thu Wk 1 remaining
      [1, false, 2], // Mon & Thu Wk 2
      [2, true, 2],  // Mon & Thu Wk 3 (Deload)
    ])
    assert.equal(weeks[0].days[0].label, 'Thursday — Pull')
    assert.equal(weeks[0].days[0].isNext, true)
    assert.equal(weeks[0].days[0].date, '2026-10-22')
    assert.equal(weeks[1].days[0].isNext, false)
    assert.equal(weeks[1].days[0].date, '2026-10-26')
    assert.equal(weeks[2].days[0].isDeload, true)
    assert.equal(weeks[2].days[1].isDeload, true)

    // Unscheduled Mesocycle (no startDate/trainingWeekdays) still lists all upcoming days in order.
    const unscheduled = makeMeso({ startDate: null, trainingWeekdays: null })
    const noDates = upcomingMesoWeeks(unscheduled, [week1Push], '2026-10-22')
    assert.equal(noDates.length, 3)
    assert.equal(noDates[0].days[0].date, undefined)

    // Completed, imported, deleted, or all-slots-done Mesocycles have no upcoming days.
    assert.deepEqual(upcomingMesoWeeks(makeMeso({ status: 'complete' }), []), [])
    assert.deepEqual(upcomingMesoWeeks(makeMeso({ imported: true }), []), [])
    assert.deepEqual(upcomingMesoWeeks(makeMeso({ deleted: true }), []), [])
    const sixDone: Workout[] = Array.from({ length: 6 }, (_, i) => ({
      ...week1Push,
      id: `done-${i}`,
      startedAt: i + 1,
    }))
    assert.deepEqual(upcomingMesoWeeks(meso, sixDone, '2026-10-22'), [])
  })

  // 2. Normal upcoming day preview: Baseline target + Coach adjustment layered on, Top set kept
  check(() => {
    const meso = makeMeso()
    const workouts = [week1Push, week1Pull]
    const weeks = upcomingMesoWeeks(meso, workouts, '2026-10-26')
    const wk2Push = weeks[0].days[0] // Next meso day: Week 2 Monday — Push
    assert.equal(wk2Push.weekIndex, 1)
    assert.equal(wk2Push.isDeload, false)
    assert.equal(wk2Push.isNext, true)

    const storedBaselines = { 'bench press': { weight: 190, reps: 10 } }
    const coachAdjustments = {
      'bench press': { weight: 185, reps: 9, note: 'Ease back after sore elbows' },
    }
    const preview = previewUpcomingDay({
      meso,
      day: wk2Push,
      workouts,
      unit: 'lbs',
      storedBaselines,
      coachAdjustments,
    })

    assert.equal(preview.exercises.length, 2)
    const bench = preview.exercises[0]
    assert.equal(bench.name, 'Bench Press')
    assert.equal(bench.sets, 3)
    assert.equal(bench.workSets, 2)
    assert.deepEqual(bench.topSet, { weight: 225, reps: 2 })
    assert.deepEqual(bench.target, { weight: 185, reps: 9 })
    assert.deepEqual(bench.baselineTarget, { weight: 190, reps: 10 })
    assert.equal(bench.coachAdjustment?.note, 'Ease back after sore elbows')

    // Chest Fly has no Coach adjustment -> shows Baseline target (35x12) with no Coach note.
    const fly = preview.exercises[1]
    assert.equal(fly.name, 'Chest Fly')
    assert.equal(fly.sets, 2)
    assert.equal(fly.workSets, 2)
    assert.equal(fly.topSet, null)
    assert.deepEqual(fly.target, { weight: 35, reps: 12 })
    assert.equal(fly.coachAdjustment, null)
  })

  // 3. Previewing a future Deload week while in a normal week shows Deload load, no top set, and no normal-week Coach dot
  check(() => {
    const meso = makeMeso()
    const workouts = [week1Push, week1Pull]
    const weeks = upcomingMesoWeeks(meso, workouts, '2026-10-26')
    const deloadWeek = weeks.find((w) => w.isDeload)!
    assert.equal(deloadWeek.weekIndex, 2)
    const deloadPush = deloadWeek.days[0]
    assert.equal(deloadPush.isDeload, true)

    const preview = previewUpcomingDay({
      meso,
      day: deloadPush,
      workouts,
      unit: 'lbs',
      storedBaselines: { 'bench press': { weight: 190, reps: 10 } },
      coachAdjustments: { 'bench press': { weight: 185, reps: 9, note: 'Week 2 note' } },
    })

    const bench = preview.exercises[0]
    assert.equal(bench.topSet, null, 'deload has no top set')
    // 185 * 0.6 = 111 -> rounded to 2.5 plate step = 110; low end of [8, 10] = 8.
    assert.deepEqual(bench.target, { weight: 110, reps: 8 })
    assert.equal(bench.coachAdjustment, null, 'normal-week coach note does not leak onto a future deload')
  })

  // 4. Once the Mesocycle has reached its Deload week, Deload day previews still show as deload (and layer deload Coach adjustments)
  check(() => {
    const meso = makeMeso()
    const wk2Push: Workout = { ...week1Push, id: 'w3', date: '2026-10-26', startedAt: 9000, mesoWeek: 1 }
    const wk2Pull: Workout = { ...week1Pull, id: 'w4', date: '2026-10-29', startedAt: 10000, mesoWeek: 1 }
    const workouts = [week1Push, week1Pull, wk2Push, wk2Pull]
    const weeks = upcomingMesoWeeks(meso, workouts, '2026-11-02')
    assert.equal(weeks.length, 1)
    assert.equal(weeks[0].isDeload, true)
    const deloadPush = weeks[0].days[0]
    assert.equal(deloadPush.isNext, true)
    assert.equal(deloadPush.isDeload, true)

    const preview = previewUpcomingDay({
      meso,
      day: deloadPush,
      workouts,
      unit: 'lbs',
      storedBaselines: {},
      coachAdjustments: { 'bench press': { weight: 105, reps: 8, note: 'Extra light deload for shoulder' } },
    })
    assert.equal(preview.exercises[0].topSet, null)
    assert.deepEqual(preview.exercises[0].target, { weight: 105, reps: 8 })
    assert.equal(preview.exercises[0].coachAdjustment?.note, 'Extra light deload for shoulder')
    assert.deepEqual(preview.exercises[0].baselineTarget, { weight: 110, reps: 10 })
  })

  // 5. Read-only guarantee: inputs and localStorage are untouched
  check(() => {
    const env = makeEnv({
      'wt.targets.v1': JSON.stringify({ 'bench press': { weight: 190, reps: 10 } }),
      'wt.coach-targets.v1': JSON.stringify({ 'bench press': { weight: 185, reps: 9, note: 'Stay smooth' } }),
    })
    install(env)
    const memBefore = new Map(env.mem)
    const meso = makeMeso()
    const workouts = [week1Push, week1Pull]
    const mesoSnap = JSON.stringify(meso)
    const workoutsSnap = JSON.stringify(workouts)

    const weeks = upcomingMesoWeeks(meso, workouts, '2026-10-26')
    for (const w of weeks) {
      for (const day of w.days) {
        previewUpcomingDay({
          meso,
          day,
          workouts,
          unit: 'lbs',
          storedBaselines: { 'bench press': { weight: 190, reps: 10 } },
          coachAdjustments: { 'bench press': { weight: 185, reps: 9, note: 'Stay smooth' } },
        })
      }
    }

    assert.equal(JSON.stringify(meso), mesoSnap)
    assert.equal(JSON.stringify(workouts), workoutsSnap)
    assert.deepEqual([...env.mem.entries()], [...memBefore.entries()])
  })

  console.log(`upcomingMeso: ${n} checks passed`)
}

main()
