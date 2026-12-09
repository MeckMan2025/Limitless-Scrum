// restQuery.js (the server's PostgREST filters) with names that are free text,
// and pgrstValue.js, which the app uses to put those names into a query.
//
//   node --test server/restquery.test.mjs   (part of npm run test:server)

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterRows, splitList, unquote } from '../src/lib/restQuery.js'
import { quoted, likeLiteral } from '../src/lib/pgrstValue.js'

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
