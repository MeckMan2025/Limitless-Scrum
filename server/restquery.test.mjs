// restQuery.js (the server's PostgREST filters) with names that are free text,
// and pgrstValue.js, which the app uses to put those names into a query.
//
//   node --test server/restquery.test.mjs   (part of npm run test:server)

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterRows, splitList, unquote } from '../src/lib/restQuery.js'
import { quoted, likeLiteral } from '../src/lib/pgrstValue.js'
import { activityText, typicalMs, progress } from '../src/lib/planProgress.js'

const rows = [
  { id: 1, assignee: 'Sam Kid', assignees: ['Sam Kid'], lead: '', sides: [] },
  { id: 2, assignee: 'SamXKid', assignees: ['SamXKid'], lead: 'Sam_Kid', sides: [] },
  { id: 3, assignee: 'Lee, Pat', assignees: ['Lee, Pat', 'Jo'], lead: 'Lee, Pat', sides: ['business'] },
  { id: 4, assignee: 'A.J. (Coach)', assignees: [], lead: 'a.j. (coach)', sides: ['technical'] },
  { id: 5, assignee: '100% Kim', assignees: ['100% Kim'], lead: '', sides: [] },
  { id: 6, assignee: 'Say "Hi"', assignees: [], lead: 'Back\\slash', sides: [] },
]
const ids = (qs) => filterRows(rows, new URLSearchParams(qs)).map((r) => r.id)
// What fetchMyTasks sends, built the same way (taskTeams.js).
const mine = (name) => {
  const asName = encodeURIComponent(quoted(name))
  const asLike = encodeURIComponent(quoted(likeLiteral(name)))
  return `or=(assignee.ilike.${asLike},assignees.cs.{${asName}},lead.ilike.${asLike})`
}

test('helpers', () => {
  assert.equal(likeLiteral('Sam_Kid 100%'), 'Sam\\_Kid 100\\%')
  assert.equal(quoted('Say "Hi"'), '"Say \\"Hi\\""')
  assert.equal(unquote('"Lee, Pat"'), 'Lee, Pat')
  assert.equal(unquote('"Say \\"Hi\\""'), 'Say "Hi"')
  assert.equal(unquote('plain'), 'plain')
  assert.deepEqual(splitList('a,"b,c",d(e,f),g.{h,i}'), ['a', '"b,c"', 'd(e,f)', 'g.{h,i}'])
})

test('a name is only itself: no wildcards', () => {
  assert.deepEqual(ids(mine('Sam_Kid')), [2], 'Sam_Kid leads 2; does not match Sam Kid or SamXKid')
  assert.deepEqual(ids(mine('Sam Kid')), [1])
  assert.deepEqual(ids(mine('100% Kim')), [5])
  assert.deepEqual(ids(mine('100')), [])
})

test('commas, dots, parentheses and quotes in a name', () => {
  assert.deepEqual(ids(mine('Lee, Pat')), [3])
  assert.deepEqual(ids(mine('A.J. (Coach)')), [4], 'assignee and lead (other case)')
  assert.deepEqual(ids(mine('Say "Hi"')), [6])
  assert.deepEqual(ids(mine('Back\\slash')), [6])
})

test('ilike is still case-insensitive', () => {
  assert.deepEqual(ids(mine('sam kid')), [1])
  assert.deepEqual(ids(mine('LEE, PAT')), [3])
})

test('unquoted filters behave as before', () => {
  assert.deepEqual(ids('assignee=ilike.sam*'), [1, 2])
  assert.deepEqual(ids('assignee=ilike.sam%25'), [1, 2])
  assert.deepEqual(ids('assignee=eq.Sam Kid'), [1])
  assert.deepEqual(ids('or=(assignee.eq.Jo,id.eq.5)'), [5])
  assert.deepEqual(ids('assignee=in.(Sam Kid,SamXKid)'), [1, 2])
  assert.deepEqual(ids('lead=not.eq.'), [2, 3, 4, 6])
  assert.deepEqual(ids('or=(lead.is.null,id.eq.1)'), [1])
})

