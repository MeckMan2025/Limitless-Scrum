// kickoffWhen: how the AI Manual tab says how far off kickoff is.
// Run: node --test src/data/season.test.mjs

import { test } from 'node:test'
import assert from 'node:assert'
import { kickoffWhen } from './season.js'

// BIOCORE: Saturday 2027-01-09, 12:00 Eastern (17:00 UTC).
const game = { year: 2027, name: 'BIOCORE', kickoff: '2027-01-09T12:00:00-05:00' }
const at = (iso) => kickoffWhen(game, new Date(iso))

test('kickoff morning is today, not tomorrow', () => {
  assert.strictEqual(at('2027-01-09T08:00:00-05:00'), 'today')
  assert.strictEqual(at('2027-01-09T00:00:00-05:00'), 'today')
  assert.strictEqual(at('2027-01-09T11:59:00-05:00'), 'today')
})

test('the day before is tomorrow, all day', () => {
  assert.strictEqual(at('2027-01-08T00:01:00-05:00'), 'tomorrow')
  assert.strictEqual(at('2027-01-08T13:00:00-05:00'), 'tomorrow')
  assert.strictEqual(at('2027-01-08T23:59:00-05:00'), 'tomorrow')
})

test('further off counts calendar days', () => {
  assert.strictEqual(at('2027-01-07T23:59:00-05:00'), 'in 2 days')
  assert.strictEqual(at('2026-12-08T18:00:00-06:00'), 'in 32 days')
})

test('the day is the Eastern one, wherever the viewer is', () => {
  // 9pm in Iowa on the 8th is already the 9th in UTC; in Eastern it is 10pm on the 8th.
  assert.strictEqual(at('2027-01-08T21:00:00-06:00'), 'tomorrow')
  // 11:30pm in Iowa on the 8th is 12:30am on the 9th in Eastern.
  assert.strictEqual(at('2027-01-08T23:30:00-06:00'), 'today')
})

test('nothing once kickoff has started', () => {
  assert.strictEqual(at('2027-01-09T12:00:00-05:00'), null)
  assert.strictEqual(at('2027-01-10T09:00:00-05:00'), null)
})
