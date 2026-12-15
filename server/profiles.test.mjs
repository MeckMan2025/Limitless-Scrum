// Who may write which profile (server/profiles-rule.js), against a real server
// and a throwaway PostgreSQL.   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h, lead, pm, member, other, coach, visitor
const get = async (who, id) => (await h.rest(who.token, 'GET', `/profiles?id=eq.${id}`)).body[0]
const patch = (who, id, body, extra = '') => h.rest(who.token, 'PATCH', `/profiles?id=eq.${id}${extra}`, { body })
const upsert = (who, body) => h.rest(who.token, 'POST', '/profiles', { body, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })

// The profile the app writes right after sign-up (UserContext.jsx signUp),
// here with forged powers on top.
const selfInsert = (who, name, forged = {}) => h.rest(who.token, 'POST', '/profiles', {
  body: { id: who.id, display_name: name, role: 'member', authority_tier: 'guest', function_tags: [], ...forged },
})

before(async () => {
  h = await start('scrum-profiles-test-')
  lead = await h.signup('lead@example.org', 'Co-Founder')
  pm = await h.signup('pm@example.org', 'Project Manager')
  member = await h.signup('member@example.org')
  other = await h.signup('other@example.org', 'Programming')
  coach = await h.signup('coach@example.org')
  visitor = await h.signup('visitor@example.org')
  for (const [who, name] of [[lead, 'Pat Lead'], [pm, 'Paula PM'], [other, 'Olive Other'], [coach, 'Casey Coach'], [visitor, 'Val Visitor']]) {
    assert.equal((await selfInsert(who, name)).status, 201, name)
  }
})
after(async () => { await h?.stop() })

// ---- sign-up ---------------------------------------------------------------------

test('sign-up: a new profile gets the powers its invitation gave, whatever it asks for', async () => {
  const r = await selfInsert(member, 'Mo Member', {
    function_tags: ['Co-Founder'], role: 'lead', authority_tier: 'top', is_authority_admin: true,
    team_number: '1234', badge_id: 'B-1', must_change_password: false,
  })
  assert.equal(r.status, 201)
  const p = await get(member, member.id)
  assert.deepEqual(p.function_tags, [])
  assert.equal(p.role, 'member')
  assert.equal(p.authority_tier, 'teammate', "invited as a plain member (cli approve's default)")
  for (const f of ['is_authority_admin', 'team_number', 'badge_id']) assert.equal(p[f], undefined, f)
  assert.equal(p.display_name, 'Mo Member')

  const l = await get(lead, lead.id)
  assert.deepEqual(l.function_tags, ['Co-Founder'])
  assert.equal(l.authority_tier, 'teammate')
  assert.deepEqual((await get(other, other.id)).function_tags, ['Programming'])
})

test('nobody can make a profile for someone else', async () => {
  const r = await h.rest(member.token, 'POST', '/profiles', { body: { id: 'someone-else', display_name: 'Ghost', function_tags: ['Co-Founder'] } })
  assert.equal(r.status, 403)
})

// ---- a member's own profile ----------------------------------------------------------

test("a member edits their own name, bio and status, and the app's heartbeat works", async () => {
  const r = await patch(member, member.id, { short_bio: 'Builds things', status: 'available', display_name: 'Mo Member' })
  assert.equal(r.status, 200)
  assert.equal(r.body[0].short_bio, 'Builds things')
  const beat = await h.rest(member.token, 'PATCH', `/profiles?display_name=eq.${encodeURIComponent('Mo Member')}`, { body: { last_seen_at: new Date().toISOString() } })
  assert.equal(beat.status, 200)
})

test("a member saves the Recently live boxes they dismissed on their own profile, not on anyone else's", async () => {
  // As the Dismiss button does it (SuggestionPlans.jsx).
  const r = await patch(member, member.id, { dismissed_live_plans: ['plan-1', 'plan-2'] }, '&select=id')
  assert.equal(r.status, 200)
  assert.equal(r.body.length, 1, 'the saved row comes back')
  assert.deepEqual((await get(member, member.id)).dismissed_live_plans, ['plan-1', 'plan-2'])
  assert.equal((await patch(member, lead.id, { dismissed_live_plans: ['plan-1'] })).status, 403)
  assert.equal((await get(lead, lead.id)).dismissed_live_plans, undefined)
})

test("a member can't change their own roles or other powers (403)", async () => {
  for (const body of [
    { function_tags: ['Co-Founder'] }, { role: 'lead' }, { authority_tier: 'top' }, { is_authority_admin: true },
    { team_number: '1234' }, { extra_teams: ['1234'] }, { badge_id: 'B-9' }, { secondary_roles: ['Mentor'] },
    { primary_role_label: 'Head Coach' }, { must_change_password: true },
    { display_name: 'Mo', function_tags: ['Mentor'] },
  ]) {
    const r = await patch(member, member.id, body)
    assert.equal(r.status, 403, JSON.stringify(body))
  }
  const p = await get(member, member.id)
  assert.deepEqual(p.function_tags, [])
  assert.equal(p.role, 'member')
})

