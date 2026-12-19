// Notifications made by the server (server/notify.js): the browser names the
// event, the server decides who hears about it and what it says.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { start } from './test-harness.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let h
const P = {}

async function person(key, name, roles, extra) {
  const who = await h.signup(`${key}@example.org`, roles)
  assert.equal((await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })).status, 201, key)
  P[key] = { ...who, name }
  if (extra) assert.equal((await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${who.id}`, { body: extra })).status, 200, `${key} extra`)
}
const notify = (who, body) => h.api('POST', '/functions/v1/notify', { auth: P[who].token, body })
const inbox = async (who) => (await h.rest(P[who].token, 'GET', '/notifications?order=created_at')).body
const newTask = async (who, fields) => {
  const t = { id: randomUUID(), title: 'Wire the arm', board_id: 'technical', status: 'todo', ...fields }
  const r = await h.rest(P[who].token, 'POST', '/tasks', { body: t })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return t
}
const clear = async () => { for (const k of Object.keys(P)) await h.rest(P[k].token, 'DELETE', `/notifications?user_id=eq.${P[k].id}`) }

before(async () => {
  h = await start('scrum-notify-test-')
  await person('lead', 'Lena Lead', 'Co-Founder')
  await person('alice', 'Alice Able', 'Programming')
  await person('ana', 'Ana Ortiz', 'Programming')
  await person('ben', 'Ben Hale', 'CAD')
  await person('cy', 'Cy Park', 'Business Lead')
  await person('gus', 'Gus Guest', 'Guest')
  await person('tom', 'Team Login', 'Team')
  await person('vic', 'Vic Visitor', 'Programming', { team_number: '1234' })
  await person('ctl', 'Cal Control', 'Programming', { team_number: '1234' })
  assert.equal((await h.rest(P.lead.token, 'POST', '/team_accounts', { body: { user_id: P.ctl.id, team_number: '1234', full_access: true } })).status, 201)
})
after(async () => { await h?.stop() })

const editTask = (who, id, body) => h.rest(P[who].token, 'PATCH', `/tasks?id=eq.${id}`, { body })

test('a task: whoever is put on it, and its lead, hear it from the change itself', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz', 'ben hale', 'Cy Park'], lead: 'Cy Park' })
  for (const who of ['ana', 'ben']) {
    const [n, ...rest] = await inbox(who)
    assert.equal(rest.length, 0, who)
    assert.equal(n.type, 'task_assigned')
    assert.equal(n.title, 'Task Assigned')
    assert.equal(n.body, 'Alice Able assigned you to "Wire the arm"')
    assert.equal(n.sender_id, P.alice.id, 'stamped with whoever wrote it')
    assert.equal(n.read, false)
  }
  const [lead, ...more] = await inbox('cy')
  assert.equal(more.length, 0, 'the lead is told they lead it, not also that they are on it')
  assert.equal(lead.body, 'Alice Able made you the lead of "Wire the arm"')
  for (const who of ['lead', 'alice']) assert.deepEqual(await inbox(who), [], `${who} gets nothing`)

  // Only the change: a due date tells nobody; someone added tells only them.
  await clear()
  assert.equal((await editTask('ben', t.id, { due_date: '2027-01-01' })).status, 200)
  for (const who of ['ana', 'ben', 'cy']) assert.deepEqual(await inbox(who), [], `${who}: an edit that adds nobody`)
  assert.equal((await editTask('ben', t.id, { assignees: ['Ana Ortiz', 'Ben Hale', 'Cy Park', 'Lena Lead'] })).status, 200)
  assert.equal((await inbox('lead'))[0]?.body, 'Ben Hale assigned you to "Wire the arm"', 'by whoever really did it')
  assert.deepEqual(await inbox('ana'), [])
  // A new lead.
  assert.equal((await editTask('ben', t.id, { lead: 'Ana Ortiz' })).status, 200)
  assert.equal((await inbox('ana'))[0]?.body, 'Ben Hale made you the lead of "Wire the arm"')
})

test('the old client kinds are gone: nobody can claim a change they did not make', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz'] })
  await clear()
  for (const kind of ['task_assigned', 'task_lead', 'task_completed', 'role_change', 'co_lead_action']) {
    assert.equal((await notify('ben', { kind, ref: t.id, role: 'CAD' })).status, 400, kind)
  }
  assert.deepEqual(await inbox('ana'), [])
  // Completing a task isn't the client's to announce: it must reach 100% and be
  // signed off, and sign-off (taskSignoff.js) tells the people on it.
  assert.equal((await editTask('alice', t.id, { status: 'completed', completed_at: new Date().toISOString() })).status, 409)
  for (const who of ['lead', 'ana', 'ben']) assert.deepEqual(await inbox(who), [], who)
})

test("a guest's or a team login's change tells nobody; other teams' people aren't reached", async () => {
  await clear()
  await newTask('tom', { assignees: ['Ana Ortiz'] }).catch(() => {})
  assert.deepEqual(await inbox('ana'), [], 'a team login')
  const t = await newTask('alice', { assignees: ['Vic Visitor', 'Ana Ortiz'] })
  assert.deepEqual(await inbox('vic'), [], 'a name on another team is not them')
  assert.equal((await inbox('ana')).length, 1)
  void t
})

test('the notify endpoint: guests, team logins, unknown kinds and rows are refused; a rate limit', async () => {
  await clear()
  const s = await h.rest(P.alice.token, 'POST', '/suggestions', { body: { id: randomUUID(), author: 'Alice Able', text: 'x' }, headers: { Prefer: 'return=representation' } })
  const id = s.body[0].id
  assert.equal((await notify('gus', { kind: 'suggestion_new', ref: id })).status, 403, 'a guest')
  const own = await h.rest(P.tom.token, 'POST', '/suggestions', { body: { id: randomUUID(), author: 'Team Login', author_id: P.tom.id, text: 'y' }, headers: { Prefer: 'return=representation' } })
  assert.equal((await notify('tom', { kind: 'suggestion_new', ref: own.body[0].id })).status, 403, 'a team login, even its own')
  assert.equal((await notify('alice', { kind: 'free_text', ref: id })).status, 400)
  assert.equal((await notify('alice', { kind: 'suggestion_new' })).status, 400)
  assert.equal((await notify('alice', { kind: 'suggestion_new', ref: randomUUID() })).status, 404)
  assert.equal((await h.api('POST', '/functions/v1/notify', { body: { kind: 'suggestion_new', ref: id } })).status, 401, 'signed out')
  // 30 a minute each, then 429; others are unaffected.
  await person('rae', 'Rae Limit', 'Programming')
  const codes = []
  for (let i = 0; i < 32; i++) codes.push((await notify('rae', { kind: 'suggestion_new', ref: id })).status)
  assert.ok(codes.slice(0, 25).every((c) => c === 403), 'not her suggestion')
  assert.equal(codes.at(-1), 429)
  assert.equal((await notify('alice', { kind: 'suggestion_new', ref: id })).status, 200, 'someone else is unaffected')
})

test('role_change: from the roles as saved, to that person; their tabs hear it', async () => {
  await clear()
  const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
  const heard = []
  const c = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  await c.setAuth(P.ana.token)
  await new Promise((ok) => c.channel('role-change').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, (p) => heard.push(p.new))
    .subscribe((s) => { if (s === 'SUBSCRIBED') ok() }))
  try {
    assert.equal((await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ana.id}`, { body: { function_tags: ['Programming', 'CAD'] } })).status, 200)
    const [n, ...rest] = await inbox('ana')
    assert.equal(rest.length, 0, 'Programming was already hers')
    assert.equal(n.type, 'role_change')
    assert.equal(n.title, 'New Role Assigned!')
    assert.equal(n.body, "You're now a CAD!")
    assert.equal(n.sender_id, P.lead.id)
    assert.deepEqual(JSON.parse(n.data), { role: 'CAD', action: 'added' })
    await sleep(300)
    assert.ok(heard.some((x) => x.type === 'role_change'), 'her open tabs hear it, and re-read her profile (UserContext)')

    await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ana.id}`, { body: { function_tags: ['Programming'] } })
    assert.equal((await inbox('ana'))[1].body, "You're no longer a CAD.")
    // A change that didn't happen (her own nickname) tells nobody.
    await h.rest(P.ana.token, 'PATCH', `/profiles?id=eq.${P.ana.id}`, { body: { nickname: 'Annie' } })
    assert.equal((await inbox('ana')).length, 2)
  } finally { c.disconnect() }
})

test("a co-lead's own changes reach the lead they share the job with", async () => {
  await clear()
  assert.equal((await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ben.id}`, { body: { function_tags: ['CAD', 'Co-Business Lead'] } })).status, 200)
  await clear()
  await newTask('ben', { title: 'Sponsor packet' })
  assert.equal((await inbox('cy'))[0]?.body, 'Ben Hale created a task: "Sponsor packet"', 'the Business Lead')
  assert.deepEqual(await inbox('lead'), [], 'not every lead')
  assert.equal((await h.rest(P.ben.token, 'POST', '/boards', { body: { id: randomUUID(), name: 'Outreach' } })).status, 201)
  assert.equal((await inbox('cy'))[1]?.body, 'Ben Hale made a new board: "Outreach"')
  await clear()
  await newTask('alice', { title: 'Not a co-lead' })
  assert.deepEqual(await inbox('cy'), [], "a member's task tells no lead")
  await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ben.id}`, { body: { function_tags: ['CAD'] } })
})

// ---- stage 2: suggestions, requests, announcements ------------------------------

const post = async (who, table, row) => {
  const r = await h.rest(P[who].token, 'POST', `/${table}`, { body: row, headers: { Prefer: 'return=representation' } })
  assert.ok([200, 201].includes(r.status), `${table}: ${r.status} ${JSON.stringify(r.body)}`)
  return Array.isArray(r.body) ? r.body[0] : r.body
}
const patch = (who, table, id, body) => h.rest(P[who].token, 'PATCH', `/${table}?id=eq.${id}`, { body })

test('suggestions: the author tells the reviewers; a reviewer tells the author, in the stored words', async () => {
  await clear()
  const s = await post('alice', 'suggestions', { id: randomUUID(), author: 'Alice Able', text: 'Add a dark mode for the pit display please' })
  assert.equal((await notify('ana', { kind: 'suggestion_new', ref: s.id })).status, 403, 'not the author')
  assert.equal((await notify('alice', { kind: 'suggestion_new', ref: s.id, body: 'forged' })).body.sent, 1, 'the one Co-Founder')
  assert.equal((await inbox('lead'))[0].body, 'Alice Able: "Add a dark mode for the pit display please"')

  assert.equal((await notify('lead', { kind: 'suggestion_decided', ref: s.id })).status, 409, 'not decided yet')
  await patch('lead', 'suggestions', s.id, { status: 'approved' })
  assert.equal((await notify('ana', { kind: 'suggestion_decided', ref: s.id })).status, 403, 'not a reviewer')
  assert.equal((await notify('lead', { kind: 'suggestion_decided', ref: s.id })).body.sent, 1)
  assert.equal((await inbox('alice'))[0].body, 'Your suggestion "Add a dark mode for the pit display please" was approved by Lena Lead.')

  assert.equal((await notify('lead', { kind: 'suggestion_reply', ref: s.id })).status, 409, 'no reply yet')
  await patch('lead', 'suggestions', s.id, { reply: 'Good idea, on the list.', replied_by: 'Somebody Else' })
  assert.equal((await notify('cy', { kind: 'suggestion_reply', ref: s.id })).status, 403, 'not who replied')
  assert.equal((await notify('lead', { kind: 'suggestion_reply', ref: s.id })).body.sent, 1)
  assert.equal((await inbox('alice'))[1].body, 'Lena Lead replied to "Add a dark mode for the pit display please": Good idea, on the list.')
})

test('requests: to the reviewers of that kind; the decision, reason and calendar message as stored', async () => {
  await clear()
  const ask = (type, data) => post('alice', 'requests', { id: randomUUID(), type, data, status: 'pending', requested_by: 'Alice Able', requested_by_user_id: P.alice.id })
  const exp = await ask('expense', { title: 'Bumper fabric', cost: 40 })
  assert.equal((await notify('ana', { kind: 'request_submitted', ref: exp.id })).status, 403, 'not whoever asked')
  assert.equal((await notify('vic', { kind: 'request_submitted', ref: exp.id })).status, 403, 'another team')
  await notify('alice', { kind: 'request_submitted', ref: exp.id })
  assert.equal((await inbox('cy'))[0]?.body, 'Alice Able requested an expense: "Bumper fabric"', 'the Business Lead reviews expenses')
  assert.equal((await inbox('lead')).length, 1, 'and a Co-Founder')
  assert.deepEqual(await inbox('ana'), [], 'a member does not')

  await patch('cy', 'requests', exp.id, { status: 'denied', reviewed_by: 'Cy Park', decision_reason: 'Use the leftover roll' })
  assert.equal((await notify('ana', { kind: 'request_decided', ref: exp.id })).status, 403, 'not a reviewer')
  assert.equal((await notify('lead', { kind: 'request_decided', ref: exp.id })).status, 403, 'a reviewer, but not who decided')
  await notify('cy', { kind: 'request_decided', ref: exp.id })
  assert.equal((await inbox('alice'))[0].body, 'Your expense request "Bumper fabric" was denied by Cy Park. Reason: Use the leftover roll')

  const ev = await ask('calendar_event', { name: 'Build night', date_key: '2026-12-12', notify: true, notify_message: 'Build night Saturday, bring safety glasses' })
  assert.equal((await notify('lead', { kind: 'request_calendar', ref: ev.id })).status, 409, 'not approved yet')
  await patch('lead', 'requests', ev.id, { status: 'approved', reviewed_by: 'Lena Lead' })
  await notify('lead', { kind: 'request_decided', ref: ev.id })
  assert.equal((await notify('lead', { kind: 'request_calendar', ref: ev.id })).status, 200)
  for (const who of ['ana', 'ben', 'cy']) assert.ok((await inbox(who)).some((n) => n.title === 'Calendar: Build night' && n.body === 'Build night Saturday, bring safety glasses'), who)
  assert.ok(!(await inbox('vic')).length && !(await inbox('gus')).length && !(await inbox('tom')).length)
  assert.ok((await inbox('alice')).some((n) => n.body === 'Your event request "Build night" was approved by Lena Lead.'))
  assert.ok(!(await inbox('alice')).some((n) => n.type === 'calendar_event'), 'whoever asked is told it was approved instead')
})

test('request reminders: by whoever asked, while waiting, at most once an hour', async () => {
  await clear()
  await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.cy.id}`, { body: { authority_tier: 'top' } })
  const r = await post('alice', 'requests', { id: randomUUID(), type: 'board', data: { name: 'Outreach' }, status: 'pending', requested_by: 'Alice Able', requested_by_user_id: P.alice.id })
  assert.equal((await notify('ben', { kind: 'request_reminder', ref: r.id })).status, 403)
  assert.equal((await notify('alice', { kind: 'request_reminder', ref: r.id })).body.sent, 1)
  assert.equal((await inbox('cy'))[0].body, 'Alice Able is reminding you about a pending board request: "Outreach"')
  assert.equal((await notify('alice', { kind: 'request_reminder', ref: r.id })).body.sent, 0, 'again within the hour')
})

