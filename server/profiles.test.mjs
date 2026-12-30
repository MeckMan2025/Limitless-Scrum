// Who may write which profile (server/profiles-rule.js), against a real server
// and a throwaway PostgreSQL.   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h, lead, pm, member, other, coach, visitor
let db, visits // this process's own db.js and appVisits.js, for the app check tests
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
after(async () => { await db?.pool.end(); await h?.stop() })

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

// ---- protected positions (orgPositions.js protectedRefusal) --------------------------------------

test('protected positions: Admins, holders and those above give and remove them; nobody else', async () => {
  const protect = (change) => h.rest(lead.token, 'POST', '/scouting_schedule', {
    body: { id: 'org_chart', data: { protected: change } }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })
  const made = async (email, name, roles) => {
    const who = await h.signup(email, roles)
    assert.equal((await selfInsert(who, name)).status, 201, name)
    return who
  }
  // Their positions as given, whatever they were.
  const set = async (who, tags) => assert.equal((await patch(lead, who.id, { function_tags: tags })).status, 200, `${tags}`)
  const admin2 = await made('padmin@example.org', 'Ada Protector', 'Co-Founder')
  const mentor = await made('pmentor@example.org', 'Max Protector', 'Mentor')
  const biz = await made('pbiz@example.org', 'Cobi Protector', 'Co-Business Lead')
  const tech = await made('ptech@example.org', 'Tess Protector', 'Technical Lead')
  const holder = await made('pholder@example.org', 'Hal Protector', 'Co-Business Lead,Safety Captain')
  const someone = await made('psomeone@example.org', 'Sol Someone', 'Programming')

  // Nothing is protected until an Admin says so.
  assert.equal((await patch(biz, someone.id, { function_tags: ['Programming', 'Safety Captain'] })).status, 200)
  assert.equal((await protect({ 'Safety Captain': true, CAD: true, 'Project Manager': true, Coach: true })).status, 201)

  const cases = [
    // [position, who may, who may not]
    ['Safety Captain', { admin2, mentor, pm, holder }, { biz, tech }],
    ['CAD', { admin2, mentor, pm, tech }, { biz, holder }],
    ['Project Manager', { admin2, mentor, pm }, { biz, tech, holder }], // pm holds it
    // Today's senior rule still applies too, and Mentor isn't above Coach.
    ['Coach', { admin2 }, { mentor, pm, tech }],
  ]
  for (const [tag, yes, no] of cases) {
    for (const [name, who] of Object.entries(yes)) {
      await set(someone, ['Programming'])
      assert.equal((await patch(who, someone.id, { function_tags: ['Programming', tag] })).status, 200, `${name} gives ${tag}`)
      assert.equal((await patch(who, someone.id, { function_tags: ['Programming'] })).status, 200, `${name} removes ${tag}`)
    }
    for (const [name, who] of Object.entries(no)) {
      await set(someone, ['Programming'])
      assert.equal((await patch(who, someone.id, { function_tags: ['Programming', tag] })).status, 403, `${name} gives ${tag}`)
      assert.equal((await upsert(who, { id: someone.id, function_tags: ['Programming', tag] })).status, 403, `${name} gives ${tag} by upsert`)
      await set(someone, ['Programming', tag])
      assert.equal((await patch(who, someone.id, { function_tags: ['Programming'] })).status, 403, `${name} removes ${tag}`)
      assert.deepEqual((await get(lead, someone.id)).function_tags, ['Programming', tag])
    }
  }

  await set(someone, ['Programming', 'Safety Captain'])
  const why = await patch(biz, someone.id, { function_tags: ['Guest'], authority_tier: 'guest' })
  assert.equal(why.status, 403, 'Guest replaces every role')
  assert.match(why.body.message, /Safety Captain is a protected position/)
  assert.equal((await patch(biz, someone.id, { function_tags: ['Programming', 'Safety Captain', 'Finance'], short_bio: 'x' })).status, 200, 'the others, leaving it there')
  assert.equal((await patch(biz, someone.id, { function_tags: ['Safety Captain', 'Finance', 'CAD'] })).status, 403, 'mixed in with one they may give')

  // Their own profile, and not by a title given in the same save.
  assert.equal((await patch(biz, biz.id, { function_tags: ['Co-Business Lead', 'Safety Captain'] })).status, 403, 'to themselves')
  assert.equal((await patch(biz, biz.id, { function_tags: ['Co-Business Lead', 'Co-Project Manager', 'Safety Captain'] })).status, 403, 'with a title above it')
  assert.equal((await upsert(biz, [
    { id: biz.id, function_tags: ['Co-Business Lead', 'Co-Project Manager'] },
    { id: someone.id, function_tags: ['Finance'] },
  ])).status, 403, 'several people in one save')
  assert.deepEqual((await get(lead, biz.id)).function_tags, ['Co-Business Lead'], 'nothing of it saved')
  assert.equal((await patch(holder, holder.id, { function_tags: ['Co-Business Lead'] })).status, 200, 'a holder gives theirs up')
  assert.equal((await patch(holder, holder.id, { function_tags: ['Co-Business Lead', 'Safety Captain'] })).status, 403, 'and no longer holds it')

  // The old full-lead flag counts as a Mentor.
  assert.equal((await patch(lead, biz.id, { role: 'lead' })).status, 200)
  assert.equal((await patch(biz, someone.id, { function_tags: ['Finance'] })).status, 200)
  assert.equal((await patch(lead, biz.id, { role: 'member' })).status, 200)
})

