import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrange } from './navArrange.js'

const ids = ['home', 'attendance', 'messages', 'calendar', 'boards']

test('no order: the usual one', () => {
  assert.deepEqual(arrange(ids, {}), ids)
  assert.deepEqual(arrange(ids), ids)
})

test("the team's order, whatever the usual one", () => {
  assert.deepEqual(arrange(ids, { boards: 0, home: 1, calendar: 2, messages: 3, attendance: 4 }),
    ['boards', 'home', 'calendar', 'messages', 'attendance'])
})

test('an item without a place (new since) goes at the end, in its usual order', () => {
  assert.deepEqual(arrange(ids, { calendar: 0, home: 1 }), ['calendar', 'home', 'attendance', 'messages', 'boards'])
})

test('places for items no longer in the menu, or not whole numbers, are ignored', () => {
  assert.deepEqual(arrange(ids, { gone: 0, boards: 'x', home: 5, calendar: 1 }), ['calendar', 'home', 'attendance', 'messages', 'boards'])
})
