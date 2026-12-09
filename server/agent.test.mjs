// Tests for the suggestion agent's door (agent.js) and the reply stamping on
// suggestions (rest.js), against a real server and a throwaway PostgreSQL.
//
//   npm run test:server:db   (or: node --test server/agent.test.mjs)
//
// Needs PostgreSQL's initdb and pg_ctl (Homebrew postgresql@17 is found on its
// own; otherwise put them on PATH or set PG_BIN) and `npm ci` in server/.
// Everything lives in a fresh temporary folder that is removed afterwards;
// nothing touches a real database. Keys and tokens are never printed.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const PG_BIN = process.env.PG_BIN
  || ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin']
    .find((d) => existsSync(join(d, 'initdb')))
  || ''
const pgTool = (name) => (PG_BIN ? join(PG_BIN, name) : name)

const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer()
  s.on('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

let dir, pgData, pgPort, appPort, server, env, base
let agentKey, token, userId

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runCli(...args) {
  return execFileSync(process.execPath, [join(SERVER_DIR, 'cli.js'), ...args], { env, encoding: 'utf8' })
}

async function api(method, path, { body, auth, headers = {} } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, body: json }
}
const agent = (method, path, opts = {}) => api(method, `/agent/v1${path}`, { auth: agentKey, ...opts })
const rest = (method, path, opts = {}) => api(method, `/rest/v1${path}`, {
  auth: token, ...opts, headers: { Prefer: 'return=representation', ...(opts.headers || {}) },
})

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scrum-agent-test-'))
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
    PORT: String(appPort), BASE_PATH_1: '/scrum',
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

  // The test account, the way the first one is made on a fresh database.
  const made = runCli('create-user', 'Lead@Example.org', 'Pat Lead', 'Co-Founder')
  const temp = /shown once[^:]*: (\S+)/.exec(made)?.[1]
  assert.ok(temp, 'cli.js create-user printed a temporary password')
  const signin = await api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'lead@example.org', password: temp } })
  assert.equal(signin.status, 200, 'sign-in with the temporary password')
  token = signin.body.access_token
  userId = signin.body.user.id

  const out = runCli('agent-key')
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(out)?.[1]
  assert.ok(agentKey, 'cli.js agent-key printed a key')
})

after(async () => {
  if (server && server.exitCode == null) {
    server.kill('SIGTERM')
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
  }
  if (pgData && existsSync(pgData)) {
    try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {}
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

// ---- accounts: the first one, and no sign-up --------------------------------------

test('create-user makes the profile Add Member makes, with the roles, and a forced password change', async () => {
  const rows = (await rest('GET', `/profiles?id=eq.${userId}&select=*`)).body
  assert.equal(rows.length, 1)
  const p = rows[0]
  assert.equal(p.display_name, 'Pat Lead')
  assert.equal(p.email, 'lead@example.org', 'the address is stored lowercased')
  assert.deepStrictEqual(p.function_tags, ['Co-Founder'])
  assert.equal(p.authority_tier, 'teammate')
  assert.equal(p.must_change_password, true)
})

test('create-user refuses an address that already has an account, and prints no password', () => {
  let out = '', failed = false
  try { runCli('create-user', 'lead@example.org', 'Someone Else') } catch (e) { failed = true; out = String(e.stdout) + String(e.stderr) }
  assert.ok(failed, 'it exits with an error')
  assert.match(out, /already has an account/)
  assert.doesNotMatch(out, /shown once/)
})

test('create-user reads roles the way an invitation does', async () => {
  const profile = async (email) => (await rest('GET', `/profiles?email=eq.${email}&select=function_tags,authority_tier`)).body[0]
  runCli('create-user', 'mem@example.org', 'Mo Member', 'teammate')
  assert.deepStrictEqual(await profile('mem@example.org'), { function_tags: [], authority_tier: 'teammate' }, 'an access level is not a tag')
  runCli('create-user', 'two@example.org', 'Tia Two', 'Programming, CAD')
  assert.deepStrictEqual(await profile('two@example.org'), { function_tags: ['Programming', 'CAD'], authority_tier: 'teammate' })
  runCli('create-user', 'gus@example.org', 'Gus Guest', 'guest')
  assert.deepStrictEqual(await profile('gus@example.org'), { function_tags: ['Guest'], authority_tier: 'guest' })
})

test('create-user needs an email and a name', () => {
  for (const args of [['create-user'], ['create-user', 'nobody@example.org'], ['create-user', 'not-an-email', 'Name']]) {
    assert.throws(() => runCli(...args), undefined, args.join(' '))
  }
})

test('the temporary password can be changed, and then the new one signs in', async () => {
  runCli('create-user', 'new@example.org', 'Sam New')
  const temp = /shown once[^:]*: (\S+)/.exec(runCli('reset', 'new@example.org'))?.[1]
  const s1 = await api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'new@example.org', password: temp } })
  assert.equal(s1.status, 200)
  assert.equal((await api('PUT', '/auth/v1/user', { auth: s1.body.access_token, body: { password: 'my-own-password' } })).status, 200)
  const s2 = await api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'new@example.org', password: 'my-own-password' } })
  assert.equal(s2.status, 200)
})