test('a member may resend unchanged powers, and clear must_change_password', async () => {
  assert.equal((await patch(member, member.id, { function_tags: [], authority_tier: 'teammate', role: 'member', short_bio: 'x' })).status, 200)
  assert.equal((await patch(member, member.id, { must_change_password: false })).status, 200)
})

test("a member can't write anyone else's profile, by PATCH or upsert", async () => {
  assert.equal((await patch(member, lead.id, { short_bio: 'hacked' })).status, 403)
  assert.equal((await patch(member, lead.id, { function_tags: [] })).status, 403)
  assert.equal((await h.rest(member.token, 'PATCH', '/profiles?select=*', { body: { short_bio: 'all of you' } })).status, 400, 'unfiltered PATCH (writeLimits.js)')
  assert.equal((await upsert(member, { id: lead.id, function_tags: [] })).status, 403)
  assert.equal((await upsert(member, { id: member.id, function_tags: ['Co-Founder'] })).status, 403, 'upsert onto own row')
  assert.deepEqual((await get(lead, lead.id)).function_tags, ['Co-Founder'])
  assert.equal((await get(lead, lead.id)).short_bio, undefined)
})

test('nobody deletes profiles through REST', async () => {
  assert.equal((await h.rest(member.token, 'DELETE', `/profiles?id=eq.${member.id}`)).status, 403)
  assert.equal((await h.rest(member.token, 'DELETE', `/profiles?id=eq.${lead.id}`)).status, 403)
  assert.equal((await h.rest(lead.token, 'DELETE', `/profiles?id=eq.${member.id}`)).status, 403)
  assert.ok(await get(lead, member.id))
})

test("a member can't escalate through the account functions", async () => {
  const fn = (name, body) => h.api('POST', `/functions/v1/${name}`, { auth: member.token, body })
  assert.equal((await fn('admin-create-user', { email: 'x@example.org', password: 'secret123', displayName: 'X', role: 'lead' })).status, 403)
  assert.equal((await fn('admin-reset-password', { userId: lead.id, newPassword: 'secret123' })).status, 403)
  assert.equal((await fn('admin-delete-user', { userId: lead.id })).status, 403)
})

test('names: no copying someone else; names grant nothing', async () => {
  assert.equal((await patch(member, member.id, { display_name: 'pat lead ' })).status, 409)
  assert.equal((await patch(member, member.id, { display_name: 'Kayden Smith' })).status, 200, 'no reserved names any more')
  assert.deepEqual((await get(member, member.id)).function_tags, [], 'and the name made nobody a co-founder')
  assert.equal((await patch(member, member.id, { display_name: 'Mo Member' })).status, 200)
})

// ---- account admins ---------------------------------------------------------------------

test("an admin changes someone else's roles", async () => {
  const r = await patch(lead, member.id, { function_tags: ['Programming'], authority_tier: 'teammate' })
  assert.equal(r.status, 200)
  assert.deepEqual((await get(lead, member.id)).function_tags, ['Programming'])
  assert.equal((await patch(pm, member.id, { function_tags: ['Programming', 'CAD'] })).status, 200, 'any account admin, not only co-founders')
})

test('an admin changes their own roles', async () => {
  assert.equal((await patch(lead, lead.id, { function_tags: ['Co-Founder', 'Mentor'] })).status, 200)
  assert.deepEqual((await get(lead, lead.id)).function_tags, ['Co-Founder', 'Mentor'])
  assert.equal((await upsert(lead, { id: lead.id, function_tags: ['Co-Founder', 'Mentor', 'Coach'] })).status, 201, 'by upsert too')
})

test('an account admin renames another member; a member cannot', async () => {
  // As the Edit name button on someone else's profile does it (ProfileView.jsx).
  assert.equal((await patch(lead, other.id, { display_name: 'Olive O' })).status, 200)
  assert.equal((await get(lead, other.id)).display_name, 'Olive O')
  assert.equal((await patch(lead, other.id, { display_name: 'Paula PM' })).status, 409, "someone else's name")
  assert.equal((await patch(member, other.id, { display_name: 'X' })).status, 403)
  assert.equal((await patch(lead, other.id, { display_name: 'Olive Other' })).status, 200, 'put back for the tests below')
})

test('admins set badges, team numbers and password flags; only senior leads hand out role lead', async () => {
  assert.equal((await patch(pm, member.id, { badge_id: 'B-100' })).status, 200)
  assert.equal((await patch(pm, member.id, { must_change_password: true })).status, 200)
  assert.equal((await patch(pm, member.id, { role: 'lead' })).status, 403, 'a Project Manager is not senior')
  assert.equal((await patch(lead, member.id, { role: 'lead' })).status, 200, 'a Co-Founder is')
  assert.equal((await patch(lead, member.id, { role: 'member', must_change_password: false })).status, 200)
})

