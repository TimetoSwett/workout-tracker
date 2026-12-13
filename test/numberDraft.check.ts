// Weights can be typed with a decimal: "12.5", "12,5", and "12." while still typing.
// The field keeps the text being typed until it stops meaning the stored value.
import assert from 'node:assert/strict'
const { parseNumberDraft, shownDraft } = require('../src/setEntry') as typeof import('../src/setEntry')

function main() {
  let n = 0
  const check = (fn: () => void) => { fn(); n++ }

  check(() => assert.equal(parseNumberDraft('12.5'), 12.5))
  check(() => assert.equal(parseNumberDraft('12,5'), 12.5))
  check(() => assert.equal(parseNumberDraft('.5'), 0.5))
  check(() => assert.equal(parseNumberDraft('12.'), 12))
  check(() => assert.equal(parseNumberDraft(' 95 '), 95))
  check(() => assert.equal(parseNumberDraft(''), null))
  check(() => assert.equal(parseNumberDraft('.'), null))
  check(() => assert.equal(parseNumberDraft('-5'), null))
  check(() => assert.equal(parseNumberDraft('1.2.3'), null))
  check(() => assert.equal(parseNumberDraft('abc'), null))

  // mid-typing text is kept, so the decimal point does not vanish
  check(() => assert.equal(shownDraft('12.', 12), '12.'))
  check(() => assert.equal(shownDraft('12.50', 12.5), '12.50'))
  check(() => assert.equal(shownDraft('12,5', 12.5), '12,5'))
  // a stale draft (value changed elsewhere, e.g. weight filled forward) shows the value
  check(() => assert.equal(shownDraft('12.', 15), '15'))
  check(() => assert.equal(shownDraft(undefined, 12.5), '12.5'))
  check(() => assert.equal(shownDraft(undefined, null), ''))
  check(() => assert.equal(shownDraft('', null), ''))

  console.log(`numberDraft: ${n} checks passed`)
}
main()
