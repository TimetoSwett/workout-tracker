// Early deload warning: each signal on its own (performance drop skipping top sets,
// recovery soreness/workload, joint pain), 2-of-3 rule, week-1 / deload-week /
// last-normal-week suppression, ignoring Quick workouts / skipped days / skipped
// exercises, "Deload next week" fields, "Not now" dismissal lasting until next week,
// and the one-line coach prompt summary.
import assert from 'node:assert/strict'
import type { LoggedExercise, LoggedSet, Mesocycle, Workout } from '../src/types'
import { install, makeEnv } from './idbEnv'

const {
  dismissDeloadWarning,
  earlyDeloadSignals,
  earlyDeloadWarning,
  isDeloadWarningDismissed,
  scheduleEarlyDeload,
} = require('../src/deloadWarning') as typeof import('../src/deloadWarning')
const { compileWorkouts } = require('../src/prompts') as typeof import('../src/prompts')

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
    weeksPlanned: 5,
    deloadWeek: 4, // Week 5 (0-based 4)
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
          { id: 'tex-incline', name: 'Incline Press', muscleGroupId: 1, sets: 3, repTarget: [8, 10] },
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

let seq = 0
function mesoSession(week: number, dayPos: number, exercises: LoggedExercise[], over: Partial<Workout> = {}): Workout {
  seq++
  return {
    id: `w-${seq}`,
    date: `2026-10-${String(10 + seq).padStart(2, '0')}`,
    startedAt: seq * 1000,
    endedAt: seq * 1000 + 500,
    updatedAt: seq * 1000 + 500,
    mesoId: 'm1',
    mesoWeek: week,
    mesoDayPosition: dayPos,
    exercises,
    ...over,
  }
}

