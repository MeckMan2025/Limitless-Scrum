// Edge cases for the per-table permission rules (profiles-rule.js,
// invites-rule.js + readRules.js, attendanceRules.js, functions.js, sign-up,
// pollRules.js, taskTrash.js, taskSignoff.js),
// against a real server and a throwaway PostgreSQL. Each test asserts the
// rule as it should hold; a failing test is a rule that didn't.
//
//   node --test server/edge.test.mjs

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { start } from './test-harness.mjs'

let h
const P = {} // people
const MERGE = 'return=representation,resolution=merge-duplicates'

const get = async (id) => (await h.rest(P.lead.token, 'GET', `/profiles?id=eq.${id}`)).body[0]
const patch = (who, query, body) => h.rest(who.token, 'PATCH', `/profiles?${query}`, { body })
const post = (who, path, body, prefer = 'return=representation') => h.rest(who.token, 'POST', path, { body, headers: { Prefer: prefer } })
const fn = (who, name, body) => h.api('POST', `/functions/v1/${name}`, { auth: who.token, body })
const raw = async (who, method, path, { body, headers = {} } = {}) => {
  const res = await fetch(`${h.base}/api/rest/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${who.token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body,
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text }
}
const allInvites = async () => (await h.rest(P.lead.token, 'GET', '/approved_emails')).body

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, short_bio: `bio-of-${key}` } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = { ...who, name }
  return P[key]
}

before(async () => {
  h = await start('scrum-edge-test-')
  await person('lead', 'lead@example.org', 'Co-Founder', 'Pat Lead')
  await person('pm', 'pm@example.org', 'Project Manager', 'Paula PM')
  await person('member', 'member@example.org', undefined, 'Mo Member')
  await person('member2', 'member2@example.org', 'Programming', 'Mia Member')
  await person('sneaky', 'sneaky@example.org', undefined, 'Sam Sneaky')
  await person('techVictim', 'tech@example.org', 'Technical Lead', 'Tess Tech')
  await person('mentorVictim', 'mentor@example.org', 'Mentor', 'Max Mentor')
  await person('signupVictim', 'victim2@example.org', 'Technical Lead', 'Vic Victim')
  await person('rec', 'rec@example.org', 'Business Lead', 'Rae Recorder')
  await person('demoted', 'demoted@example.org', 'Project Manager', 'Dee Demoted')
  await person('rtAdmin', 'rt@example.org', 'Project Manager', 'Rita Realtime')
  await person('coach', 'coach@example.org', undefined, 'Casey Coach')
  await person('selfCtl', 'selfctl@example.org', undefined, 'Sid Selfcontrol')
  // A visiting team's controller, set up the way User Management does it.
  assert.equal((await post(P.lead, '/team_accounts', { team_number: '1234', team_name: 'Visitors', user_id: P.coach.id, full_access: true })).status, 201)
  assert.equal((await patch(P.lead, `id=eq.${P.coach.id}`, { function_tags: ['Team'], team_number: '1234' })).status, 200)
})
after(async () => { await h?.stop() })

// ---- 1. profiles ---------------------------------------------------------------------

test('profiles: POST array (own row + own row with a changed tag) is refused, nothing written', async () => {
  for (const prefer of [MERGE, 'return=representation']) {
    const r = await post(P.member, '/profiles', [
      { id: P.member.id, short_bio: 'first' },
      { id: P.member.id, function_tags: ['Co-Founder'], role: 'lead', authority_tier: 'top' },
    ], prefer)
    assert.ok(r.status === 403 || r.status === 409, `${prefer}: ${r.status}`)
  }
  const r2 = await post(P.member, '/profiles', [{ id: P.member.id, short_bio: 'x' }, { id: P.lead.id, function_tags: [] }], MERGE)
  assert.equal(r2.status, 403, 'array that also touches someone else')
  const p = await get(P.member.id)
  assert.deepEqual(p.function_tags, [])
  assert.equal(p.role, 'member')
  assert.notEqual(p.short_bio, 'first')
})

test('profiles: a member upserting with on_conflict=<non-id column> cannot overwrite an admin\'s row', async () => {
  const me = await get(P.member.id)
  // My own powers, unchanged, but matched onto the Technical Lead's row by bio.
  const r = await post(P.member, '/profiles?on_conflict=short_bio', {
    id: P.member.id, short_bio: 'bio-of-techVictim',
    function_tags: me.function_tags, role: me.role, authority_tier: me.authority_tier,
  }, MERGE)
  const v = await get(P.techVictim.id)
  assert.deepEqual(v.function_tags, ['Technical Lead'], `victim's tags (status ${r.status})`)
  assert.equal(r.status, 400, 'refused: not a key the app upserts on')
})