test("protected positions: a change of team can't dodge the rule", async () => {
  const signIn = async (email) => {
    const r = await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email, password: 'test-password-1' } })
    return { token: r.body.access_token, id: r.body.user.id, email }
  }
  const biz = await signIn('pbiz@example.org')
  const someone = await signIn('psomeone@example.org')
  const doc = (who, id, change) => h.rest(who.token, 'POST', '/scouting_schedule', {
    body: { id, data: { protected: change } }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })
  // The visiting team protects Media; we protect Safety Captain, CAD, Project Manager and Coach.
  const theirs = await h.signup('pvadmin@example.org', 'Co-Founder')
  assert.equal((await selfInsert(theirs, 'Vic Protector')).status, 201)
  assert.equal((await patch(lead, theirs.id, { team_number: '1234' })).status, 200)
  assert.equal((await doc(theirs, 'org_chart@1234', { Media: true })).status, 201)
  const set = async (fields) => assert.equal((await patch(lead, someone.id, fields)).status, 200, JSON.stringify(fields))

  await set({ function_tags: ['Safety Captain'], team_number: null })
  assert.equal((await patch(biz, someone.id, { team_number: '1234' })).status, 403, 'leaving takes ours away')
  assert.equal((await patch(biz, someone.id, { team_number: '1234', function_tags: [] })).status, 403, 'also with the positions cleared')
  await set({ function_tags: ['Safety Captain'], team_number: '1234' })
  assert.equal((await patch(biz, someone.id, { function_tags: [] })).status, 200, "theirs don't protect it")
  await set({ function_tags: ['Safety Captain'], team_number: '1234' })
  assert.equal((await patch(biz, someone.id, { team_number: null })).status, 403, 'coming here gives it')
  assert.equal((await upsert(biz, [{ id: someone.id, team_number: null, function_tags: [] }, { id: someone.id, function_tags: ['Safety Captain'] }])).status, 403, 'in two steps of one save')
  assert.equal((await patch(biz, someone.id, { team_number: null, function_tags: ['Finance'] })).status, 200, 'without it')
  assert.equal((await patch(biz, someone.id, { team_number: '1234' })).status, 200, 'nothing protected moves')

  // Their main account runs its own roster without this limit.
  assert.equal((await patch(coach, someone.id, { function_tags: ['Media'] })).status, 200)
  assert.equal((await patch(coach, someone.id, { function_tags: [] })).status, 200)
  // Their list, judged on the positions our lead holds.
  const tech = await signIn('ptech@example.org')
  assert.equal((await patch(tech, someone.id, { function_tags: ['Media'] })).status, 403)
  assert.equal((await patch(biz, someone.id, { function_tags: ['Media'] })).status, 200, 'a Co-Business Lead is above Media')

  assert.equal((await doc(lead, 'org_chart', { 'Safety Captain': null, CAD: null, 'Project Manager': null, Coach: null })).status, 201)
})

// ---- app checks (appVisits.js) -----------------------------------------------------------------
// Over HTTP where the clock doesn't matter; where it does, appVisits.js in this
// process on the same database, told what time it is. Its memory of heartbeats
// is its own, as a restarted server's would be.

const MIN = 60 * 1000
const beat = (who) => patch(who, who.id, { last_seen_at: new Date().toISOString() })
const report = (who) => h.api('POST', '/functions/v1/app-visits', { auth: who.token, body: {} })
const setSwitch = (who, on) => h.rest(who.token, 'POST', '/scouting_schedule', {
  body: { id: 'feature_switches', data: { appVisits: on } }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
})
const claimsOf = (who) => ({ sub: who.id, email: who.email })
// { day: count } for one person.
const countsOf = async (who) => Object.fromEntries((await db.pool.query(
  `select data from rows where tbl = 'app_visits' and data->>'user_id' = $1 order by id`, [who.id])).rows.map((r) => [r.data.day, r.data.count]))
const clearCounts = () => db.pool.query(`delete from rows where tbl = 'app_visits'`)
const setProfile = (who, fields) => db.pool.query(`update rows set data = data || $2::jsonb where tbl = 'profiles' and id = $1`, [who.id, JSON.stringify(fields)])
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0)

