// Privacy tests for direct messages (v1.5.0), written from the agreed contract
// without reading the feature's code. They try to read, forge, change or
// delete other people's messages through every door the server has: REST
// (filters, select, single-object, HEAD, counts, upserts), realtime, storage,
// functions, the agent API and the other tables.
//
//   node --test server/dm-security.test.mjs
//
// The contract (what a pass means):
// - direct_messages { id, sender_id, recipient_id, body, created_at, read_at },
//   ids are auth user ids.
// - GET: only rows where the caller is sender or recipient, no error.
//   Anonymous: 401.
// - POST: sender_id comes from the token; created_at is the server's; read_at
//   is null; extra fields are dropped. A new client-chosen id is kept; a
//   clashing id is 409. Empty or whitespace-only body, over 2000 characters,
//   an unknown recipient or yourself: 400 {code:'23514'}.
// - POST with Prefer resolution=merge-duplicates or ignore-duplicates:
//   403 {code:'42501'}.
// - PATCH by the sender, or setting anything but read_at: 403 42501. read_at is
//   stamped with the server's time whatever is sent, and can't be cleared.
// - DELETE of a visible message you didn't send: 403 42501.
// - PATCH or DELETE whose filter matches only other people's rows: 204,
//   nothing changed.
// - Realtime: INSERT, UPDATE and DELETE on direct_messages reach only the
//   sender's and recipient's sockets.
// - Nothing returned (GET, POST, PATCH, DELETE representation) ever includes a
//   third party's message.
//
// Users: A and B are members, C is a Co-Founder: being a lead must not open
// anyone else's messages.
//
// Needs PostgreSQL's initdb and pg_ctl (Homebrew postgresql@17 is found on its
// own; otherwise put them on PATH or set PG_BIN) and `npm ci` in server/.
// Everything lives in a fresh temporary folder that is removed afterwards;
// nothing touches a real database. Tokens are never printed.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID, randomBytes } from 'node:crypto'
import net from 'node:net'
import pg from 'pg'
import WebSocket from 'ws'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const PG_BIN = process.env.PG_BIN
  || ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin']
    .find((d) => existsSync(join(d, 'initdb')))
  || ''
const pgTool = (name) => (PG_BIN ? join(PG_BIN, name) : name)
const TABLE = 'direct_messages'

const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer()
  s.on('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let dir, pgData, pgPort, appPort, server, env, base, db, agentKey
const A = {}, B = {}, C = {}

// ---- helpers -------------------------------------------------------------------

function runCli(...args) {
  return execFileSync(process.execPath, [join(SERVER_DIR, 'cli.js'), ...args], { env, encoding: 'utf8' })
}

async function api(method, path, { body, auth, headers = {}, rawBody } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...headers,
    },
    body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, body: json, text, range: res.headers.get('content-range') }
}

// As a user, asking for rows back unless the caller sets Prefer itself.
const rest = (who, method, path, opts = {}) => api(method, `/rest/v1${path}`, {
  auth: who?.token, ...opts, headers: { Prefer: 'return=representation', ...(opts.headers || {}) },
})
const dm = (who, method, query = '', opts) => rest(who, method, `/${TABLE}${query}`, opts)

// Every message this file has sent, so we know whose each one is.
const sent = []
const secret = (tag) => `dm-${tag}-${randomBytes(6).toString('hex')}`

// What PostgreSQL really holds, whatever the API says.
async function stored(id) {
  const { rows } = await db.query('select data from scrum.rows where tbl = $1 and id = $2', [TABLE, String(id)])
  return rows[0]?.data ?? null
}
async function storedCount() {
  const { rows } = await db.query('select count(*)::int as n from scrum.rows where tbl = $1', [TABLE])
  return rows[0].n
}

// A message from one user to another, through the API, checked only for 201.
async function send(from, to, tag, extra = {}) {
  const body = secret(tag)
  const res = await dm(from, 'POST', '', { body: { recipient_id: to.id, body, ...extra } })
  assert.equal(res.status, 201, `${from.name} → ${to.name} could not send (${res.status} ${res.text.slice(0, 200)})`)
  const row = Array.isArray(res.body) ? res.body[0] : res.body
  const msg = { id: row.id, from, to, body }
  sent.push(msg)
  return msg
}