test('a list inside or=(...) is one clause, not split at its commas', () => {
  assert.deepEqual(ids('or=(assignee.in.(Sam Kid,SamXKid),id.eq.5)'), [1, 2, 5])
  assert.deepEqual(ids('or=(sides.ov.{business,technical},id.eq.1)'), [1, 3, 4])
  assert.deepEqual(ids('or=(assignees.cs.{"Lee, Pat",Jo})'), [3])
})

// The single-column lookups (notifyAssignee, notifyLead, SuggestionsView's
// notifyAuthor, PersonTasksView), built the same way: a literal ilike
// pattern, URL-encoded, then read back the way the server reads a query.
const people = [
  { id: 'a', display_name: 'Lee, Pat' },
  { id: 'b', display_name: 'A.J. (Coach)' },
  { id: 'c', display_name: '100% Kim' },
  { id: 'd', display_name: '100 Kim' },
  { id: 'e', display_name: 'Sam_Kid' },
  { id: 'f', display_name: 'SamXKid' },
  { id: 'g', display_name: 'Rock & Roll #1+' },
  { id: 'h', display_name: 'Lee' },
]
const byName = (name) => filterRows(people, new URLSearchParams(`display_name=ilike.${encodeURIComponent(likeLiteral(name))}&select=id`)).map((r) => r.id)

test('name lookups: a comma, a parenthesis, % and _ mean themselves', () => {
  assert.deepEqual(byName('Lee, Pat'), ['a'], 'comma')
  assert.deepEqual(byName('a.j. (coach)'), ['b'], 'parentheses and dots, any case')
  assert.deepEqual(byName('100% Kim'), ['c'], '% is not a wildcard')
  assert.deepEqual(byName('Sam_Kid'), ['e'], '_ is not a wildcard')
  assert.deepEqual(byName('Rock & Roll #1+'), ['g'], '& # + survive the URL')
  assert.deepEqual(byName('Lee'), ['h'], 'no partial match')
  assert.deepEqual(byName('%'), [])
  assert.deepEqual(byName('_'), [])
})

test('name lookups: without the helpers, the same names go wrong', () => {
  const raw = (name) => filterRows(people, new URLSearchParams(`display_name=ilike.${encodeURIComponent(name)}`)).map((r) => r.id)
  assert.deepEqual(raw('Sam_Kid'), ['e', 'f'], 'a bare _ matches SamXKid too')
  assert.deepEqual(raw('100%'), ['c', 'd'], 'a bare % matches anything after')
})

// planProgress.js: the activity line and estimates on the Suggestions page.
const MIN = 60000
const T0 = Date.parse('2026-12-01T12:00:00.000Z')
// A plan from [status, minutes after T0] pairs; its status is the last one's.
const planWith = (...steps) => ({
  status: steps[steps.length - 1][0],
  history: steps.map(([status, min]) => ({ status, at: new Date(T0 + min * MIN).toISOString(), by: 'x' })),
})
const built = (start, took) => planWith(['building', start], ['on_preview', start + took])
// Three past builds, usually 20 minutes.
const past = [built(0, 10), built(100, 20), built(200, 60)]

test('plan progress: every step in progress has a sentence, the others none', () => {
  for (const s of ['requested', 'changes_requested', 'planning', 'approved', 'building', 'go_live_requested', 'going_live']) {
    assert.ok(activityText(s), s)
  }
  for (const s of ['plan_ready', 'on_preview', 'live', 'needs_attention', 'closed', 'rejected', undefined]) {
    assert.equal(activityText(s), '', String(s))
    assert.equal(progress({ status: s }, past, T0), null, String(s))
  }
})

