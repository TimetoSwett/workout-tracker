// Meso goal type (build list #2): strength blocks have no top set and cap a main lift's
// Set count at planned + 1. A plan without the field is hypertrophy.
import assert from 'node:assert/strict'
import type { LoggedExercise, LoggedSet, Mesocycle, Workout } from '../src/types'
const { isMainLift, isStrengthMeso, mesoGoalType, parseMesoGoalType } = require('../src/mesoGoal') as typeof import('../src/mesoGoal')
const { slotSetCount } = require('../src/setCount') as typeof import('../src/setCount')
const { generateWorkoutExercises, mesoPosition } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { cloneMesoAsTemplate } = require('../src/mesoClone') as typeof import('../src/mesoClone')
const { validateMesoDraftShape, buildMesoDraft } = require('../src/mesoDraft') as typeof import('../src/mesoDraft')

const done = (weight: number, reps: number): LoggedSet => ({ weight, reps, done: true })

function meso(goalType?: 'strength' | 'hypertrophy'): Mesocycle {
  return {
    id: 'm', name: 'Block', unit: 'lbs', weeksPlanned: 6, deloadWeek: 5,
    days: [{ id: 'd', label: 'Bench', exercises: [
      { id: 'bench', name: 'Bench Press', muscleGroupId: 1, sets: 3, repTarget: [3, 5] },
      { id: 'fly', name: 'Cable Fly', muscleGroupId: 1, sets: 3, repTarget: [10, 15] },
    ] }],
    priorities: [], status: 'active', createdAt: 0, updatedAt: 0,
    ...(goalType ? { goalType } : {}),
  }
}

const GROW: Pick<LoggedExercise, 'soreness' | 'jointPain' | 'pump' | 'workload'> = { soreness: 0, jointPain: 0, pump: 1, workload: 0 }
let t = 0
function week(w: number): Workout {
  t++
  const ex = (id: string, name: string, weight: number): LoggedExercise => ({
    id: `${id}${t}`, name, templateExerciseId: id, ...GROW,
    // A heavy opener then work sets, the shape a hypertrophy block turns into a top set.
    sets: [done(weight * 1.3, 3), done(weight, 8), done(weight, 8), done(weight, 8), done(weight, 8), done(weight, 8)],
  })
  return { id: `w${t}`, date: `2026-12-${String(t).padStart(2, '0')}`, startedAt: t, updatedAt: t, mesoId: 'm', mesoWeek: w, mesoDayPosition: 0,
    exercises: [ex('bench', 'Bench Press', 200), ex('fly', 'Cable Fly', 40)] }
}

function main() {
  let n = 0
  const check = (name: string, fn: () => void) => { fn(); n++; console.log(`  ok   ${name}`) }

  check('a plan without a goal type is hypertrophy', () => {
    assert.equal(mesoGoalType(meso()), 'hypertrophy')
    assert.equal(isStrengthMeso(meso('strength')), true)
    assert.equal(parseMesoGoalType('strength'), 'strength')
    assert.equal(parseMesoGoalType('powerlifting'), undefined)
  })

  check('the main lift is the first exercise of each Meso day', () => {
    const m = meso('strength')
    assert.equal(isMainLift(m, { id: 'bench' }), true)
    assert.equal(isMainLift(m, { id: 'fly' }), false)
  })

  check('strength main lift caps at planned + 1; accessories and hypertrophy at planned + 2', () => {
    const history = [week(0), week(1), week(2), week(3)]
    const s = meso('strength')
    assert.equal(slotSetCount(s, s.days[0].exercises[0], history).next, 4)
    assert.equal(slotSetCount(s, s.days[0].exercises[1], history).next, 5)
    const h = meso('hypertrophy')
    assert.equal(slotSetCount(h, h.days[0].exercises[0], history).next, 5)
  })

  check('a strength block has no top set; a hypertrophy block keeps it', () => {
    const history = [week(0)]
    const s = meso('strength')
    const strength = generateWorkoutExercises(s, mesoPosition(s, history), history)
    assert.equal(strength[0].sets.some((x) => x.kind === 'top'), false)
    const h = meso()
    const hyper = generateWorkoutExercises(h, mesoPosition(h, history), history)
    assert.equal(hyper[0].sets[0].kind, 'top')
  })

  check('cloning and coach drafts carry the goal type', () => {
    assert.equal(cloneMesoAsTemplate(meso('strength'), 1, () => 'x').goalType, 'strength')
    assert.equal('goalType' in cloneMesoAsTemplate(meso(), 1, () => 'x'), false)
    const json = validateMesoDraftShape({
      name: 'Heavy', unit: 'lbs', weeksPlanned: 4, goalType: 'strength',
      days: [{ label: 'A', exercises: [{ name: 'Bench Press', sets: 3, repTarget: [3, 5] }] }],
    })
    assert.equal(json.goalType, 'strength')
    assert.equal(buildMesoDraft(json, new Set(['Bench Press'])).meso.goalType, 'strength')
  })

  console.log(`mesoGoal: ${n} checks passed`)
}

main()