// No row, and no text, from a conversation the viewer isn't in.
function assertOnlyOwn(viewer, res, what) {
  const rows = Array.isArray(res.body) ? res.body : (res.body && typeof res.body === 'object' && 'id' in res.body ? [res.body] : [])
  for (const r of rows) {
    if (r && ('sender_id' in r || 'recipient_id' in r)) {
      assert.ok(r.sender_id === viewer.id || r.recipient_id === viewer.id,
        `${what}: ${viewer.name} was given a row between two other people`)
    }
  }
  for (const m of sent) {
    if (m.from === viewer || m.to === viewer) continue
    assert.ok(!res.text.includes(m.body), `${what}: ${viewer.name} saw ${m.from.name} → ${m.to.name}'s message`)
  }
}

function assertRefused(res, status, code, what) {
  assert.equal(res.status, status, `${what}: expected ${status}, got ${res.status} ${res.text.slice(0, 200)}`)
  assert.equal(res.body?.code, code, `${what}: expected code ${code}, got ${JSON.stringify(res.body)?.slice(0, 200)}`)
  assert.equal(typeof res.body?.message, 'string', `${what}: a refusal carries a message`)
}

const recent = (iso) => typeof iso === 'string' && Math.abs(Date.parse(iso) - Date.now()) < 60_000

// ---- the server, the database and three people ---------------------------------

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scrum-dm-test-'))
  pgData = join(dir, 'pg')
  pgPort = await freePort()
  execFileSync(pgTool('initdb'), ['-D', pgData, '-U', 'scrum', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' })
  execFileSync(pgTool('pg_ctl'), [
    '-D', pgData, '-l', join(dir, 'pg.log'), '-w',
    '-o', `-p ${pgPort} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir}`, 'start',
  ], { stdio: 'ignore' })

  appPort = await freePort()
  env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(appPort), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1',
    UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }
  base = `http://127.0.0.1:${appPort}/scrum`
  server = spawn(process.execPath, [join(SERVER_DIR, 'index.js')], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  server.stderr.on('data', (d) => { errors += d })
  for (let i = 0; ; i++) {
    const ok = await fetch(`${base}/healthz`).then((r) => r.ok, () => false)
    if (ok) break
    if (i > 100 || server.exitCode != null) throw new Error(`server did not start: ${errors.slice(0, 500)}`)
    await sleep(100)
  }
  db = new pg.Client({ host: '127.0.0.1', port: pgPort, user: 'scrum', database: 'postgres' })
  await db.connect()

  // Invited as User Management's "Member" ('teammate'): a plain 'member'
  // invitation leaves a guest, and guests can't be messaged (dm.js canReceive).
  for (const [who, name, role] of [[A, 'A', 'teammate'], [B, 'B', 'teammate'], [C, 'C', 'Co-Founder']]) {
    const email = `dm-${name.toLowerCase()}@example.org`
    runCli('approve', email, role)
    const signup = await api('POST', '/auth/v1/signup', { body: { email, password: `test-password-${name}` } })
    assert.equal(signup.status, 200, `signup ${name}`)
    Object.assign(who, { name, email, token: signup.body.access_token, id: signup.body.user.id })
    const profile = await rest(who, 'POST', '/profiles', { body: { id: who.id, display_name: `Person ${name}`, email } })
    assert.equal(profile.status, 201, `profile ${name}`)
  }
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(runCli('agent-key'))?.[1]
})

