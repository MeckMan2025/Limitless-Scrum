// The Team Lead: the student team captain, a senior lead like the Co-Founders,
// mentors and coaches (SENIOR_TAGS in server/functions.js), who also records
// attendance (RECORDING_TAGS in src/lib/attendanceRoles.js).
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db
//
// Everyone here is made the way a lead's invitation makes them, so their
// standing comes from the invitation (cli.js approve <email> <tag>).

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { start } from './test-harness.mjs'

let h
const P = {}

const get = async (id) => (await h.rest(P.captain.token, 'GET', `/profiles?id=eq.${id}`)).body[0]
const setTags = (who, target, tags) => h.rest(who.token, 'PATCH', `/profiles?id=eq.${target.id}`, { body: { function_tags: tags } })
const fn = (who, name, body) => h.api('POST', `/functions/v1/${name}`, { auth: who.token, body })

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = { ...who, name }
  return P[key]
}

before(async () => {
  h = await start('scrum-team-lead-test-')
  await person('captain', 'captain@example.org', 'Team Lead', 'Tia Captain')
  await person('pm', 'pm@example.org', 'Project Manager', 'Paula PM')
  await person('member', 'member@example.org', 'Programming', 'Mo Member')
  await person('other', 'other@example.org', 'CAD', 'Otto Other')
  await person('mentor', 'mentor@example.org', 'Mentor', 'Max Mentor')
})
after(async () => { await h?.stop() })

test('the invitation makes a Team Lead', async () => {
  assert.deepEqual((await get(P.captain.id)).function_tags, ['Team Lead'])
})

test('a Team Lead changes a member\'s roles', async () => {
  const r = await setTags(P.captain, P.member, ['Programming', 'Scouting'])
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual((await get(P.member.id)).function_tags, ['Programming', 'Scouting'])
})

test('a Team Lead gives and removes Co-Founder (a senior tag)', async () => {
  const give = await setTags(P.captain, P.other, ['CAD', 'Co-Founder'])
  assert.equal(give.status, 200, JSON.stringify(give.body))
  assert.deepEqual((await get(P.other.id)).function_tags, ['CAD', 'Co-Founder'])
  const take = await setTags(P.captain, P.other, ['CAD'])
  assert.equal(take.status, 200, JSON.stringify(take.body))
  assert.deepEqual((await get(P.other.id)).function_tags, ['CAD'])
})

test('a Team Lead resets a password, a mentor\'s included', async () => {
  for (const target of [P.member, P.mentor]) {
    const r = await fn(P.captain, 'admin-reset-password', { userId: target.id, newPassword: 'a-new-password-1' })
    assert.equal(r.status, 200, `${target.name}: ${JSON.stringify(r.body)}`)
    const signin = await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email: target.email, password: 'a-new-password-1' } })
    assert.equal(signin.status, 200, `${target.name} signs in with the new password`)
  }
})

test('a Team Lead records attendance: starts a meeting, marks and corrects', async () => {
  const session = { id: randomUUID(), session_date: '2026-12-10', created_by: P.captain.name, notes: '', created_at: new Date().toISOString() }
  assert.equal((await h.rest(P.captain.token, 'POST', '/attendance_sessions', { body: session })).status, 201)
  const record = { id: randomUUID(), session_id: session.id, username: P.member.name, status: 'present', marked_by: P.captain.name, created_at: new Date().toISOString() }
  assert.equal((await h.rest(P.captain.token, 'POST', '/attendance_records', { body: record })).status, 201)
  const fix = await h.rest(P.captain.token, 'PATCH', `/attendance_records?id=eq.${record.id}`, { body: { status: 'late', marked_by: P.captain.name } })
  assert.equal(fix.status, 200)
  assert.equal((await h.rest(P.captain.token, 'GET', `/attendance_records?id=eq.${record.id}`)).body[0].status, 'late')
})

test('a Project Manager cannot give or remove Team Lead', async () => {
  const give = await setTags(P.pm, P.member, ['Programming', 'Scouting', 'Team Lead'])
  assert.equal(give.status, 403, 'give')
  assert.match(give.body?.message || '', /Team Lead/)
  assert.ok(!(await get(P.member.id)).function_tags.includes('Team Lead'))

  const take = await setTags(P.pm, P.captain, [])
  assert.equal(take.status, 403, 'remove')
  assert.deepEqual((await get(P.captain.id)).function_tags, ['Team Lead'])
})

test('a Project Manager cannot reset the Team Lead\'s password', async () => {
  const r = await fn(P.pm, 'admin-reset-password', { userId: P.captain.id, newPassword: 'pm-was-here-1' })
  assert.equal(r.status, 403)
})

test('a mentor (senior) can give and remove Team Lead', async () => {
  assert.equal((await setTags(P.mentor, P.member, ['Programming', 'Scouting', 'Team Lead'])).status, 200)
  assert.ok((await get(P.member.id)).function_tags.includes('Team Lead'))
  assert.equal((await setTags(P.mentor, P.member, ['Programming', 'Scouting'])).status, 200)
  assert.ok(!(await get(P.member.id)).function_tags.includes('Team Lead'))
})
