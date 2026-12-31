// "Keep in plan" on a swap changes that one slot for the rest of the mesocycle.
import assert from 'node:assert/strict'
import type { Mesocycle } from '../src/types'
const { swapInPlan } = require('../src/planSwap') as typeof import('../src/planSwap')

const meso: Mesocycle = {
  id: 'm',
  name: 'Upper',
  unit: 'lbs',
  weeksPlanned: 5,
  days: [
    { id: 'd1', label: 'Sunday', exercises: [
      { id: 'bench', name: 'Bench Press', muscleGroupId: 1, sets: 4, repTarget: [8, 12] },
      { id: 'curl', name: 'Dumbbell Curl (Incline)', muscleGroupId: 4, sets: 3, repTarget: [10, 15] },
    ] },
    { id: 'd2', label: 'Wednesday', exercises: [{ id: 'ext', name: 'Leg Extension', muscleGroupId: 6, sets: 3 }] },
  ],
  priorities: [],
  status: 'active',
  createdAt: 0,
  updatedAt: 5,
}

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  check(() => {
    const next = swapInPlan(meso, 'curl', 'Cable Curl', 'new-id', 99)!
    assert.ok(next)
    const ex = next.days[0].exercises[1]
    assert.deepEqual(ex, { id: 'new-id', name: 'Cable Curl', muscleGroupId: 4, sets: 3, repTarget: [10, 15] })
    assert.equal(next.updatedAt, 99)
    // everything else is untouched, same objects
    assert.equal(next.days[0].exercises[0], meso.days[0].exercises[0])
    assert.equal(next.days[1], meso.days[1])
    // the original is not mutated
    assert.equal(meso.days[0].exercises[1].name, 'Dumbbell Curl (Incline)')
  })

  // unknown slot (quick workout, or another plan): nothing to change
  check(() => assert.equal(swapInPlan(meso, 'nope', 'Cable Curl', 'x', 99), null))
  // swapping back to the same exercise (any case) is not a change
  check(() => assert.equal(swapInPlan(meso, 'ext', ' leg extension ', 'x', 99), null))
  check(() => assert.equal(swapInPlan(meso, 'ext', '   ', 'x', 99), null))

  console.log(`planSwap: ${n} checks passed`)
}

main()