test('app checks: nothing counts, and nobody sees a report, while the switch is saved as off', async () => {
  for (const k of ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE']) process.env[k] = h.env[k]
  db = await import('./db.js')
  visits = await import('./appVisits.js')
  // Never saved, it is on (features.js); only saving it as off stops it.
  assert.equal((await setSwitch(pm, false)).status, 201)
  assert.equal((await beat(other)).status, 200)
  assert.deepEqual(await countsOf(other), {})
  const r = await report(lead)
  assert.equal(r.status, 403)
  assert.match(r.body.error, /switched off/)
})

test('app checks: two quick heartbeats count once', async () => {
  assert.equal((await setSwitch(pm, true)).status, 201, 'any lead can switch it on')
  assert.equal((await beat(pm)).status, 200)
  assert.equal((await beat(pm)).status, 200)
  assert.equal(total(await countsOf(pm)), 1)
  // Someone else writing on your profile is not you opening the app.
  await patch(lead, visitor.id, { short_bio: 'x' })
  assert.equal(total(await countsOf(lead)), 0)
})

test('app checks: a return after 30 minutes counts again, also after a restart', async () => {
  await clearCounts()
  const t = Date.parse('2026-03-02T18:00:00Z')
  const seen = (ms) => ({ last_seen_at: new Date(ms).toISOString() })
  // Nothing remembered: the stored time decides.
  assert.equal(await visits.noteHeartbeat(seen(t - 10 * MIN), claimsOf(other), t), false, 'a restart is not a check')
  // Remembered: this server's clock decides, whatever the device stored.
  assert.equal(await visits.noteHeartbeat(seen(t - 999 * MIN), claimsOf(other), t + 29 * MIN), false)
  assert.equal(await visits.noteHeartbeat(seen(t), claimsOf(other), t + 59 * MIN), true, '30 minutes after the last one')
  assert.equal(await visits.noteHeartbeat(seen(t), claimsOf(lead), t), false)
  assert.equal(await visits.noteHeartbeat(seen(t - 31 * MIN), claimsOf(coach), t), false, 'a team login')
  assert.equal(await visits.noteHeartbeat({}, claimsOf(visitor), t), false, 'a visiting team')
  assert.deepEqual(await countsOf(other), { '2026-03-02': 1 })
  // Two devices opened in the same moment.
  const both = await Promise.all([0, 1].map((i) => visits.noteHeartbeat(seen(t), claimsOf(other), t + 120 * MIN + i)))
  assert.deepEqual(both, [true, false])
  assert.deepEqual(await countsOf(other), { '2026-03-02': 2 })
})

test("app checks: a day is the team's, in Central time, winter and summer", async () => {
  assert.equal(visits.dayOf(Date.parse('2026-07-15T04:59:00Z')), '2026-07-14')
  assert.equal(visits.dayOf(Date.parse('2026-07-15T05:01:00Z')), '2026-07-15')
  await clearCounts()
  assert.equal(await visits.noteHeartbeat({}, claimsOf(pm), Date.parse('2026-01-15T05:40:00Z')), true, '11:40 pm')
  assert.equal(await visits.noteHeartbeat({}, claimsOf(pm), Date.parse('2026-01-15T06:20:00Z')), true, '12:20 am')
  assert.deepEqual(await countsOf(pm), { '2026-01-14': 1, '2026-01-15': 1 })
})

test('app checks: both averages, with partial history, and the cleanup after 30 days', async () => {
  await clearCounts()
  const noon = (day) => Date.parse(`${day}T17:00:00Z`)
  const none = await visits.visitReport(noon('2026-03-10'))
  assert.equal(none.since, null)
  assert.ok(none.people.length && none.people.every((p) => p.week === 0 && p.month === 0))

  for (const t of [0, 60, 120]) assert.equal(await visits.noteHeartbeat({}, claimsOf(member), noon('2026-03-10') + t * MIN), true)
  assert.equal(await visits.noteHeartbeat({}, claimsOf(member), noon('2026-03-12')), true)
  const on = async (day) => {
    const r = await visits.visitReport(noon(day))
    return { ...r, me: r.people.find((p) => p.id === member.id) }
  }

  const early = await on('2026-03-12')
  assert.equal(early.since, '2026-03-10')
  assert.deepEqual(early.days, ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12'])
  assert.deepEqual(early.me.counts, [0, 0, 0, 0, 3, 0, 1])
  assert.deepEqual([early.weekDays, early.monthDays, early.me.week, early.me.month], [3, 3, 4 / 3, 4 / 3])
  // Our people only, by name, those with no checks at zero.
  const names = early.people.map((p) => p.name)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)))
  assert.ok(names.includes('Paula PM') && !names.includes('Casey Coach') && !names.includes('Val Visitor'))
  assert.deepEqual(early.people.find((p) => p.id === pm.id).counts, [0, 0, 0, 0, 0, 0, 0])
  // For the CSV download: every day kept, not only the 7 on screen.
  const thirty = (counts) => Array.from({ length: 30 }, (_, i) => counts[i] ?? 0)
  assert.deepEqual([early.allDays.length, early.allDays[0], early.allDays.at(-1)], [30, '2026-02-11', '2026-03-12'], 'the last 30 days, ending today')
  assert.deepEqual(early.allDays.slice(-7), early.days)
  assert.deepEqual(early.me.allCounts, thirty({ 27: 3, 29: 1 }), 'the checks made above, 0 elsewhere')
  assert.deepEqual(early.people.find((p) => p.id === pm.id).allCounts, thirty({}))
  assert.deepEqual(none.allDays, (await on('2026-03-10')).allDays)
  assert.ok(none.people.every((p) => p.allCounts.every((n) => n === 0) && p.allDuring.every((n) => n === null)), 'nothing counted yet')

  const later = await on('2026-03-20')
  assert.deepEqual([later.weekDays, later.monthDays, later.me.week, later.me.month], [7, 11, 0, 4 / 11])
  const full = await on('2026-04-08')
  assert.deepEqual([full.monthDays, full.me.month], [30, 4 / 30], 'the 30th day still reaches the first')
  assert.deepEqual([full.allDays[0], full.me.allCounts[0], full.me.allCounts[2]], ['2026-03-10', 3, 1], 'days 8 to 30 are there, per day')
  assert.equal((await on('2026-04-09')).me.month, 1 / 30)

  assert.equal(await visits.purgeVisits(noon('2026-04-09')), 0, '30 days old stays')
  assert.equal(await visits.purgeVisits(noon('2026-04-10')), 1, 'older goes')
  assert.deepEqual(await countsOf(member), { '2026-03-12': 1 })
  assert.equal((await on('2026-04-10')).since, '2026-03-10', 'when counting began is not forgotten with it')
})

test('app checks: only an Admin on our own team gets the report', async () => {
  const ok = await report(lead)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.days.length, 7)
  assert.ok(ok.body.people.some((p) => p.id === member.id))
  assert.equal(ok.body.allDays.length, 30)
  assert.deepEqual(ok.body.allDays.slice(-7), ok.body.days, 'ending today')
  assert.ok(ok.body.people.every((p) => p.allCounts.length === 30 && p.allDuring.length === 30))
  for (const [why, who] of [['a member', member], ['a Project Manager', pm], ['a Programming Lead', other], ['a team login', coach], ['a visiting team', visitor]]) {
    const r = await report(who)
    assert.equal(r.status, 403, why)
    assert.equal(r.body.people, undefined, why)
    assert.equal(r.body.allDays, undefined, why)
  }
  assert.equal((await h.api('POST', '/functions/v1/app-visits', { body: {} })).status, 401, 'signed out')

  // Holding the Admin role is not enough for a guest, a team login or a visiting team.
  const { rows } = await db.pool.query(`select id, data from rows where tbl = 'profiles' and id = any($1)`, [[member.id, coach.id, visitor.id]])
  await setProfile(member, { function_tags: ['Co-Founder'], authority_tier: 'guest' })
  await setProfile(coach, { function_tags: ['Co-Founder', 'Team'], team_number: null })
  await setProfile(visitor, { function_tags: ['Co-Founder'] })
  for (const [why, who] of [['guest', member], ['team login', coach], ['visiting team', visitor]]) assert.equal((await report(who)).status, 403, why)
  for (const r of rows) await db.pool.query(`update rows set data = $2 where tbl = 'profiles' and id = $1`, [r.id, r.data])
})

