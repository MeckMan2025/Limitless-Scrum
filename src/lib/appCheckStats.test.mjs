// Run by navArrange.test.mjs, which imports this file: package.json lists the
// tests by name.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appCheckStats } from './appCheckStats.js'

const days = ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12']
const none = [0, 0, 0, 0, 0, 0, 0]
// A person as the server sends them; over: how many days the averages divide by.
const person = (id, counts, over = 7) => {
  const average = counts.reduce((sum, n) => sum + n, 0) / over
  return { id, name: id, counts, week: average, month: average }
}
const stats = (people, since = '2026-02-01') => appCheckStats({ since, days, people })

test('app check stats: a normal week', () => {
  const s = stats([
    person('a', [1, 0, 2, 1, 1, 1, 1]), // 7
    person('b', [0, 0, 0, 5, 0, 9, 0]), // 14
    person('c', none),
    person('d', [0, 0, 0, 0, 0, 0, 21]), // 21
  ])
  assert.equal(s.size, 4)
  assert.deepEqual(s.today, { count: 2, percent: 50 })
  assert.deepEqual(s.week, { count: 3, percent: 75 })
  assert.equal(s.weekAverage, 1.5, 'the person with no checks counts')
  assert.equal(s.monthAverage, 1.5)
  assert.deepEqual(s.shares, [25, 0, 25, 50, 25, 50, 50])
  assert.ok(s.counted.every(Boolean))
  assert.equal(s.highest, 21)
  assert.deepEqual(s.percentiles, [33, 66, 0, 100], 'rounded down, in the order of the people')
})

test('app check stats: the two averages are kept apart', () => {
  const s = stats([{ ...person('a', none), week: 1, month: 4 }, { ...person('b', none), week: 2, month: 2 }])
  assert.equal(s.weekAverage, 1.5)
  assert.equal(s.monthAverage, 3)
  assert.deepEqual(s.percentiles, [0, 100], 'by the 7-day average')
})

test('app check stats: the team averages during and outside robotics', () => {
  const s = stats([
    { ...person('a', none), week: 2, month: 1, weekDuring: 0.5, weekOutside: 1.5, monthDuring: 0.25, monthOutside: 0.75 },
    { ...person('b', none), week: 1, month: 2, weekDuring: 1, weekOutside: 0, monthDuring: 0.5, monthOutside: 1.5 },
    { ...person('c', none), weekDuring: 0, weekOutside: 0, monthDuring: 0, monthOutside: 0 },
  ])
  assert.deepEqual([s.weekDuring, s.weekOutside, s.monthDuring, s.monthOutside], [0.5, 0.5, 0.25, 0.75], 'the person with no checks counts')
  assert.equal(s.weekDuring + s.weekOutside, s.weekAverage)
  assert.equal(s.monthDuring + s.monthOutside, s.monthAverage)
})

test('app check stats: before the split begins its averages are 0, and the others are as ever', () => {
  // As the server sends it: checks counted, none of them split.
  const unsplit = { weekDuring: 0, weekOutside: 0, monthDuring: 0, monthOutside: 0 }
  const s = stats([{ ...person('a', [0, 0, 0, 0, 0, 0, 7]), ...unsplit }, { ...person('b', none), ...unsplit }])
  assert.deepEqual([s.weekDuring, s.weekOutside, s.monthDuring, s.monthOutside], [0, 0, 0, 0])
  assert.equal(s.weekAverage, 0.5)
  const nobody = stats([])
  assert.deepEqual([nobody.weekDuring, nobody.weekOutside, nobody.monthDuring, nobody.monthOutside], [0, 0, 0, 0])
})

test('app check stats: equal averages get the same percentile', () => {
  const s = stats([
    person('a', [3, 0, 0, 0, 0, 0, 0]),
    person('b', [0, 0, 1, 1, 1, 0, 0]),
    person('c', none),
    person('d', [0, 0, 0, 0, 0, 0, 1]),
    person('e', none),
  ])
  assert.deepEqual(s.percentiles, [75, 75, 0, 50, 0])
})

test('app check stats: all zeros', () => {
  const s = stats([person('a', none), person('b', none)])
  assert.deepEqual(s.today, { count: 0, percent: 0 })
  assert.deepEqual(s.week, { count: 0, percent: 0 })
  assert.equal(s.weekAverage, 0)
  assert.equal(s.highest, 0)
  assert.deepEqual(s.shares, none)
  assert.deepEqual(s.percentiles, [0, 0])
})

test('app check stats: one person has nobody to compare with', () => {
  const s = stats([person('a', [0, 0, 0, 0, 0, 0, 7])])
  assert.deepEqual(s.today, { count: 1, percent: 100 })
  assert.equal(s.weekAverage, 1)
  assert.deepEqual(s.percentiles, [null])
})

test('app check stats: no people, or nothing counted yet', () => {
  const s = stats([])
  assert.equal(s.size, 0)
  assert.deepEqual(s.today, { count: 0, percent: 0 })
  assert.deepEqual([s.weekAverage, s.monthAverage, s.highest], [0, 0, 0])
  assert.deepEqual(s.shares, none)
  assert.deepEqual(s.percentiles, [])
  assert.deepEqual(stats([person('a', none)], null).shares, days.map(() => null))
})

test('app check stats: days before counting began have no share, not 0%', () => {
  const s = stats([person('a', [0, 0, 0, 0, 3, 0, 1], 3), person('b', none, 3)], '2026-03-10')
  assert.deepEqual(s.counted, [false, false, false, false, true, true, true])
  assert.deepEqual(s.shares, [null, null, null, null, 50, 0, 50])
})