test('sign-up is switched off, even for an invited address', async () => {
  const out = runCli('approve', 'invited@example.org')
  assert.match(out, /Sign-up is switched off/)
  const r = await api('POST', '/auth/v1/signup', { body: { email: 'invited@example.org', password: 'test-password-1' } })
  assert.equal(r.status, 403)
  assert.equal(r.body.error_code, 'signup_disabled')
  assert.equal((await api('GET', '/auth/v1/settings')).body.disable_signup, true)
  const users = runCli('list')
  assert.doesNotMatch(users.split('Invited:')[0], /invited@example\.org/, 'no account was made')
})

// ---- a) the key ----------------------------------------------------------------

test('agent API refuses requests without a valid key', async () => {
  for (const path of ['/suggestions', '/suggestions?status=approved', '/suggestions/x', '/profiles']) {
    assert.equal((await api('GET', `/agent/v1${path}`)).status, 401, `no key: ${path}`)
  }
  const wrong = `lsa_${'A'.repeat(43)}`
  assert.equal((await api('GET', '/agent/v1/suggestions', { auth: wrong })).status, 401, 'wrong key')
  assert.equal((await api('GET', '/agent/v1/suggestions', { auth: agentKey.slice(0, -1) + (agentKey.endsWith('A') ? 'B' : 'A') })).status, 401, 'key off by one character')
  assert.equal((await api('GET', '/agent/v1/suggestions', { auth: token })).status, 401, 'a user token is not an agent key')
  assert.equal((await api('POST', '/agent/v1/notify', { auth: wrong, body: { emails: ['lead@example.org'], title: 'x' } })).status, 401, 'notify with wrong key')
  assert.equal((await agent('GET', '/suggestions')).status, 200, 'the real key works')
})

test('a new agent key turns the old one off', async () => {
  const old = agentKey
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(runCli('agent-key'))[1]
  assert.notEqual(agentKey, old)
  assert.equal((await api('GET', '/agent/v1/suggestions', { auth: old })).status, 401, 'old key')
  assert.equal((await agent('GET', '/suggestions')).status, 200, 'new key')
})

// ---- b) reading suggestions --------------------------------------------------------

test('GET /suggestions?status=approved: only approved, oldest first, never the author', async () => {
  const rows = [
    { id: 's-new', text: 'Newest approved', status: 'approved', created_at: '2026-12-03T00:00:00Z', author_name: 'Sam Secret', user_id: userId, team_number: 9082 },
    { id: 's-old', text: 'Oldest approved', status: 'approved', created_at: '2026-12-01T00:00:00Z', author_name: 'Sam Secret', user_id: userId, team_number: 9082 },
    { id: 's-mid', text: 'Middle approved', status: 'approved', created_at: '2026-12-02T00:00:00Z', submitted_by: 'Sam Secret' },
    { id: 's-pending', text: 'Still pending', status: 'pending', created_at: '2026-11-30T00:00:00Z', author_name: 'Sam Secret' },
    { id: 's-nostatus', text: 'No status means pending', created_at: '2026-11-29T00:00:00Z' },
    { id: 's-rejected', text: 'Rejected', status: 'rejected', created_at: '2026-11-28T00:00:00Z' },
  ]
  assert.equal((await rest('POST', '/suggestions', { body: rows })).status, 201)

  const r = await agent('GET', '/suggestions?status=approved')
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.map((s) => s.id), ['s-old', 's-mid', 's-new'])
  for (const s of r.body) {
    assert.equal(s.status, 'approved')
    assert.deepEqual(Object.keys(s).sort(), ['created_at', 'id', 'reply', 'status', 'team_number', 'text'])
    assert.ok(!JSON.stringify(s).includes('Sam Secret'), 'no author name anywhere')
  }

  const pending = await agent('GET', '/suggestions?status=pending')
  assert.deepEqual(pending.body.map((s) => s.id), ['s-nostatus', 's-pending'], 'a missing status counts as pending')
})