test('announcements: by whoever posted, to the people it is for', async () => {
  await clear()
  const a = await post('lead', 'home_announcements', { id: randomUUID(), body: 'CAD review at 6', audience: { everyone: false, roles: ['CAD'] } })
  assert.equal((await notify('ben', { kind: 'announcement', ref: a.id })).status, 403, 'not who posted')
  assert.equal((await notify('lead', { kind: 'announcement', ref: a.id })).body.sent, 1)
  assert.equal((await inbox('ben'))[0].body, 'CAD review at 6')
  assert.equal((await inbox('ben'))[0].title, 'Announcement from Lena Lead')
  assert.deepEqual(await inbox('ana'), [], 'not for her')
})

test('announcements: the bell shows the text without its formatting markers', async () => {
  await clear()
  const a = await post('lead', 'home_announcements', { id: randomUUID(), body: '**CAD** review at 6', audience: { everyone: false, roles: ['CAD'] } })
  assert.equal((await notify('lead', { kind: 'announcement', ref: a.id })).body.sent, 1)
  assert.equal((await inbox('ben'))[0].body, 'CAD review at 6')
})

test('announcements: the bell shows an Office link as its title only', async () => {
  await clear()
  const a = await post('lead', 'home_announcements', { id: randomUUID(), body: `See [Pit layout](office:${randomUUID()}) before 6`, audience: { everyone: false, roles: ['CAD'] } })
  assert.equal((await notify('lead', { kind: 'announcement', ref: a.id })).body.sent, 1)
  assert.equal((await inbox('ben'))[0].body, 'See Pit layout before 6')
})