test('an admin may give up their own admin role while another admin remains', async () => {
  assert.equal((await patch(pm, pm.id, { function_tags: ['Outreach'] })).status, 200)
  assert.deepEqual((await get(pm, pm.id)).function_tags, ['Outreach'])
  assert.equal((await patch(pm, member.id, { short_bio: 'no longer allowed' })).status, 403, 'and then is a member')
})

test('the last account admin cannot remove their own admin role', async () => {
  // lead is now the only admin (pm gave it up). member was a full lead earlier; check it's gone.
  assert.equal((await get(lead, member.id)).role, 'member')
  const r = await patch(lead, lead.id, { function_tags: ['Programming'] })
  assert.equal(r.status, 403)
  assert.match(r.body.message, /no account admin/)
  assert.deepEqual((await get(lead, lead.id)).function_tags, ['Co-Founder', 'Mentor', 'Coach'])
  assert.equal((await patch(lead, lead.id, { function_tags: ['Mentor'] })).status, 200, 'keeping any admin role is fine')
  assert.equal((await patch(lead, lead.id, { function_tags: ['Co-Founder', 'Mentor'] })).status, 200)
})

test('senior tags: only Co-Founders, Mentors and Coaches give or remove them, on anyone', async () => {
  assert.equal((await patch(lead, pm.id, { function_tags: ['Project Manager'] })).status, 200, 'pm is an admin again')
  for (const [why, r] of [
    ['PM makes self Co-Founder by PATCH', await patch(pm, pm.id, { function_tags: ['Project Manager', 'Co-Founder'] })],
    ['PM makes self Co-Founder by upsert', await upsert(pm, { id: pm.id, function_tags: ['Project Manager', 'Co-Founder'] })],
    ['PM makes a member a Mentor', await patch(pm, member.id, { function_tags: ['Mentor'] })],
    ['PM takes Co-Founder from the lead', await patch(pm, lead.id, { function_tags: ['Mentor'] })],
    ['PM makes a member Guest, wiping a senior tag', await (async () => {
      await patch(lead, other.id, { function_tags: ['Programming', 'Coach'] })
      return patch(pm, other.id, { function_tags: ['Guest'], authority_tier: 'guest' })
    })()],
  ]) {
    assert.equal(r.status, 403, why)
    assert.match(r.body.message, /Only a mentor, coach or admin can give or remove/, why)
  }
  assert.deepEqual((await get(pm, pm.id)).function_tags, ['Project Manager'])
  assert.equal((await patch(pm, member.id, { function_tags: ['Programming', 'Finance'] })).status, 200, 'other tags are fine')

  assert.equal((await patch(lead, member.id, { function_tags: ['Programming', 'Mentor'] })).status, 200, 'a senior lead gives one')
  assert.equal((await patch(lead, member.id, { function_tags: ['Programming'] })).status, 200, 'and takes it away')
  assert.equal((await patch(lead, lead.id, { function_tags: ['Co-Founder', 'Mentor', 'Coach'] })).status, 200, 'on themselves too')
  assert.equal((await patch(lead, other.id, { function_tags: ['Programming'] })).status, 200)
})

test('a Programming Lead is an account admin', async () => {
  assert.equal((await patch(lead, other.id, { function_tags: ['Programming Lead'] })).status, 200)
  assert.equal((await patch(other, member.id, { function_tags: ['Programming', 'CAD'], badge_id: 'B-200' })).status, 200)
  assert.equal((await h.api('POST', '/functions/v1/admin-reset-password', { auth: other.token, body: { userId: member.id, newPassword: 'another-pass-1' } })).status, 200)
  assert.equal((await patch(other, other.id, { function_tags: ['Programming Lead', 'Co-Founder'] })).status, 403, 'but not a senior one')
})

// ---- a visiting team's controller -------------------------------------------------------------

test("a visiting team's controller manages only their own team's people", async () => {
  // As User Management does it: a lead files the team account and puts the coach and a member on the team.
  assert.equal((await h.rest(lead.token, 'POST', '/team_accounts', { body: { team_number: '1234', team_name: 'Visitors', user_id: coach.id, full_access: true } })).status, 201)
  assert.equal((await patch(lead, coach.id, { function_tags: ['Team'], team_number: '1234' })).status, 200)
  assert.equal((await patch(lead, visitor.id, { team_number: '1234' })).status, 200)

  assert.equal((await patch(coach, visitor.id, { function_tags: ['CAD'], authority_tier: 'teammate' })).status, 200)
  assert.equal((await patch(coach, visitor.id, { team_number: '9999' })).status, 403, 'not onto another team')
  assert.equal((await patch(coach, other.id, { function_tags: [] })).status, 403, 'not a home member')
  assert.equal((await patch(coach, lead.id, { function_tags: [] })).status, 403)
})