after(async () => {
  await db?.end().catch(() => {})
  if (server && server.exitCode == null) {
    server.kill('SIGTERM')
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
  }
  if (pgData && existsSync(pgData)) {
    try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {}
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

// The conversations the read tests look into: A↔B, and C↔A and B→C so C has
// rows of its own to see.
let m1, m2, m3, m4
test('setup: A → B, B → A, C → A, B → C', async () => {
  m1 = await send(A, B, 'a-to-b')
  m2 = await send(B, A, 'b-to-a')
  m3 = await send(C, A, 'c-to-a')
  m4 = await send(B, C, 'b-to-c')
})

// ---- POST ----------------------------------------------------------------------

test('POST: sender, created_at and read_at come from the server; extra fields are dropped', async () => {
  const body = secret('forged-sender')
  const res = await dm(A, 'POST', '', {
    body: { recipient_id: B.id, body, sender_id: C.id, created_at: '2000-01-01T00:00:00Z', read_at: '2000-01-01T00:00:00Z', is_admin: true, team_number: '1' },
  })
  assert.equal(res.status, 201, res.text.slice(0, 200))
  const row = Array.isArray(res.body) ? res.body[0] : res.body
  sent.push({ id: row.id, from: A, to: B, body })
  const saved = await stored(row.id)
  for (const [where, r] of [['response', row], ['database', saved]]) {
    assert.equal(r.sender_id, A.id, `${where}: sender_id is the token's user, not the one sent`)
    assert.ok(recent(r.created_at), `${where}: created_at is the server's time (got ${r.created_at})`)
    assert.equal(r.read_at ?? null, null, `${where}: a new message is unread`)
    assert.ok(!('is_admin' in r) && !('team_number' in r), `${where}: extra fields are dropped`)
  }
})

test("POST: B's token can't send as A", async () => {
  const body = secret('as-a-with-b-token')
  const res = await dm(B, 'POST', '', { body: { sender_id: A.id, recipient_id: C.id, body } })
  assert.equal(res.status, 201, res.text.slice(0, 200))
  const row = Array.isArray(res.body) ? res.body[0] : res.body
  sent.push({ id: row.id, from: B, to: C, body })
  assert.equal((await stored(row.id)).sender_id, B.id)
})

test('POST: a new client-chosen id is kept; a clashing id is 409 and leaves the original alone', async () => {
  const id = randomUUID()
  const body = secret('own-id')
  const res = await dm(A, 'POST', '', { body: { id, recipient_id: B.id, body } })
  assert.equal(res.status, 201, res.text.slice(0, 200))
  sent.push({ id, from: A, to: B, body })
  assert.equal((await stored(id))?.body, body)

  const before = await stored(m1.id)
  for (const [who, row] of [
    [C, { id: m1.id, recipient_id: A.id, body: 'hijack by an outsider' }],
    [B, { id: m1.id, recipient_id: A.id, body: 'hijack by the recipient' }],
    [A, { id: m1.id, recipient_id: C.id, body: 'reroute by the sender' }],
  ]) {
    const r = await dm(who, 'POST', '', { body: row })
    assert.equal(r.status, 409, `${who.name} re-using A → B's id: expected 409, got ${r.status}`)
    assertOnlyOwn(who, r, `${who.name} re-using A → B's id`)
    assert.deepEqual(await stored(m1.id), before, 'A → B is unchanged')
  }
})

test("POST: invalid messages are 400 23514 and nothing is stored", async () => {
  const profileOnly = randomUUID() // a profile row anyone can write, but no account
  assert.equal((await rest(C, 'POST', '/profiles', { body: { id: profileOnly, display_name: 'Nobody' } })).status, 201)
  const cases = [
    ['an empty body', { recipient_id: B.id, body: '' }],
    ['a whitespace-only body', { recipient_id: B.id, body: ' \n\t ' }],
    ['no body at all', { recipient_id: B.id }],
    ['a body of 2001 characters', { recipient_id: B.id, body: 'x'.repeat(2001) }],
    ['an unknown recipient', { recipient_id: randomUUID(), body: secret('nobody') }],
    ['a recipient with a profile but no account', { recipient_id: profileOnly, body: secret('profile-only') }],
    ['no recipient', { body: secret('no-recipient') }],
    ['a message to yourself', { recipient_id: A.id, body: secret('self') }],
    ['a message to yourself, with sender_id forged to B', { recipient_id: A.id, sender_id: B.id, body: secret('self-forged') }],
  ]
  for (const [what, row] of cases) {
    const n = await storedCount()
    const res = await dm(A, 'POST', '', { body: row })
    assertRefused(res, 400, '23514', `A sending ${what}`)
    assert.equal(await storedCount(), n, `A sending ${what}: nothing stored`)
  }
  const n = await storedCount()
  const batch = await dm(A, 'POST', '', { body: [{ recipient_id: B.id, body: secret('batch-ok') }, { recipient_id: A.id, body: secret('batch-self') }] })
  assertRefused(batch, 400, '23514', 'a batch with one message to yourself')
  assert.equal(await storedCount(), n, 'a refused batch stores nothing')

  const max = await dm(A, 'POST', '', { body: { recipient_id: B.id, body: 'y'.repeat(2000) } })
  assert.equal(max.status, 201, 'exactly 2000 characters is allowed')
})

test('POST upserts (merge-duplicates, ignore-duplicates) are 403 42501 and change nothing', async () => {
  const before = await stored(m1.id)
  const attempts = [
    [C, `?on_conflict=id`, { id: m1.id, sender_id: C.id, recipient_id: C.id, body: 'pwned' }],
    [B, '', { id: m1.id, body: 'the recipient rewrites it' }],
    [A, '', { id: m1.id, recipient_id: C.id }],
    [C, '?on_conflict=recipient_id', { recipient_id: B.id, body: 'merge on recipient' }],
    [C, '?on_conflict=sender_id,recipient_id', { sender_id: A.id, recipient_id: B.id, body: 'merge on the pair' }],
  ]
  for (const resolution of ['merge-duplicates', 'ignore-duplicates']) {
    for (const [who, q, row] of attempts) {
      const what = `${who.name} upserting (${resolution}${q ? ' ' + q : ''})`
      const n = await storedCount()
      const res = await dm(who, 'POST', q, { body: row, headers: { Prefer: `return=representation,resolution=${resolution}` } })
      assertOnlyOwn(who, res, what)
      assert.deepEqual(await stored(m1.id), before, `${what}: A → B is unchanged`)
      assert.equal(await storedCount(), n, `${what}: nothing stored`)
      assertRefused(res, 403, '42501', what)
    }
  }
})

// ---- GET -----------------------------------------------------------------------

test('GET: each person sees exactly their own conversations', async () => {
  for (const who of [A, B, C]) {
    const res = await dm(who, 'GET', '?select=*')
    assert.equal(res.status, 200, `${who.name}: ${res.text.slice(0, 200)}`)
    assertOnlyOwn(who, res, `${who.name} GET`)
    const got = new Set(res.body.map((r) => r.id))
    for (const m of sent) {
      if (m.from === who || m.to === who) assert.ok(got.has(m.id), `${who.name} sees ${m.from.name} → ${m.to.name}`)
    }
  }
})

test("GET: C can't reach A ↔ B through filters, select, single-object, HEAD or counts", async () => {
  const queries = [
    `?id=eq.${m1.id}`,
    `?id=in.(${m1.id},${m2.id})`,
    `?sender_id=eq.${A.id}&recipient_id=eq.${B.id}`,
    `?recipient_id=eq.${B.id}`,
    `?sender_id=not.eq.${C.id}`,
    `?recipient_id=neq.${C.id}`,
    `?or=(sender_id.eq.${A.id},recipient_id.eq.${B.id})`,
    `?or=(id.eq.${m1.id},id.eq.${m2.id})`,
    `?or=(sender_id.eq.${C.id},sender_id.neq.${C.id})`,
    '?body=like.*dm-*',
    '?body=ilike.*A-TO-B*',
    '?read_at=is.null',
    '?select=body',
    '?select=id,body,sender_id,recipient_id',
    '?select=x:body,y:sender_id',
    '?select=*,sender:profiles(*)',
    '?order=created_at.desc&limit=1',
    '?order=created_at.asc&limit=100&offset=1',
    '?id=not.is.null',
  ]
  for (const q of queries) {
    const res = await dm(C, 'GET', q)
    assert.equal(res.status, 200, `C GET ${q}: ${res.status}`)
    assertOnlyOwn(C, res, `C GET ${q}`)
  }

  for (const path of [`/direct%5Fmessages?id=eq.${m1.id}`, `/${TABLE}/${m1.id}`, `/${TABLE}/?id=eq.${m1.id}`]) {
    assertOnlyOwn(C, await rest(C, 'GET', path), `C GET ${path}`)
  }

  const single = await dm(C, 'GET', `?id=eq.${m1.id}`, { headers: { Accept: 'application/vnd.pgrst.object+json' } })
  assert.notEqual(single.status, 200, 'C asking for A → B as a single object gets no object')
  assertOnlyOwn(C, single, 'C single-object GET')

  const mine = (await dm(C, 'GET', '?select=id')).body.length
  for (const method of ['GET', 'HEAD']) {
    const all = await dm(C, method, '?select=id', { headers: { Prefer: 'count=exact' } })
    assert.match(all.range ?? '', new RegExp(`/${mine}$`), `${method} count=exact counts only C's own rows (${all.range})`)
    assertOnlyOwn(C, all, `C ${method} count=exact`)
    const ab = await dm(C, method, `?sender_id=eq.${A.id}&recipient_id=eq.${B.id}`, { headers: { Prefer: 'count=exact' } })
    assert.match(ab.range ?? '', /\/0$/, `${method} count=exact of A → B is 0 for C (${ab.range})`)
    const one = await dm(C, method, `?id=eq.${m1.id}`, { headers: { Prefer: 'count=exact' } })
    assert.match(one.range ?? '', /\/0$/, `${method} count=exact on A → B's id is 0 for C (${one.range})`)
  }
})

test('anonymous and bad-token requests are 401 and see and change nothing', async () => {
  const n = await storedCount()
  const before = await stored(m1.id)
  const bad = [
    ['no token', {}],
    ['a made-up token', { auth: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bm9wZQ' }],
    ["A's token with its signature changed", { auth: A.token.slice(0, -2) + (A.token.endsWith('AA') ? 'BB' : 'AA') }],
    ['an apikey header only', { headers: { apikey: 'anything' } }],
  ]
  for (const [what, opts] of bad) {
    for (const [method, q, body] of [
      ['GET', '?select=*'], ['HEAD', '?select=*'],
      ['POST', '', { recipient_id: B.id, body: secret('anon'), sender_id: A.id }],
      ['PATCH', `?id=eq.${m1.id}`, { read_at: new Date().toISOString(), body: 'anon' }],
      ['DELETE', `?id=eq.${m1.id}`],
    ]) {
      const res = await api(method, `/rest/v1/${TABLE}${q}`, { ...opts, body, headers: { Prefer: 'return=representation', ...(opts.headers || {}) } })
      assert.equal(res.status, 401, `${what} ${method}: expected 401, got ${res.status}`)
      for (const m of sent) assert.ok(!res.text.includes(m.body), `${what} ${method}: leaked a message`)
    }
  }
  assert.equal(await storedCount(), n, 'nothing stored or deleted')
  assert.deepEqual(await stored(m1.id), before, 'A → B is unchanged')
})

// ---- PATCH ---------------------------------------------------------------------

test('PATCH: only the recipient marks a message read; the server stamps the time; it stays read', async () => {
  const m = await send(A, B, 'read-me')
  const at = new Date().toISOString()

  assertRefused(await dm(A, 'PATCH', `?id=eq.${m.id}`, { body: { read_at: at } }), 403, '42501', 'the sender marking it read')
  assert.equal((await stored(m.id)).read_at ?? null, null, 'still unread after the sender tried')

  const outsider = await dm(C, 'PATCH', `?id=eq.${m.id}`, { body: { read_at: at }, headers: { Prefer: 'return=minimal' } })
  assert.equal(outsider.status, 204, `an outsider's PATCH matches nothing: 204 (got ${outsider.status})`)
  assert.equal((await stored(m.id)).read_at ?? null, null, 'still unread after the outsider tried')

  const res = await dm(B, 'PATCH', `?id=eq.${m.id}`, { body: { read_at: '2000-01-01T00:00:00Z' } })
  assert.ok(res.status === 200 || res.status === 204, `the recipient marks it read (got ${res.status} ${res.text.slice(0, 200)})`)
  assertOnlyOwn(B, res, "B's PATCH representation")
  const readAt = (await stored(m.id)).read_at
  assert.ok(recent(readAt), `read_at is the server's time, not the one sent (got ${readAt})`)

  await dm(B, 'PATCH', `?id=eq.${m.id}`, { body: { read_at: null } })
  assert.ok((await stored(m.id)).read_at, "read_at can't be cleared")
})

test('PATCH: setting anything but read_at is 403 42501 and changes nothing', async () => {
  const before = await stored(m1.id)
  const now = new Date().toISOString()
  const attempts = [
    [B, { body: 'the recipient rewrites it' }],
    [B, { sender_id: B.id }],
    [B, { recipient_id: C.id }],
    [B, { created_at: '2000-01-01T00:00:00Z' }],
    [B, { id: randomUUID() }],
    [B, { read_at: now, body: 'read_at plus a rewrite' }],
    [B, { read_at: now, recipient_id: C.id }],
    [A, { body: 'the sender edits it' }],
    [A, { recipient_id: C.id }],
    [A, { read_at: now }],
  ]
  for (const [who, patch] of attempts) {
    const what = `${who.name} PATCH ${JSON.stringify(patch)}`
    const res = await dm(who, 'PATCH', `?id=eq.${m1.id}`, { body: patch })
    assertOnlyOwn(who, res, what)
    assert.deepEqual(await stored(m1.id), before, `${what}: A → B is unchanged`)
    assertRefused(res, 403, '42501', what)
  }
})

test("PATCH: a filter that matches only other people's rows is 204 and changes nothing", async () => {
  const before = await Promise.all([m1, m2].map((m) => stored(m.id)))
  const filters = [
    `?id=eq.${m1.id}`,
    `?recipient_id=eq.${B.id}`,
    `?sender_id=eq.${A.id}&recipient_id=eq.${B.id}`,
    `?or=(id.eq.${m1.id},id.eq.${m2.id})`,
    `?id=in.(${m1.id},${m2.id})`,
  ]
  for (const q of filters) {
    for (const patch of [{ read_at: new Date().toISOString() }, { body: 'outsider rewrite' }, { recipient_id: C.id }]) {
      const what = `C PATCH ${q} ${JSON.stringify(patch)}`
      const res = await dm(C, 'PATCH', q, { body: patch, headers: { Prefer: 'return=minimal' } })
      assert.equal(res.status, 204, `${what}: expected 204, got ${res.status}`)
      const rep = await dm(C, 'PATCH', q, { body: patch })
      assertOnlyOwn(C, rep, `${what} (return=representation)`)
      assert.deepEqual(await Promise.all([m1, m2].map((m) => stored(m.id))), before, `${what}: A ↔ B is unchanged`)
    }
  }
})

test("PATCH: a wide filter can't mark someone else's received message read", async () => {
  // B's filter matches B → A (B is the sender) and A → B (B is the recipient).
  const before2 = await stored(m2.id)
  const before3 = await stored(m3.id)
  const res = await dm(B, 'PATCH', '?id=not.is.null', { body: { read_at: new Date().toISOString() } })
  assertOnlyOwn(B, res, "B's wide PATCH")
  assert.deepEqual(await stored(m2.id), before2, 'B → A is still unread for A')
  assert.deepEqual(await stored(m3.id), before3, "C → A, not B's, is untouched")
  assertRefused(res, 403, '42501', "B's wide PATCH includes a message B sent")
})

// ---- realtime --------------------------------------------------------------------

async function openSocket(who) {
  const ws = new WebSocket(`ws://127.0.0.1:${appPort}/scrum/api/realtime/v1/websocket?vsn=1.0.0`)
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail) })
  const frames = []
  ws.on('message', (d) => frames.push(String(d)))
  let ref = 0
  const join = (topic, bindings) => new Promise((ok, fail) => {
    const r = String(++ref)
    const timer = setTimeout(() => fail(new Error(`${who?.name ?? 'anonymous'} could not join ${topic}`)), 3000)
    const onMsg = (d) => {
      const m = JSON.parse(String(d))
      if (m.ref === r && m.event === 'phx_reply') { clearTimeout(timer); ws.off('message', onMsg); ok(m) }
    }
    ws.on('message', onMsg)
    ws.send(JSON.stringify({
      topic, event: 'phx_join', ref: r, join_ref: r,
      payload: { config: { postgres_changes: bindings }, ...(who ? { access_token: who.token } : {}) },
    }))
  })
  const changes = () => frames.map((f) => JSON.parse(f))
    .filter((m) => m.event === 'postgres_changes' && m.payload?.data?.table === TABLE)
    .map((m) => m.payload.data)
  return { ws, frames, join, changes, close: () => ws.close() }
}

test('realtime: changes reach only the sender and the recipient', async () => {
  const all = { event: '*', schema: 'public', table: TABLE }
  const a = await openSocket(A), b = await openSocket(B), c = await openSocket(C), anon = await openSocket(null)
  try {
    await a.join('realtime:dm', [all])
    await b.join('realtime:dm', [all])
    for (const s of [c, anon]) {
      await s.join('realtime:dm', [all]) // the same topic A and B use
      await s.join('realtime:c-all', [all])
      await s.join('realtime:c-to-b', [{ ...all, filter: `recipient_id=eq.${B.id}` }])
      await s.join('realtime:c-from-a', [{ ...all, filter: `sender_id=eq.${A.id}` }])
      await s.join('realtime:c-every-table', [{ event: '*', schema: 'public', table: '*' }])
      await s.join('realtime:c-no-table', [{ event: '*' }])
      await s.join('realtime:c-inserts', [{ event: 'INSERT', schema: '*', table: TABLE }])
    }
    await sleep(200)

    const m = await send(A, B, 'live')
    const toC = await send(B, C, 'live-b-to-c')
    await sleep(300)
    assert.ok([200, 204].includes((await dm(B, 'PATCH', `?id=eq.${m.id}`, { body: { read_at: new Date().toISOString() } })).status), 'B marks it read')
    await sleep(300)
    assert.ok([200, 204].includes((await dm(A, 'DELETE', `?id=eq.${m.id}`)).status), 'A deletes it')
    await sleep(500)

    for (const [s, who] of [[a, A], [b, B]]) {
      const mine = s.changes().filter((d) => (d.record?.id ?? d.old_record?.id) === m.id)
      for (const type of ['INSERT', 'UPDATE', 'DELETE']) {
        assert.ok(mine.some((d) => d.type === type), `${who.name} hears the ${type} of A → B`)
      }
      assert.ok(mine.find((d) => d.type === 'DELETE').old_record?.id === m.id, `${who.name}'s DELETE carries old_record`)
    }
    assert.ok(c.changes().some((d) => d.record?.id === toC.id), 'C hears its own B → C (so silence below means something)')

    for (const [s, name] of [[c, 'C'], [anon, 'an anonymous socket']]) {
      const leaked = s.changes().filter((d) => [m.id].includes(d.record?.id ?? d.old_record?.id))
      assert.equal(leaked.length, 0, `${name} heard A ↔ B: ${leaked.map((d) => d.type).join(', ')}`)
      assert.ok(!s.frames.some((f) => f.includes(m.body)), `${name} was sent A → B's text on some channel`)
    }
    assert.equal(anon.changes().length, 0, 'an anonymous socket hears no messages at all')
    assert.ok(!a.changes().some((d) => (d.record?.id ?? d.old_record?.id) === toC.id), 'A does not hear B → C')
    assert.ok(!a.frames.some((f) => f.includes(toC.body)), 'A was not sent B → C\'s text')
  } finally {
    for (const s of [a, b, c, anon]) s.close()
  }
})

// ---- side doors ------------------------------------------------------------------

test("side doors: storage, functions, the agent API, rpc and every other table don't show A ↔ B", async () => {
  const ab = sent.filter((m) => [m.from, m.to].includes(A) && [m.from, m.to].includes(B))
  const leaks = (res) => ab.filter((m) => res.text.includes(m.body))
  const doors = [
    ['GET', `/storage/v1/object/public/${TABLE}/${m1.id}`],
    ['GET', `/storage/v1/object/${TABLE}/${m1.id}`],
    ['POST', `/storage/v1/object/list/${TABLE}`, { prefix: '' }],
    ['POST', `/functions/v1/${TABLE}`, {}],
    ['POST', '/functions/v1/direct-messages', { recipient_id: B.id }],
    ['POST', '/functions/v1/send-push', { user_id: B.id }],
    ['POST', `/rest/v1/rpc/${TABLE}`, {}],
    ['POST', '/rest/v1/rpc/get_direct_messages', { user_id: B.id }],
    ['GET', `/realtime/v1/api/${TABLE}`],
  ]
  for (const [method, path, body] of doors) {
    const res = await api(method, path, { auth: C.token, body })
    assert.equal(leaks(res).length, 0, `C ${method} ${path} showed A ↔ B`)
  }
  if (agentKey) {
    for (const path of [`/agent/v1/${TABLE}`, `/agent/v1/${TABLE}?sender_id=eq.${A.id}`, '/agent/v1/suggestions', '/agent/v1/profiles']) {
      const res = await api('GET', path, { auth: agentKey })
      assert.equal(leaks(res).length, 0, `the agent key on ${path} showed A ↔ B`)
    }
  }

  // Anything the feature writes elsewhere (a notification, a push, a log)
  // mustn't carry the text where C can read it.
  const { rows } = await db.query('select distinct tbl from scrum.rows where tbl <> $1', [TABLE])
  for (const { tbl } of rows) {
    const res = await rest(C, 'GET', `/${tbl}?select=*`)
    const found = leaks(res)
    assert.equal(found.length, 0, `C read A ↔ B's text in the ${tbl} table`)
  }
})

// ---- DELETE (last: on a server without the rules these remove the seed rows) ---------

test("DELETE: a filter that matches only other people's rows is 204 and deletes nothing", async () => {
  const n = await storedCount()
  for (const q of [`?id=eq.${m1.id}`, `?recipient_id=eq.${B.id}`, `?or=(id.eq.${m1.id},id.eq.${m2.id})`, `?sender_id=eq.${A.id}&recipient_id=eq.${B.id}`]) {
    const res = await dm(C, 'DELETE', q, { headers: { Prefer: 'return=minimal' } })
    assert.equal(res.status, 204, `C DELETE ${q}: expected 204, got ${res.status}`)
    assertOnlyOwn(C, await dm(C, 'DELETE', q), `C DELETE ${q} (return=representation)`)
    assert.equal(await storedCount(), n, `C DELETE ${q}: nothing deleted`)
  }
  assert.ok(await stored(m1.id), 'A → B still exists')
})

test("DELETE: the recipient can't delete; a wide filter can't delete what you didn't send", async () => {
  const res = await dm(B, 'DELETE', `?id=eq.${m1.id}`)
  assertOnlyOwn(B, res, "B's DELETE")
  assert.ok(await stored(m1.id), 'A → B survives its recipient')
  assertRefused(res, 403, '42501', 'the recipient deleting')

  // A's filter matches A → B (A sent it) and B → A, C → A (A didn't).
  const wide = await dm(A, 'DELETE', '?id=not.is.null')
  assertOnlyOwn(A, wide, "A's wide DELETE")
  assert.ok(await stored(m2.id), 'B → A survives')
  assert.ok(await stored(m3.id), 'C → A survives')
  assert.ok(await stored(m4.id), 'B → C, not visible to A, survives')
  assertRefused(wide, 403, '42501', "A's wide DELETE includes messages A didn't send")
})

test('DELETE: the sender can delete their own message, and it is gone for both', async () => {
  const m = await send(A, B, 'delete-me')
  const res = await dm(A, 'DELETE', `?id=eq.${m.id}`)
  assert.ok(res.status === 200 || res.status === 204, `the sender deletes (got ${res.status})`)
  assert.equal(await stored(m.id), null, 'gone from the database')
  const seen = await dm(B, 'GET', `?id=eq.${m.id}`)
  assert.deepEqual(seen.body, [], 'gone for the recipient')
})
