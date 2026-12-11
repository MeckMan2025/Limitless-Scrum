// Who a profile is. A rename moves the rows that record that person by name
// (renameCascade.js), in the same save, on their own team only. A profile's
// email is its sign-in's (db.js).
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { start } from './test-harness.mjs'

let h
const P = {}

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = { ...who, name }
}
const put = async (who, table, row) => {
  const r = await h.rest(who.token, 'POST', `/${table}`, { body: { id: randomUUID(), ...row } })
  assert.equal(r.status, 201, `${table}: ${JSON.stringify(r.body)}`)
  return r.body[0]
}
const read = async (table, id) => (await h.rest(P.captain.token, 'GET', `/${table}?id=eq.${id}`)).body[0]

before(async () => {
  h = await start('scrum-identity-test-')
  // For the tests that reach the store directly (db.js reads these on import).
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  await person('captain', 'captain@example.org', 'Team Lead', 'Tia Captain')
  await person('member', 'member@example.org', 'Programming', 'Mo Member')
})
after(async () => { await h?.stop() })

test('renaming moves attendance, tasks, notices and suggestions to the new name; other names and other teams stay', async () => {
  const att = await put(P.captain, 'attendance_records', { username: 'Mo Member', date: '2026-12-01', status: 'present', marked_by: 'Tia Captain' })
  const task = await put(P.member, 'tasks', { title: 'Wire the arm', assignee: 'Mo Member', assignees: ['Tia Captain', 'Mo Member'], lead: 'Mo Member' })
  const notice = await put(P.member, 'absence_notices', { username: 'Mo Member', date: '2026-12-09', reason: 'exam' })
  const idea = await put(P.member, 'suggestions', { author: 'Mo Member', text: 'More snacks' })
  const someoneElse = await put(P.member, 'tasks', { title: 'Not mine', assignee: 'Mo Membership', assignees: ['Mo Membership'] })
  // Another team's task: written straight to the store (a home member can't
  // reach another team's rows, teamScope.js).
  const db = await import('./db.js')
  const elsewhere = { id: randomUUID(), title: 'Their Mo', assignee: 'Mo Member', owner_team: '1234' }
  await db.putRow(db.pool, 'tasks', elsewhere)

  const r = await h.rest(P.member.token, 'PATCH', `/profiles?id=eq.${P.member.id}`, { body: { display_name: 'Moe Member' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))

  assert.equal((await read('attendance_records', att.id)).username, 'Moe Member')
  assert.equal((await read('attendance_records', att.id)).marked_by, 'Tia Captain')
  const t = await read('tasks', task.id)
  assert.equal(t.assignee, 'Moe Member')
  assert.equal(t.lead, 'Moe Member')
  assert.deepEqual(t.assignees, ['Tia Captain', 'Moe Member'])
  assert.equal((await read('absence_notices', notice.id)).username, 'Moe Member')
  assert.equal((await read('suggestions', idea.id)).author, 'Moe Member')
  assert.equal((await read('tasks', someoneElse.id)).assignee, 'Mo Membership', 'only an exact match moves')
  const far = (await db.pool.query("select data from rows where tbl = 'tasks' and id = $1", [elsewhere.id])).rows[0]?.data
  assert.ok(far, 'the other team task is still there'); assert.equal(far.assignee, 'Mo Member', "another team's Mo keeps the name")
})

test('a recorder renaming moves marked_by on what they recorded', async () => {
  const att = await put(P.captain, 'attendance_records', { username: 'Moe Member', date: '2026-12-02', status: 'present', marked_by: 'Tia Captain' })
  const r = await h.rest(P.captain.token, 'PATCH', `/profiles?id=eq.${P.captain.id}`, { body: { display_name: 'Tia Lead' } })
  assert.equal(r.status, 200)
  const a = await read('attendance_records', att.id)
  assert.equal(a.marked_by, 'Tia Lead')
  assert.equal(a.username, 'Moe Member')
})

// ---- profiles.email (db.js) ----------------------------------------------------

test("a profile's email is its sign-in's, whatever the writer sends, and start-up fills in old ones", async () => {
  const who = await h.signup('Cara.Case@Example.org', 'Programming')
  const made = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: 'Cara Case', email: 'boss@example.org' } })
  assert.equal(made.status, 201)
  assert.equal(made.body[0].email, 'cara.case@example.org', 'stamped from the sign-in on create')
  const changed = await h.rest(who.token, 'PATCH', `/profiles?id=eq.${who.id}`, { body: { email: 'boss@example.org' } })
  assert.equal(changed.body[0].email, 'cara.case@example.org', 'and kept on every write')

  // A profile from before the stamp: no email. Start-up's backfill fills it,
  // and running it again changes nothing.
  const db = await import('./db.js')
  await db.pool.query(`update rows set data = data - 'email' where tbl = 'profiles' and id = $1`, [String(P.member.id)])
  assert.equal((await read('profiles', P.member.id)).email, undefined)
  assert.ok(await db.backfillProfileEmails() >= 1)
  assert.equal((await read('profiles', P.member.id)).email, 'member@example.org')
  assert.equal(await db.backfillProfileEmails(), 0, 'idempotent')
  await db.pool.end()
})
