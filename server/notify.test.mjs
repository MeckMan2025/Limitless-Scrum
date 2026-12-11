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
