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

test('task_assigned: the task says who and what; the request cannot', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz', 'ben hale', 'Cy Park'], lead: 'Cy Park' })
  const r = await notify('alice', {
    kind: 'task_assigned', ref: t.id,
    title: 'FREE PIZZA', body: 'click here', user_id: P.lead.id, sender_id: P.lead.id, type: 'role_change',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.sent, 2, 'Ana and Ben; Cy leads it, so is told that instead')
  for (const who of ['ana', 'ben']) {
    const [n, ...rest] = await inbox(who)
    assert.equal(rest.length, 0)
    assert.equal(n.type, 'task_assigned')
    assert.equal(n.title, 'Task Assigned')
    assert.equal(n.body, 'Alice Able assigned you to "Wire the arm"')
    assert.equal(n.sender_id, P.alice.id, 'stamped with the real sender')
    assert.equal(n.read, false)
  }
  for (const who of ['lead', 'cy', 'alice']) assert.deepEqual(await inbox(who), [], `${who} gets nothing`)

  const lead = await notify('alice', { kind: 'task_lead', ref: t.id })
  assert.equal(lead.body.sent, 1)
  assert.equal((await inbox('cy'))[0].body, 'Alice Able made you the lead of "Wire the arm"')
})

test('to narrows the task\'s own list, and can name nobody else', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz', 'Ben Hale'] })
  assert.equal((await notify('alice', { kind: 'task_assigned', ref: t.id, to: ['Ben Hale'] })).body.sent, 1)
  assert.equal((await inbox('ana')).length, 0)
  assert.equal((await inbox('ben')).length, 1)
  const outsider = await notify('alice', { kind: 'task_assigned', ref: t.id, to: ['Lena Lead'] })
  assert.equal(outsider.status, 403)
  assert.equal((await inbox('lead')).length, 0)
})

test('a replay adds nothing; a different task does', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz'] })
  assert.equal((await notify('alice', { kind: 'task_assigned', ref: t.id })).body.sent, 1)
  for (let i = 0; i < 3; i++) assert.equal((await notify('alice', { kind: 'task_assigned', ref: t.id })).body.sent, 0, 'replay')
  assert.equal((await notify('ben', { kind: 'task_assigned', ref: t.id })).body.sent, 0, 'from someone else too')
  const u = await newTask('alice', { assignees: ['Ana Ortiz'] })
  assert.equal((await notify('alice', { kind: 'task_assigned', ref: u.id })).body.sent, 1)
  assert.equal((await inbox('ana')).length, 2)
})

test('guests, other teams, unknown tasks and kinds are refused', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz'] })
  assert.equal((await notify('gus', { kind: 'task_assigned', ref: t.id })).status, 403, 'a guest')
  assert.equal((await notify('vic', { kind: 'task_assigned', ref: t.id })).status, 403, 'another team')
  assert.equal((await notify('ctl', { kind: 'task_completed', ref: t.id })).status, 403, "another team's controller")
  assert.equal((await notify('alice', { kind: 'task_assigned', ref: randomUUID() })).status, 404)
  assert.equal((await notify('alice', { kind: 'free_text', ref: t.id })).status, 400)
  assert.equal((await notify('alice', { kind: 'task_assigned' })).status, 400)
  assert.equal((await h.api('POST', '/functions/v1/notify', { body: { kind: 'task_assigned', ref: t.id } })).status, 401, 'signed out')
  assert.equal((await inbox('ana')).length, 0)
})

test('task_completed: only once it is, to the team\'s people, not guests, team logins or other teams', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz'] })
  assert.equal((await notify('alice', { kind: 'task_completed', ref: t.id })).status, 409)
  assert.equal((await h.rest(P.alice.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { status: 'completed', completed_at: new Date().toISOString() } })).status, 200)
  const r = await notify('alice', { kind: 'task_completed', ref: t.id })
  assert.equal(r.status, 200)
  for (const who of ['lead', 'ana', 'ben', 'cy']) assert.equal((await inbox(who))[0]?.body, 'Alice Able completed "Wire the arm"', who)
  for (const who of ['alice', 'gus', 'tom', 'vic', 'ctl']) assert.deepEqual(await inbox(who), [], `${who} gets nothing`)
  assert.equal((await notify('alice', { kind: 'task_completed', ref: t.id })).body.sent, 0, 'replay')
})

test('role_change: an admin over that person; the roles as they are now say added or removed; their tabs hear it', async () => {
  await clear()
  const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
  const heard = []
  const c = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  await c.setAuth(P.ana.token)
  await new Promise((ok) => c.channel('role-change').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, (p) => heard.push(p.new))
    .subscribe((s) => { if (s === 'SUBSCRIBED') ok() }))
  try {
    assert.equal((await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ana.id}`, { body: { function_tags: ['Programming', 'CAD'] } })).status, 200)
    assert.equal((await notify('alice', { kind: 'role_change', ref: P.ana.id, role: 'CAD' })).status, 403, 'a member')
    assert.equal((await notify('ctl', { kind: 'role_change', ref: P.ana.id, role: 'CAD' })).status, 403, "another team's controller")
    const r = await notify('lead', { kind: 'role_change', ref: P.ana.id, role: 'CAD', action: 'removed' })
    assert.equal(r.status, 200)
    const [n] = await inbox('ana')
    assert.equal(n.type, 'role_change')
    assert.equal(n.title, 'New Role Assigned!', 'added, whatever the request said')
    assert.equal(n.body, "You're now a CAD!")
    assert.deepEqual(JSON.parse(n.data), { role: 'CAD', action: 'added' })
    await sleep(300)
    assert.ok(heard.some((x) => x.type === 'role_change'), 'her open tabs hear it, and re-read her profile (UserContext)')

    await h.rest(P.lead.token, 'PATCH', `/profiles?id=eq.${P.ana.id}`, { body: { function_tags: ['Programming'] } })
    await notify('lead', { kind: 'role_change', ref: P.ana.id, role: 'CAD' })
    assert.equal((await inbox('ana'))[1].body, "You're no longer a CAD.")
    // A visiting team's controller, for their own member.
    assert.equal((await notify('ctl', { kind: 'role_change', ref: P.vic.id, role: 'Programming' })).body.sent, 1)
    assert.equal((await notify('lead', { kind: 'role_change', ref: P.vic.id, role: 'Programming' })).status, 403, 'not ours')
  } finally { c.disconnect() }
})

test('a notification is still its owner\'s only (1.6.1)', async () => {
  await clear()
  const t = await newTask('alice', { assignees: ['Ana Ortiz'] })
  await notify('alice', { kind: 'task_assigned', ref: t.id })
  const [n] = await inbox('ana')
  assert.deepEqual((await h.rest(P.ben.token, 'GET', `/notifications?id=eq.${n.id}`)).body, [])
  await h.rest(P.ben.token, 'PATCH', `/notifications?id=eq.${n.id}`, { body: { read: true } })
  assert.equal((await inbox('ana'))[0].read, false)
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
