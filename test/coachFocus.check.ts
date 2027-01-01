// The coach steers by the running Mesocycle's Meso goal; the philosophy setting only
// applies when no Mesocycle is running (GLOSSARY: Meso goal).
import assert from 'node:assert/strict'
import type { Mesocycle, Settings } from '../src/types'
const { coachFocusBlock, coachSystem, mesoPlanSystem, runningMeso } = require('../src/prompts') as typeof import('../src/prompts')

const settings = { units: 'lbs', restSeconds: 90, philosophy: 'powerlifting' } as Settings

function meso(over: Partial<Mesocycle> = {}): Mesocycle {
  return {
    id: 'm', name: 'Upper Hypertrophy II', unit: 'lbs', weeksPlanned: 5, deloadWeek: 4,
    days: [], priorities: [], status: 'active', createdAt: 0, updatedAt: 0, ...over,
  }
}

function main() {
  let n = 0
  const check = (name: string, fn: () => void) => { fn(); n++; console.log(`  ok   ${name}`) }

  check('a running hypertrophy meso replaces the philosophy setting', () => {
    const text = coachSystem('powerlifting', undefined, settings, undefined, null, [meso()])
    assert.match(text, /COACHING FOCUS: HYPERTROPHY BLOCK \(current Mesocycle "Upper Hypertrophy II"\)/)
    assert.doesNotMatch(text, /COACHING PHILOSOPHY/)
    assert.doesNotMatch(text, /competition lifts/, 'powerlifting text is gone')
  })

  check('a strength meso coaches main lifts by load, with no top sets', () => {
    const text = coachFocusBlock('hypertrophy', meso({ goalType: 'strength', goal: 'Heavy bench block' }))
    assert.match(text, /STRENGTH BLOCK/)
    assert.match(text, /Block intent: Heavy bench block/)
    assert.match(text, /no top sets/)
  })

  check('with no running meso the philosophy setting still applies', () => {
    const done = meso({ status: 'complete' })
    const imported = meso({ id: 'rp', imported: true })
    assert.equal(runningMeso([done, imported]), null)
    const text = coachSystem('powerlifting', undefined, settings, undefined, null, [done, imported])
    assert.match(text, /COACHING PHILOSOPHY: POWERLIFTING/)
    assert.match(coachSystem('powerlifting', undefined, settings), /COACHING PHILOSOPHY: POWERLIFTING/, 'old callers unchanged')
  })

  check('meso planning names the current block but leaves the next goal to the conversation', () => {
    const text = mesoPlanSystem('balanced', undefined, settings, undefined, null, [meso({ goalType: 'strength' })])
    assert.match(text, /COACHING FOCUS: STRENGTH BLOCK/)
    assert.match(text, /next block's goal type \(strength or hypertrophy\) is decided with the user/)
  })

  console.log(`coachFocus: ${n} checks passed`)
}

main()