test('GET /suggestions/<id>: 200 with the same fields, 404 when unknown', async () => {
  const one = await agent('GET', '/suggestions/s-old')
  assert.equal(one.status, 200)
  assert.equal(one.body.id, 's-old')
  assert.equal(one.body.text, 'Oldest approved')
  assert.equal(one.body.author_name, undefined)
  assert.equal(one.body.user_id, undefined)
  assert.equal((await agent('GET', '/suggestions/no-such-id')).status, 404)
})

test('the agent can reach nothing but suggestions and notify', async () => {
  for (const [method, path] of [
    ['GET', '/profiles'], ['GET', '/notifications'], ['GET', '/approved_emails'],
    ['GET', '/suggestions/s-old/extra'], ['POST', '/suggestions'], ['PATCH', '/suggestions/s-old'],
    ['DELETE', '/suggestions/s-old'], ['GET', '/notify'],
  ]) {
    const r = await agent(method, path, method === 'GET' || method === 'DELETE' ? {} : { body: { status: 'approved' } })
    assert.equal(r.status, 404, `${method} ${path}`)
  }
  const still = await agent('GET', '/suggestions/s-old')
  assert.equal(still.body.status, 'approved', 'nothing changed')
})

// ---- c) notify -------------------------------------------------------------------

test('POST /notify notifies existing accounts only, matching emails case-insensitively', async () => {
  const before = (await rest('GET', '/notifications?select=*')).body.length
  const r = await agent('POST', '/notify', {
    body: { emails: ['  LEAD@Example.ORG ', 'nobody@example.org'], title: 'Your idea is being built', body: 'Thanks!' },
  })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { notified: 1 })
  const mine = (await rest('GET', `/notifications?user_id=eq.${userId}`)).body
  assert.equal(mine.length, before + 1)
  const n = mine.at(-1)
  assert.equal(n.title, 'Your idea is being built')
  assert.equal(n.body, 'Thanks!')
  assert.equal(n.type, 'suggestion')
  assert.equal(n.read, false)

  const none = await agent('POST', '/notify', { body: { emails: ['nobody@example.org'], title: 'x' } })
  assert.deepEqual(none.body, { notified: 0 })
  assert.equal((await rest('GET', '/notifications?select=*')).body.length, before + 1, 'no notification for an unknown address')

  assert.equal((await agent('POST', '/notify', { body: { emails: [], title: 'x' } })).status, 400, 'no emails')
  assert.equal((await agent('POST', '/notify', { body: { emails: ['lead@example.org'] } })).status, 400, 'no title')
})

// ---- d) reply stamping (rest.js) ------------------------------------------------------

test('a new suggestion cannot carry a reply or replied_by', async () => {
  const r = await rest('POST', '/suggestions', {
    body: { id: 's-forged', text: 'Hi', status: 'pending', reply: 'Approved by me', replied_by: 'Head Coach', replied_at: '2020-01-01T00:00:00Z' },
  })
  assert.equal(r.status, 201)
  assert.equal(r.body[0].reply, null)
  assert.equal(r.body[0].replied_by, null)
  assert.equal(r.body[0].replied_at, null)
  const stored = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  assert.equal(stored.replied_by, null)
})

test('a reply is stamped with the signer\'s display name; a forged replied_by is ignored', async () => {
  const r = await rest('PATCH', '/suggestions?id=eq.s-forged', { body: { reply: '  Good idea, building it.  ', replied_by: 'Head Coach' } })
  assert.equal(r.status, 200)
  const row = r.body[0]
  assert.equal(row.reply, 'Good idea, building it.')
  assert.equal(row.replied_by, 'Pat Lead')
  assert.ok(row.replied_at && !Number.isNaN(Date.parse(row.replied_at)))
  assert.equal((await agent('GET', '/suggestions/s-forged')).body.reply, 'Good idea, building it.', 'the agent sees the reply')
})

