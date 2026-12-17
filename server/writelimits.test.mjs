// writeLimits.js and audit.js's pure parts: no database needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unfilteredRefusal, deleteCapRefusal, rowFilters, MAX_DELETE } from './writeLimits.js'
import { entryFor, logLine, sinceTime, audited, MAX_IDS, MAX_DELETED } from './audit.js'

const q = (s) => new URLSearchParams(s)
const NOW = Date.parse('2026-12-11T12:00:00Z')

test('a PATCH or DELETE with no row filter is refused; reads and inserts are not', () => {
  for (const m of ['PATCH', 'DELETE']) {
    for (const s of ['', 'select=id', 'select=*&order=created_at.desc&limit=5&offset=0', 'on_conflict=id&columns=a']) {
      assert.match(unfilteredRefusal(m, q(s)), /Say which rows/, `${m} ?${s}`)
    }
    for (const s of ['id=eq.1', 'team_number=is.null', 'or=(a.eq.1,b.eq.2)', 'select=id&id=in.(1,2)']) {
      assert.equal(unfilteredRefusal(m, q(s)), null, `${m} ?${s}`)
    }
  }
  for (const m of ['GET', 'POST', 'PUT', 'HEAD']) assert.equal(unfilteredRefusal(m, q('')), null, m)
  assert.deepEqual(rowFilters(q('select=id&id=eq.1&id=neq.2&order=x')), ['id'])
})

test(`a DELETE of more than ${MAX_DELETE} rows is refused, unless it is one of the app's own bulk deletes`, () => {
  assert.equal(MAX_DELETE, 50)
  assert.equal(deleteCapRefusal('suggestions', q('team_number=is.null'), 50, NOW), null)
  assert.match(deleteCapRefusal('suggestions', q('team_number=is.null'), 51, NOW), /51 rows.*at most 50/)
  assert.match(deleteCapRefusal('tasks', q('id=not.is.null'), 500, NOW), /at most 50/)
  const old = new Date(NOW - 24 * 3600e3).toISOString()
  const recent = new Date(NOW - 2 * 3600e3).toISOString()
  // QuickChat's expiry: its team and created_at before a day ago.
  assert.equal(deleteCapRefusal('messages', q(`team_number=is.null&created_at=lt.${old}`), 900, NOW), null)
  assert.equal(deleteCapRefusal('messages', q(`team_number=eq.1234&created_at=lt.${old}`), 900, NOW), null)
  assert.equal(deleteCapRefusal('messages', q(`created_at=lt.${old}`), 900, NOW), null)
  // ...but not a "before now" that reaches today's chat, nor with more filters.
  assert.match(deleteCapRefusal('messages', q(`team_number=is.null&created_at=lt.${recent}`), 900, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q(`team_number=is.null&created_at=lt.${old}&created_at=lt.${recent}`), 900, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q(`channel=eq.chat-all&created_at=lt.${old}`), 900, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q('created_at=lt.nonsense'), 900, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q(`or=(created_at.lt.${old})`), 900, NOW), /at most 50/)
  // A deleted alliance hub's messages: one alliance channel, nothing else.
  assert.equal(deleteCapRefusal('messages', q('channel=eq.alliance-7f3a'), 300, NOW), null)
  assert.match(deleteCapRefusal('messages', q('channel=eq.chat-all'), 300, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q('channel=like.alliance-*'), 300, NOW), /at most 50/)
  assert.match(deleteCapRefusal('messages', q('channel=eq.alliance-1&user_id=eq.x'), 300, NOW), /at most 50/)
  // One person's notifications or push subscriptions.
  assert.equal(deleteCapRefusal('notifications', q('user_id=eq.u1'), 300, NOW), null)
  assert.equal(deleteCapRefusal('notifications', q('user_id=eq.u1&read=not.is.true'), 300, NOW), null)
  assert.match(deleteCapRefusal('notifications', q('user_id=neq.u1'), 300, NOW), /at most 50/)
  assert.match(deleteCapRefusal('notifications', q('read=is.true'), 300, NOW), /at most 50/)
  assert.equal(deleteCapRefusal('push_subscriptions', q('user_id=eq.u1'), 60, NOW), null)
  // The shapes belong to their tables only.
  assert.match(deleteCapRefusal('suggestions', q('user_id=eq.u1'), 60, NOW), /at most 50/)
  assert.match(deleteCapRefusal('suggestions', q('channel=eq.alliance-1'), 60, NOW), /at most 50/)
})