// ---- stage 3: late notices, decisions, ideas, reminders ------------

test('late notice: from the notice as filed, only when it is late', async () => {
  await clear()
  const day = '2027-03-04'
  const file = (on_time, reason) => h.rest(P.alice.token, 'POST', '/absence_notices?on_conflict=username,meeting_date,team_number', {
    body: { id: randomUUID(), username: 'Alice Able', meeting_date: day, reason, kind: 'out', hours_before: 5.25, on_time },
    headers: { Prefer: 'resolution=merge-duplicates' },
  })
  assert.ok([200, 201].includes((await file(true, 'dentist')).status))
  assert.equal((await notify('alice', { kind: 'late_notice', ref: day })).status, 409, 'in time')
  await file(false, 'dentist, ran late')
  assert.equal((await notify('ben', { kind: 'late_notice', ref: day })).status, 404, 'not his notice')
  assert.equal((await notify('alice', { kind: 'late_notice', ref: day, reason: 'forged' })).status, 200)
  assert.equal((await inbox('cy'))[0]?.body, 'Alice Able filed 5.3h before Thursday, Mar 4 — under 24, so it counts absent. out for the whole meeting. Reason: "dentist, ran late"')
  assert.ok((await inbox('lead')).length === 1)
  assert.deepEqual(await inbox('ana'), [], 'members are not told')
})