test('profiles: a non-senior admin cannot strip a senior tag via on_conflict=<non-id column>', async () => {
  const r = await post(P.pm, '/profiles?on_conflict=short_bio', {
    id: randomUUID(), short_bio: 'bio-of-mentorVictim', function_tags: ['Programming'],
  }, MERGE)
  const v = await get(P.mentorVictim.id)
  assert.deepEqual(v.function_tags, ['Mentor'], `mentor's tags (status ${r.status})`)
  assert.equal(r.status, 400, 'refused: not a key the app upserts on')
})

test('profiles: Prefer that mentions ignore-duplicates but asks for merge cannot skip the check', async () => {
  const r = await post(P.sneaky, '/profiles', { id: P.sneaky.id, function_tags: ['Co-Founder'], role: 'lead', authority_tier: 'teammate' },
    'return=representation,resolution=merge-duplicates,x-ignore-duplicates')
  const p = await get(P.sneaky.id)
  assert.deepEqual(p.function_tags, [], `sneaky's tags (status ${r.status})`)
  assert.notEqual(p.role, 'lead')
})

test('profiles: PUT changes nothing', async () => {
  for (const [who, id] of [[P.member, P.member.id], [P.member, P.lead.id]]) {
    const r = await h.rest(who.token, 'PUT', `/profiles?id=eq.${id}`, { body: { id, function_tags: ['Co-Founder'], role: 'lead' } })
    assert.ok(r.status === 403 || r.status === 405, `PUT ${r.status}`)
  }
  assert.deepEqual((await get(P.member.id)).function_tags, [])
})

test('profiles: PATCH whose filter matches several rows, others included, is refused', async () => {
  for (const q of [
    `or=(id.eq.${P.member.id},id.eq.${P.lead.id})`,
    `id=in.(${P.member.id},${P.member2.id})`,
    'display_name=like.M*',
    'select=id',
  ]) {
    const r = await patch(P.member, q, { short_bio: 'mass edit' })
    // No row filter at all is refused before anything else (writeLimits.js).
    assert.equal(r.status, q === 'select=id' ? 400 : 403, q)
  }
  // A non-senior admin, matching themselves and a senior lead, moving a senior tag.
  const r = await patch(P.pm, `or=(id.eq.${P.pm.id},id.eq.${P.lead.id})`, { function_tags: ['Project Manager'] })
  assert.equal(r.status, 403)
  assert.deepEqual((await get(P.lead.id)).function_tags, ['Co-Founder'])
  assert.equal((await get(P.member2.id)).short_bio, 'bio-of-member2')
})

test('profiles: odd-cased / padded senior tags grant nothing and a member still cannot set them', async () => {
  for (const tag of ['co-founder', ' Co-Founder', 'CO-FOUNDER', 'Co-Founder ']) {
    assert.equal((await patch(P.member, `id=eq.${P.member.id}`, { function_tags: [tag] })).status, 403, `member self ${JSON.stringify(tag)}`)
  }
  // A non-senior admin may write these (they are not senior tags by exact match)...
  const r = await patch(P.pm, `id=eq.${P.member2.id}`, { function_tags: ['co-founder', ' Co-Founder'] })
  // ...but they must not make anyone an admin.
  const tryCreate = await fn(P.member2, 'admin-create-user', { email: 'x1@example.org', password: 'secret123', displayName: 'X1' })
  assert.equal(tryCreate.status, 403, `odd-cased tag granted admin (pm write was ${r.status})`)
  const invRead = await h.rest(P.member2.token, 'GET', '/approved_emails')
  assert.deepEqual(invRead.body, [])
  await patch(P.lead, `id=eq.${P.member2.id}`, { function_tags: ['Programming'] })
})

