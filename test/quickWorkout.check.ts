// Quick workout: one-off lifting session outside any Mesocycle. Never counts as a
// Meso day or moves the Next meso day, still feeds exercise history by exercise name,
// and old saved storage containing retired templates loads cleanly without deleting them.
import assert from 'node:assert/strict'
import type { Mesocycle, Workout } from '../src/types'
import { install, loadStore, makeEnv } from './idbEnv'

const { DEFAULT_QUICK_WORKOUT_NAME, isQuickWorkout, quickWorkoutTitle, startQuickWorkout } =
  require('../src/quickWorkout') as typeof import('../src/quickWorkout')
const { mesoPosition } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { plannedSessions } = require('../src/schedule') as typeof import('../src/schedule')
const { exerciseHistory } = require('../src/setEntry') as typeof import('../src/setEntry')

function makeMeso(): Mesocycle {
  return {
    id: 'meso-1',
    name: 'Upper Hypertrophy',
    unit: 'lbs',
    weeksPlanned: 4,
    days: [
      { id: 'd1', label: 'Monday — Push', exercises: [{ id: 'tex-bench', name: 'Bench Press', sets: 3, repTarget: [8, 12] }] },
      { id: 'd2', label: 'Thursday — Pull', exercises: [{ id: 'tex-row', name: 'Barbell Row', sets: 3, repTarget: [8, 12] }] },
    ],
    priorities: [],
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    startDate: '2026-10-19', // Monday
    trainingWeekdays: [1, 4], // Mon, Thu
  }
}

