// Check-ins set next week's set count per plan slot (build list #1, ADR 0002 layer 2).
// Rules and limits are in GLOSSARY.md under Check-in and Set count.
import assert from 'node:assert/strict'
import type { LoggedExercise, LoggedSet, Mesocycle, Workout } from '../src/types'
const { checkinSetChange, slotSetCount, lastPrescribedSets, setChangeText, setLimits } =
  require('../src/setCount') as typeof import('../src/setCount')
const { generateWorkoutExercises, mesoPosition } = require('../src/mesoEngine') as typeof import('../src/mesoEngine')
const { guessNextTargets } = require('../src/predictions') as typeof import('../src/predictions')

const done = (weight: number, reps: number): LoggedSet => ({ weight, reps, done: true })

const meso: Mesocycle = {
  id: 'm',
  name: 'Test meso',
  unit: 'lbs',
  weeksPlanned: 6,
  deloadWeek: 5,
  days: [{ id: 'd', label: 'Push', exercises: [{ id: 'press', name: 'Machine Press', muscleGroupId: 1, sets: 3, repTarget: [8, 12] }] }],
  priorities: [],
  status: 'active',
  createdAt: 0,
  updatedAt: 0,
}

type Rating = Pick<LoggedExercise, 'soreness' | 'jointPain' | 'pump' | 'workload'>
const GROW: Rating = { soreness: 1, jointPain: 0, pump: 1, workload: 0 }
const HOLD: Rating = { soreness: 2, jointPain: 0, pump: 1, workload: 1 }
const HURT: Rating = { soreness: 0, jointPain: 2, pump: 1, workload: 1 }

let t = 0
function session(week: number, rating: Rating, sets: LoggedSet[], extra: Partial<LoggedExercise> = {}): Workout {
  t++
  return {
    id: `w${t}`,
    date: `2026-12-${String(t).padStart(2, '0')}`,
    startedAt: t,
    updatedAt: t,
    mesoId: 'm',
    mesoWeek: week,
    mesoDayPosition: 0,
    exercises: [{ id: `e${t}`, name: 'Machine Press', templateExerciseId: 'press', sets, ...rating, ...extra }],
  }
}
const sets = (n: number, reps = 12) => Array.from({ length: n }, () => done(100, reps))