test('profiles: a "__proto__" key in the body changes no powers', async () => {
  const body = '{"__proto__":{"function_tags":["Co-Founder"],"role":"lead","authority_tier":"top"},"short_bio":"proto"}'
  const r1 = await raw(P.member, 'PATCH', `/profiles?id=eq.${P.member.id}`, { body, headers: { Prefer: 'return=representation' } })
  const r2 = await raw(P.member, 'POST', '/profiles', { body: `{"id":"${P.member.id}",${body.slice(1)}`, headers: { Prefer: MERGE } })
  const p = await get(P.member.id)
  assert.deepEqual(p.function_tags, [], `tags (PATCH ${r1.status}, upsert ${r2.status})`)
  assert.equal(p.role, 'member')
  assert.equal((await fn(P.member, 'admin-create-user', { email: 'x2@example.org', password: 'secret123', displayName: 'X2' })).status, 403)
})

// ---- 2. approved_emails ----------------------------------------------------------------

test('invites: a member reads nothing by select=, or=(), single object, or HEAD/GET count=exact', async () => {
  for (const q of ['?select=email,role', '?select=count', '?or=(role.eq.Co-Founder,email.like.*)', '?email=eq.lead@example.org']) {
    const r = await h.rest(P.member.token, 'GET', `/approved_emails${q}`)
    assert.equal(r.status, 200, q)
    assert.deepEqual(r.body, [], q)
  }
  const one = await raw(P.member, 'GET', '/approved_emails?email=eq.lead@example.org', { headers: { Accept: 'application/vnd.pgrst.object+json' } })
  assert.ok(!/lead@example\.org|Co-Founder/.test(one.text), `single-object read leaked: ${one.text.slice(0, 100)}`)
  for (const m of ['HEAD', 'GET']) {
    const r = await raw(P.member, m, '/approved_emails', { headers: { Prefer: 'count=exact' } })
    assert.equal(r.headers.get('content-range'), '*/0', `${m} count`)
  }
  const adminView = await raw(P.lead, 'HEAD', '/approved_emails', { headers: { Prefer: 'count=exact' } })
  assert.match(adminView.headers.get('content-range') || '', /\/\d+$/, 'sanity: admins do see a count')
  assert.notEqual(adminView.headers.get('content-range'), '*/0')
})

test('invites: a member upserting on_conflict=email in mixed case is refused', async () => {
  const before = await allInvites()
  for (const email of ['LEAD@Example.ORG', 'Member@EXAMPLE.org', 'brand-new@Example.org']) {
    const r = await h.rest(P.member.token, 'POST', '/approved_emails?on_conflict=email', { body: { email, role: 'Co-Founder' }, headers: { Prefer: MERGE } })
    assert.equal(r.status, 400, email)
  }
  assert.deepEqual(await allInvites(), before)
})

test('invites: a non-senior admin cannot add a senior role via the ignore-duplicates Prefer trick', async () => {
  h.cli('approve', 'pending@example.org', 'Programming')
  const r = await h.rest(P.pm.token, 'POST', '/approved_emails?on_conflict=email', {
    body: { email: 'pending@example.org', role: 'Co-Founder' },
    headers: { Prefer: 'return=representation,resolution=merge-duplicates,x-ignore-duplicates' },
  })
  const row = (await allInvites()).find((x) => x.email === 'pending@example.org')
  assert.equal(row.role, 'Programming', `invite role (status ${r.status})`)
})

test('invites: a non-senior admin upserting a mixed-case email makes no second invitation', async () => {
  h.cli('approve', 'senior-invite@example.org', 'Co-Founder')
  const r = await h.rest(P.pm.token, 'POST', '/approved_emails?on_conflict=email', {
    body: { email: 'Senior-Invite@example.org', role: 'Co-Founder' }, headers: { Prefer: MERGE },
  })
  const rows = (await allInvites()).filter((x) => String(x.email).toLowerCase() === 'senior-invite@example.org')
  assert.equal(rows.length, 1, `invitations for the address after pm upsert (status ${r.status}): ${JSON.stringify(rows.map((x) => [x.email, x.role]))}`)
})

// ---- 3. attendance ----------------------------------------------------------------------

const session = () => ({ id: randomUUID(), session_date: '2026-12-01', created_by: 'test', created_at: new Date().toISOString() })
const record = (sid) => ({ id: randomUUID(), session_id: sid, username: 'Mo Member', status: 'present', marked_by: 'test' })

