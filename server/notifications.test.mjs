// Notifications are their owner's (server/notificationsRule.js, readRules.js).
//
// On 1.6.0 anyone signed in, a guest or a visiting team included, could read
// every notification (they quote direct messages), mark anyone's read and
// delete them, and realtime pushed every new one to every socket. Here: each
// of the app's own flows still works (the bell, Home's list, mark read, mark
// all read, clear all, User Management's purge), and nobody reaches anyone
// else's.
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
  assert.equal(r.status, 201, `profile ${key}: ${JSON.stringify(r.body)}`)
  P[key] = who
}
const rest = (who, method, path, opts) => h.rest(P[who].token, method, path, opts)
// A notification for `to` from `from`, written the way the server writes
// them (notify.js): browsers can't (see the last test).
async function notify(from, to, text) {
  const { writeNotifications } = await import('./notify.js')
  const [row] = await writeNotifications([{ to: { id: P[to].id }, type: 'message', title: `For ${to}`, body: text, key: randomUUID(), always: true }], { sender: P[from].id })
  assert.ok(row, 'written')
  return row.id
}
const ids = (r) => r.body.map((n) => n.id).sort()
// Straight from the database: is that notification still stored?
const exists = async (id) => (await (await import('./db.js')).pool.query("select 1 from rows where tbl = 'notifications' and id = $1", [id])).rowCount === 1

before(async () => {
  h = await start('scrum-notifications-test-')
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  await person('lead', 'lead@example.org', 'Co-Founder', 'Lena Lead')
  await person('ann', 'ann@example.org', 'Project Manager', 'Ann PM')
  await person('ben', 'ben@example.org', 'Programming', 'Ben Member')
  await person('gus', 'gus@example.org', 'Guest', 'Gus Guest')
  // A visiting team: a member and their full-access controller.
  for (const [key, name] of [['vic', 'Vic Visitor'], ['coach', 'Cody Coach']]) {
    const email = `${key}@example.org`
    assert.equal((await h.rest(P.lead.token, 'POST', '/approved_emails', { body: { email, role: 'teammate', team_number: '1234' } })).status, 201)
    const s = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
    P[key] = { token: s.body.access_token, id: s.body.user.id }
    assert.equal((await rest(key, 'POST', '/profiles', { body: { id: P[key].id, display_name: name } })).status, 201)
  }
  assert.equal((await h.rest(P.lead.token, 'POST', '/team_accounts', { body: { user_id: P.coach.id, team_number: '1234', full_access: true } })).status, 201)
})
after(async () => {
  await (await import('./db.js')).pool.end().catch(() => {})
  await h?.stop()
})

test("nobody reads anyone else's notifications: not a member, a guest or a visiting team", async () => {
  const secret = await notify('ben', 'ann', 'DM from Ben: the secret plan')
  for (const who of ['ben', 'gus', 'vic', 'coach']) {
    assert.deepEqual((await rest(who, 'GET', '/notifications')).body, [], `${who}: all`)
    assert.deepEqual((await rest(who, 'GET', `/notifications?user_id=eq.${P.ann.id}`)).body, [], `${who}: Ann's by user_id`)
    assert.deepEqual((await rest(who, 'GET', `/notifications?id=eq.${secret}`)).body, [], `${who}: by id`)
  }
  assert.deepEqual(ids(await rest('ann', 'GET', '/notifications')), [secret], 'Ann sees hers')
})

test("the bell and Home's list: your own, newest first, unread only for Home", async () => {
  const a = await notify('lead', 'ben', 'one')
  const b = await notify('ann', 'ben', 'two')
  const bell = await rest('ben', 'GET', `/notifications?user_id=eq.${P.ben.id}&select=*&order=created_at.desc&limit=20`)
  assert.deepEqual(ids(bell), [a, b].sort())
  const home = await rest('ben', 'GET', `/notifications?user_id=eq.${P.ben.id}&read=not.is.true&select=*&order=created_at.desc&limit=30`)
  assert.deepEqual(ids(home), [a, b].sort())
})

test('mark read, mark all read and clear all work on your own, and touch nobody else\'s', async () => {
  const anns = await notify('lead', 'ann', 'for Ann')
  const mine = await notify('lead', 'gus', 'for Gus 1')
  await notify('lead', 'gus', 'for Gus 2')
  // Gus marks one read (the bell's and Home's markRead).
  const one = await rest('gus', 'PATCH', `/notifications?id=eq.${mine}`, { body: { read: true } })
  assert.equal(one.status, 200)
  assert.equal(one.body[0].read, true)
  // Gus tries Ann's: as good as not there.
  const theirs = await rest('gus', 'PATCH', `/notifications?id=eq.${anns}`, { body: { read: true } })
  assert.deepEqual(theirs.body, [])
  assert.equal((await rest('ann', 'GET', `/notifications?id=eq.${anns}`)).body[0].read, false, "Ann's stays unread")
  // Mark all read, the bell's way.
  assert.equal((await rest('gus', 'PATCH', `/notifications?user_id=eq.${P.gus.id}&read=eq.false`, { body: { read: true } })).status, 200)
  assert.ok((await rest('gus', 'GET', '/notifications')).body.every((n) => n.read === true))
  // A notification can't be handed to someone else.
  assert.equal((await rest('gus', 'PATCH', `/notifications?id=eq.${mine}`, { body: { user_id: P.ann.id } })).status, 403)
  // Clear all, the bell's way, and a try at Ann's.
  assert.equal((await rest('gus', 'DELETE', `/notifications?user_id=eq.${P.gus.id}`)).status, 200)
  assert.deepEqual((await rest('gus', 'GET', '/notifications')).body, [])
  assert.deepEqual((await rest('gus', 'DELETE', `/notifications?id=eq.${anns}`)).body, [])
  assert.equal(await exists(anns), true, "Ann's is still there")
})

