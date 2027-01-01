// Meso review: card eligibility (every Meso day done, Deload included), exact brief
// numbers on a small hand-made meso (leaving out top sets, skips, Quick workouts, and
// other mesos; counting myo-match sets with hardSetValue), early deload reporting,
// mesoPlanSystem review section, and sticky device-local dismissal.
import assert from 'node:assert/strict'
import type { LoggedSet, Mesocycle, Workout } from '../src/types'
import { install, makeEnv } from './idbEnv'

const {
  buildMesoReviewBrief,
  buildMesoReviewFacts,
  dismissMesoReview,
  getEarlyDeloadRecord,
  isMesoDone,
  isMesoReviewDismissed,
  recordEarlyDeloadTaken,
} = require('../src/mesoReview') as typeof import('../src/mesoReview')
const { mesoPlanSystem } = require('../src/prompts') as typeof import('../src/prompts')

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
    deloadWeek: 2, // Week 3 (0-based 2)
    goalType: 'hypertrophy',
    goal: 'Grow chest and back',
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
          { id: 'tex-row', name: 'Barbell Row', muscleGroupId: 2, sets: 2, repTarget: [8, 12] },
        ],
      },
    ],
    ...over,
  }
}

const settings = { units: 'lbs' as const, restSeconds: 90, philosophy: 'hypertrophy' as const }

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  // Hand-made 3-week x 2-day meso (6 total slots: wk1 d0,d1; wk2 d0,d1; wk3 deload d0,d1).
  const meso = makeMeso()
  const wk1Push: Workout = {
    id: 'w1-0',
    date: '2026-10-05',
    startedAt: 1000,
    endedAt: 4000,
    updatedAt: 4000,
    name: 'Monday — Push',
    mesoId: meso.id,
    mesoWeek: 0,
    mesoDayPosition: 0,
    exercises: [
      {
        id: 'e-b1',
        name: 'Bench Press',
        muscleGroupId: 1,
        templateExerciseId: 'tex-bench',
        // Top set 225x2 must be excluded from best work set & hard sets; 2 work sets @ 185x10.
        sets: [doneSet(225, 2, { kind: 'top' }), doneSet(185, 10), doneSet(185, 10)],
        jointPain: 2,
      },
      {
        id: 'e-f1',
        name: 'Chest Fly',
        muscleGroupId: 1,
        templateExerciseId: 'tex-fly',
        // 1 normal hard set + 1 myo-match set (2+ mini-sets => hardSetValue = 2) = 3 hard sets.
        sets: [doneSet(30, 12), doneSet(30, 12, { myoReps: [4, 4, 4] })],
        workload: 0,
      },
    ],
  }
  const wk1Pull: Workout = {
    id: 'w1-1',
    date: '2026-10-08',
    startedAt: 2000,
    endedAt: 5000,
    updatedAt: 5000,
    name: 'Thursday — Pull',
    mesoId: meso.id,
    mesoWeek: 0,
    mesoDayPosition: 1,
    exercises: [
      {
        id: 'e-r1',
        name: 'Barbell Row',
        muscleGroupId: 2,
        templateExerciseId: 'tex-row',
        sets: [doneSet(155, 12), doneSet(155, 10)],
        workload: 0,
      },
    ],
  }
  const wk2Push: Workout = {
    id: 'w2-0',
    date: '2026-10-12',
    startedAt: 3000,
    endedAt: 6000,
    updatedAt: 6000,
    name: 'Monday — Push',
    mesoId: meso.id,
    mesoWeek: 1,
    mesoDayPosition: 0,
    exercises: [
      {
        id: 'e-b2',
        name: 'Bench Press',
        muscleGroupId: 1,
        templateExerciseId: 'tex-bench',
        sets: [doneSet(235, 2, { kind: 'top' }), doneSet(195, 10), doneSet(195, 9)],
        jointPain: 2,
        soreness: 3,
      },
      {
        id: 'e-f2',
        name: 'Chest Fly',
        muscleGroupId: 1,
        templateExerciseId: 'tex-fly',
        sets: [doneSet(35, 12), doneSet(35, 12)],
        workload: 3,
      },
    ],
  }
  const wk2Pull: Workout = {
    id: 'w2-1',
    date: '2026-10-15',
    startedAt: 4000,
    endedAt: 5000,
    updatedAt: 5000,
    name: 'Thursday — Pull',
    mesoId: meso.id,
    mesoWeek: 1,
    mesoDayPosition: 1,
    exercises: [
      {
        id: 'e-r2',
        name: 'Barbell Row',
        muscleGroupId: 2,
        templateExerciseId: 'tex-row',
        skipReason: 'Low back tight',
        // Skipped exercise with numbers/ratings must NOT count in lifts, volume, or check-ins.
        sets: [{ weight: 100, reps: 5, done: false, status: 'skipped' }],
        soreness: 3,
        jointPain: 3,
      },
    ],
  }
  const wk3DeloadPush: Workout = {
    id: 'w3-0',
    date: '2026-10-19',
    startedAt: 5000,
    endedAt: 7000,
    updatedAt: 7000,
    name: 'Monday — Push',
    mesoId: meso.id,
    mesoWeek: 2,
    mesoDayPosition: 0,
    exercises: [
      {
        id: 'e-b3',
        name: 'Bench Press',
        muscleGroupId: 1,
        templateExerciseId: 'tex-bench',
        sets: [doneSet(115, 8), doneSet(115, 8)],
      },
    ],
  }
  const wk3DeloadPullSkipped: Workout = {
    id: 'w3-1',
    date: '2026-10-22',
    startedAt: 6000,
    endedAt: 6000,
    updatedAt: 6000,
    name: 'Thursday — Pull',
    mesoId: meso.id,
    mesoWeek: 2,
    mesoDayPosition: 1,
    status: 'skipped',
    skipReason: 'Travel',
    exercises: [],
  }
  // Noise that MUST be ignored: Quick workout, other meso, deleted workout.
  const quick: Workout = {
    id: 'q1',
    date: '2026-10-14',
    startedAt: 3500,
    endedAt: 4500,
    updatedAt: 4500,
    name: 'Quick workout',
    exercises: [
      { id: 'qb', name: 'Bench Press', muscleGroupId: 1, sets: [doneSet(300, 5)], soreness: 3, jointPain: 3, workload: 3 },
    ],
  }
  const otherMesoW: Workout = {
    id: 'other-1',
    date: '2026-10-01',
    startedAt: 500,
    updatedAt: 500,
    mesoId: 'other-meso',
    mesoWeek: 0,
    exercises: [{ id: 'ob', name: 'Bench Press', muscleGroupId: 1, sets: [doneSet(250, 10)] }],
  }
  const deletedW: Workout = {
    ...wk3DeloadPullSkipped,
    id: 'del-1',
    deleted: true,
  }

  // 1. Card shows ONLY once every Meso day (Deload included) is logged or skipped
  check(() => {
    assert.equal(isMesoDone(meso, []), false)
    assert.equal(isMesoDone(meso, [wk1Push, wk1Pull, wk2Push, wk2Pull]), false, 'Deload not done yet')
    assert.equal(isMesoDone(meso, [wk1Push, wk1Pull, wk2Push, wk2Pull, wk3DeloadPush, quick, deletedW, otherMesoW]), false, 'Quick, deleted, and other meso do not count')
    assert.equal(
      isMesoDone(meso, [wk1Push, wk1Pull, wk2Push, wk2Pull, wk3DeloadPush, wk3DeloadPullSkipped]),
      true,
      'all 6 Meso days logged or skipped',
    )
    assert.equal(isMesoDone(makeMeso({ status: 'complete' }), [wk1Push, wk1Pull, wk2Push, wk2Pull, wk3DeloadPush, wk3DeloadPullSkipped]), false)
    assert.equal(isMesoDone(makeMeso({ imported: true }), [wk1Push, wk1Pull, wk2Push, wk2Pull, wk3DeloadPush, wk3DeloadPullSkipped]), false)
  })

  // 2. Brief facts & plain text: exact numbers with top sets, skips, Quick workouts, and other mesos excluded
  check(() => {
    const all = [wk1Push, wk1Pull, wk2Push, wk2Pull, wk3DeloadPush, wk3DeloadPullSkipped, quick, otherMesoW, deletedW]
    const facts = buildMesoReviewFacts(meso, all, settings, { fromWeeksPlanned: 5, deloadWeek: 2 })

    assert.equal(facts.goalType, 'hypertrophy')
    assert.equal(facts.goal, 'Grow chest and back')
    assert.equal(facts.lastNormalWeek, 1)

    // Lifts: Bench Press week 1 = 185x10 (top set 225x2 excluded), last normal = 195x10 (Quick 300x5 excluded).
    const bench = facts.lifts.find((l) => l.name === 'Bench Press')!
    assert.equal(bench.week1?.weight, 185)
    assert.equal(bench.week1?.reps, 10)
    assert.equal(Math.round(bench.week1!.e1rm), 247)
    assert.equal(bench.lastNormal?.weight, 195)
    assert.equal(bench.lastNormal?.reps, 10)
    assert.equal(Math.round(bench.lastNormal!.e1rm), 260)

    // Barbell Row had week 1 (155x12) and was skipped in week 2 -> lastNormal is null (skipped set excluded).
    const row = facts.lifts.find((l) => l.name === 'Barbell Row')!
    assert.equal(row.week1?.weight, 155)
    assert.equal(row.week1?.reps, 12)
    assert.equal(row.lastNormal, null)

    // Hard sets per week using hardSetValue:
    // Chest: wk1 = 2 (Bench work, no top set) + 3 (Fly: 1 normal + 2 myo-match) = 5; wk2 = 2 + 2 = 4; avg = 4.5; deload = 2.
    const chest = facts.muscleHardSets.find((m) => m.muscle === 'Chest')!
    assert.deepEqual(chest.byWeek, { 0: 5, 1: 4 })
    assert.equal(chest.normalAvg, 4.5)
    assert.equal(chest.deloadSets, 2)
    // Back: wk1 = 2, wk2 skipped -> avg = 1.0, deload = 0.
    const back = facts.muscleHardSets.find((m) => m.muscle === 'Back')!
    assert.deepEqual(back.byWeek, { 0: 2 })
    assert.equal(back.normalAvg, 1)
    assert.equal(back.deloadSets, 0)

    // Check-in trends (skipped wk2 Row ratings & Quick workout ratings ignored).
    const benchCi = facts.checkins.find((c) => c.name === 'Bench Press')!
    assert.deepEqual(benchCi, { name: 'Bench Press', stillSore: 1, jointPain: 2, easy: 0, tooMuch: 0 })
    const flyCi = facts.checkins.find((c) => c.name === 'Chest Fly')!
    assert.deepEqual(flyCi, { name: 'Chest Fly', stillSore: 0, jointPain: 0, easy: 1, tooMuch: 1 })
    const rowCi = facts.checkins.find((c) => c.name === 'Barbell Row')!
    assert.deepEqual(rowCi, { name: 'Barbell Row', stillSore: 0, jointPain: 0, easy: 1, tooMuch: 0 })

    // Skips and early deload.
    assert.deepEqual(facts.skippedDays, [{ week: 2, name: 'Thursday — Pull', reason: 'Travel' }])
    assert.deepEqual(facts.skippedExercises, [{ week: 1, name: 'Barbell Row', reason: 'Low back tight' }])
    assert.match(facts.earlyDeloadNote!, /moved Deload to week 3 \(shortened from 5 weeks\)/)

    // Plain-text brief and mesoPlanSystem integration.
    const brief = buildMesoReviewBrief(meso, all, settings, { fromWeeksPlanned: 5, deloadWeek: 2 })
    assert.match(brief, /# MESO REVIEW BRIEF: Upper Hypertrophy/)
    assert.match(brief, /Meso goal: hypertrophy — Grow chest and back/)
    assert.match(brief, /Bench Press: week 1 185×10 \(est\. 1RM 247 lbs\) → last normal week 195×10 \(est\. 1RM 260 lbs\)/)
    assert.match(brief, /Chest: wk1 5, wk2 4 \(avg 4\.5\/wk; deload 2\)/)
    assert.match(brief, /Skipped day \(week 3, Thursday — Pull\): Travel/)
    assert.match(brief, /Skipped exercise \(week 2, Barbell Row\): Low back tight/)
    assert.doesNotMatch(brief, /300×5/, 'Quick workout excluded')

    const sysWithReview = mesoPlanSystem('hypertrophy', undefined, settings, undefined, null, [meso], brief)
    assert.match(sysWithReview, /# MESO REVIEW/)
    assert.match(sysWithReview, /# MESO REVIEW BRIEF: Upper Hypertrophy/)
    const sysWithoutReview = mesoPlanSystem('hypertrophy', undefined, settings, undefined, null, [meso])
    assert.doesNotMatch(sysWithoutReview, /# MESO REVIEW/)
  })

  // 3. Dismissing the card and recording early deload stick in device-local storage
  check(() => {
    const env = makeEnv()
    install(env)

    assert.equal(isMesoReviewDismissed('m1'), false)
    dismissMesoReview('m1')
    assert.equal(isMesoReviewDismissed('m1'), true)
    assert.equal(isMesoReviewDismissed('m2'), false, 'dismissal is per Mesocycle')

    assert.equal(getEarlyDeloadRecord('m1'), null)
    recordEarlyDeloadTaken('m1', { fromWeeksPlanned: 5, deloadWeek: 2 })
    assert.deepEqual(getEarlyDeloadRecord('m1'), { fromWeeksPlanned: 5, deloadWeek: 2 })
  })

  console.log(`mesoReview: ${n} checks passed`)
}

main()
