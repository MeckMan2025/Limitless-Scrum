// A recorder takes their own team's attendance only (teamScope.js; who
// records at all is attendanceRules.js). On 1.6.0 a visiting team's Team Lead
// could read, write, change and delete ours.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)

before(async () => {
  h = await start('scrum-attendance-team-test-')
  for (const [k, roles, name] of [['pm', 'Project Manager', 'Pia PM'], ['co', 'Co-Founder', 'Cal Founder']]) {
    P[k] = await h.signup(`${k}@example.org`, roles)
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
  // A visiting team's Team Lead: a recorder, on their own team.
  assert.equal((await as('co')('POST', '/approved_emails', { body: { email: 'vic@example.org', role: 'Team Lead', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'vic@example.org', password: 'test-password-1' } })
  P.vic = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await as('vic')('POST', '/profiles', { body: { id: P.vic.id, display_name: 'Vic Visitor' } })).status, 201)
})
after(async () => { await h?.stop() })

for (const table of ['attendance_sessions', 'attendance_records']) {
  test(`${table}: a visiting recorder reaches only their own team's`, async () => {
    const ours = `${table}-ours`
    const r = await as('pm')('POST', `/${table}`, { body: { id: ours, date: '2026-12-01', username: 'Pia PM', status: 'present' } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    // The visitor: nothing of ours to read, change or delete, and no writing into it.
    assert.deepEqual((await as('vic')('GET', `/${table}?id=eq.${ours}`)).body, [])
    assert.deepEqual((await as('vic')('GET', `/${table}?team_number=is.null`)).body, [])
    assert.deepEqual((await as('vic')('PATCH', `/${table}?id=eq.${ours}`, { body: { status: 'absent' } })).body, [])
    assert.deepEqual((await as('vic')('DELETE', `/${table}?id=eq.${ours}`)).body, [])
    assert.equal((await as('vic')('POST', `/${table}`, { body: { id: `${table}-x`, date: '2026-12-01', team_number: '9082' } })).status, 403)
    assert.equal((await as('vic')('POST', `/${table}`, { body: { id: ours, status: 'absent' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403, 'an upsert onto ours')
    const still = (await as('pm')('GET', `/${table}?id=eq.${ours}`)).body[0]
    assert.equal(still?.status, 'present', 'ours untouched')
    // Their own: written, stamped with their team, and theirs alone.
    const theirs = await as('vic')('POST', `/${table}`, { body: { id: `${table}-theirs`, date: '2026-12-01', username: 'Vic Visitor', status: 'present' } })
    assert.equal(theirs.status, 201, JSON.stringify(theirs.body))
    assert.equal(theirs.body[0].team_number, '1234')
    assert.equal((await as('vic')('PATCH', `/${table}?id=eq.${table}-theirs`, { body: { status: 'late' } })).body[0]?.status, 'late')
    assert.deepEqual((await as('pm')('GET', `/${table}?id=eq.${table}-theirs`)).body, [], "home doesn't see theirs")
    assert.deepEqual((await as('pm')('PATCH', `/${table}?id=eq.${table}-theirs`, { body: { status: 'absent' } })).body, [], 'nor changes it')
    // Our recorder keeps full use of ours.
    assert.equal((await as('pm')('PATCH', `/${table}?id=eq.${ours}`, { body: { status: 'late' } })).body[0]?.status, 'late')
    assert.equal((await as('pm')('DELETE', `/${table}?id=eq.${ours}`)).body.length, 1)
  })
}