test("a browser can't write one: not for someone else, itself, or by upsert", async () => {
  const anns = await notify('lead', 'ann', 'original')
  const r = await rest('ben', 'POST', '/notifications', {
    body: { id: anns, user_id: P.ann.id, title: 'changed', body: 'forged', read: true },
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
  })
  assert.equal(r.status, 403)
  assert.equal((await rest('ann', 'GET', `/notifications?id=eq.${anns}`)).body[0].body, 'original')
  for (const [who, to] of [['ben', 'ann'], ['ben', 'ben'], ['lead', 'ben'], ['coach', 'vic']]) {
    const forged = { id: randomUUID(), user_id: P[to].id, title: 'Task Assigned', body: 'Lena Lead assigned you to "Free pizza"', sender_id: P.lead.id, type: 'task_assigned' }
    assert.equal((await rest(who, 'POST', '/notifications', { body: forged })).status, 403, `${who} for ${to}`)
    assert.equal(await exists(forged.id), false)
  }
  assert.equal((await rest('ben', 'POST', '/notifications', { body: [{ user_id: P.ann.id, title: 'x' }, { user_id: P.ben.id, title: 'y' }] })).status, 403, 'a batch')
})

test("User Management's purge: an admin clears a removed account's notifications, and nobody else's", async () => {
  await person('leaving', 'leaving@example.org', 'Programming', 'Lee Leaving')
  const leavings = await notify('ann', 'leaving', 'x')
  const bens = await notify('ann', 'ben', 'y')
  const leads = await notify('ben', 'lead', 'z')
  // A live member's, a Co-Founder's: not even a lead's to clear (review: any
  // admin, student co-leads included, could delete anyone's).
  assert.deepEqual((await rest('ann', 'DELETE', `/notifications?user_id=eq.${P.ben.id}`)).body, [], "a PM can't clear a member's")
  assert.deepEqual((await rest('ann', 'DELETE', `/notifications?user_id=eq.${P.lead.id}`)).body, [], "nor a Co-Founder's")
  assert.deepEqual((await rest('coach', 'DELETE', `/notifications?user_id=eq.${P.ben.id}`)).body, [], 'nor a visiting controller')
  assert.equal(await exists(bens), true)
  assert.equal(await exists(leads), true)
  // The account goes (admin-delete-user), then the purge, as User Management does it.
  const gone = await h.api('POST', '/functions/v1/admin-delete-user', { auth: P.lead.token, body: { userId: P.leaving.id } })
  assert.equal(gone.status, 200, JSON.stringify(gone.body))
  assert.deepEqual((await rest('ben', 'DELETE', `/notifications?user_id=eq.${P.leaving.id}`)).body, [], 'a member purges nobody')
  assert.equal(await exists(leavings), true)
  assert.equal((await rest('ann', 'DELETE', `/notifications?user_id=eq.${P.leaving.id}`)).body.length, 1, 'an admin clears what the removed account left')
  assert.equal(await exists(leavings), false)
})

test('realtime: a new notification reaches its owner only', async () => {
  const { RealtimeClient } = await import('../node_modules/@supabase/realtime-js/dist/main/index.js')
  const clients = []
  const listen = async (who) => {
    const client = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
    clients.push(client)
    await client.setAuth(P[who].token)
    const got = []
    let wake = () => {}
    await new Promise((ok, fail) => {
      client.channel(`n-${who}-${Math.random()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, (p) => { got.push(p); wake() })
        .subscribe((status) => (status === 'SUBSCRIBED' ? ok() : (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && fail(new Error(status))))
    })
    // Resolves once something matching has arrived, or fails after 10 s.
    const waitFor = (pred) => new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`${who}: nothing matching in 10 s`)), 10000)
      const check = () => { if (got.some(pred)) { clearTimeout(t); ok() } }
      wake = check; check()
    })
    return { got, waitFor }
  }
  try {
    const [ann, ben, vic] = await Promise.all([listen('ann'), listen('ben'), listen('vic')])
    // Made by the server, as the app's are: a role given, to that person.
    const give = (by, to, tags) => rest(by, 'PATCH', `/profiles?id=eq.${P[to].id}`, { body: { function_tags: tags } })
    const roleFor = (to) => (p) => p.new?.type === 'role_change' && p.new?.user_id === P[to].id
    assert.equal((await give('lead', 'ann', ['Project Manager', 'CAD'])).status, 200)
    await ann.waitFor(roleFor('ann'))
    // One for each of the others, after Ann's: when it reaches them, Ann's
    // would have come first on the same socket, had it been sent.
    assert.equal((await give('lead', 'ben', ['Programming', 'CAD'])).status, 200)
    assert.equal((await give('coach', 'vic', ['CAD'])).status, 200)
    await ben.waitFor(roleFor('ben'))
    await vic.waitFor(roleFor('vic'))
    for (const [who, l] of [['ben', ben], ['vic', vic]]) {
      assert.ok(l.got.length >= 1 && l.got.every((p) => (p.new ?? p.old)?.user_id === P[who].id), `${who} hears only their own`)
    }
  } finally {
    for (const c of clients) c.disconnect()
  }
})
