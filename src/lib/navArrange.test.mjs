import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrange } from './navArrange.js'
import './appCheckStats.test.mjs' // not in package.json's list of tests, so it runs with this one
import './sessionStats.test.mjs' // the same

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

// The lower part of the menu (navOrder.js NAV_FOOT_ITEMS) shares the one
// positions map, each part numbered from 0: each is arranged on its own.
const foot = ['org-chart', 'user-management', 'suggestions', 'whats-new', 'profile', 'settings']

test("a lower item's place doesn't move the upper part, and the reverse", () => {
  assert.deepEqual(arrange(ids, { suggestions: 0 }), ids)
  assert.deepEqual(arrange(foot, { boards: 0 }), foot)
  const both = { boards: 0, home: 1, suggestions: 0, profile: 1 }
  assert.deepEqual(arrange(ids, both), ['boards', 'home', 'attendance', 'messages', 'calendar'])
  assert.deepEqual(arrange(foot, both), ['suggestions', 'profile', 'org-chart', 'user-management', 'whats-new', 'settings'])
})