function baseWeek1(): Workout[] {
  return [
    mesoSession(0, 0, [
      { id: 'b1', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [doneSet(185, 10), doneSet(185, 10)] },
      { id: 'i1', name: 'Incline Press', templateExerciseId: 'tex-incline', sets: [doneSet(135, 10), doneSet(135, 10)] },
    ]),
    mesoSession(0, 1, [
      { id: 'r1', name: 'Barbell Row', templateExerciseId: 'tex-row', sets: [doneSet(155, 12), doneSet(155, 12)] },
    ]),
  ]
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // 1. Each signal on its own fires only its own signal and does NOT trigger the 2-of-3 warning
  check(() => {
    const meso = makeMeso()

    // Performance drop only: 2 different lifts drop reps at same or higher weight (skipping top sets).
    // Current week = 1 (Week 2, 3 sessions logged -> wk1 d0, wk1 d1, wk2 d0).
    const perfOnly = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        {
          id: 'b2',
          name: 'Bench Press',
          templateExerciseId: 'tex-bench',
          // Top set is heavy/low-rep and must be skipped; work set dropped 185x10 -> 185x8.
          sets: [doneSet(225, 2, { kind: 'top' }), doneSet(185, 8), doneSet(185, 8)],
        },
        {
          id: 'i2',
          name: 'Incline Press',
          templateExerciseId: 'tex-incline',
          // Higher weight and a real strength drop: 135x10 -> 140x6 (e1RM 180 -> 168).
          sets: [doneSet(140, 6), doneSet(140, 6)],
        },
      ]),
    ]
    assert.deepEqual(earlyDeloadSignals(meso, perfOnly).map((s) => s.kind), ['performance'])
    assert.equal(earlyDeloadWarning(meso, perfOnly), null, '1 of 3 signals does not warn')

    // Normal progression is not a drop: +5 lbs and two fewer reps holds the e1RM.
    const progressed = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(190, 8), doneSet(190, 8)] },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(140, 8), doneSet(140, 8)] },
      ]),
    ]
    assert.deepEqual(earlyDeloadSignals(meso, progressed), [], 'weight went up, reps dipped: progression')

    // Top set alone (work set maintained 185x10) must NOT count as a performance drop.
    const topSetNotDrop = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(225, 1, { kind: 'top' }), doneSet(185, 10)] },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(175, 1, { kind: 'top' }), doneSet(135, 10)] },
      ]),
    ]
    assert.deepEqual(earlyDeloadSignals(meso, topSetNotDrop), [])

    // Recovery only: 2 exercises rated soreness=3 ("I'm still sore") or workload=3 ("Too much").
    const recoveryOnly = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(185, 10)], soreness: 3, workload: 1 },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(135, 10)], soreness: 1, workload: 3 },
      ]),
    ]
    assert.deepEqual(earlyDeloadSignals(meso, recoveryOnly).map((s) => s.kind), ['recovery'])
    assert.equal(earlyDeloadWarning(meso, recoveryOnly), null)

    // Joints only: 2 exercises with jointPain >= 2 (Moderate or A lot).
    const jointsOnly = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(185, 10)], jointPain: 2 },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(135, 10)], jointPain: 3 },
      ]),
    ]
    assert.deepEqual(earlyDeloadSignals(meso, jointsOnly).map((s) => s.kind), ['joints'])
    assert.equal(earlyDeloadWarning(meso, jointsOnly), null)
  })

  // 2. 2-of-3 rule fires with plain-words reasons, and coach prompt includes one line
  check(() => {
    const meso = makeMeso()
    const twoOfThree = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(185, 8)], soreness: 3, jointPain: 1 },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(135, 8)], workload: 3, jointPain: 0 },
      ]),
    ]
    const w = earlyDeloadWarning(meso, twoOfThree)
    assert.ok(w)
    assert.equal(w!.currentWeek, 1)
    assert.deepEqual(w!.signals.map((s) => s.kind), ['performance', 'recovery'])
    assert.ok(w!.summary.includes('reps dropped on 2 lifts'))
    assert.ok(w!.summary.includes('still sore or workload too much on 2 exercises'))

    // Coach prompt includes one line when active and omits it when inactive.
    const settings = { units: 'lbs', restSeconds: 90, philosophy: 'hypertrophy' } as const
    const promptWith = compileWorkouts(twoOfThree, settings, [meso])
    assert.match(promptWith, /Early deload warning active \(week 2\):/)
    const promptWithout = compileWorkouts(baseWeek1(), settings, [meso])
    assert.doesNotMatch(promptWithout, /Early deload warning active/)
  })

  // 3. Suppression: never warn in week 1, in the Deload week itself, or in the last normal week before Deload
  check(() => {
    const meso = makeMeso({ weeksPlanned: 5, deloadWeek: 4 })

    // Week 1 (1 session logged -> still in week 0): even with recovery + joints firing, never warn.
    const wk1 = [
      mesoSession(0, 0, [
        { id: 'b1', name: 'Bench Press', sets: [doneSet(185, 10)], soreness: 3, jointPain: 2 },
        { id: 'i1', name: 'Incline Press', sets: [doneSet(135, 10)], workload: 3, jointPain: 3 },
      ]),
    ]
    assert.equal(earlyDeloadWarning(meso, wk1), null, 'never warn in week 1')

    // Build up to Week 4 (index 3 = last normal week before Week 5 deload): 6 sessions logged -> currentWeek = 3.
    const sixSessions: Workout[] = []
    for (let wk = 0; wk < 3; wk++) {
      sixSessions.push(
        mesoSession(wk, 0, [
          { id: `b-${wk}`, name: 'Bench Press', sets: [doneSet(185, 10 - wk)], soreness: 3, jointPain: 2 },
          { id: `i-${wk}`, name: 'Incline Press', sets: [doneSet(135, 10 - wk)], workload: 3, jointPain: 3 },
        ]),
        mesoSession(wk, 1, [
          { id: `r-${wk}`, name: 'Barbell Row', sets: [doneSet(155, 12)] },
        ]),
      )
    }
    // 6 sessions -> mesoPosition.weekIndex = 3 = deloadWeek - 1 (last normal week before Deload) -> suppressed!
    assert.equal(earlyDeloadWarning(meso, sixSessions), null, 'never warn in last normal week before planned Deload')

    // 8 sessions -> mesoPosition.weekIndex = 4 = deloadWeek (in the Deload week itself) -> suppressed!
    const eightSessions = [
      ...sixSessions,
      mesoSession(3, 0, [
        { id: 'b-3', name: 'Bench Press', sets: [doneSet(185, 6)], soreness: 3, jointPain: 3 },
        { id: 'i-3', name: 'Incline Press', sets: [doneSet(135, 6)], workload: 3, jointPain: 3 },
      ]),
      mesoSession(3, 1, [{ id: 'r-3', name: 'Barbell Row', sets: [doneSet(155, 10)] }]),
    ]
    assert.equal(earlyDeloadWarning(meso, eightSessions), null, 'never warn in the Deload week itself')
  })

  // 4. Quick workouts, skipped days, and skipped exercises are ignored
  check(() => {
    const meso = makeMeso()
    const workouts: Workout[] = [
      ...baseWeek1(),
      // Performed Week 2 session with NO fatigue signals.
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(190, 10)], soreness: 1, jointPain: 0, workload: 1 },
        // Skipped exercise carrying bad ratings must be ignored.
        { id: 'i2', name: 'Incline Press', skipReason: 'No time', sets: [{ weight: 135, reps: 4, done: false, status: 'skipped' }], soreness: 3, jointPain: 3, workload: 3 },
      ]),
      // Skipped day carrying bad ratings must be ignored.
      mesoSession(1, 1, [
        { id: 'r-sk', name: 'Barbell Row', sets: [doneSet(155, 5)], soreness: 3, jointPain: 3, workload: 3 },
      ], { status: 'skipped', skipReason: 'Still sore' }),
      // Quick workout (no mesoId) carrying bad ratings & drops must be ignored.
      {
        id: 'quick-1',
        date: '2026-10-25',
        startedAt: 99_999,
        endedAt: 100_500,
        updatedAt: 100_500,
        name: 'Quick workout',
        exercises: [
          { id: 'qb', name: 'Bench Press', sets: [doneSet(190, 4)], soreness: 3, jointPain: 3, workload: 3 },
          { id: 'qi', name: 'Incline Press', sets: [doneSet(135, 4)], soreness: 3, jointPain: 3, workload: 3 },
        ],
      },
    ]
    assert.deepEqual(earlyDeloadSignals(meso, workouts, 1), [])
    assert.equal(earlyDeloadWarning(meso, workouts), null)
  })

  // 5. "Deload next week" sets deloadWeek = currentWeek + 1, weeksPlanned = currentWeek + 2, and new updatedAt
  check(() => {
    const meso = makeMeso({ weeksPlanned: 5, deloadWeek: 4, updatedAt: 100 })
    const snap = JSON.stringify(meso)
    const updated = scheduleEarlyDeload(meso, 1, 9999)
    assert.equal(JSON.stringify(meso), snap, 'original meso not mutated')
    assert.equal(updated.deloadWeek, 2, 'Week 3 (0-based 2) becomes Deload')
    assert.equal(updated.weeksPlanned, 3, 'Meso ends after Week 3 Deload')
    assert.equal(updated.updatedAt, 9999)

    // Once updated, currentWeek (1) is now the last normal week before Deload -> warning clears immediately.
    const fatigued = [
      ...baseWeek1(),
      mesoSession(1, 0, [
        { id: 'b2', name: 'Bench Press', sets: [doneSet(185, 8)], soreness: 3, jointPain: 2 },
        { id: 'i2', name: 'Incline Press', sets: [doneSet(135, 8)], workload: 3, jointPain: 3 },
      ]),
    ]
    assert.ok(earlyDeloadWarning(meso, fatigued))
    assert.equal(earlyDeloadWarning(updated, fatigued), null)
  })

  // 6. "Not now" hides the card for the current Meso week and reappears on the next Meso week
  check(() => {
    const env = makeEnv()
    install(env)

    assert.equal(isDeloadWarningDismissed('m1', 1), false)
    dismissDeloadWarning('m1', 1)
    assert.equal(isDeloadWarningDismissed('m1', 1), true, 'hidden for Week 2 (index 1)')
    assert.equal(isDeloadWarningDismissed('m1', 2), false, 'reappears in Week 3 (index 2)')
    assert.equal(isDeloadWarningDismissed('other-meso', 1), false, 'scoped to that Mesocycle')
  })

  console.log(`deloadWarning: ${n} checks passed`)
}

main()
