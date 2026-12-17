// Home page announcements (announcementRules.js): leads post, edit and delete them,
// for everyone or for chosen positions; everyone on the team reads them.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const T = '/home_announcements'

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = { ...who, name }
}

before(async () => {
  h = await start('scrum-announce-test-')
  await person('lead', 'lead@example.org', 'Project Manager', 'Paula PM')
  await person('member', 'member@example.org', 'Programming', 'Mo Member')
  await person('boss', 'boss@example.org', 'Co-Founder', 'Bo Boss')
})
after(async () => { await h?.stop() })

test('a lead posts for everyone; who posted it comes from the sign-in', async () => {
  const r = await h.rest(P.lead.token, 'POST', T, { body: { body: '  Meeting moved to 6pm  ', created_by: 'Someone Else', created_by_id: 'x', team_number: '9999' } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const [a] = r.body
  assert.equal(a.body, 'Meeting moved to 6pm')
  assert.equal(a.created_by, 'Paula PM')
  assert.equal(a.created_by_id, P.lead.id)
  assert.notEqual(a.team_number, '9999')
  assert.deepEqual(a.audience, { everyone: true, roles: [] })
  const seen = await h.rest(P.member.token, 'GET', `${T}?id=eq.${a.id}`)
  assert.equal(seen.body.length, 1, 'a member reads it')
})

test('a lead posts for chosen positions, with a last day', async () => {
  const r = await h.rest(P.lead.token, 'POST', T, { body: { body: 'Code review Thursday', audience: { roles: ['Programming', 'Programming', ''] }, expires_at: '2030-01-01' } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.deepEqual(r.body[0].audience, { everyone: false, roles: ['Programming'] })
  assert.equal(r.body[0].expires_at, '2030-01-01T00:00:00.000Z')
})

test('an announcement needs text, at most 1000 characters, and a real date', async () => {
  for (const body of [{ body: '   ' }, { body: 'x'.repeat(1001) }, { body: 'ok', expires_at: 'someday' }]) {
    assert.equal((await h.rest(P.lead.token, 'POST', T, { body })).status, 400, JSON.stringify(body).slice(0, 60))
  }
})

test('a member cannot post, change or delete; nobody upserts', async () => {
  const [a] = (await h.rest(P.lead.token, 'POST', T, { body: { body: 'Keep me' } })).body
  assert.equal((await h.rest(P.member.token, 'POST', T, { body: { body: 'From a member' } })).status, 403)
  assert.equal((await h.rest(P.member.token, 'DELETE', `${T}?id=eq.${a.id}`)).status, 403)
  assert.equal((await h.rest(P.member.token, 'PATCH', `${T}?id=eq.${a.id}`, { body: { body: 'Changed' } })).status, 403)
  assert.equal((await h.rest(P.lead.token, 'POST', T, { body: { id: a.id, body: 'Replaced' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })).status, 403)
  assert.equal((await h.rest(P.member.token, 'GET', `${T}?id=eq.${a.id}`)).body[0].body, 'Keep me')
})

test('a lead deletes one, and must say which', async () => {
  const [a] = (await h.rest(P.lead.token, 'POST', T, { body: { body: 'Delete me' } })).body
  assert.equal((await h.rest(P.lead.token, 'DELETE', T)).status, 400, 'no filter: refused')
  const gone = await h.rest(P.lead.token, 'DELETE', `${T}?id=eq.${a.id}`)
  assert.equal(gone.status, 200)
  assert.equal(gone.body.length, 1)
  assert.equal((await h.rest(P.member.token, 'GET', `${T}?id=eq.${a.id}`)).body.length, 0)
})

test('an Admin can change which positions manage announcements (Settings › Position permissions)', async () => {
  const permit = async (data) => assert.equal((await h.rest(P.boss.token, 'POST', '/scouting_schedule', {
    body: { id: 'position_permissions', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })).status, 201)
  await permit({ Programming: { announcements: true }, 'Project Manager': { announcements: false } })
  const made = await h.rest(P.member.token, 'POST', T, { body: { body: 'From a ticked position' } })
  assert.equal(made.status, 201, JSON.stringify(made.body))
  const at = `${T}?id=eq.${made.body[0].id}`
  assert.equal((await h.rest(P.lead.token, 'POST', T, { body: { body: 'From an unticked one' } })).status, 403)
  assert.equal((await h.rest(P.lead.token, 'PATCH', at, { body: { body: 'Changed' } })).status, 403)
  assert.equal((await h.rest(P.lead.token, 'DELETE', at)).status, 403)
  assert.equal((await h.rest(P.member.token, 'PATCH', at, { body: { body: 'Edited' } })).status, 200)
  assert.equal((await h.rest(P.member.token, 'DELETE', at)).body.length, 1)
  await permit({ Programming: null, 'Project Manager': null })
  assert.equal((await h.rest(P.member.token, 'POST', T, { body: { body: 'Not any more' } })).status, 403)
})

test('signed out, nothing', async () => {
  assert.equal((await h.api('GET', `/rest/v1${T}`)).status, 401)
})

test('a lead edits text, who it is for and the last day; who posted it stays (S11)', async () => {
  const [a] = (await h.rest(P.lead.token, 'POST', T, { body: { body: 'Pizza Friday' } })).body
  assert.equal(a.edited_at, undefined, 'a new one is not edited')
  const r = await h.rest(P.boss.token, 'PATCH', `${T}?id=eq.${a.id}`, { body: {
    body: '  Pizza Saturday  ', audience: { roles: ['Programming'] }, expires_at: '2030-02-01',
    created_by: 'Forged', created_by_id: 'x', created_at: '2020-01-01', team_number: '9999', edited_by: 'Forged',
  } })
  assert.equal(r.status, 200, 'another lead edits it, as another lead may delete it')
  const [e] = r.body
  assert.equal(e.body, 'Pizza Saturday')
  assert.deepEqual(e.audience, { everyone: false, roles: ['Programming'] })
  assert.equal(e.expires_at, '2030-02-01T00:00:00.000Z')
  assert.equal(e.created_by, 'Paula PM')
  assert.equal(e.created_by_id, P.lead.id)
  assert.equal(e.created_at, a.created_at)
  assert.equal(e.team_number, a.team_number)
  assert.equal(e.edited_by, 'Bo Boss')
  assert.ok(Date.parse(e.edited_at) >= Date.parse(a.created_at))
  // Only what the edit names changes.
  const r2 = await h.rest(P.lead.token, 'PATCH', `${T}?id=eq.${a.id}`, { body: { expires_at: null } })
  assert.equal(r2.body[0].body, 'Pizza Saturday')
  assert.deepEqual(r2.body[0].audience, { everyone: false, roles: ['Programming'] })
  assert.equal(r2.body[0].expires_at, null)
  assert.equal(r2.body[0].edited_by, 'Paula PM')
  // Checked as a new one is; a bad edit writes nothing.
  for (const body of [{ body: '  ' }, { body: 'x'.repeat(1001) }, { expires_at: 'someday' }]) {
    assert.equal((await h.rest(P.lead.token, 'PATCH', `${T}?id=eq.${a.id}`, { body })).status, 400, JSON.stringify(body).slice(0, 40))
  }
  assert.equal((await h.rest(P.lead.token, 'PATCH', T, { body: { body: 'All of them' } })).status, 400, 'no filter: refused')
  assert.equal((await h.rest(P.member.token, 'PATCH', `${T}?id=eq.${a.id}`, { body: { body: 'Mine' } })).status, 403)
  assert.equal((await h.rest(P.member.token, 'GET', `${T}?id=eq.${a.id}`)).body[0].body, 'Pizza Saturday')
})
