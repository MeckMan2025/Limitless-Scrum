// Run by navArrange.test.mjs, which imports this file: package.json lists the
// tests by name.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionStats } from './sessionStats.js'

// Noon in Central (CST) on Sunday 20 December 2026.
const now = Date.parse('2026-12-20T18:00:00Z')
let next = 0
// A session as the server sends it.
const session = (started_at, seconds, device = 'phone', screens = []) => ({
  id: `s${next++}`, device, started_at, last_at: started_at, seconds,
  screens: screens.map(([screen, s]) => ({ screen, seconds: s })),
})
const person = (id, sessions = []) => ({ id, name: id, sessions })

test('session stats: an empty report', () => {
  for (const s of [sessionStats({ people: [] }, now), sessionStats({ people: [person('a')] }, now)]) {
    assert.equal(s.total, 0)
    assert.equal(s.active, 0)
    assert.equal(s.perPerson7, 0)
    assert.equal(s.perPerson30, 0)
    assert.equal(s.avgLength, 0)
    assert.equal(s.medianLength, 0)
    assert.equal(s.avgScreenPerPerson7, 0)
    assert.deepEqual(s.devices, [])
    assert.deepEqual(s.screens, [])
    assert.equal(s.days.length, 14)
    assert.ok(s.days.every((d) => d.sessions === 0 && d.people === 0))
  }
})

test('session stats: people with no sessions count in the per-person averages', () => {
  const s = sessionStats({
    people: [
      person('a', [session('2026-12-20T15:00:00Z', 600, 'phone', [['home', 420]]), session('2026-12-19T15:00:00Z', 60)]),
      person('b'),
    ],
  }, now)
  assert.equal(s.size, 2)
  assert.equal(s.total, 2)
  assert.equal(s.active, 1)
  assert.equal(s.perPerson7, 2 / 2 / 7)
  assert.equal(s.perPerson30, 2 / 2 / 30)
  assert.equal(s.avgScreenPerPerson7, 7 / 2 / 7, '420 seconds is 7 minutes, over 2 people and 7 days')
})

test('session stats: the median of an odd and an even count', () => {
  const at = '2026-12-20T15:00:00Z'
  const odd = sessionStats({ people: [person('a', [session(at, 60), session(at, 7200), session(at, 300)])] }, now)
  assert.equal(odd.medianLength, 300)
  assert.equal(odd.avgLength, (60 + 7200 + 300) / 3)
  const even = sessionStats({ people: [person('a', [session(at, 60), session(at, 7200), session(at, 300), session(at, 100)])] }, now)
  assert.equal(even.medianLength, 200)
})

test('session stats: device and screen shares add up to about 100', () => {
  const at = '2026-12-18T15:00:00Z'
  const s = sessionStats({
    people: [
      person('a', [session(at, 60, 'phone', [['home', 100], ['boards', 50]]), session(at, 60, 'computer', [['boards', 200]])]),
      person('b', [session(at, 60, 'phone', [['messages', 30]]), session(at, 60, 'chromebook')]),
    ],
  }, now)
  assert.deepEqual(s.devices.map((d) => d.device), ['phone', 'chromebook', 'computer'], 'most used first')
  assert.equal(s.devices[0].percent, 50)
  assert.deepEqual(s.screens.map((x) => x.screen), ['boards', 'home', 'messages'])
  assert.equal(s.screens[0].seconds, 250)
  for (const list of [s.devices, s.screens]) {
    const sum = list.reduce((n, x) => n + x.percent, 0)
    assert.ok(sum >= 98 && sum <= 102, `shares add up to ${sum}`)
  }
})

test('session stats: 11:30pm Central lands on its Central day, not the UTC one', () => {
  // 05:30 UTC on 11 December is 11:30pm on 10 December in Central.
  const s = sessionStats({ people: [person('a', [session('2026-12-11T05:30:00Z', 60)]), person('b', [session('2026-12-11T05:30:00Z', 60)])] }, now)
  assert.equal(s.days[13].day, '2026-12-20', 'today last')
  assert.equal(s.days[0].day, '2026-12-07', 'oldest first')
  const day = s.days.find((d) => d.day === '2026-12-10')
  assert.deepEqual(day, { day: '2026-12-10', sessions: 2, people: 2 })
  assert.equal(s.days.find((d) => d.day === '2026-12-11').sessions, 0)
})

test('session stats: older than 14 days stays out of the graph but counts for 30 days', () => {
  const s = sessionStats({ people: [person('a', [session('2026-12-01T18:00:00Z', 60), session('2026-12-20T15:00:00Z', 60)])] }, now)
  assert.equal(s.total, 2)
  assert.equal(s.perPerson30, 2 / 30)
  assert.equal(s.perPerson7, 1 / 7)
  assert.equal(s.days.reduce((n, d) => n + d.sessions, 0), 1)
})