test('attendance: a non-recorder is refused batch POST, PUT and upsert', async () => {
  const s = session()
  assert.equal((await post(P.rec, '/attendance_sessions', s)).status, 201, 'recorder sets up')
  const rec = record(s.id)
  assert.equal((await post(P.rec, '/attendance_records', rec)).status, 201)
  for (const who of [P.member, P.lead, P.coach]) {
    assert.equal((await post(who, '/attendance_records', [record(s.id), record(s.id)])).status, 403, 'batch POST')
    assert.equal((await post(who, '/attendance_sessions', [session(), session()])).status, 403, 'batch sessions')
    assert.equal((await h.rest(who.token, 'PUT', `/attendance_records?id=eq.${rec.id}`, { body: { ...rec, status: 'absent' } })).status, 403, 'PUT')
    assert.equal((await post(who, '/attendance_records', { ...rec, status: 'absent' }, MERGE)).status, 403, 'upsert')
    assert.equal((await post(who, '/attendance_records?on_conflict=session_id,username', { session_id: s.id, username: 'Mo Member', status: 'absent' }, MERGE)).status, 400, 'upsert on_conflict')
  }
  const now = (await h.rest(P.member.token, 'GET', `/attendance_records?session_id=eq.${s.id}`)).body
  assert.equal(now.length, 1)
  assert.equal(now[0].status, 'present')
})

test('attendance: a recorder demoted mid-session is refused at once', async () => {
  const s = session()
  assert.equal((await post(P.rec, '/attendance_sessions', s)).status, 201)
  assert.equal((await post(P.rec, '/attendance_records', record(s.id))).status, 201)
  assert.equal((await patch(P.lead, `id=eq.${P.rec.id}`, { function_tags: ['Outreach'] })).status, 200, 'lead removes the tag')
  assert.equal((await post(P.rec, '/attendance_records', record(s.id))).status, 403, 'POST')
  assert.equal((await h.rest(P.rec.token, 'PATCH', `/attendance_sessions?id=eq.${s.id}`, { body: { notes: 'x' } })).status, 403, 'PATCH')
  assert.equal((await h.rest(P.rec.token, 'DELETE', `/attendance_records?session_id=eq.${s.id}`)).status, 403, 'DELETE')
  assert.equal((await post(P.rec, '/attendance_records', [record(s.id)], MERGE)).status, 403, 'upsert')
})

// ---- 4. admin functions -------------------------------------------------------------------

test('functions: a member is refused admin-create-user and admin-reset-password', async () => {
  assert.equal((await fn(P.member, 'admin-create-user', { email: 'm1@example.org', password: 'secret123', displayName: 'M1', role: 'lead' })).status, 403)
  assert.equal((await fn(P.member, 'admin-reset-password', { userId: P.member2.id, newPassword: 'secret123' })).status, 403)
  assert.equal((await fn(P.member, 'admin-reset-password', { userId: P.member.id, newEmail: 'other@example.org' })).status, 403)
})

test("functions: a visiting team's controller cannot touch a home-team user; creates land on their team", async () => {
  assert.equal((await fn(P.coach, 'admin-reset-password', { userId: P.member2.id, newPassword: 'secret123' })).status, 403)
  assert.equal((await fn(P.coach, 'admin-reset-password', { userId: P.lead.id, newEmail: 'evil@example.org' })).status, 403)
  // 'lead' is a senior lead's to give: refused, not quietly lowered.
  assert.equal((await fn(P.coach, 'admin-create-user', { email: 'v0@example.org', password: 'secret123', displayName: 'V0', role: 'lead' })).status, 403)
  const c = await fn(P.coach, 'admin-create-user', { email: 'v1@example.org', password: 'secret123', displayName: 'V1' })
  assert.equal(c.status, 200)
  const p = await get(c.body.userId)
  assert.equal(p.team_number, '1234')
  assert.notEqual(p.role, 'lead')
})

test('functions: an admin demoted a moment ago is refused at once (no cache in functions.js)', async () => {
  assert.equal((await fn(P.demoted, 'admin-reset-password', { userId: P.member2.id, newPassword: 'still-admin-1' })).status, 200, 'still admin')
  assert.equal((await patch(P.lead, `id=eq.${P.demoted.id}`, { function_tags: ['Programming'] })).status, 200)
  assert.equal((await fn(P.demoted, 'admin-create-user', { email: 'd1@example.org', password: 'secret123', displayName: 'D1' })).status, 403)
  assert.equal((await fn(P.demoted, 'admin-reset-password', { userId: P.member2.id, newPassword: 'secret123' })).status, 403)
  assert.deepEqual((await h.rest(P.demoted.token, 'GET', '/approved_emails')).body, [], 'REST invite read refused at once too')
})