test('an audit entry: who, what, the rows it changed, what a delete removed', () => {
  const claims = { sub: 'u-1', email: 'a@example.org' }
  const changes = [
    { table: 'suggestions', type: 'DELETE', old_record: { id: 's1', text: 'one' } },
    { table: 'suggestions', type: 'DELETE', old_record: { id: 's2', text: 'two' } },
    { table: 'suggestions', type: 'UPDATE', record: { id: 's2' } },
    { table: 'tasks', type: 'UPDATE', record: { id: 't9' } },
    { table: 'profiles', type: 'UPDATE', record: { user_id: 'p1' } },
  ]
  const e = entryFor({ method: 'DELETE', target: 'suggestions', status: 200, claims, who: { name: 'Pat', team: null } }, changes)
  assert.deepEqual(e.row_ids, ['s1', 's2', 'tasks:t9', 'profiles:p1'])
  assert.equal(e.row_count, 4)
  assert.deepEqual(e.deleted, [{ id: 's1', text: 'one' }, { id: 's2', text: 'two' }])
  assert.equal(e.caller, 'u-1'); assert.equal(e.name, 'Pat'); assert.equal(e.team, null); assert.equal(e.detail, null)
  assert.equal(logLine(e), 'audit DELETE suggestions 200 by u-1 (Pat) rows=4 [s1,s2,tasks:t9,profiles:p1] deleted=2')
  // Refused or empty: still an entry, with no rows.
  const none = entryFor({ method: 'PATCH', target: 'tasks', status: 400, claims: null, who: null }, [])
  assert.deepEqual([none.caller, none.row_count, none.deleted], [null, 0, null])
  assert.equal(logLine(none), 'audit PATCH tasks 400 by signed out rows=0')
  assert.equal(entryFor({ method: 'POST', target: 'agent:x', status: 200, claims: { agent: true } }, []).caller, 'agent')
  assert.equal(entryFor({ method: 'POST', target: 'agent:x', status: 401, claims: { agent: true } }, []).caller, null, 'no key, no agent')
})

test("a direct message's text is never kept, only its id", () => {
  const e = entryFor({ method: 'DELETE', target: 'direct_messages', status: 200, claims: { sub: 'u' } },
    [{ table: 'direct_messages', type: 'DELETE', old_record: { id: 'd1', body: 'private words', sender_id: 'u' } }])
  assert.deepEqual(e.deleted, [{ id: 'd1' }]); assert.deepEqual(e.row_ids, ['d1'])
  assert.doesNotMatch(JSON.stringify(e) + logLine(e), /private words/)
})

test('an audit entry is capped: ids by MAX_IDS, deleted rows by MAX_DELETED bytes', () => {
  const big = 'x'.repeat(10_000)
  const changes = Array.from({ length: 300 }, (_, i) => ({ table: 't', type: 'DELETE', old_record: { id: `r${i}`, big } }))
  const e = entryFor({ method: 'DELETE', target: 't', status: 200, claims: { sub: 'u' } }, changes)
  assert.equal(e.row_ids.length, MAX_IDS); assert.equal(e.row_count, 300)
  assert.ok(JSON.stringify(e.deleted).length <= MAX_DELETED + e.deleted.length + 2)
  assert.ok(e.deleted.length > 0 && e.deleted.length < 300)
  assert.equal(e.detail.deleted_not_kept, 300 - e.deleted.length)
  assert.match(logLine(e), /rows=300 \[r0,r1,r2,r3,r4,\+295\] deleted=\d+$/)
})

test('which requests are recorded', () => {
  for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) assert.equal(audited('rest', m, 'x'), true)
  for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal(audited('rest', m, 'x'), false)
  assert.equal(audited('functions', 'POST', 'admin-delete-user', {}), true)
  assert.equal(audited('functions', 'POST', 'suggestion-plan', { action: 'approve' }), true)
  assert.equal(audited('functions', 'POST', 'suggestion-plan', { action: 'me' }), false)
  assert.equal(audited('functions', 'POST', 'typing', { to: 'u-2' }), false, 'typing in Messages stores nothing')
  assert.equal(audited('functions', 'POST', 'notify', {}), true)
  assert.equal(audited('rest', 'POST', 'typing', {}), true, 'only the function of that name')
})

test('--since: 2d, 12h, 30m or a date', () => {
  assert.equal(sinceTime('2d', NOW).toISOString(), '2026-12-09T12:00:00.000Z')
  assert.equal(sinceTime('12h', NOW).toISOString(), '2026-12-11T00:00:00.000Z')
  assert.equal(sinceTime('30m', NOW).toISOString(), '2026-12-11T11:30:00.000Z')
  assert.equal(sinceTime('2026-12-11T00:24:00Z', NOW).toISOString(), '2026-12-11T00:24:00.000Z')
  assert.throws(() => sinceTime('lately', NOW), /--since/)
})