test('plan progress: the usual time is the median of the last 10 finished runs', () => {
  assert.equal(typicalMs(past, 'building'), 20 * MIN)
  assert.equal(typicalMs([...past, built(300, 30)], 'building'), 25 * MIN, 'an even number: between the middle two')
  assert.equal(typicalMs(past.slice(1), 'building'), null, 'fewer than 3')
  assert.equal(typicalMs(past, 'planning'), null, 'each step has its own time')
  const recent = Array.from({ length: 10 }, (_, i) => built(1000 + i * 100, 40))
  assert.equal(typicalMs([...recent, ...past, built(300, 1)], 'building'), 40 * MIN, 'older runs no longer count')
  const planned = [10, 20, 30].map((t) => planWith(['planning', 0], ['plan_ready', t]))
  assert.equal(typicalMs(planned, 'planning'), 20 * MIN)
  const released = [2, 3, 4].map((t) => planWith(['going_live', 0], ['live', t]))
  assert.equal(typicalMs(released, 'going_live'), 3 * MIN)
})

test('plan progress: failed runs do not count, and a repeated start restarts the clock', () => {
  const failed = planWith(['building', 0], ['needs_attention', 500], ['on_preview', 600])
  assert.equal(typicalMs([...past.slice(1), failed], 'building'), null)
  const retried = planWith(['building', 0], ['needs_attention', 500], ['approved', 510], ['building', 520], ['on_preview', 525])
  assert.equal(typicalMs([...past.slice(1), retried], 'building'), 20 * MIN, '5, 20 and 60')
  const repeated = planWith(['building', 0], ['building', 500], ['on_preview', 515])
  assert.equal(typicalMs([built(0, 1), built(0, 60), repeated], 'building'), 15 * MIN)
})

test('plan progress: percent and finish of a working step', () => {
  const plan = planWith(['approved', 990], ['building', 1000])
  const at = (min) => progress(plan, past, T0 + min * MIN)
  assert.equal(at(1000).percent, 0)
  assert.equal(at(1012).percent, 60)
  assert.equal(at(1012).startedAt, T0 + 1000 * MIN)
  assert.equal(at(1012).finishAt, T0 + 1020 * MIN)
  assert.equal(at(1012).late, false)
  assert.equal(at(1007.2).percent, 35, 'to the nearest 5')
  assert.equal(at(1019.9).percent, 95, 'never 100 before it is done')
  assert.equal(at(1019.9).late, false)
  assert.equal(at(1050).percent, 95)
  assert.equal(at(1050).late, true)
  const behind = at(995)
  assert.equal(behind.elapsed, 0, 'a device clock that runs behind')
  assert.equal(behind.percent, 0)
  assert.equal(behind.finishAt, T0 + 1015 * MIN, "in that device's own time")
  const few = progress(plan, [], T0 + 1012 * MIN)
  assert.equal(few.elapsed, 12 * MIN)
  assert.equal(few.typical, null)
  assert.equal(few.percent, null)
  assert.equal(few.finishAt, null)
})

test('plan progress: a waiting step has no finish time and is never late', () => {
  const p = progress(planWith(['plan_ready', 900], ['approved', 1000]), past, T0 + 2000 * MIN)
  assert.equal(p.waiting, true)
  assert.equal(p.elapsed, 1000 * MIN)
  assert.equal(p.percent, 0)
  assert.equal(p.typical, 20 * MIN, 'of the build it waits for')
  assert.equal(p.finishAt, null)
  assert.equal(p.late, false)
})

test('plan progress: missing or invalid times give no estimate', () => {
  const histories = [
    undefined, null, [], [{ status: 'building' }], [{ status: 'building', at: null }], [{ status: 'building', at: 'soon' }],
    [{ status: 'approved', at: new Date(T0).toISOString() }], // not the current step
  ]
  for (const history of histories) {
    const p = progress({ status: 'building', history }, past, T0)
    assert.equal(p.startedAt, null, JSON.stringify(history))
    assert.equal(p.elapsed, null)
    assert.equal(p.percent, null)
    assert.equal(p.finishAt, null)
    assert.equal(p.late, false)
  }
  const bad = { status: 'on_preview', history: [{ status: 'building', at: 'soon' }, { status: 'on_preview', at: new Date(T0).toISOString() }] }
  assert.equal(typicalMs([...past.slice(1), bad, { status: 'live' }], 'building'), null)
})
