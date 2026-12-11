// Write limits (writeLimits.js) and the audit log (audit.js), against a real server.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { start } from './test-harness.mjs'

let h, db
let out = ''
const P = {}
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)
const audit = (...args) => JSON.parse(h.cli('audit', '--json', ...args))
const count = async (tbl) => Number((await db.query('select count(*) from scrum.rows where tbl = $1', [tbl])).rows[0].count)
const put = (tbl, id, data) => db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)', [tbl, id, JSON.stringify({ id, ...data })])
const suggestions = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: `${tag}-${i}`, author: 'Lena Lead', text: `idea ${tag} ${i}` }))

before(async () => {
  h = await start('scrum-audit-test-')
  h.server.stdout.on('data', (d) => { out += d })
  db = new pg.Pool({ host: h.env.PGHOST, port: Number(h.env.PGPORT), user: h.env.PGUSER, database: h.env.PGDATABASE, max: 2 })
  for (const [k, roles, name] of [['lead', 'Co-Founder', 'Lena Lead'], ['ben', 'Programming', 'Ben Member']]) {
    P[k] = { ...(await h.signup(`${k}@example.org`, roles)), name }
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
})
after(async () => { await db?.end(); await h?.stop() })

test('a PATCH or DELETE that names no rows is refused on any table, and changes nothing', async () => {
  assert.equal((await as('lead')('POST', '/suggestions', { body: suggestions(3, 'nf') })).status, 201)
  for (const path of ['/suggestions', '/suggestions?select=id', '/suggestions?order=created_at.desc&limit=100', '/tasks', '/fun_quotes?select=*']) {
    const d = await as('lead')('DELETE', path)
    assert.equal(d.status, 400, `DELETE ${path}`); assert.match(d.body.message, /Say which rows/)
    assert.equal((await as('lead')('PATCH', path, { body: { text: 'gone' } })).status, 400, `PATCH ${path}`)
  }
  const left = (await as('lead')('GET', '/suggestions?id=like.nf-*&select=id,text')).body
  assert.equal(left.length, 3); assert.ok(left.every((r) => r.text.startsWith('idea')))
  // With a filter, as the app always sends: fine.
  assert.equal((await as('lead')('DELETE', '/suggestions?id=eq.nf-0')).status, 200)
  assert.equal((await as('lead')('PATCH', '/suggestions?id=eq.nf-1', { body: { text: 'changed' } })).status, 200)
})

test('a DELETE of more than 50 rows is refused whole; 50 go', async () => {
  assert.equal((await as('lead')('POST', '/suggestions', { body: suggestions(55, 'cap') })).status, 201)
  const all = await as('lead')('DELETE', '/suggestions?id=like.cap-*')
  assert.equal(all.status, 400); assert.match(all.body.message, /55 rows.*at most 50/)
  assert.equal((await as('lead')('DELETE', '/suggestions?team_number=is.null')).status, 400, 'nor the whole team')
  assert.equal((await as('lead')('GET', '/suggestions?id=like.cap-*&select=id')).body.length, 55, 'nothing removed')
  const fifty = suggestions(50, 'cap').map((s) => s.id).join(',')
  const ok = await as('lead')('DELETE', `/suggestions?id=in.(${fifty})`)
  assert.equal(ok.status, 200); assert.equal(ok.body.length, 50)
  assert.equal((await as('lead')('GET', '/suggestions?id=like.cap-*&select=id')).body.length, 5)
})

test('polls: more than 50 at once are refused too', async () => {
  const before = (await as('lead')('GET', '/polls?select=id')).body.length
  const polls = Array.from({ length: 51 }, (_, i) => ({ question: `Q${i}?`, options: ['a', 'b'] }))
  assert.equal((await as('lead')('POST', '/polls', { body: polls })).status, 201)
  const r = await as('lead')('DELETE', '/polls?question=like.Q*')
  assert.equal(r.status, 400); assert.match(r.body.message, /at most 50/)
  assert.equal((await as('lead')('GET', '/polls?select=id')).body.length, before + 51)
  assert.equal((await as('lead')('DELETE', '/polls?question=eq.Q0%3F')).status, 200)
})

test('announcements: more than 50 at once are refused too', async () => {
  for (let i = 0; i < 51; i++) assert.equal((await as('lead')('POST', '/home_announcements', { body: { body: `Note ${i}` } })).status, 201)
  const r = await as('lead')('DELETE', '/home_announcements?body=like.Note*')
  assert.equal(r.status, 400); assert.match(r.body.message, /at most 50/)
  assert.equal((await as('lead')('GET', '/home_announcements?body=like.Note*&select=id')).body.length, 51)
})

test("the app's own bulk deletes still work: chat expiry, a hub's messages, an inbox", async () => {
  const old = new Date(Date.now() - 30 * 3600e3).toISOString()
  for (let i = 0; i < 60; i++) await put('messages', `old-${i}`, { channel: 'chat-all', team_number: null, created_at: old, text: 'hi', user_id: P.ben.id })
  for (let i = 0; i < 3; i++) await put('messages', `new-${i}`, { channel: 'chat-all', team_number: null, created_at: new Date().toISOString(), text: 'hi', user_id: P.ben.id })
  const cutoff = new Date(Date.now() - 24 * 3600e3).toISOString()
  // A day's worth of the team's chat is not expiry.
  assert.equal((await as('ben')('DELETE', `/messages?team_number=is.null&created_at=lt.${new Date().toISOString()}`)).status, 400)
  const exp = await as('ben')('DELETE', `/messages?team_number=is.null&created_at=lt.${cutoff}`)
  assert.equal(exp.status, 200, JSON.stringify(exp.body)); assert.equal(exp.body.length, 60)
  assert.equal((await as('lead')('GET', '/messages?select=id')).body.length, 3, "today's stay")

  // A deleted hub's messages (AllianceHubs.jsx): one channel, by a lead.
  for (let i = 0; i < 60; i++) await put('messages', `hub-${i}`, { channel: 'alliance-h1', team_number: null, created_at: new Date().toISOString(), text: 'x', user_id: P.ben.id })
  const hub = await as('lead')('DELETE', '/messages?channel=eq.alliance-h1')
  assert.equal(hub.status, 200, JSON.stringify(hub.body)); assert.equal(hub.body.length, 60)

  for (let i = 0; i < 70; i++) await put('notifications', `n-${i}`, { user_id: P.ben.id, read: false, title: 't' })
  const inbox = await as('ben')('DELETE', `/notifications?user_id=eq.${P.ben.id}`)
  assert.equal(inbox.status, 200, JSON.stringify(inbox.body)); assert.equal(inbox.body.length, 70)
})

test('every write is recorded: who, which rows, and what a delete removed', async () => {
  const entries = audit('--table', 'suggestions', '--method', 'DELETE')
  assert.ok(entries.length && entries.every((e) => e.target === 'suggestions' && e.method === 'DELETE'), 'only what was asked for')
  const big = entries.find((e) => e.status === 200 && e.row_count === 50)
  assert.ok(big, JSON.stringify(entries.map((e) => [e.status, e.row_count])))
  assert.equal(big.caller, P.lead.id); assert.equal(big.name, 'Lena Lead'); assert.equal(big.team, null)
  assert.equal(big.row_ids.length, 50); assert.ok(big.row_ids.includes('cap-0'))
  assert.equal(big.deleted.length, 50); assert.equal(big.deleted.find((r) => r.id === 'cap-7').text, 'idea cap 7')
  // Refused ones too, with nothing changed.
  const refused = entries.filter((e) => e.status === 400)
  assert.ok(refused.length >= 3); assert.ok(refused.every((e) => e.row_count === 0 && e.deleted === null))
  // Inserts and changes, with their ids; reads are not recorded.
  const posts = audit('--table', 'suggestions', '--method', 'POST')
  assert.ok(posts.some((e) => e.row_count === 55 && e.row_ids.includes('cap-54')))
  const patch = audit('--table', 'suggestions', '--method', 'PATCH').find((e) => e.status === 200)
  assert.deepEqual(patch.row_ids, ['nf-1']); assert.equal(patch.deleted, null)
  assert.equal(audit('--method', 'GET').length, 0)
  // Other tables, filters, and the account tools at /functions/v1.
  assert.ok(audit('--table', 'notifications').some((e) => e.caller === P.ben.id && e.row_count === 70))
  assert.ok(audit('--caller', 'Ben Member').every((e) => e.caller === P.ben.id))
  assert.equal((await h.api('POST', '/functions/v1/send-push', { auth: P.ben.token, body: {} })).status, 200)
  assert.ok(audit('--table', 'fn:send-push').some((e) => e.caller === P.ben.id))
  // Uploads and the suggestion agent's writes; no key, no caller.
  await h.api('DELETE', '/storage/v1/object/avatars/nothing.png', { auth: P.ben.token })
  assert.ok(audit('--table', 'storage:avatars').some((e) => e.caller === P.ben.id && e.method === 'DELETE'))
  assert.equal((await h.api('POST', '/agent/v1/notify', { body: {} })).status, 401)
  assert.ok(audit('--method', 'POST').some((e) => e.target.startsWith('agent:') && e.status === 401 && e.caller === null))
  // The text form, newest first.
  const text = h.cli('audit', '--table', 'suggestions', '--since', '1h', '--rows')
  assert.match(text, /DELETE suggestions {2}200 {2}Lena Lead .* rows=50 {2}cap-/)
  assert.match(text, /deleted: \{.*"id":"cap-0"/)
  assert.throws(() => h.cli('audit', '--bogus'), /Unknown option/)
  // And one line each in the server's log.
  assert.match(out, new RegExp(`audit DELETE suggestions 200 by ${P.lead.id} \\(Lena Lead\\) rows=50 \\[cap-\\d+,.*\\] deleted=50`))
  assert.match(out, /audit DELETE suggestions 400 by \S+ \(Lena Lead\) rows=0\n/)
})

test('the audit log is out of reach over REST', async () => {
  assert.ok(audit().length > 10)
  for (const k of ['lead', 'ben']) {
    const r = await as(k)('GET', '/audit_log')
    assert.equal(r.status, 200); assert.deepEqual(r.body, [], 'REST tables live in rows; the log does not')
  }
  // Writing "audit_log" makes an ordinary row elsewhere, never an entry.
  await as('lead')('POST', '/audit_log', { body: { id: 'fake', method: 'DELETE', target: 'suggestions' } })
  const { rows } = await db.query(`select count(*) from scrum.audit_log where target = 'suggestions' and caller is null`)
  assert.equal(Number(rows[0].count), 0)
  assert.equal(await count('audit_log') <= 1, true)
})

test('entries over 90 days old are purged', async () => {
  await db.query(`insert into scrum.audit_log (ts, method, target) values (now() - interval '91 days', 'DELETE', 'old'), (now() - interval '89 days', 'DELETE', 'recent')`)
  for (const k of ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE']) process.env[k] = h.env[k]
  const { purgeAudit, KEEP_DAYS } = await import('./audit.js')
  const { pool } = await import('./db.js')
  try {
    assert.equal(KEEP_DAYS, 90)
    assert.ok(await purgeAudit() >= 1)
    const left = (await db.query(`select target from scrum.audit_log where target in ('old', 'recent')`)).rows.map((r) => r.target)
    assert.deepEqual(left, ['recent'])
  } finally { await pool.end() }
})