async function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }
  const checkAsync = async (fn: () => Promise<void>) => { await fn(); n++ }

  // Starting and naming a Quick workout
  check(() => {
    const active = startQuickWorkout('q1', '2026-10-19', 1000)
    assert.equal(active.id, 'q1')
    assert.equal(active.date, '2026-10-19')
    assert.equal(active.startedAt, 1000)
    assert.equal(active.name, DEFAULT_QUICK_WORKOUT_NAME)
    assert.deepEqual(active.exercises, [])
    assert.equal(active.mesoId, undefined)
    assert.equal(active.mesoWeek, undefined)
    assert.equal(active.mesoDayPosition, undefined)
    assert.equal(isQuickWorkout(active), true)

    assert.equal(quickWorkoutTitle('  Arm day  '), 'Arm day')
    assert.equal(quickWorkoutTitle('   '), DEFAULT_QUICK_WORKOUT_NAME)
    assert.equal(quickWorkoutTitle(undefined), DEFAULT_QUICK_WORKOUT_NAME)
    assert.equal(isQuickWorkout({ mesoId: 'meso-1' }), false)
    assert.equal(isQuickWorkout({ activity: { type: 'Climbing', durationMin: 60 } }), false)
  })

  // Quick workouts never count as a Meso day and never move the Next meso day
  check(() => {
    const meso = makeMeso()
    const mesoDay1: Workout = {
      id: 'w-meso-1',
      date: '2026-10-19',
      startedAt: 1000,
      endedAt: 4000,
      updatedAt: 4000,
      name: 'Monday — Push',
      mesoId: meso.id,
      mesoWeek: 0,
      mesoDayPosition: 0,
      exercises: [{ id: 'e1', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [{ weight: 185, reps: 10, done: true }] }],
    }
    const quickOnNextPlannedDay: Workout = {
      ...startQuickWorkout('w-quick-1', '2026-10-22', 5000),
      endedAt: 7000,
      updatedAt: 7000,
      exercises: [{ id: 'e2', name: 'Bench Press', sets: [{ weight: 190, reps: 8, done: true }] }],
    }
    const quickExtra: Workout = {
      ...startQuickWorkout('w-quick-2', '2026-10-22', 8000, 'Arms & Abs'),
      endedAt: 9000,
      updatedAt: 9000,
      exercises: [{ id: 'e3', name: 'Dumbbell Curl', sets: [{ weight: 35, reps: 12, done: true }] }],
    }

    const beforePos = mesoPosition(meso, [mesoDay1])
    const afterPos = mesoPosition(meso, [mesoDay1, quickOnNextPlannedDay, quickExtra])
    assert.deepEqual(afterPos, beforePos)
    assert.equal(afterPos.weekIndex, 0)
    assert.equal(afterPos.dayIndex, 1)

    const beforePlan = plannedSessions(meso, [mesoDay1], { today: '2026-10-22' })
    const afterPlan = plannedSessions(meso, [mesoDay1, quickOnNextPlannedDay, quickExtra], { today: '2026-10-22' })
    assert.deepEqual(afterPlan, beforePlan)
    assert.equal(afterPlan[0].date, '2026-10-22')
    assert.equal(afterPlan[0].dayIndex, 1)
    assert.equal(afterPlan[0].label, 'Thursday — Pull')
  })

  // Quick workout history shows up in exercise history (matched by exercise name)
  check(() => {
    const mesoWorkout: Workout = {
      id: 'w-meso',
      date: '2026-10-12',
      startedAt: 1000,
      updatedAt: 1000,
      mesoId: 'meso-1',
      exercises: [
        { id: 'e1', name: 'Bench Press', templateExerciseId: 'tex-bench', sets: [{ weight: 185, reps: 8, done: true }] },
      ],
    }
    const quickWorkout: Workout = {
      ...startQuickWorkout('w-quick', '2026-10-18', 2000),
      updatedAt: 2000,
      exercises: [
        {
          id: 'e2',
          name: '  bench press ',
          sets: [
            { weight: 195, reps: 6, done: true },
            { weight: 195, reps: 6, done: false },
          ],
        },
        { id: 'e3', name: 'Incline Bench Press', sets: [{ weight: 155, reps: 10, done: true }] },
      ],
    }

    // Viewed from a Meso day (with templateExerciseId)
    const fromMeso = exerciseHistory([mesoWorkout, quickWorkout], { name: 'Bench Press', templateExerciseId: 'tex-bench' }, 'active-now')
    assert.deepEqual(fromMeso.map((s) => s.workoutId), ['w-quick', 'w-meso'])
    assert.deepEqual(fromMeso[0].sets, [{ weight: 195, reps: 6 }])

    // Viewed from another Quick workout (no templateExerciseId)
    const fromQuick = exerciseHistory([mesoWorkout, quickWorkout], { name: 'Bench Press' }, 'active-now')
    assert.deepEqual(fromQuick.map((s) => s.workoutId), ['w-quick', 'w-meso'])
  })

  // Old saved wt.active.v1 with retired templates loads cleanly and preserves templates in storage
  await checkAsync(async () => {
    const legacyTemplates = [{ id: 't1', name: 'Push A', exercises: [{ name: 'Bench Press', sets: 3 }] }]
    const env = makeEnv({
      'wt.active.v1': JSON.stringify({ active: null, templates: legacyTemplates, settings: { units: 'kg', restSeconds: 120 } }),
    })
    install(env)
    const { store } = loadStore()
    await store.initStore()
    assert.equal(store.getState().settings.units, 'kg')
    assert.equal('templates' in store.getState(), false)

    // Subsequent active writes (settings + Quick workout) must not delete templates from storage.
    store.setSettings({ ...store.getState().settings, restSeconds: 90 })
    const active = startQuickWorkout('q-save', '2026-10-20', 3000)
    store.setActive(active)
    const err = await store.finishWorkout({
      ...active,
      exercises: [{ id: 'ex1', name: 'Bench Press', sets: [{ weight: 100, reps: 8, done: true }] }],
      endedAt: 4000,
      updatedAt: 4000,
    })
    assert.equal(err, null)
    const saved = JSON.parse(env.mem.get('wt.active.v1')!)
    assert.deepEqual(saved.templates, legacyTemplates, 'retired templates stay intact in localStorage')
    assert.equal(saved.active, null)
    assert.equal(saved.settings.restSeconds, 90)
  })

  // Legacy wt.v1 migration preserves retired templates in wt.active.v1 instead of deleting them
  await checkAsync(async () => {
    const legacyTemplates = [{ id: 't-old', name: 'Old Upper', exercises: [{ name: 'Pull-Up', sets: 4 }] }]
    const env = makeEnv({
      'wt.v1': JSON.stringify({ workouts: [], mesocycles: [], templates: legacyTemplates, settings: { units: 'lbs' } }),
    })
    install(env)
    const { store } = loadStore()
    await store.initStore()
    assert.equal(env.mem.has('wt.v1'), false)
    assert.deepEqual(JSON.parse(env.mem.get('wt.active.v1')!).templates, legacyTemplates)
  })

  // Fresh install without templates loads cleanly and does not invent a templates field
  await checkAsync(async () => {
    const env = makeEnv()
    install(env)
    let { store } = loadStore()
    await store.initStore()
    store.setSettings({ ...store.getState().settings, units: 'kg' })
    const saved = JSON.parse(env.mem.get('wt.active.v1')!)
    assert.equal('templates' in saved, false)

    install(env)
    ;({ store } = loadStore())
    await store.initStore()
    assert.equal(store.getState().settings.units, 'kg')
  })

  console.log(`quickWorkout: ${n} checks passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