test('saving the reply unchanged keeps the original stamp, even with a forged replied_by', async () => {
  const first = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  await sleep(10)
  const r = await rest('PATCH', '/suggestions?id=eq.s-forged', {
    body: { reply: 'Good idea, building it.', replied_by: 'Head Coach', replied_at: '2020-01-01T00:00:00Z', status: 'approved' },
  })
  const row = r.body[0]
  assert.equal(row.status, 'approved')
  assert.equal(row.replied_by, 'Pat Lead')
  assert.equal(row.replied_at, first.replied_at)

  const other = (await rest('PATCH', '/suggestions?id=eq.s-forged', { body: { text: 'Hi again' } })).body[0]
  assert.equal(other.replied_by, 'Pat Lead', 'an edit that leaves the reply out keeps it')
  assert.equal(other.reply, 'Good idea, building it.')
})

test('saving the reply empty clears reply, replied_by and replied_at', async () => {
  for (const empty of ['', '   ', null]) {
    await rest('PATCH', '/suggestions?id=eq.s-forged', { body: { reply: 'Something' } })
    const row = (await rest('PATCH', '/suggestions?id=eq.s-forged', { body: { reply: empty, replied_by: 'Head Coach' } })).body[0]
    assert.equal(row.reply, null, `reply ${JSON.stringify(empty)}`)
    assert.equal(row.replied_by, null)
    assert.equal(row.replied_at, null)
  }
})

test('an upsert onto an existing suggestion stamps the reply like PATCH; a forged replied_by is ignored', async () => {
  const upsert = (body, prefer = 'merge-duplicates') => rest('POST', '/suggestions', {
    headers: { Prefer: `return=representation,resolution=${prefer}` }, body,
  })
  const r = await upsert({ id: 's-forged', text: 'Hi', reply: 'Upserted reply', replied_by: 'Head Coach', replied_at: '2020-01-01T00:00:00Z' })
  assert.equal(r.status, 201)
  let stored = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  assert.equal(stored.reply, 'Upserted reply')
  assert.equal(stored.replied_by, 'Pat Lead', 'replied_by comes from the sign-in, not the request')
  assert.notEqual(stored.replied_at, '2020-01-01T00:00:00Z')
  const stamp = stored.replied_at

  await upsert({ id: 's-forged', reply: 'Upserted reply', replied_by: 'Head Coach', replied_at: '2020-01-01T00:00:00Z', status: 'done' })
  stored = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  assert.equal(stored.status, 'done')
  assert.equal(stored.replied_by, 'Pat Lead', 'unchanged reply keeps its stamp')
  assert.equal(stored.replied_at, stamp)

  await upsert({ id: 's-forged', reply: '', replied_by: 'Head Coach' })
  stored = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  assert.deepEqual([stored.reply, stored.replied_by, stored.replied_at], [null, null, null], 'empty reply clears the stamp')

  const fresh = await upsert({ id: 's-upsert-new', text: 'New via upsert', reply: 'x', replied_by: 'Head Coach' })
  assert.equal(fresh.body[0].replied_by, null, 'a new suggestion made by upsert carries no reply')
  assert.equal(fresh.body[0].reply, null)

  await upsert({ id: 's-forged', reply: 'Ignored', replied_by: 'Head Coach' }, 'ignore-duplicates')
  stored = (await rest('GET', '/suggestions?id=eq.s-forged')).body[0]
  assert.equal(stored.reply, null, 'ignore-duplicates changes nothing')
})

test('upserts on other tables are untouched by reply stamping', async () => {
  const body = { id: 'n-1', user_id: userId, title: 'T', reply: 'kept', replied_by: 'kept' }
  await rest('POST', '/notifications', { headers: { Prefer: 'return=representation,resolution=merge-duplicates' }, body })
  const r = await rest('POST', '/notifications', { headers: { Prefer: 'return=representation,resolution=merge-duplicates' }, body: { ...body, title: 'T2' } })
  assert.equal(r.body[0].title, 'T2')
  assert.equal(r.body[0].replied_by, 'kept')
})
