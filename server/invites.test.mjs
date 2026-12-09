// Who may write invitations (server/invites-rule.js), and what a new account
// gets from one, against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h, lead, pm, member, coach
const invites = (who, method, path = '', opts = {}) => h.rest(who.token, method, `/approved_emails${path}`, opts)
const profileOf = async (who) => (await h.rest(who.token, 'GET', `/profiles?id=eq.${who.id}`)).body[0]
const rpc = (email) => h.api('POST', '/rest/v1/rpc/check_approved_email', { body: { p_email: email } })
const inviteId = async (email) => (await invites(lead, 'GET', `?email=eq.${encodeURIComponent(email)}`)).body[0]?.id
// Sign up an address someone already invited, and make the profile the way the app does.
async function joins(email, name) {
  const r = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
  if (r.status !== 200) return { status: r.status }
  const who = { token: r.body.access_token, id: r.body.user.id }
  await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, role: 'member', function_tags: ['Co-Founder'], authority_tier: 'teammate' } })
  return { status: 200, ...who, profile: await profileOf(who) }
}

before(async () => {
  h = await start('scrum-invites-test-')
  lead = await h.signup('lead@example.org', 'Co-Founder')
  pm = await h.signup('pm@example.org', 'Project Manager')
  member = await h.signup('member@example.org')
  coach = await h.signup('coach@example.org')
  for (const [who, name] of [[lead, 'Pat Lead'], [pm, 'Paula PM'], [member, 'Mo Member'], [coach, 'Casey Coach']]) {
    assert.equal((await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })).status, 201, name)
  }
})
after(async () => { await h?.stop() })

test("the sign-up screen's question still works, signed out", async () => {
  const r = await rpc('LEAD@example.org')
  assert.equal(r.status, 200)
  assert.equal(r.body, 'Co-Founder')
  assert.equal((await rpc('nobody@example.org')).body, null)
})

test('cli.js approve still invites, roles and all', async () => {
  h.cli('approve', 'cli-mentor@example.org', 'Mentor')
  assert.equal((await rpc('cli-mentor@example.org')).body, 'Mentor')
})

test("members can't write invitations at all (403)", async () => {
  const id = await inviteId('cli-mentor@example.org')
  for (const [why, r] of [
    ['POST', await invites(member, 'POST', '', { body: { email: 'friend@example.org', role: 'member' } })],
    ['PATCH', await invites(member, 'PATCH', `?id=eq.${id}`, { body: { role: 'member' } })],
    ['DELETE', await invites(member, 'DELETE', `?id=eq.${id}`)],
    ['upsert', await invites(member, 'POST', '?on_conflict=email', { body: { email: 'cli-mentor@example.org', role: 'member' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })],
  ]) assert.equal(r.status, 403, why)
  assert.equal((await rpc('cli-mentor@example.org')).body, 'Mentor', 'unchanged')
  assert.equal((await rpc('friend@example.org')).body, null)
})

test("a member who invites themselves as Co-Founder doesn't become one", async () => {
  const r = await invites(member, 'POST', '', { body: { email: 'me-again@example.org', role: 'Co-Founder' } })
  assert.equal(r.status, 403)
  assert.equal((await joins('me-again@example.org', 'Mo Again')).status, 403, 'not invited, so no sign-up')

  // Invited by a PM as a plain member: signs up asking for Co-Founder, gets none.
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'mo2@example.org', role: 'member' } })).status, 201)
  const j = await joins('mo2@example.org', 'Mo Two')
  assert.equal(j.status, 200)
  assert.deepEqual(j.profile.function_tags, [])
  assert.equal(j.profile.authority_tier, 'guest')
})

test('a PM invites members and manages ordinary roles on invitations', async () => {
  const r = await invites(pm, 'POST', '', { body: { email: 'newbie@example.org', role: 'member', added_by: pm.id } })
  assert.equal(r.status, 201)
  const id = r.body[0].id
  assert.equal((await invites(pm, 'PATCH', `?id=eq.${id}`, { body: { role: 'Programming,CAD' } })).status, 200, "ProfileView's invite roles")
  const j = await joins('newbie@example.org', 'Nina Newbie')
  assert.deepEqual(j.profile.function_tags, ['Programming', 'CAD'])
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'gone@example.org', role: 'member' } })).status, 201)
  assert.equal((await invites(pm, 'DELETE', `?id=eq.${await inviteId('gone@example.org')}`)).status, 200)
})

test("a PM can't give or take senior roles on invitations (403)", async () => {
  const mentorInvite = await inviteId('cli-mentor@example.org')
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'coachy@example.org', role: 'Coach' } })).status, 403, 'invite as Coach')
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'boss@example.org', role: 'Programming,Co-Founder' } })).status, 403, 'Co-Founder among others')
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'oldlead@example.org', role: 'lead' } })).status, 403, "the old full-lead role")
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'x@example.org', role: 'member' } })).status, 201)
  const x = await inviteId('x@example.org')
  assert.equal((await invites(pm, 'PATCH', `?id=eq.${x}`, { body: { role: 'Mentor' } })).status, 403, 'PATCH to Mentor')
  assert.equal((await invites(pm, 'POST', '?on_conflict=email', { body: { email: 'X@example.org', role: 'Co-Founder' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })).status, 403, 'upsert to Co-Founder')
  assert.equal((await invites(pm, 'PATCH', `?id=eq.${mentorInvite}`, { body: { role: 'member' } })).status, 403, 'taking Mentor away')
  assert.equal((await invites(pm, 'DELETE', `?id=eq.${mentorInvite}`)).status, 403, 'deleting a Mentor invitation')
  const msg = (await invites(pm, 'POST', '', { body: { email: 'coachy@example.org', role: 'Coach' } })).body.message
  assert.match(msg, /Only a mentor, coach or co-founder can give or remove Coach/)
  assert.equal((await rpc('x@example.org')).body, 'member')
  assert.equal((await rpc('coachy@example.org')).body, null)
})