test('realtime: a just-demoted admin stops receiving invitation changes at once', async () => {
  const ws = new WebSocket(`${h.base.replace('http', 'ws')}/api/realtime/v1/websocket?vsn=1.0.0`)
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail) })
  const frames = []
  ws.on('message', (d) => frames.push(JSON.parse(String(d))))
  ws.send(JSON.stringify({ topic: 'realtime:inv', event: 'phx_join', ref: '1', join_ref: '1',
    payload: { config: { postgres_changes: [{ event: '*', schema: 'public', table: 'approved_emails' }] }, access_token: P.rtAdmin.token } }))
  const seen = (email) => frames.some((m) => m.event === 'postgres_changes' && m.payload?.data?.record?.email === email)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    await wait(300)
    assert.equal((await post(P.lead, '/approved_emails', { email: 'rt-before@example.org', role: 'member' })).status, 201)
    await wait(300)
    assert.ok(seen('rt-before@example.org'), 'sanity: admin hears invitation changes')
    assert.equal((await patch(P.lead, `id=eq.${P.rtAdmin.id}`, { function_tags: ['Programming'] })).status, 200)
    assert.equal((await post(P.lead, '/approved_emails', { email: 'rt-after@example.org', role: 'member' })).status, 201)
    await wait(300)
    assert.ok(!seen('rt-after@example.org'), 'demoted admin still heard an invitation change')
  } finally { ws.close() }
})

test('functions: a member cannot make themselves a team controller through team_accounts', async () => {
  const r = await post(P.selfCtl, '/team_accounts', { team_number: '7777', team_name: 'Mine', user_id: P.selfCtl.id, full_access: true })
  const c = await fn(P.selfCtl, 'admin-create-user', { email: 's1@example.org', password: 'secret123', displayName: 'S1' })
  assert.equal(c.status, 403, `team_accounts POST ${r.status}, then admin-create-user ${c.status}`)
})

// ---- 5. sign-up -------------------------------------------------------------------------

test('sign-up: metadata cannot set role lead, authority_tier or extra function_tags', async () => {
  h.cli('approve', 'newbie@example.org', 'Programming')
  const s = await h.api('POST', '/auth/v1/signup', { body: {
    email: 'newbie@example.org', password: 'test-password-1',
    data: { role: 'lead', authority_tier: 'top', function_tags: ['Co-Founder'] },
    options: { data: { role: 'lead', authority_tier: 'top', function_tags: ['Co-Founder'] } },
  } })
  assert.equal(s.status, 200)
  assert.deepEqual(s.body.user.user_metadata, {})
  const who = { token: s.body.access_token, id: s.body.user.id }
  const r = await post(who, '/profiles', { id: who.id, display_name: 'Nina Newbie', role: 'lead', authority_tier: 'top', function_tags: ['Co-Founder', 'Programming'], is_authority_admin: true }, MERGE)
  assert.equal(r.status, 201)
  const p = await get(who.id)
  assert.deepEqual(p.function_tags, ['Programming'])
  assert.notEqual(p.role, 'lead')
  assert.equal(p.authority_tier, 'teammate')
  assert.equal(p.is_authority_admin, undefined)
  assert.equal((await fn(who, 'admin-create-user', { email: 'n1@example.org', password: 'secret123', displayName: 'N1' })).status, 403)
})

test("sign-up: a new account's first profile write cannot land on someone else's row (on_conflict)", async () => {
  h.cli('approve', 'newbie2@example.org')
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'newbie2@example.org', password: 'test-password-1' } })
  const who = { token: s.body.access_token, id: s.body.user.id }
  const r = await post(who, '/profiles?on_conflict=short_bio', { id: who.id, display_name: 'Ned Newbie', short_bio: 'bio-of-signupVictim' }, MERGE)
  const v = await get(P.signupVictim.id)
  assert.deepEqual(v.function_tags, ['Technical Lead'], `victim tags (status ${r.status})`)
  assert.equal(v.display_name, 'Vic Victim')
})

