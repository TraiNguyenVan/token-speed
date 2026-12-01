import test from 'node:test'
import assert from 'node:assert/strict'
import { rateAt } from '../rate.js'

test('estimates rate from window chars and calibration', () => {
  assert.equal(rateAt([{ at: 9000, chars: 32 }], 10000, 2000, 400, 3.2), 10)
})

test('returns zero without samples and clamps implausible rates', () => {
  assert.equal(rateAt([], 10000, 2000, 400, 3.2), 0)
  assert.equal(rateAt([{ at: 9900, chars: 100000 }], 10000, 2000, 400, 0.7), 5000)
})