test('a Co-Founder invites a Mentor, who signs up as one', async () => {
  assert.equal((await invites(lead, 'POST', '', { body: { email: 'mentor@example.org', role: 'Mentor', added_by: lead.id } })).status, 201)
  const j = await joins('mentor@example.org', 'Morgan Mentor')
  assert.deepEqual(j.profile.function_tags, ['Mentor'])
  assert.equal(j.profile.authority_tier, 'teammate')
  assert.equal((await invites(lead, 'DELETE', `?id=eq.${await inviteId('cli-mentor@example.org')}`)).status, 200, 'and can withdraw one')
})

test("a visiting team's controller invites to their own team only, and the invitee lands there", async () => {
  assert.equal((await h.rest(lead.token, 'POST', '/team_accounts', { body: { team_number: '1234', team_name: 'Visitors', user_id: coach.id, full_access: true } })).status, 201)
  assert.equal((await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${coach.id}`, { body: { function_tags: ['Team'], team_number: '1234' } })).status, 200)

  assert.equal((await invites(coach, 'POST', '', { body: { email: 'v1@example.org', role: 'teammate', team_number: '1234' } })).status, 201)
  assert.equal((await invites(coach, 'POST', '', { body: { email: 'v2@example.org', role: 'teammate', team_number: '5678' } })).status, 403, 'another team')
  assert.equal((await invites(coach, 'POST', '', { body: { email: 'v3@example.org', role: 'teammate' } })).status, 403, 'the home team')
  assert.equal((await invites(coach, 'PATCH', `?id=eq.${await inviteId('x@example.org')}`, { body: { role: 'Programming' } })).status, 403, "the home team's invitations")
  const j = await joins('v1@example.org', 'Vic Visitor')
  assert.equal(j.profile.team_number, '1234', 'sign-up takes the team from the invitation')
})

test('only account admins read the invitation list; the sign-up question stays public', async () => {
  const mine = await invites(member, 'GET', '?select=*')
  assert.equal(mine.status, 200)
  assert.deepEqual(mine.body, [], 'a member sees none')
  assert.deepEqual((await invites(member, 'GET', `?email=eq.${encodeURIComponent('x@example.org')}`)).body, [], 'not even by address')
  const all = (await invites(pm, 'GET', '?select=id,email,role,created_at')).body
  assert.ok(all.some((r) => r.email === 'x@example.org'), "User Management's read, as an admin")
  const one = await invites(lead, 'GET', `?team_number=is.null&id=eq.${await inviteId('x@example.org')}&select=*`)
  assert.equal(one.body.length, 1, "ProfileView's invite page, as an admin")
  const theirs = (await invites(coach, 'GET', '?select=*')).body
  assert.ok(theirs.length > 0 && theirs.every((r) => r.team_number === '1234'), "a visiting team's controller sees only their team's")
  assert.equal((await rpc('x@example.org')).body, 'member', 'signed-out sign-up check still answers')
})

test("'teammate' and 'guest' invitations are access levels, not roles", async () => {
  const { inviteRoles } = await import('../src/lib/inviteRoles.js')
  assert.deepEqual(inviteRoles('teammate'), { tags: [], tier: 'teammate' })
  assert.deepEqual(inviteRoles('member'), { tags: [], tier: 'guest' })
  assert.deepEqual(inviteRoles('guest'), { tags: ['Guest'], tier: 'guest' })
  assert.deepEqual(inviteRoles('Programming, CAD'), { tags: ['Programming', 'CAD'], tier: 'teammate' })
  assert.deepEqual(inviteRoles('teammate,Programming'), { tags: ['Programming'], tier: 'teammate' })
  assert.deepEqual(inviteRoles(null), { tags: [], tier: 'guest' })

  // As User Management writes them: "Member" is role 'teammate', "Guest" is 'guest'.
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'tm@example.org', role: 'teammate' } })).status, 201)
  assert.equal((await invites(pm, 'POST', '', { body: { email: 'gu@example.org', role: 'guest' } })).status, 201)
  const tm = await joins('tm@example.org', 'Tara Teammate')
  assert.deepEqual(tm.profile.function_tags, [], 'no "teammate" tag')
  assert.equal(tm.profile.authority_tier, 'teammate', 'but a full member')
  const gu = await joins('gu@example.org', 'Gus Guest')
  assert.deepEqual(gu.profile.function_tags, ['Guest'])
  assert.equal(gu.profile.authority_tier, 'guest')
})