test('decision matrix: its host, while open, to the people picked', async () => {
  await clear()
  const m = { id: randomUUID(), title: 'Swerve or tank', options: [{ id: 'a' }], criteria: [{ id: 'c' }], scores: {} }
  assert.ok([200, 201].includes((await h.rest(P.alice.token, 'POST', '/design_matrices', { body: m })).status))
  assert.equal((await notify('alice', { kind: 'decision_matrix', ref: m.id })).status, 409, 'not open')
  const session = { status: 'open', participants: ['Alice Able', 'Ana Ortiz', 'Lena Lead'], votes: {}, hostedBy: 'Alice Able', hostedAt: new Date().toISOString() }
  await h.rest(P.alice.token, 'PATCH', `/design_matrices?id=eq.${m.id}`, { body: { scores: { __session: session } } })
  assert.equal((await notify('ben', { kind: 'decision_matrix', ref: m.id })).status, 403, 'not its host')
  assert.equal((await notify('alice', { kind: 'decision_matrix', ref: m.id })).body.sent, 2)
  assert.equal((await inbox('ana'))[0].body, 'Alice Able needs your ratings on "Swerve or tank"')
  assert.deepEqual(await inbox('ben'), [], 'not picked')
})

test('idea and suggestion_new: to our Co-Founders and the author\'s own team\'s', async () => {
  await clear()
  await person('vco', 'Vera Founder', 'Programming', { team_number: '1234', function_tags: ['Co-Founder'] })
  await person('oco', 'Otto Founder', 'Programming', { team_number: '5555', function_tags: ['Co-Founder'] })
  await clear() // being made Co-Founder told them so
  const idea = (await h.rest(P.vic.token, 'POST', '/suggestions', { body: { id: randomUUID(), author: 'Vic Visitor', author_id: P.vic.id, text: '[Scouting] heat maps', team_number: '1234' }, headers: { Prefer: 'return=representation' } })).body[0]
  assert.equal((await notify('alice', { kind: 'idea', ref: idea.id })).status, 403, 'not its author')
  assert.equal((await notify('vic', { kind: 'idea', ref: idea.id })).body.sent, 2)
  assert.equal((await inbox('lead'))[0]?.title, '💡 Idea for Scouting')
  assert.equal((await inbox('lead'))[0]?.body, 'Vic Visitor: heat maps')
  assert.equal((await inbox('vco')).length, 1, "the author's team's Co-Founder")
  assert.deepEqual(await inbox('oco'), [], "a third team's Co-Founder does not")
  const plain = (await h.rest(P.vic.token, 'POST', '/suggestions', { body: { id: randomUUID(), author: 'Vic Visitor', author_id: P.vic.id, text: 'no brackets', team_number: '1234' }, headers: { Prefer: 'return=representation' } })).body[0]
  assert.equal((await notify('vic', { kind: 'idea', ref: plain.id })).status, 409)
  assert.equal((await notify('vic', { kind: 'suggestion_new', ref: plain.id })).body.sent, 2)
  assert.deepEqual(await inbox('oco'), [])
})

