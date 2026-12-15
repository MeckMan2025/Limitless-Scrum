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
  ]) assert.equal(r.status, why === 'upsert' ? 400 : 403, why)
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
  assert.equal(j.profile.authority_tier, 'teammate', 'a member, nothing more')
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
  assert.equal((await invites(pm, 'POST', '?on_conflict=email', { body: { email: 'X@example.org', role: 'Co-Founder' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })).status, 400, 'upsert to Co-Founder')
  assert.equal((await invites(pm, 'PATCH', `?id=eq.${mentorInvite}`, { body: { role: 'member' } })).status, 403, 'taking Mentor away')
  assert.equal((await invites(pm, 'DELETE', `?id=eq.${mentorInvite}`)).status, 403, 'deleting a Mentor invitation')
  const msg = (await invites(pm, 'POST', '', { body: { email: 'coachy@example.org', role: 'Coach' } })).body.message
  assert.match(msg, /Only a mentor, coach or admin can give or remove Coach/)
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
  assert.deepEqual(inviteRoles('member'), { tags: [], tier: 'teammate' }, "cli.js approve's default")
  assert.deepEqual(inviteRoles(''), { tags: [], tier: 'guest' }, 'no invitation: nothing assumed')
  assert.deepEqual(inviteRoles(null), { tags: [], tier: 'guest' })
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

// ---- live updates (realtime.js + readRules.js) ------------------------------

// A signed-in socket subscribed to every change on a table, as the app does.
// It also hears its own team's tasks: those are judged by the same lookup of
// who the socket is (readRules.js), and events before that lookup is done
// are dropped, so a task heard means the socket is ready (ready() below).
// Never sleeps, never hangs: a refused or slow subscription disconnects and
// fails the test (an open socket would keep the whole run alive).
async function listen(who, table) {
  const { RealtimeClient } = await import('../node_modules/@supabase/realtime-js/dist/main/index.js')
  const client = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  const got = []
  const probes = []
  const join = (name, tbl, into) => new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`${name}: not subscribed in 10 s`)), 10_000)
    client.channel(`${name}-${Math.random()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: tbl }, (p) => into.push(p))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') { clearTimeout(timer); ok() }
        else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) { clearTimeout(timer); fail(new Error(`${name}: ${status}`)) }
      })
  })
  try {
    await client.setAuth(who.token)
    await Promise.all([join(`t-${table}`, table, got), join('probe', 'tasks', probes)])
  } catch (e) { client.disconnect(); throw e }
  return { who, got, probes, close: () => client.disconnect() }
}

// Wait for something, up to 10 s, instead of sleeping and hoping.
async function until(check, what) {
  const end = Date.now() + 10_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`waited 10 s for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

// Each listener writes a task into its own team and waits to hear it. Before
// the writes under test: the socket knows who it is. After them: everything
// published before the probe has arrived too (one socket's messages come in
// order), so "heard nothing" means nothing was sent.
async function ready(...listeners) {
  await Promise.all(listeners.map(async (l) => {
    const title = `probe ${Math.random()}`
    const r = await h.rest(l.who.token, 'POST', '/tasks', { body: { title } })
    assert.equal(r.status, 201, `probe task: ${JSON.stringify(r.body)}`)
    await until(() => l.probes.some((p) => p.new?.title === title), `the probe on ${l.who.email || l.who.id}`)
  }))
}

test("live invitation changes reach account admins only, a visiting controller only their team's", async () => {
  const [m, admin, ctl] = await Promise.all([listen(member, 'approved_emails'), listen(pm, 'approved_emails'), listen(coach, 'approved_emails')])
  try {
    await ready(m, admin, ctl)
    const ours = await invites(lead, 'POST', '', { body: { email: 'live-home@example.org', role: 'Programming' } })
    assert.equal(ours.status, 201)
    const theirs = await invites(coach, 'POST', '', { body: { email: 'live-visit@example.org', role: 'teammate', team_number: '1234' } })
    assert.equal(theirs.status, 201)
    assert.equal((await invites(lead, 'DELETE', `?id=eq.${ours.body[0].id}`)).status, 200)
    await until(() => admin.got.length >= 3 && ctl.got.length >= 1, 'the admins to hear the changes')
    await ready(m, admin, ctl)

    assert.deepEqual(m.got, [], 'a member hears nothing: no insert, no delete')
    const seen = (l) => l.got.map((p) => `${p.eventType} ${(p.new?.email || p.old?.email)}`)
    assert.deepEqual(seen(admin), ['INSERT live-home@example.org', 'INSERT live-visit@example.org', 'DELETE live-home@example.org'], 'the PM hears every change')
    assert.deepEqual(seen(ctl), ['INSERT live-visit@example.org'], "the visiting controller hears only their team's")
  } finally { m.close(); admin.close(); ctl.close() }
})

test('profile changes still reach everyone live (names and presence need them)', async () => {
  const m = await listen(member, 'profiles')
  try {
    assert.equal((await h.rest(pm.token, 'PATCH', `/profiles?id=eq.${pm.id}`, { body: { nickname: 'P' } })).status, 200)
    await until(() => m.got.some((p) => p.eventType === 'UPDATE' && p.new.id === pm.id), "a member to hear the PM's profile change")
  } finally { m.close() }
})

test('losing admin roles stops live invitations at once', async () => {
  const p2 = await h.signup('pm2@example.org', 'Project Manager')
  assert.equal((await h.rest(p2.token, 'POST', '/profiles', { body: { id: p2.id, display_name: 'Pia PM' } })).status, 201)
  const l = await listen(p2, 'approved_emails')
  try {
    await ready(l)
    await invites(lead, 'POST', '', { body: { email: 'live-a@example.org', role: 'member' } })
    await until(() => l.got.length >= 1, 'the PM to hear the invitation')
    assert.equal(l.got.length, 1, 'heard while a PM')
    assert.equal((await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${p2.id}`, { body: { function_tags: ['Programming'] } })).status, 200)
    await invites(lead, 'POST', '', { body: { email: 'live-b@example.org', role: 'member' } })
    await ready(l) // the new answer is in, and anything sent before it has arrived
    assert.equal(l.got.length, 1, 'nothing once the role is gone')
  } finally { l.close() }
})

// What each kind of invitation gives (inviteRoles.js). Only 'guest' gives
// guest access; a Member invitation, from the CLI or from User Management,
// gives a member's.
test("invitations give what they say: the CLI's and User Management's Member are members, Guest is a guest", async () => {
  const made = async (email, name) => {
    const r = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
    assert.equal(r.status, 200, `signup ${email}`)
    const who = { token: r.body.access_token, id: r.body.user.id }
    assert.equal((await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })).status, 201)
    return profileOf(who)
  }
  h.cli('approve', 'cli-plain@example.org') // no roles: role 'member'
  const cli = await made('cli-plain@example.org', 'Cleo Plain')
  assert.equal(cli.authority_tier, 'teammate', 'cli approve with no roles makes a member')
  assert.deepEqual(cli.function_tags, [])

  // User Management's invite form: "Member" writes 'teammate', "Guest" 'guest'.
  assert.equal((await invites(lead, 'POST', '', { body: { email: 'ui-member@example.org', role: 'teammate' } })).status, 201)
  assert.equal((await invites(lead, 'POST', '', { body: { email: 'ui-guest@example.org', role: 'guest' } })).status, 201)
  const ui = await made('ui-member@example.org', 'Uma Member')
  assert.equal(ui.authority_tier, 'teammate', 'User Management "Member"')
  const guest = await made('ui-guest@example.org', 'Gil Guest')
  assert.equal(guest.authority_tier, 'guest', 'User Management "Guest"')
  assert.deepEqual(guest.function_tags, ['Guest'])
})

// Positions the team's Admins protected (orgPositions.js protectedRefusal).
test('protected positions: the same rule on invitations; deleting one and signing up from one still work', async () => {
  const biz = await h.signup('cobiz@example.org', 'Co-Business Lead')
  assert.equal((await h.rest(biz.token, 'POST', '/profiles', { body: { id: biz.id, display_name: 'Cobi Colead' } })).status, 201)
  const protect = (change) => h.rest(lead.token, 'POST', '/scouting_schedule', {
    body: { id: 'org_chart', data: { protected: change } }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })
  const invite = (who, email, role) => invites(who, 'POST', '', { body: { email, role } })
  const edit = async (who, email, body) => invites(who, 'PATCH', `?id=eq.${await inviteId(email)}`, { body })
  assert.equal((await protect({ 'Safety Captain': true })).status, 201)

  const no = await invite(biz, 'sc0@example.org', 'CAD,Safety Captain')
  assert.equal(no.status, 403)
  assert.match(no.body.message, /Safety Captain is a protected position/)
  assert.equal((await invite(pm, 'sc1@example.org', 'CAD,Safety Captain')).status, 201, 'a Project Manager is above it')
  assert.equal((await invite(lead, 'sc2@example.org', 'Safety Captain')).status, 201, 'an Admin always')
  assert.equal((await invite(biz, 'sc3@example.org', 'CAD')).status, 201)

  assert.equal((await edit(biz, 'sc3@example.org', { role: 'CAD,Safety Captain' })).status, 403, 'giving')
  assert.equal((await edit(biz, 'sc1@example.org', { role: 'CAD' })).status, 403, 'removing')
  assert.equal((await edit(biz, 'sc1@example.org', { email: 'friend@example.org' })).status, 403, 'handing it to someone else')
  assert.equal((await edit(biz, 'sc1@example.org', { role: 'CAD,Safety Captain,Finance' })).status, 200, 'the others, leaving it there')
  assert.equal((await edit(pm, 'sc3@example.org', { role: 'CAD,Safety Captain' })).status, 200)

  assert.equal((await invites(biz, 'DELETE', `?id=eq.${await inviteId('sc2@example.org')}`)).status, 200, 'deleting is as before')
  const j = await joins('sc1@example.org', 'Sam Captain')
  assert.deepEqual(j.profile.function_tags, ['CAD', 'Safety Captain', 'Finance'], 'sign-up gets what the invitation holds')
  assert.equal((await protect({ 'Safety Captain': null })).status, 201)
  assert.equal((await edit(biz, 'sc3@example.org', { role: 'CAD' })).status, 200, 'no longer protected')
})

test('the first account, invited from the CLI as Co-Founder, is a full account admin', async () => {
  const first = await profileOf(lead)
  assert.deepEqual(first.function_tags, ['Co-Founder'])
  assert.equal(first.authority_tier, 'teammate')
  // An admin's powers: inviting, and making accounts.
  assert.equal((await invites(lead, 'POST', '', { body: { email: 'by-first@example.org', role: 'teammate' } })).status, 201)
  const r = await h.api('POST', '/functions/v1/admin-create-user', { auth: lead.token, body: { email: 'made-by-first@example.org', password: 'test-password-1', displayName: 'Made First' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
})