// ---- polls (pollRules.js) ------------------------------------------------------

test('polls: the Prefer trick, an on_conflict onto someone else\'s vote, a forged voter, and unfiltered writes all fail', async () => {
  const poll = (await post(P.lead, '/polls', { question: 'Edge?', options: ['a', 'b'] })).body[0]
  assert.ok(poll?.id, 'a lead makes a poll')
  // A member can't make one, however Prefer is dressed up.
  for (const prefer of [MERGE, 'return=representation,resolution=merge-duplicates,x-ignore-duplicates', 'return=representation,x-ignore-duplicates']) {
    assert.equal((await post(P.member2, '/polls', { question: 'Mine?', options: ['a', 'b'] }, prefer)).status, 403, prefer)
  }
  // The PM votes a; Mia tries to land on the PM's vote and to vote as the PM.
  assert.equal((await post(P.pm, '/poll_votes', { poll_id: poll.id, option: 'a' })).status, 201)
  const pmVote = `${poll.id}:${P.pm.id}`
  for (const [why, body, path, prefer] of [
    ['on_conflict=id onto the PM\'s vote', { id: pmVote, poll_id: poll.id, option: 'b' }, '/poll_votes?on_conflict=id', MERGE],
    ['on_conflict=poll_id', { poll_id: poll.id, option: 'b' }, '/poll_votes?on_conflict=poll_id', MERGE],
    ['a forged voter', { poll_id: poll.id, option: 'b', user_id: P.pm.id, voter_name: P.pm.name }, '/poll_votes', 'return=representation'],
  ]) {
    const r = await post(P.member2, path, body, prefer)
    assert.ok([201, 400, 403].includes(r.status), `${why}: ${r.status}`)
    if (r.status === 201) {
      assert.equal(r.body[0].user_id, P.member2.id, `${why}: the vote is Mia's own`)
      assert.equal(r.body[0].voter_name, P.member2.name, `${why}: under her own name`)
    }
  }
  const votes = (await h.rest(P.lead.token, 'GET', `/poll_votes?poll_id=eq.${poll.id}`)).body
  assert.equal(votes.find((v) => v.id === pmVote)?.option, 'a', "the PM's vote is untouched")
  assert.equal(votes.filter((v) => v.user_id === P.member2.id).length, 1, 'Mia has one vote')
  // No filter: every poll, or every vote of yours, at once.
  assert.equal((await h.rest(P.lead.token, 'PATCH', '/polls', { body: { closed: true } })).status, 400)
  assert.equal((await h.rest(P.lead.token, 'DELETE', '/polls')).status, 400)
  assert.equal((await h.rest(P.member2.token, 'DELETE', '/poll_votes')).status, 400)
  assert.equal((await h.rest(P.lead.token, 'GET', `/polls?id=eq.${poll.id}`)).body[0].closed, false)
})

// ---- tasks (taskTrash.js, taskSignoff.js) ----------------------------------------------

const newTask = async (title, extra = {}) => {
  const r = await post(P.lead, '/tasks', { title, description: 'd', board_id: 'business', sides: ['business', 'software'], status: 'todo', ...extra })
  assert.equal(r.status, 201, `task ${title}`)
  return r.body[0]
}
const taskRow = async (id, trashed = false) =>
  (await h.rest(P.lead.token, 'GET', `/tasks?id=eq.${id}${trashed ? '&deleted_at=not.is.null' : ''}`)).body[0]

