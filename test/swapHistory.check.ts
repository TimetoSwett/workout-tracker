// Swapping an exercise for the day keeps its plan slot. That swapped session must not
// show up as the slot exercise's history, and must not set its next target.
// (Leg Extension sessions were showing under Walking Lunges; ab machine sets would
// have become the incline curl target.)
import assert from 'node:assert/strict'
import type { LoggedSet, Mesocycle, Workout } from '../src/types'
const { exerciseHistory } = require('../src/setEntry') as typeof import('../src/setEntry')
const { generateWorkoutExercises } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')

const done = (weight: number, reps: number): LoggedSet => ({ weight, reps, done: true })

const meso: Mesocycle = {
  id: 'm',
  name: 'Test meso',
  unit: 'lbs',
  weeksPlanned: 5,
  deloadWeek: 5,
  days: [
    {
      label: 'Sunday',
      exercises: [{ id: 'curl-slot', name: 'Dumbbell Curl (Incline)', sets: 3, repTarget: [10, 15] }],
    },
  ],
  priorities: [],
  status: 'active',
  createdAt: 0,
  updatedAt: 0,
} as unknown as Mesocycle

const workout = (id: string, date: string, startedAt: number, name: string, sets: LoggedSet[]): Workout => ({
  id,
  date,
  startedAt,
  updatedAt: 0,
  mesoId: 'm',
  exercises: [{ id: `${id}-ex`, name, templateExerciseId: 'curl-slot', sets }],
})

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  const real = workout('w1', '2026-12-06', 1, 'Dumbbell Curl (Incline)', [done(25, 12), done(25, 12), done(25, 12)])
  const swapped = workout('w2', '2026-12-13', 2, 'Abdominal machine', [done(105, 18), done(105, 18)])

  // History for the slot's exercise skips the day it was swapped out.
  check(() => {
    const h = exerciseHistory([real, swapped], { name: 'Dumbbell Curl (Incline)', templateExerciseId: 'curl-slot' }, 'today')
    assert.deepEqual(h.map((s) => s.workoutId), ['w1'])
  })

  // History for the swapped-in exercise shows only its own sessions.
  check(() => {
    const h = exerciseHistory([real, swapped], { name: 'Abdominal machine', templateExerciseId: 'curl-slot' }, 'today')
    assert.deepEqual(h.map((s) => s.workoutId), ['w2'])
  })

  // A swapped-in exercise with no history of its own shows nothing (Walking Lunges case).
  check(() => {
    const h = exerciseHistory([real], { name: 'Walking Lunges (Quad-Focused, Dumbbell)', templateExerciseId: 'curl-slot' }, 'today')
    assert.deepEqual(h, [])
  })

  // The next target comes from the last real incline curl session, not the ab machine.
  check(() => {
    const ex = generateWorkoutExercises(meso, { weekIndex: 2, dayIndex: 0, isDeload: false, isFirstWeek: false }, [real, swapped])
    assert.equal(ex[0].sets[0].weightTarget, 25)
  })

  // Only a swapped session in the slot: no target is invented from it.
  check(() => {
    const ex = generateWorkoutExercises(meso, { weekIndex: 1, dayIndex: 0, isDeload: false, isFirstWeek: false }, [swapped])
    assert.equal(ex[0].sets[0].weightTarget ?? null, null)
  })

  console.log(`swapHistory: ${n} checks passed`)
}

main()