function main() {
  let n = 0
  const check = (name: string, fn: () => void) => { fn(); n++; console.log(`  ok   ${name}`) }

  check('check-in rules: joint pain, still sore, too much → −1; just in time / pushed → keep; healed early + easy → +1', () => {
    assert.equal(checkinSetChange(HURT).change, -1)
    assert.equal(checkinSetChange({ ...GROW, soreness: 3 }).change, -1)
    assert.equal(checkinSetChange({ ...GROW, workload: 3 }).change, -1)
    assert.equal(checkinSetChange(HOLD).change, 0)
    assert.equal(checkinSetChange({ ...GROW, workload: 2 }).change, 0)
    assert.equal(checkinSetChange(GROW).change, 1)
    assert.equal(checkinSetChange({ ...GROW, soreness: 0 }).change, 1, 'never got sore counts as healed early')
    assert.equal(checkinSetChange({ ...GROW, pump: 2 }).change, 0, 'an Amazing pump already has enough')
    assert.equal(checkinSetChange({}).change, 0, 'no check-in keeps the count')
    assert.equal(checkinSetChange({ soreness: 1 }).change, 0, 'half a check-in keeps the count')
    assert.equal(checkinSetChange({ ...HOLD, jointPain: 3 }).change, -1, 'joint pain outranks everything')
  })

  check('limits: ±1 a week, never under 2, never over planned + 2', () => {
    assert.deepEqual(setLimits(3), { min: 2, max: 5 })
    assert.deepEqual(setLimits(1), { min: 1, max: 3 }, 'a 1-set plan is not forced up to 2')
    const grow = [session(0, GROW, sets(3)), session(1, GROW, sets(4)), session(2, GROW, sets(5)), session(3, GROW, sets(5))]
    const r = slotSetCount(meso, meso.days[0].exercises[0], grow)
    assert.deepEqual(r.sessions.map((s) => s.prescribed), [3, 4, 5, 5])
    assert.equal(r.next, 5, 'capped at planned + 2')
    const hurt = [session(0, HURT, sets(3)), session(1, HURT, sets(2)), session(2, HURT, sets(2))]
    assert.equal(slotSetCount(meso, meso.days[0].exercises[0], hurt).next, 2, 'floored at 2')
  })

  check('the next Meso day gets the new set count; a deload keeps the plan', () => {
    const history = [session(0, GROW, sets(3))]
    const pos = mesoPosition(meso, history)
    const ex = generateWorkoutExercises(meso, pos, history)[0]
    assert.equal(ex.sets.length, 4)
    const deloadPos = { weekIndex: 5, dayIndex: 0, isDeload: true, isFirstWeek: false }
    assert.equal(generateWorkoutExercises(meso, deloadPos, history)[0].sets.length, 3)
  })

  check('swapped, skipped and deload sessions never move the count', () => {
    const swapped = session(0, HURT, sets(3))
    swapped.exercises[0].name = 'Dumbbell Press'
    const skipped = session(1, HURT, [], { skipReason: 'Gym busy' })
    const deload = session(5, HURT, sets(3))
    assert.equal(slotSetCount(meso, meso.days[0].exercises[0], [swapped, skipped, deload]).next, 3)
  })

  check('losing a set still lets the weight go up when the prescribed sets hit their reps', () => {
    // Week 1: joint pain → 2 sets next week. Week 2: both sets hit 12 reps.
    const history = [session(0, HURT, sets(3, 10)), session(1, HOLD, sets(2, 12))]
    assert.equal(lastPrescribedSets(meso, meso.days[0].exercises[0], history), 2)
    const pos = mesoPosition(meso, history)
    const ex = generateWorkoutExercises(meso, pos, history)[0]
    assert.equal(ex.sets.length, 2)
    assert.equal(ex.sets[0].weightTarget, 105, 'plan engine adds weight')
    const guess = guessNextTargets({ workouts: history, finished: null, meso, unit: 'lbs' }).find((g) => g.name === 'Machine Press')
    assert.equal(guess?.weight, 105, 'next-time guess adds weight too')
  })

  check('doing fewer sets than check-ins prescribed holds the weight', () => {
    const history = [session(0, GROW, sets(3)), session(1, HOLD, sets(3))]
    // Week 2 prescribed 4 sets, only 3 logged → weight holds.
    const ex = generateWorkoutExercises(meso, mesoPosition(meso, history), history)[0]
    assert.equal(ex.sets[1].weightTarget, 100)
  })

  check('moderate+ joint pain two sessions running suggests a swap', () => {
    const one = [session(0, HURT, sets(3))]
    assert.equal(slotSetCount(meso, meso.days[0].exercises[0], one).suggestSwap, false)
    const two = [...one, session(1, HURT, sets(2))]
    assert.equal(slotSetCount(meso, meso.days[0].exercises[0], two).suggestSwap, true)
  })

  check('the log explains a change in plain words', () => {
    assert.equal(setChangeText({ next: 4, planned: 3, change: 1, reason: 'recovered early and workload easy' }), '+1 set · recovered early and workload easy')
    assert.equal(setChangeText({ next: 2, planned: 3, change: -1, reason: 'joint pain' }), '−1 set · joint pain')
    assert.equal(setChangeText({ next: 4, planned: 3, change: 0, reason: null }), '4 sets (planned 3)')
    assert.equal(setChangeText({ next: 3, planned: 3, change: 0, reason: null }), null)
  })

  console.log(`setCount: ${n} checks passed`)
}

main()