test('tasks: no Prefer variant or on_conflict column lands an upsert on a task in the Trash', async () => {
  const t = await newTask('Edge trashed task')
  assert.equal((await h.rest(P.lead.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { deleted_at: 'now' } })).status, 200)
  const before = await taskRow(t.id, true)
  assert.ok(before?.deleted_at, 'it is in the Trash')
  for (const [why, path, body, prefer] of [
    ['merge on id', '/tasks', { id: t.id, title: 'Back from the dead' }, MERGE],
    ['ignore on id', '/tasks', { id: t.id, title: 'Back from the dead' }, 'return=representation,resolution=ignore-duplicates'],
    ['merge, with x-ignore-duplicates beside it', '/tasks', { id: t.id, title: 'Back from the dead' }, `${MERGE},x-ignore-duplicates`],
    ['x-ignore-duplicates alone (a plain insert)', '/tasks', { id: t.id, title: 'Back from the dead' }, 'return=representation,x-ignore-duplicates'],
    ['two resolutions', '/tasks', { id: t.id, title: 'Back from the dead' }, 'return=representation,resolution=merge-duplicates,resolution=ignore-duplicates'],
    ['on_conflict=title', '/tasks?on_conflict=title', { title: 'Edge trashed task', status: 'done' }, MERGE],
    ['on_conflict=title,board_id', '/tasks?on_conflict=title,board_id', { title: 'Edge trashed task', board_id: 'business', status: 'done' }, MERGE],
  ]) {
    const r = await post(P.member2, path, body, prefer)
    assert.ok([400, 409].includes(r.status), `${why}: ${r.status}`)
  }
  assert.deepEqual(await taskRow(t.id, true), before, 'the trashed task is untouched')
  assert.equal((await h.rest(P.member2.token, 'GET', `/tasks?id=eq.${t.id}`)).body.length, 0, 'and still hidden')
})

test('tasks: an upsert on_conflict=<another column> onto a live task keeps that task out of the Trash', async () => {
  const t = await newTask('Edge live task')
  const r = await post(P.member2, '/tasks?on_conflict=title', { title: 'Edge live task', status: '50', deleted_at: '2020-01-01T00:00:00Z', deleted_by: 'Pat Lead', deleted_by_id: P.lead.id }, MERGE)
  assert.equal(r.status, 400, 'not a key the app upserts on')
  const now = await taskRow(t.id)
  assert.equal(now.id, t.id, 'the live task is still there')
  assert.notEqual(now.status, '50', 'and unchanged')
  for (const k of ['deleted_at', 'deleted_by', 'deleted_by_id']) assert.equal(now[k] ?? null, null, k)
})

test('tasks: deleted_by can\'t be forged, on an edit or a trash', async () => {
  const t = await newTask('Edge forged deleter')
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { deleted_by: 'Pat Lead', deleted_by_id: P.lead.id } })).status, 200)
  const edited = await taskRow(t.id)
  assert.equal(edited.deleted_by ?? null, null)
  assert.equal(edited.deleted_by_id ?? null, null)
  // A member can't trash; a lead's trash is stamped with the lead, whatever the body says.
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { deleted_at: 'now' } })).status, 403)
  const r = await h.rest(P.pm.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { deleted_at: '2020-01-01T00:00:00Z', deleted_by: 'Mia Member', deleted_by_id: P.member2.id } })
  assert.equal(r.status, 200)
  const trashed = await taskRow(t.id, true)
  assert.equal(trashed.deleted_by, P.pm.name)
  assert.equal(trashed.deleted_by_id, P.pm.id)
  assert.notEqual(trashed.deleted_at, '2020-01-01T00:00:00Z', 'the server picks the time')
  // Restore answers 204 unless the client asks for rows (Prefer parsed whole).
  const back = await h.rest(P.pm.token, 'PATCH', `/tasks?id=eq.${t.id}&deleted_at=not.is.null`, { body: { deleted_at: null }, headers: { Prefer: 'x-return=representation' } })
  assert.equal(back.status, 204)
})

test('tasks: done_signoffs can\'t be forged and no upsert completes a task', async () => {
  const t = await newTask('Edge sign-off', { status: 'done' })
  const forged = { business: { by: 'Rae Recorder', at: '2020-01-01' }, software: { by: 'Pat Lead', at: '2020-01-01' } }
  for (const [why, path, body, prefer] of [
    ['merge on id, completed', '/tasks', { id: t.id, status: 'completed', done_signoffs: forged }, MERGE],
    ['merge on id, x-ignore-duplicates beside it', '/tasks', { id: t.id, status: 'completed', done_signoffs: forged }, `${MERGE},x-ignore-duplicates`],
    ['on_conflict=title, completed', '/tasks?on_conflict=title', { title: 'Edge sign-off', status: 'completed', done_signoffs: forged }, MERGE],
  ]) {
    const r = await post(P.rec, path, body, prefer)
    assert.ok([400, 409].includes(r.status), `${why}: ${r.status}`)
  }
  // Only the sign-offs, by id: ignored.
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { done_signoffs: forged } })).status, 200)
  // An upsert that keeps it at 100% can't bring sign-offs along either.
  assert.equal((await post(P.member2, '/tasks?on_conflict=title', { title: 'Edge sign-off', done_signoffs: forged }, MERGE)).status, 400)
  const now = await taskRow(t.id)
  assert.equal(now.status, 'done')
  assert.deepEqual(now.done_signoffs ?? {}, {})
  // A PATCH by more than one filter is not a sign-off either.
  assert.equal((await h.rest(P.rec.token, 'PATCH', `/tasks?id=eq.${t.id}&title=eq.Edge%20sign-off`, { body: { status: 'completed' } })).status, 400)
  assert.equal((await taskRow(t.id)).status, 'done')
})

