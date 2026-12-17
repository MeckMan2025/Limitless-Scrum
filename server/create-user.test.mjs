// admin-create-user and senior roles (server/functions.js).
//
// A senior role (Co-Founder, Mentor, Coach...) or 'lead' is only a senior
// lead's to give. Making an account with one, from anyone else, is refused
// with 403, as inviting with it is; it used to answer 200 and drop the role.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}

async function person(key, email, roles, name, tags) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, function_tags: tags, authority_tier: 'teammate' } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = who
}
const create = (who, email, role) => h.api('POST', '/functions/v1/admin-create-user', {
  auth: who.token, body: { email, password: 'test-password-1', displayName: email.split('@')[0], ...(role !== undefined ? { role } : {}) },
})
const exists = async (email) => (await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email, password: 'test-password-1' } })).status === 200

before(async () => {
  h = await start('scrum-create-user-test-')
  await person('mentor', 'mentor@example.org', 'Mentor', 'Max Mentor', ['Mentor'])
  await person('pm', 'pm@example.org', 'Project Manager', 'Paula PM', ['Project Manager'])
})
after(async () => { await h?.stop() })

test('a Project Manager making an account with a senior role is refused, and no account is made', async () => {
  for (const [email, role] of [['c1@example.org', 'Coach'], ['c2@example.org', 'Co-Founder'], ['c3@example.org', 'Programming, Mentor'], ['c4@example.org', 'lead']]) {
    const r = await create(P.pm, email, role)
    assert.equal(r.status, 403, `${role}: ${JSON.stringify(r.body)}`)
    assert.match(r.body?.error || '', /mentor, coach or co-founder/i)
    assert.equal(await exists(email), false, `${role}: no account`)
  }
})

test('a Project Manager can still make ordinary accounts', async () => {
  for (const [email, role] of [['m1@example.org', 'member'], ['m2@example.org', 'guest'], ['m3@example.org', 'Programming'], ['m4@example.org', undefined]]) {
    const r = await create(P.pm, email, role)
    assert.equal(r.status, 200, `${role}: ${JSON.stringify(r.body)}`)
  }
})

test('a senior lead can make an account with a senior role', async () => {
  const r = await create(P.mentor, 's1@example.org', 'lead')
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const p = (await h.rest(P.mentor.token, 'GET', `/profiles?id=eq.${r.body.userId}`)).body[0]
  assert.equal(p.role, 'lead', 'kept, not quietly lowered')
  assert.equal((await create(P.mentor, 's2@example.org', 'Coach')).status, 200)
})

// An account made from an invitation gets what signing up from it would
// (inviteRoles.js accountRoles), not a bare profile.
test('"Create account" from an invitation gives its roles and access', async () => {
  const profileOf = async (id) => (await h.rest(P.mentor.token, 'GET', `/profiles?id=eq.${id}`)).body[0]
  const prog = await create(P.pm, 'prog@example.org', 'Programming')
  assert.equal(prog.status, 200, JSON.stringify(prog.body))
  const p = await profileOf(prog.body.userId)
  assert.deepEqual(p.function_tags, ['Programming'], 'a Programming invitation gives the Programming role')
  assert.equal(p.authority_tier, 'teammate')
  assert.equal(p.role, 'member')

  const g = await profileOf((await create(P.pm, 'gina@example.org', 'guest')).body.userId)
  assert.deepEqual(g.function_tags, ['Guest'])
  assert.equal(g.authority_tier, 'guest')

  const both = await profileOf((await create(P.mentor, 'lc@example.org', 'lead, CAD')).body.userId)
  assert.equal(both.role, 'lead', "'lead' is the profile's role")
  assert.deepEqual(both.function_tags, ['CAD'], 'never a role tag')
})

// Positions the team's Admins protected (orgPositions.js protectedRefusal).
test('an account with a protected position is made only by those who may give it', async () => {
  await person('admin', 'admin@example.org', 'Co-Founder', 'Ada Admin', ['Co-Founder'])
  await person('cobiz', 'cobiz@example.org', 'Co-Business Lead', 'Cobi Colead', ['Co-Business Lead'])
  const protect = (change) => h.rest(P.admin.token, 'POST', '/scouting_schedule', {
    body: { id: 'org_chart', data: { protected: change } }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })
  assert.equal((await create(P.cobiz, 'p0@example.org', 'Safety Captain')).status, 200, 'not protected yet')
  assert.equal((await protect({ 'Safety Captain': true, Finance: true })).status, 201)

  const r = await create(P.cobiz, 'p1@example.org', 'CAD, Safety Captain')
  assert.equal(r.status, 403, JSON.stringify(r.body))
  assert.match(r.body.error, /Safety Captain is a protected position/)
  assert.equal(await exists('p1@example.org'), false, 'no account')
  assert.equal((await create(P.cobiz, 'p1@example.org', 'CAD')).status, 200, 'without it')
  assert.equal((await create(P.cobiz, 'p2@example.org', 'Finance')).status, 200, "above their own department's")
  assert.equal((await create(P.pm, 'p3@example.org', 'Safety Captain')).status, 200, 'a Project Manager is above it')
  assert.equal((await create(P.admin, 'p4@example.org', 'Safety Captain')).status, 200, 'an Admin always')
  assert.equal((await protect({ 'Safety Captain': null, Finance: null })).status, 201)
})

// cli.js create-user (the first account, and any made from the server's
// shell) reads roles with the same accountRoles.
test('cli create-user gives roles the same way', async () => {
  const signIn = async (email) => (await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email, password: 'test-password-1' } })).body
  for (const [email, roles, role, tags, tier] of [
    ['cli-prog@example.org', 'Programming', 'member', ['Programming'], 'teammate'],
    ['cli-lead@example.org', 'lead, CAD', 'lead', ['CAD'], 'teammate'],
    ['cli-guest@example.org', 'Guest', 'member', ['Guest'], 'guest'],
  ]) {
    h.cli('create-user', email, 'Cli Person', roles)
    const who = (await h.api('POST', '/functions/v1/admin-reset-password', { auth: P.mentor.token, body: { userId: (await h.rest(P.mentor.token, 'GET', `/profiles?email=eq.${email}`)).body[0]?.id, newPassword: 'test-password-1' } }))
    assert.equal(who.status, 200, `${roles}: ${JSON.stringify(who.body)}`)
    const s = await signIn(email)
    const p = (await h.rest(s.access_token, 'GET', `/profiles?id=eq.${s.user.id}`)).body[0]
    assert.equal(p.role, role, roles)
    assert.deepEqual(p.function_tags, tags, roles)
    assert.equal(p.authority_tier, tier, roles)
  }
})