test('calendar reminders: fired by the server once, from the event as stored', async () => {
  await clear()
  const soon = new Date(Date.now() + 30 * 60 * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  const ev = { id: randomUUID(), name: 'Build night', category: 'workshop', date_key: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`, start_time: `${pad(soon.getHours())}:${pad(soon.getMinutes())}`, location: 'Shop' }
  assert.ok([200, 201].includes((await h.rest(P.lead.token, 'POST', '/calendar_events', { body: ev })).status))
  const sched = (who, row) => h.rest(P[who].token, 'POST', '/scheduled_notifications', { body: { id: randomUUID(), status: 'pending', send_at: new Date(Date.now() - 1000).toISOString(), ...row } })
  await sched('lead', { event_id: ev.id, title: 'FREE PIZZA', body: 'forged' })
  assert.equal((await sched('alice', { event_id: randomUUID(), title: 'no event' })).status, 403, 'not stored at all')
  const far = { ...ev, id: randomUUID(), date_key: '2030-01-01' }
  await h.rest(P.lead.token, 'POST', '/calendar_events', { body: far })
  await sched('lead', { event_id: far.id, title: 'years early' })
  assert.equal((await h.api('POST', '/functions/v1/process-scheduled', { auth: P.ana.token, body: {} })).body.sent, 0, "a member's poke fires nothing")
  const poke = await h.api('POST', '/functions/v1/process-scheduled', { auth: P.lead.token, body: {} })
  assert.equal(poke.status, 200)
  const [n, ...rest] = await inbox('ana')
  assert.equal(rest.length, 0, 'one reminder: not the missing event, not years early')
  assert.equal(n.title, '🛠️ Build night')
  assert.match(n.body, /^Starts at .* · Shop$/)
  assert.equal(n.sender_id, P.lead.id, "sent as the event's maker")
  assert.ok((await inbox('lead')).length === 1, 'its maker too')
  assert.deepEqual(await inbox('vic'), [], 'another team')
  assert.equal((await h.api('POST', '/functions/v1/process-scheduled', { auth: P.lead.token, body: {} })).body.sent, 0, 'fired once')
  const rows = (await h.rest(P.lead.token, 'GET', '/scheduled_notifications')).body
  assert.deepEqual(rows.map((r) => r.status).sort(), ['expired', 'sent'])
})

test("reminder rows: an event's maker (who may add events) or a lead; one waiting each; only cancelled", async () => {
  await person('olly', 'Olly Outreach', 'Outreach')
  const event = async (who, extra = {}) => {
    const ev = { id: randomUUID(), name: 'Pit practice', category: 'meeting', date_key: '2030-05-05', start_time: '18:00', added_by: 'Somebody Else', added_by_user_id: P.lead.id, ...extra }
    const r = await h.rest(P[who].token, 'POST', '/calendar_events', { body: ev, headers: { Prefer: 'return=representation' } })
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body))
    return r.body[0]
  }
  const ev = await event('olly')
  assert.deepEqual([ev.added_by, ev.added_by_user_id], ['Olly Outreach', P.olly.id], 'its maker, stamped')
  const add = (who, row, headers) => h.rest(P[who].token, 'POST', '/scheduled_notifications', { body: { id: randomUUID(), event_id: ev.id, send_at: '2030-05-05T17:00:00Z', ...row }, headers: { Prefer: 'return=representation', ...headers } })
  assert.equal((await add('alice', {})).status, 403, 'not its maker, not a lead')
  assert.equal((await add('vic', {})).status, 403, "another team's event")
  assert.equal((await add('olly', { event_id: randomUUID() })).status, 403, 'no such event')
  const r = await add('olly', { status: 'sent', created_by_user_id: P.lead.id, team_number: '1234', fired_at: 'x' })
  assert.equal(r.status, 201)
  const row = r.body[0]
  assert.deepEqual([row.status, row.created_by_user_id, row.team_number ?? null, row.fired_at], ['pending', P.olly.id, null, undefined], 'stamped')
  assert.equal((await add('olly', {})).status, 403, 'one waiting per event')
  assert.equal((await add('lead', {})).status, 403, 'a lead too')
  assert.equal((await add('olly', { id: row.id }, { Prefer: 'resolution=merge-duplicates' })).status, 403, 'no upserts')
  // A member (not one who may add events) can't make an event to announce:
  // since fix-chat-sender they send a request instead.
  const own = await h.rest(P.alice.token, 'POST', '/calendar_events', { body: { id: randomUUID(), name: 'Mine', category: 'meeting', date_key: '2030-05-06', start_time: '18:00' } })
  assert.equal(own.status, 403, JSON.stringify(own.body))

  const patch = (who, body) => h.rest(P[who].token, 'PATCH', `/scheduled_notifications?id=eq.${row.id}`, { body, headers: { Prefer: 'return=representation' } })
  for (const body of [{ status: 'pending' }, { status: 'sent' }, { send_at: '2020-01-01T00:00:00Z' }, { status: 'cancelled', send_at: '2020-01-01T00:00:00Z' }]) {
    assert.equal((await patch('olly', body)).status, 403, JSON.stringify(body))
  }
  assert.deepEqual((await patch('ben', { status: 'cancelled' })).body, [], "a member can't cancel someone else's")
  assert.deepEqual((await patch('ctl', { status: 'cancelled' })).body, [], "another team's lead can't")
  assert.equal((await patch('olly', { status: 'cancelled' })).body[0]?.status, 'cancelled', 'its maker can')
  assert.deepEqual((await patch('olly', { status: 'cancelled' })).body, [], 'only while pending')
  const other = (await add('olly', {})).body[0]
  assert.ok(other, 'cancelled, so another may wait')
  assert.deepEqual((await h.rest(P.ben.token, 'DELETE', `/scheduled_notifications?id=eq.${other.id}`, { headers: { Prefer: 'return=representation' } })).body, [], "a member can't delete someone else's")
  assert.equal((await h.rest(P.lead.token, 'DELETE', `/scheduled_notifications?id=eq.${other.id}`, { headers: { Prefer: 'return=representation' } })).body.length, 1, 'a lead can')
})

test('a cap per sender and recipient, whatever the path: 200 tasks at once give 20', async () => {
  await clear()
  const tasks = Array.from({ length: 200 }, (_, i) => ({ id: randomUUID(), title: `Spam ${i}`, board_id: 'technical', status: 'todo', assignees: ['Ana Ortiz'] }))
  assert.equal((await h.rest(P.ben.token, 'POST', '/tasks', { body: tasks })).status, 201)
  assert.equal((await inbox('ana')).length, 20)
  await newTask('alice', { assignees: ['Ana Ortiz'] })
  assert.equal((await inbox('ana')).length, 21, 'someone else still reaches her')
})

test("who made a suggestion or request is stamped; the reviewers see the caller's name", async () => {
  await clear()
  const s = (await h.rest(P.ana.token, 'POST', '/suggestions', { body: { id: randomUUID(), text: 'Reset passwords at evil.example', author: 'Lena Lead', author_id: P.lead.id, user_id: P.lead.id }, headers: { Prefer: 'return=representation' } })).body[0]
  assert.deepEqual([s.author, s.author_id, s.user_id], ['Ana Ortiz', P.ana.id, P.ana.id])
  assert.equal((await notify('ana', { kind: 'suggestion_new', ref: s.id })).body.sent, 1)
  assert.match((await inbox('lead'))[0].body, /^Ana Ortiz: /)
  await h.rest(P.ana.token, 'PATCH', `/suggestions?id=eq.${s.id}`, { body: { author: 'Lena Lead', author_id: P.lead.id } })
  const after = (await h.rest(P.ana.token, 'GET', `/suggestions?id=eq.${s.id}`)).body[0]
  assert.deepEqual([after.author, after.author_id], ['Ana Ortiz', P.ana.id], 'kept on a change')
  const q = (await h.rest(P.ana.token, 'POST', '/requests', { body: { id: randomUUID(), type: 'expense', data: { title: 'x' }, status: 'pending', requested_by: 'Lena Lead', requested_by_user_id: P.lead.id }, headers: { Prefer: 'return=representation' } })).body[0]
  assert.deepEqual([q.requested_by, q.requested_by_user_id], ['Ana Ortiz', P.ana.id])
  // Decided: by whoever changed its status, stamped.
  await h.rest(P.lead.token, 'PATCH', `/suggestions?id=eq.${s.id}`, { body: { status: 'denied', decided_by: 'Someone' } })
  assert.equal((await h.rest(P.lead.token, 'GET', `/suggestions?id=eq.${s.id}`)).body[0].decided_by, 'Lena Lead')
  await person('cf2', 'Cora Founder', 'Co-Founder')
  assert.equal((await notify('cf2', { kind: 'suggestion_decided', ref: s.id })).status, 403, 'another reviewer did not decide it')
  assert.equal((await notify('lead', { kind: 'suggestion_decided', ref: s.id })).body.sent, 1)
})

test('a late notice re-filed tells the leads once a day', async () => {
  await clear()
  const day = '2027-04-01'
  let sent = 0
  for (let i = 0; i < 5; i++) {
    await h.rest(P.alice.token, 'POST', '/absence_notices', { body: { id: randomUUID(), username: 'Alice Able', meeting_date: day, reason: `r${i}`, kind: i % 2 ? 'out' : 'partial', hours_before: 1 + i / 10, on_time: false } })
    sent += (await notify('alice', { kind: 'late_notice', ref: day })).body.sent || 0
  }
  assert.equal((await inbox('cy')).length, 1)
  assert.ok(sent >= 1 && (await inbox('lead')).length === 1)
})

test("reminder rows: each team's own", async () => {
  await person('val', 'Val Visitor', 'Team Lead', { team_number: '1234' })
  const mk = async (who) => {
    const r = await h.rest(P[who].token, 'POST', '/calendar_events', { body: { id: randomUUID(), name: 'Build night', category: 'meeting', date_key: '2030-06-06', start_time: '18:00' }, headers: { Prefer: 'return=representation' } })
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body))
    return r.body[0]
  }
  const remind = (who, ev, extra = {}) => h.rest(P[who].token, 'POST', '/scheduled_notifications', { body: { id: randomUUID(), event_id: ev.id, send_at: '2030-06-06T17:00:00Z', ...extra }, headers: { Prefer: 'return=representation' } })
  const ours = await mk('lead'), theirs = await mk('val')
  assert.equal(theirs.team_number, '1234')
  const o = await remind('lead', ours)
  assert.equal(o.status, 201, JSON.stringify(o.body))
  const ids = (r) => (Array.isArray(r.body) ? r.body.map((x) => x.id) : r.body)
  // Their lead: ours is as good as not there.
  assert.equal((await remind('val', ours)).status, 403, 'a reminder on our event')
  assert.equal((await remind('val', theirs, { team_number: '9082' })).body[0]?.team_number, '1234', "stamped theirs, whatever they send")
  assert.deepEqual(ids(await h.rest(P.val.token, 'GET', `/scheduled_notifications?id=eq.${o.body[0].id}`)), [])
  assert.deepEqual(ids(await h.rest(P.val.token, 'PATCH', `/scheduled_notifications?id=eq.${o.body[0].id}`, { body: { status: 'cancelled' }, headers: { Prefer: 'return=representation' } })), [])
  assert.deepEqual(ids(await h.rest(P.val.token, 'DELETE', `/scheduled_notifications?id=eq.${o.body[0].id}`, { headers: { Prefer: 'return=representation' } })), [])
  assert.equal((await h.rest(P.lead.token, 'GET', `/scheduled_notifications?id=eq.${o.body[0].id}`)).body[0]?.status, 'pending', 'ours untouched')
  // And ours can't reach theirs.
  assert.equal((await remind('lead', theirs)).status, 403)
  assert.deepEqual((await h.rest(P.lead.token, 'GET', '/scheduled_notifications?team_number=eq.1234')).body, [])
})

test("another team's edit of our task tells nobody: team scoping runs before the notices (Security-2)", async () => {
  await clear()
  const t = await newTask('alice', {})
  await clear()
  const r = await h.rest(P.vic.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { assignees: ['Ana Ortiz'], lead: 'Ben Hale' }, headers: { Prefer: 'return=representation' } })
  assert.deepEqual(r.body, [], 'nothing of ours matched')
  const up = await h.rest(P.vic.token, 'POST', '/tasks', { body: { ...t, assignees: ['Ana Ortiz'] }, headers: { Prefer: 'resolution=merge-duplicates' } })
  assert.equal(up.status, 403, 'nor by upsert')
  for (const who of ['ana', 'ben', 'alice', 'lead']) assert.deepEqual(await inbox(who), [], who)
})