test('app checks: nobody reaches app_visits directly, even an Admin', async () => {
  const before = (await db.pool.query(`select id, data from rows where tbl = 'app_visits' order by id`)).rows
  assert.ok(before.length)
  const row = { id: `${member.id}:2026-03-12`, user_id: member.id, day: '2026-03-12', count: 99 }
  for (const who of [lead, pm, member, coach, visitor]) {
    assert.equal((await h.rest(who.token, 'GET', '/app_visits?select=*')).status, 403)
    assert.equal((await h.rest(who.token, 'HEAD', '/app_visits?select=*')).status, 403)
    assert.equal((await h.rest(who.token, 'POST', '/app_visits', { body: row, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403)
    assert.equal((await h.rest(who.token, 'PATCH', `/app_visits?user_id=eq.${member.id}`, { body: { count: 99 } })).status, 403)
    assert.equal((await h.rest(who.token, 'DELETE', `/app_visits?user_id=eq.${member.id}`)).status, 403)
  }
  assert.deepEqual((await db.pool.query(`select id, data from rows where tbl = 'app_visits' order by id`)).rows, before)
})

test('app checks: a counting failure still lets the heartbeat save; a deleted account takes its counts along', async () => {
  const late = await h.signup('late@example.org')
  const leaving = await h.signup('leaving@example.org')
  for (const [who, name] of [[late, 'Lou Late'], [leaving, 'Lee Leaving']]) assert.equal((await selfInsert(who, name)).status, 201)

  // No count can be written.
  await db.pool.query(`alter table rows add constraint no_app_visits check (tbl <> 'app_visits') not valid`)
  try {
    const r = await beat(late)
    assert.equal(r.status, 200)
    assert.ok(r.body[0].last_seen_at)
  } finally {
    await db.pool.query('alter table rows drop constraint no_app_visits')
  }
  assert.ok((await get(late, late.id)).last_seen_at, 'saved')
  assert.deepEqual(await countsOf(late), {})

  assert.equal((await beat(leaving)).status, 200)
  assert.equal(total(await countsOf(leaving)), 1)
  assert.equal((await h.api('POST', '/functions/v1/admin-delete-user', { auth: lead.token, body: { userId: leaving.id } })).status, 200)
  assert.deepEqual(await countsOf(leaving), {})
})

// ---- app checks, during and outside robotics (roboticsTime.js) ----

test('robotics time: which events count, and when', async () => {
  // Not imported at the top: it opens db.js, which needs the test database's address.
  const { duringRobotics } = await import('./roboticsTime.js')
  const meeting = { id: 'm', category: 'meeting', date_key: '2026-01-15', start_time: '18:00', end_time: '20:00' }
  // Central time is 6 hours behind UTC in winter, 5 in summer.
  const at = (time, change = {}, day = '2026-01-15', offset = '-06:00') => duringRobotics([{ ...meeting, ...change }], Date.parse(`${day}T${time}:00${offset}`))

  assert.deepEqual(['17:59', '18:00', '19:59', '20:00'].map((t) => at(t)), [false, true, true, false], 'before, during, after')
  assert.equal(at('19:00', {}, '2026-01-16'), false, 'another day')
  assert.equal(duringRobotics([], Date.parse('2026-01-15T19:00:00-06:00')), false, 'an empty calendar')

  const summer = { date_key: '2026-07-15' }
  assert.deepEqual(['17:59', '18:00', '19:59', '20:00'].map((t) => at(t, summer, '2026-07-15', '-05:00')), [false, true, true, false], 'summer time')

  // Types.
  assert.equal(at('19:00', { category: 'competition' }), true)
  for (const category of ['workshop', 'outreach', 'due', 'finance', 'other']) assert.equal(at('19:00', { category }), false, category)
  assert.equal(at('19:00', { category: undefined }), true, 'no type is a Meeting')
  assert.equal(at('19:00', { category: undefined, event_type: 'workshop' }), false, "an older event's type")

  // Teams.
  assert.equal(at('19:00', { team_number: '1234' }), false, "another team's")
  assert.equal(at('19:00', { team_number: null }), true)

  // Missing and odd times.
  const allDay = { start_time: '', end_time: '' }
  assert.deepEqual(['00:00', '12:00', '23:59'].map((t) => at(t, allDay)), [true, true, true])
  assert.equal(at('00:00', allDay, '2026-01-16'), false)
  assert.deepEqual(['21:59', '22:00'].map((t) => at(t, { end_time: '' })), [true, false], 'no end: 4 hours')
  assert.equal(at('23:59', { start_time: '22:00', end_time: '' }), true)
  assert.equal(at('00:30', { start_time: '22:00', end_time: '' }, '2026-01-16'), false, 'stopping at midnight')
  for (const end_time of ['18:00', '01:00']) {
    assert.deepEqual(['17:59', '23:59'].map((t) => at(t, { end_time })), [false, true], `an end at ${end_time}: until midnight`)
    assert.equal(at('00:30', { end_time }, '2026-01-16'), false)
  }

  // Repeating, across the change to summer time on 2026-03-08.
  const weekly = { recurrence: 'weekly', recurrence_until: '2026-03-19', exception_dates: ['2026-01-29'] }
  assert.equal(at('19:00', weekly, '2026-01-22'), true)
  assert.equal(at('19:00', weekly, '2026-01-23'), false, 'not its weekday')
  assert.equal(at('19:00', weekly, '2026-01-08'), false, 'before it starts')
  assert.equal(at('19:00', weekly, '2026-01-29'), false, 'a removed date')
  assert.equal(at('18:00', weekly, '2026-03-12', '-05:00'), true)
  assert.equal(at('20:00', weekly, '2026-03-12', '-05:00'), false)
  assert.equal(at('19:00', weekly, '2026-03-19', '-05:00'), true, 'its last date')
  assert.equal(at('19:00', weekly, '2026-03-26', '-05:00'), false, 'after it ended')
})

test('app checks: split into during and outside robotics, from the day after the last unsplit one', async () => {
  await clearCounts()
  await db.pool.query(`delete from server_meta where key = 'app_visits_since'`)
  // Later than every check above, so this process remembers nobody as just seen.
  const at = (day, time) => Date.parse(`${day}T${time}:00-05:00`)
  const check = async (who, day, time) => assert.equal(await visits.noteHeartbeat({}, claimsOf(who), at(day, time)), true, `${day} ${time}`)
  const rowOf = async (who, day) => (await db.pool.query(`select data from rows where tbl = 'app_visits' and id = $1`, [`${who.id}:${day}`])).rows[0]?.data
  const on = async (day) => {
    const r = await visits.visitReport(at(day, '23:00'))
    const person = (who) => r.people.find((p) => p.id === who.id)
    return { ...r, me: person(member), pm: person(pm) }
  }
  const split = (r) => [r.splitSince, r.splitWeekDays, r.splitMonthDays]
  const parts = (p) => [p.weekDuring, p.weekOutside, p.monthDuring, p.monthOutside]
  // For the CSV download, one entry per day of allDays: the last n, and whether
  // every day before those is null.
  const lastDuring = (p, n) => [p.allDuring.slice(0, -n).every((d) => d === null), ...p.allDuring.slice(-n)]

  const nothing = await on('2026-05-04')
  assert.deepEqual(split(nothing), [null, 0, 0], 'nothing counted yet')
  assert.deepEqual(lastDuring(nothing.me, 1), [true, null])

  for (const day of ['2026-05-04', '2026-05-05', '2026-05-06']) {
    await db.putRow(db.pool, 'calendar_events', { id: `split-${day}`, name: 'Build night', category: 'meeting', date_key: day, start_time: '18:00', end_time: '20:00' })
  }

  // The day of the update: a row from before it, which a new check leaves unsplit.
  await db.putRow(db.pool, 'app_visits', { id: `${member.id}:2026-05-04`, user_id: member.id, day: '2026-05-04', count: 2 })
  await check(member, '2026-05-04', '19:00')
  assert.deepEqual(await rowOf(member, '2026-05-04'), { id: `${member.id}:2026-05-04`, user_id: member.id, day: '2026-05-04', count: 3 })
  await check(pm, '2026-05-04', '19:00')
  assert.equal((await rowOf(pm, '2026-05-04')).robotics, 1)
  const first = await on('2026-05-04')
  assert.deepEqual(split(first), ['2026-05-05', 0, 0], 'it starts tomorrow')
  assert.deepEqual(parts(first.me), [0, 0, 0, 0])
  assert.deepEqual(parts(first.pm), [0, 0, 0, 0], "one person's unsplit row is enough")
  assert.deepEqual([lastDuring(first.me, 1), lastDuring(first.pm, 1)], [[true, null], [true, null]], 'no day is split yet')

  for (const time of ['12:00', '18:30', '22:00']) await check(member, '2026-05-05', time)
  await check(member, '2026-05-06', '19:00')
  assert.deepEqual(await rowOf(member, '2026-05-05'), { id: `${member.id}:2026-05-05`, user_id: member.id, day: '2026-05-05', count: 3, robotics: 1 }, 'no clock times')

  const partial = await on('2026-05-06')
  assert.deepEqual(split(partial), ['2026-05-05', 2, 2])
  assert.deepEqual(parts(partial.me), [1, 1, 1, 1])
  assert.deepEqual([partial.weekDays, partial.monthDays, partial.me.week], [3, 3, 7 / 3], 'the totals still have the first day')
  assert.deepEqual(parts(partial.pm), [0, 0, 0, 0], 'a check before the split is in neither part')
  // Per day: null before splitSince, a number from it on, 0 with no row.
  assert.deepEqual(partial.allDays.slice(-3), ['2026-05-04', '2026-05-05', '2026-05-06'])
  assert.deepEqual([partial.me.allCounts.slice(-3), lastDuring(partial.me, 3)], [[3, 3, 1], [true, null, 1, 1]])
  assert.deepEqual([partial.pm.allCounts.slice(-3), lastDuring(partial.pm, 3)], [[1, 0, 0], [true, null, 0, 0]])

  // Once the week is past the unsplit day, its parts add up; the month's later.
  const week = await on('2026-05-11')
  assert.deepEqual(split(week), ['2026-05-05', 7, 7])
  assert.deepEqual([week.me.weekDuring, week.me.weekOutside, week.me.week], [2 / 7, 2 / 7, 4 / 7])
  const month = await on('2026-06-03')
  assert.deepEqual(split(month), ['2026-05-05', 7, 30])
  assert.deepEqual([month.me.monthDuring, month.me.monthOutside, month.me.month], [2 / 30, 2 / 30, 4 / 30])

  // No unsplit rows: from when counting began.
  await clearCounts()
  await check(member, '2026-06-10', '12:00')
  const fresh = await on('2026-06-11')
  assert.deepEqual([fresh.since, ...split(fresh)], ['2026-06-10', '2026-06-10', 2, 2])
  assert.deepEqual([...parts(fresh.me), fresh.me.week], [0, 0.5, 0, 0.5, 0.5])
  assert.deepEqual([fresh.me.allCounts.slice(-2), lastDuring(fresh.me, 2)], [[1, 0], [true, 0, 0]])
})

test('app checks: when the calendar cannot be read, that check is not counted and the heartbeat still saves', async () => {
  const late = await h.signup('nocalendar@example.org')
  assert.equal((await selfInsert(late, 'Nia Nocalendar')).status, 201)
  // A date the calendar's rules can't take makes reading it fail.
  await db.putRow(db.pool, 'calendar_events', { id: 'split-broken', name: 'Broken', category: 'meeting', date_key: 20260504 })
  try {
    assert.equal((await beat(late)).status, 200)
  } finally {
    await db.deleteRow(db.pool, 'calendar_events', 'split-broken')
  }
  assert.ok((await get(late, late.id)).last_seen_at, 'saved')
  assert.deepEqual(await countsOf(late), {})
})

// ---- the app check leaderboard (appVisits.js leaderboard) ----

const board = (who) => h.api('POST', '/functions/v1/app-check-leaderboard', { auth: who.token, body: {} })
const saveDoc = async (id, data) => assert.equal((await h.rest(lead.token, 'POST', '/scouting_schedule', {
  body: { id, data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
})).status, 201, JSON.stringify(data))
const putCount = (id, day, count) => db.putRow(db.pool, 'app_visits', { id: `${id}:${day}`, user_id: id, day, count })

test('app check leaderboard: for our own members, while both switches are on', async () => {
  await clearCounts()
  await putCount(member.id, visits.dayOf(Date.now()), 2)

  for (const [appVisits, checkLeaderboard] of [[true, null], [true, false], [false, true], [false, false]]) {
    await saveDoc('feature_switches', { appVisits, checkLeaderboard })
    for (const who of [member, lead]) {
      const r = await board(who)
      assert.equal(r.status, 403, `${appVisits} ${checkLeaderboard}`)
      assert.match(r.body.error, /switched off/)
      assert.equal(r.body.people, undefined)
    }
  }

  await saveDoc('feature_switches', { appVisits: true, checkLeaderboard: true })
  for (const who of [member, pm, other, lead]) {
    const r = await board(who)
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { size: 10, people: [{ id: member.id, name: 'Mo Member', checks: 2, place: 1 }] }, 'and nothing else')
  }
  assert.equal((await report(member)).status, 403, 'the full report is still for Admins')

  assert.equal((await h.api('POST', '/functions/v1/app-check-leaderboard', { body: {} })).status, 401, 'signed out')
  const refused = async (why, who) => {
    const r = await board(who)
    assert.equal(r.status, 403, why)
    assert.equal(r.body.people, undefined, why)
  }
  await refused('a visiting team', visitor)
  await refused("a visiting team's login", coach)
  await refused('no profile yet', await h.signup('noprofile@example.org'))
  const { rows } = await db.pool.query(`select id, data from rows where tbl = 'profiles' and id = any($1)`, [[member.id, coach.id]])
  await setProfile(member, { authority_tier: 'guest' })
  await refused('a guest', member)
  await setProfile(member, { authority_tier: 'teammate', function_tags: ['Guest'] })
  await refused('a guest by tag', member)
  await setProfile(coach, { function_tags: ['Team'], team_number: null })
  await refused('a team login of ours', coach)
  for (const r of rows) await db.pool.query(`update rows set data = $2 where tbl = 'profiles' and id = $1`, [r.id, r.data])
})

test('app check leaderboard: the last 7 days, most first, ties sharing a place, cut to the chosen size', async () => {
  await clearCounts()
  const now = Date.parse('2026-07-10T17:00:00Z')
  assert.deepEqual(await visits.leaderboard(now), { size: 10, people: [] }, 'nobody yet')

  await putCount(lead.id, '2026-07-08', 7)
  await putCount(pm.id, '2026-07-09', 5)
  await putCount(member.id, '2026-07-03', 50) // the day before the 7
  await putCount(member.id, '2026-07-04', 3)
  await putCount(member.id, '2026-07-10', 2)
  await putCount(other.id, '2026-07-10', 1)
  await putCount(visitor.id, '2026-07-10', 99)
  await putCount(coach.id, '2026-07-10', 99)
  const top = [
    { id: lead.id, name: 'Pat Lead', checks: 7, place: 1 },
    { id: member.id, name: 'Mo Member', checks: 5, place: 2 },
    { id: pm.id, name: 'Paula PM', checks: 5, place: 2 },
    { id: other.id, name: 'Olive Other', checks: 1, place: 4 },
  ]
  assert.deepEqual(await visits.leaderboard(now), { size: 10, people: top }, 'our people with checks only')
  // The report's per-day counts for the CSV download stay with the Admins.
  for (const p of (await visits.leaderboard(now)).people) assert.deepEqual(Object.keys(p).sort(), ['checks', 'id', 'name', 'place'])

  // More people than any size, all level with Olive.
  const extras = Array.from({ length: 30 }, (_, i) => `board-${String(i).padStart(2, '0')}`)
  const admins = [
    ['board-admin-1', 'Administrator'],
    ['board-admin-2', ' administrator '],
  ]
  try {
    // The "Administrator" login, in any case and spacing, is left off even
    // with the most checks, and out of the Admins' report too.
    for (const [id, display_name] of admins) {
      await db.putRow(db.pool, 'profiles', { id, display_name, function_tags: [], authority_tier: 'teammate' })
      await putCount(id, '2026-07-10', 40)
    }
    assert.deepEqual(await visits.leaderboard(now), { size: 10, people: top }, 'no Administrator')
    const reported = (await visits.visitReport(now)).people.map((p) => p.id)
    for (const [id, name] of admins) assert.ok(!reported.includes(id), `"${name}" not in the report`)
    for (const { id, name } of top) assert.ok(reported.includes(id), `${name} still in the report`)

    for (const id of extras) {
      await db.putRow(db.pool, 'profiles', { id, display_name: `Zed ${id}`, function_tags: [], authority_tier: 'teammate' })
      await putCount(id, '2026-07-10', 1)
    }
    const usual = await visits.leaderboard(now)
    assert.deepEqual([usual.size, usual.people.length], [10, 10])
    assert.deepEqual(usual.people.slice(0, 4), top)
    assert.deepEqual(usual.people.slice(4).map((p) => [p.id, p.place]), extras.slice(0, 6).map((id) => [id, 4]), 'cut in the middle of a tie')

    for (const size of [3, 5, 10, 15, 20, 25]) {
      await saveDoc('home_screen', { checkLeaderboardSize: size })
      const r = await visits.leaderboard(now)
      assert.deepEqual([r.size, r.people.length], [size, size])
    }
    for (const bad of [4, 0, -3, 1000, '5', true, null]) {
      await saveDoc('home_screen', { checkLeaderboardSize: bad })
      const r = await visits.leaderboard(now)
      assert.deepEqual([r.size, r.people.length], [10, 10], `saved as ${JSON.stringify(bad)}`)
    }
  } finally {
    for (const id of extras) await db.deleteRow(db.pool, 'profiles', id)
    for (const [id] of admins) await db.deleteRow(db.pool, 'profiles', id)
  }
})

// ---- Analytics' sessions (appSessions.js) ----
// Like the app checks: over HTTP where the clock doesn't matter, otherwise
// appSessions.js in this process, told what time it is.

let sessions
const DAY = 24 * 60 * MIN
const iso = (ms) => new Date(ms).toISOString()
const act = (who, now, screen = 'home', device = 'computer') => sessions.noteActivity(claimsOf(who), { screen, device }, now)
const activity = (who, body) => h.api('POST', '/functions/v1/app-activity', { auth: who.token, body })
const sessionReportOf = (who) => h.api('POST', '/functions/v1/app-sessions', { auth: who.token, body: {} })
// One person's sessions as stored, oldest first.
const sessionsOf = async (who) => (await db.pool.query(
  `select data from rows where tbl = 'app_sessions' and data->>'user_id' = $1 order by data->>'started_at', id`, [who.id])).rows.map((r) => r.data)
const allSessions = async () => (await db.pool.query(`select id, data from rows where tbl = 'app_sessions' order by id`)).rows
const clearSessions = () => db.pool.query(`delete from rows where tbl = 'app_sessions'`)

test('analytics: nobody reaches app_sessions directly, even an Admin', async () => {
  sessions = await import('./appSessions.js')
  await clearSessions()
  assert.equal(await act(member, Date.parse('2026-08-03T17:00:00Z')), true)
  const before = await allSessions()
  assert.equal(before.length, 1)
  const row = { ...before[0].data, screens: { home: 9999 } }
  for (const who of [lead, pm, member, coach, visitor]) {
    assert.equal((await h.rest(who.token, 'GET', '/app_sessions?select=*')).status, 403)
    assert.equal((await h.rest(who.token, 'HEAD', '/app_sessions?select=*')).status, 403)
    assert.equal((await h.rest(who.token, 'POST', '/app_sessions', { body: row, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403)
    assert.equal((await h.rest(who.token, 'PATCH', `/app_sessions?user_id=eq.${member.id}`, { body: { screens: {} } })).status, 403)
    assert.equal((await h.rest(who.token, 'DELETE', `/app_sessions?user_id=eq.${member.id}`)).status, 403)
  }
  assert.deepEqual(await allSessions(), before)
})

test('analytics: nothing is recorded while the switch is saved as off; never saved, it records', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-04T17:00:00Z')
  await saveDoc('feature_switches', { appVisits: false })
  try {
    assert.equal(await act(member, t), false)
    assert.equal((await activity(member, { screen: 'home', device: 'phone' })).status, 204, 'the same answer either way')
    assert.deepEqual(await allSessions(), [])

    await db.pool.query(`delete from rows where tbl = 'scouting_schedule' and id = 'feature_switches'`)
    assert.equal(await act(member, t), true)
    assert.equal((await activity(member, { screen: 'home', device: 'phone' })).status, 204)
    assert.deepEqual((await sessionsOf(member)).map((s) => s.device).sort(), ['computer', 'phone'])
  } finally {
    await saveDoc('feature_switches', { appVisits: true, checkLeaderboard: true })
  }
})

test('analytics: never a team login, a visiting team or a guest; bad screens and devices are refused', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-05T17:00:00Z')
  assert.equal(await act(coach, t), false, "a visiting team's login")
  assert.equal(await act(visitor, t), false, 'a visiting team')
  const { rows } = await db.pool.query(`select id, data from rows where tbl = 'profiles' and id = any($1)`, [[member.id, coach.id]])
  try {
    await setProfile(coach, { function_tags: ['Team'], team_number: null })
    assert.equal(await act(coach, t), false, 'a team login of ours')
    await setProfile(member, { authority_tier: 'guest' })
    assert.equal(await act(member, t), false, 'a guest')
    await setProfile(member, { authority_tier: 'teammate', function_tags: ['Guest'] })
    assert.equal(await act(member, t), false, 'a guest by tag')
  } finally {
    for (const r of rows) await db.pool.query(`update rows set data = $2 where tbl = 'profiles' and id = $1`, [r.id, r.data])
  }

  for (const [screen, device] of [['nope', 'phone'], ['home', 'toaster'], [undefined, 'phone'], ['home', undefined],
    [{}, 'phone'], ['__proto__', 'phone'], ['home', 'constructor'], ['Home', 'phone'], ['home', 'Phone']]) {
    assert.equal(await sessions.noteActivity(claimsOf(member), { screen, device }, t), false, `${JSON.stringify(screen)} ${JSON.stringify(device)}`)
  }
  assert.equal(await sessions.noteActivity(claimsOf(member), undefined, t), false, 'nothing sent')
  // Over HTTP: refused quietly, with the usual answer.
  assert.equal((await activity(member, { screen: 'nope', device: 'phone' })).status, 204)
  assert.equal((await activity(member, null)).status, 204)
  assert.equal((await h.api('POST', '/functions/v1/app-activity', { body: { screen: 'home', device: 'phone' } })).status, 401, 'signed out')
  assert.deepEqual(await allSessions(), [])
})

test('analytics: screen time adds up, at most 90 seconds a beat; 30 minutes away starts a new session', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-06T17:00:00Z')
  const S = 1000
  assert.equal(await act(member, t, 'home'), true)
  assert.equal(await act(member, t + 30 * S, 'home'), true)
  assert.equal(await act(member, t + 60 * S, 'boards'), true)
  // Away a while, but less than 30 minutes: only 90 seconds count.
  assert.equal(await act(member, t + 20 * MIN, 'boards'), true)
  const [first] = await sessionsOf(member)
  assert.deepEqual(first.screens, { home: 30, boards: 120 })
  assert.deepEqual([first.device, first.started_at, first.last_at], ['computer', iso(t), iso(t + 20 * MIN)])

  // 29 minutes after the last activity: the same session.
  await act(member, t + 49 * MIN, 'settings')
  assert.equal((await sessionsOf(member)).length, 1)
  // 30 minutes after it: a new one.
  await act(member, t + 79 * MIN, 'analytics')
  const both = await sessionsOf(member)
  assert.equal(both.length, 2)
  assert.deepEqual(both[0].screens, { home: 30, boards: 120, settings: 90 })
  assert.equal(both[0].last_at, iso(t + 49 * MIN))
  assert.deepEqual(both[1], { id: both[1].id, user_id: member.id, device: 'computer', started_at: iso(t + 79 * MIN), last_at: iso(t + 79 * MIN), screens: { analytics: 0 }, on_seconds: 0 })
})

test('analytics: the clock stops when the app is hidden, and hidden time counts nowhere', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-06T17:00:00Z')
  const S = 1000
  const beat = (now, screen, leaving) => sessions.noteActivity(claimsOf(member), { screen, device: 'computer', leaving }, now)

  assert.equal(await beat(t, 'home', true), false, 'leaving with no session open')
  assert.deepEqual(await allSessions(), [])

  await beat(t, 'home')
  assert.equal(await beat(t + 20 * S, 'home', true), true)
  let [s] = await sessionsOf(member)
  assert.deepEqual([s.screens, s.on_seconds, s.away, s.last_at], [{ home: 20 }, 20, true, iso(t + 20 * S)])

  // Back 25 minutes later: the same session, and none of the gap counts.
  await beat(t + 25 * MIN, 'home')
  ;[s] = await sessionsOf(member)
  assert.deepEqual([s.screens, s.on_seconds, s.last_at], [{ home: 20 }, 20, iso(t + 25 * MIN)])
  assert.ok(!('away' in s), 'no longer away')
  await beat(t + 25 * MIN + 30 * S, 'boards')

  // Only true is leaving; anything else is a normal beat.
  let now = t + 25 * MIN + 30 * S
  for (const leaving of [false, null, 'true', 1, {}]) {
    now += 10 * S
    assert.equal(await beat(now, 'boards', leaving), true)
    ;[s] = await sessionsOf(member)
    assert.ok(!('away' in s), JSON.stringify(leaving))
  }
  assert.deepEqual([s.screens, s.on_seconds], [{ home: 20, boards: 80 }, 100])

  // The report's length is the time on screen, not start to end; a row from
  // before on_seconds was kept works too.
  await db.putRow(db.pool, 'app_sessions', { id: 'older-session', user_id: member.id, device: 'phone', started_at: iso(t - DAY), last_at: iso(t - DAY + 20 * MIN), screens: { home: 40, boards: 5 } })
  const me = (await sessions.sessionReport(now)).people.find((p) => p.id === member.id)
  assert.deepEqual(me.sessions.map((x) => x.seconds), [100, 45])

  // Leaving over 30 minutes after the last activity starts nothing.
  const before = await allSessions()
  assert.equal(await beat(now + 30 * MIN, 'home', true), false)
  assert.deepEqual(await allSessions(), before)
})

test('analytics: two devices at once are two sessions', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-07T17:00:00Z')
  await act(member, t, 'home', 'phone')
  await act(member, t + 5 * 1000, 'calendar', 'computer')
  await act(member, t + 30 * 1000, 'home', 'phone')
  await act(member, t + 35 * 1000, 'calendar', 'computer')
  assert.deepEqual((await sessionsOf(member)).map((s) => [s.device, s.screens]), [['phone', { home: 30 }], ['computer', { calendar: 30 }]])
})

test('analytics: the sessions report, by name, newest first, for our Admins only', async () => {
  await clearSessions()
  const t = Date.parse('2026-08-08T17:00:00Z')
  await act(member, t, 'home', 'phone')
  await act(member, t + 60 * 1000, 'boards', 'phone')
  await act(member, t + 2 * 60 * MIN, 'messages', 'computer')
  await act(pm, t, 'office', 'tablet')
  // Kept for someone not in the report: still left out.
  await db.putRow(db.pool, 'app_sessions', { id: 'visitor-session', user_id: visitor.id, device: 'phone', started_at: iso(t), last_at: iso(t), screens: { home: 0 } })

  const r = await sessions.sessionReport(t + 3 * 60 * MIN)
  const names = r.people.map((p) => p.name)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)))
  assert.ok(names.includes('Mo Member') && names.includes('Paula PM') && !names.includes('Val Visitor') && !names.includes('Casey Coach'))
  const me = r.people.find((p) => p.id === member.id)
  assert.deepEqual(me.sessions.map((s) => [s.device, s.started_at, s.seconds, s.screens]), [
    ['computer', iso(t + 2 * 60 * MIN), 0, [{ screen: 'messages', seconds: 0 }]],
    ['phone', iso(t), 60, [{ screen: 'boards', seconds: 60 }, { screen: 'home', seconds: 0 }]],
  ], 'newest first, screens longest first')
  assert.deepEqual(r.people.find((p) => p.id === lead.id).sessions, [], 'no sessions, still listed')
  assert.ok((await sessions.sessionReport(t + 31 * DAY)).people.every((p) => p.sessions.length === 0), 'the last 30 days only')

  await act(member, Date.now(), 'analytics', 'computer')
  const ok = await sessionReportOf(lead)
  assert.equal(ok.status, 200)
  assert.ok(ok.body.people.find((p) => p.id === member.id).sessions.some((s) => s.screens.some((x) => x.screen === 'analytics')))
  for (const [why, who] of [['a member', member], ['a Project Manager', pm], ['a Programming Lead', other], ['a team login', coach], ['a visiting team', visitor]]) {
    const no = await sessionReportOf(who)
    assert.equal(no.status, 403, why)
    assert.equal(no.body.people, undefined, why)
  }
  assert.equal((await h.api('POST', '/functions/v1/app-sessions', { body: {} })).status, 401, 'signed out')

  await saveDoc('feature_switches', { appVisits: false })
  try {
    const off = await sessionReportOf(lead)
    assert.equal(off.status, 403)
    assert.match(off.body.error, /switched off/)
  } finally {
    await saveDoc('feature_switches', { appVisits: true })
  }
})

test('analytics: sessions over 30 days old are purged; a deleted account takes its sessions along', async () => {
  await clearSessions()
  const t = Date.parse('2026-09-01T17:00:00Z')
  await act(member, t)
  await act(pm, t + DAY)
  assert.equal(await sessions.purgeSessions(t + 30 * DAY), 0, '30 days old stays')
  assert.equal(await sessions.purgeSessions(t + 30 * DAY + 1), 1, 'older goes')
  assert.deepEqual(await sessionsOf(member), [])
  assert.equal((await sessionsOf(pm)).length, 1)

  const leaving = await h.signup('leaving-sessions@example.org')
  assert.equal((await selfInsert(leaving, 'Lee Leaving Again')).status, 201)
  assert.equal(await act(leaving, t), true)
  assert.equal((await activity(leaving, { screen: 'profile', device: 'phone' })).status, 204)
  assert.equal((await sessionsOf(leaving)).length, 2)
  assert.equal((await h.api('POST', '/functions/v1/admin-delete-user', { auth: lead.token, body: { userId: leaving.id } })).status, 200)
  assert.deepEqual(await sessionsOf(leaving), [])
  assert.equal((await sessionsOf(pm)).length, 1, "nobody else's")
})