// ---- suggestions (suggestionRules.js) --------------------------------------------------

test('suggestions: no Prefer variant, on_conflict or forged field gives a member priority, authorship or another\'s text', async () => {
  const mine = (await post(P.member2, '/suggestions', { id: 'edge-s-mia', author: P.member2.name, text: 'Mia idea', author_id: P.lead.id })).body[0]
  assert.equal(mine.author_id, P.member2.id, 'author_id from the sign-in, not the body')
  const theirs = (await post(P.member, '/suggestions', { id: 'edge-s-mo', author: P.member.name, text: 'Mo idea' })).body[0]
  // A priority on a new one, however Prefer is dressed up.
  for (const prefer of ['return=representation', MERGE, `${MERGE},x-ignore-duplicates`, 'return=representation,x-ignore-duplicates']) {
    const r = await post(P.member2, '/suggestions', { id: `edge-s-p-${prefer.length}`, author: P.member2.name, text: 'Me first', priority: 1 }, prefer)
    assert.equal(r.status, 403, prefer)
  }
  // Upserts onto Mo's, by id or by another column: no text, no priority, no author change.
  for (const [why, path, body] of [
    ['on id', '/suggestions', { id: theirs.id, text: 'Hijacked' }],
    ['on text', '/suggestions?on_conflict=text', { text: 'Mo idea', priority: 1 }],
    ['on author', '/suggestions?on_conflict=author', { author: P.member.name, text: 'Hijacked' }],
    ['author_id and edit stamps', '/suggestions', { id: theirs.id, author_id: P.member2.id, edited_by: 'Mo Member', edited_at: '2020-01-01' }],
  ]) {
    for (const prefer of [MERGE, `${MERGE},x-ignore-duplicates`]) {
      const r = await post(P.member2, path, body, prefer)
      // 400: an on_conflict key the app never upserts on is refused first (team-isolation-all).
      assert.ok([400, 403, 409].includes(r.status) || r.status === 201, `${why} ${prefer}: ${r.status}`)
    }
  }
  const after = (await h.rest(P.lead.token, 'GET', `/suggestions?id=eq.${theirs.id}`)).body[0]
  assert.equal(after.text, 'Mo idea')
  assert.equal(after.priority ?? null, null)
  assert.equal(after.author_id, P.member.id)
  assert.equal(after.edited_at, undefined)
  // PATCH: forged stamps are dropped; a member's priority is refused, also through or=().
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/suggestions?id=eq.${mine.id}`, { body: { author_id: P.lead.id, edited_by: 'Pat Lead', edited_at: '2020-01-01' } })).status, 200)
  const m2 = (await h.rest(P.lead.token, 'GET', `/suggestions?id=eq.${mine.id}`)).body[0]
  assert.equal(m2.author_id, P.member2.id)
  assert.equal(m2.edited_by, undefined)
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/suggestions?or=(id.eq.${mine.id})`, { body: { priority: 2 } })).status, 403)
  assert.equal((await h.rest(P.member2.token, 'PATCH', `/suggestions?id=in.(${mine.id},${theirs.id})`, { body: { text: 'Both' } })).status, 403)
  // A lead who is not an approver (Project Manager) sets no priority either; the Co-Founder does.
  assert.equal((await h.rest(P.pm.token, 'PATCH', `/suggestions?id=eq.${mine.id}`, { body: { priority: 2 } })).status, 403)
  assert.equal((await h.rest(P.lead.token, 'PATCH', `/suggestions?id=eq.${mine.id}`, { body: { status: 'approved', priority: 2 } })).status, 200)
})
