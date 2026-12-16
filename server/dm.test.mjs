// Direct messages (dm.js): who can read, send, mark read and delete, and who
// gets them live. Against a real server and a throwaway PostgreSQL, the same
// way as agent.test.mjs.
//
//   npm run test:server:db   (or: node --test server/dm.test.mjs)
//
// Needs PostgreSQL's initdb and pg_ctl (Homebrew postgresql@17 is found on its
// own; otherwise put them on PATH or set PG_BIN) and `npm ci` in server/.
// Everything lives in a fresh temporary folder that is removed afterwards.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPostgres, startApp, pgTool } from './test-servers.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let dir, pgData, server, env, base, wsUrl
// alice, bob, carol: the home team. vic: a visiting team's account.
const people = {}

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
// As one of the test people.
const as = (who) => (method, path, opts = {}) => api(method, `/rest/v1${path}`, {
  auth: people[who].token, ...opts, headers: { Prefer: 'return=representation', ...(opts.headers || {}) },
})
const alice = as('alice'), bob = as('bob'), carol = as('carol'), vic = as('vic'), dan = as('dan'), eve = as('eve')
const id = (who) => people[who].id
const send = (from, to, body, extra = {}) => as(from)('POST', '/direct_messages', { body: { recipient_id: id(to), body, ...extra } })

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scrum-dm-test-'))
  const started = await startPostgres(dir)
  pgData = started.pgData
  const pgPort = started.pgPort

  const app = await startApp(SERVER_DIR, (port) => ({
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(port), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1',
    UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }))
  server = app.server; env = app.env
  const appPort = app.port
  base = `http://127.0.0.1:${appPort}/scrum`
  wsUrl = `ws://127.0.0.1:${appPort}/scrum/api/realtime/v1`

  // Each account the way a real one is made: invited, signs up, has a profile.
  // A new profile takes its access, roles and team from the invitation
  // (profiles-rule.js), so that is where they are set: 'teammate' is User
  // Management's "Member", and vic's invitation, to a visiting team, comes
  // from a lead (lena). Every invitation makes at least a member, so gail, a
  // guest without the Guest role (a profile from before), is a member a lead
  // then sets to guest access.
  const enrol = async (who, email) => {
    const signup = await api('POST', '/auth/v1/signup', { body: { email, password: `test-password-${who}` } })
    assert.equal(signup.status, 200, `signup ${who}`)
    people[who] = { token: signup.body.access_token, id: signup.body.user.id }
    const profile = await as(who)('POST', '/profiles', { body: { id: people[who].id, display_name: who, email } })
    assert.equal(profile.status, 201, `profile ${who}`)
  }
  runCli('approve', 'lena@example.org', 'Co-Founder')
  await enrol('lena', 'lena@example.org')
  for (const [who, invite, team] of [['alice', 'teammate'], ['bob', 'teammate'], ['carol', 'teammate'], ['vic', 'teammate', '38350'],
    ['gail', 'teammate'], ['gus', 'Guest'], ['tom', 'Team'], ['dan', 'teammate'], ['eve', 'teammate']]) {
    const email = `${who}@example.org`
    if (team) {
      const inv = await as('lena')('POST', '/approved_emails', { body: { email, role: invite, team_number: team } })
      assert.equal(inv.status, 201, `invite ${who}`)
    } else runCli('approve', email, invite)
    await enrol(who, email)
  }
  const lowered = await as('lena')('PATCH', `/profiles?id=eq.${people.gail.id}`, { body: { authority_tier: 'guest' } })
  assert.equal(lowered.status, 200, 'gail set to guest access')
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

// ---- reading ---------------------------------------------------------------------

test('you read only your own conversations; anyone else\'s are just not there', async () => {
  assert.equal((await send('alice', 'bob', 'hi bob')).status, 201)
  assert.equal((await send('bob', 'alice', 'hi alice')).status, 201)

  const mine = await alice('GET', '/direct_messages?order=created_at.asc')
  assert.equal(mine.status, 200)
  assert.deepEqual(mine.body.map((m) => m.body), ['hi bob', 'hi alice'])

  const theirs = await carol('GET', '/direct_messages')
  assert.equal(theirs.status, 200)
  assert.deepEqual(theirs.body, [], 'carol sees none of alice and bob\'s messages')

  // Asking for them by name changes nothing.
  for (const q of [`recipient_id=eq.${id('bob')}`, `sender_id=eq.${id('alice')}`, `or=(sender_id.eq.${id('alice')},recipient_id.eq.${id('alice')})`]) {
    const r = await carol('GET', `/direct_messages?${q}`)
    assert.equal(r.status, 200, q)
    assert.deepEqual(r.body, [], q)
  }
  const one = await carol('GET', `/direct_messages?id=eq.${mine.body[0].id}`, { headers: { Accept: 'application/vnd.pgrst.object+json' } })
  assert.equal(one.status, 406, 'a single read of someone else\'s message finds nothing')

  const count = await api('HEAD', '/rest/v1/direct_messages', { auth: people.carol.token, headers: { Prefer: 'count=exact' } })
  assert.equal(count.status, 200)
})

test('signed out, nothing', async () => {
  assert.equal((await api('GET', '/rest/v1/direct_messages')).status, 401)
  assert.equal((await api('POST', '/rest/v1/direct_messages', { body: { recipient_id: id('bob'), body: 'x' } })).status, 401)
})

// ---- sending ---------------------------------------------------------------------

test('the sender is whoever is signed in, whatever the request says', async () => {
  const forged = await send('carol', 'bob', 'it is alice, honest', {
    sender_id: id('alice'), created_at: '2001-01-01T00:00:00.000Z', read_at: '2001-01-01T00:00:00.000Z', extra: 'dropped',
  })
  assert.equal(forged.status, 201)
  const [row] = forged.body
  assert.equal(row.sender_id, id('carol'), 'sender_id from the token')
  assert.equal(row.recipient_id, id('bob'))
  assert.equal(row.read_at, null, 'not read yet')
  assert.ok(Date.now() - Date.parse(row.created_at) < 60000, 'created_at is now')
  assert.deepEqual(Object.keys(row).sort(), ['body', 'created_at', 'id', 'read_at', 'recipient_id', 'sender_id'])

  // And alice never sees it: it is not hers.
  const hers = await alice('GET', `/direct_messages?id=eq.${row.id}`)
  assert.deepEqual(hers.body, [])
})

test('a message needs text (up to 2000 characters) and a real teammate to go to', async () => {
  const refused = async (res, why) => {
    assert.equal(res.status, 400, why)
    assert.equal(res.body?.code, '23514', why)
    assert.ok(res.body?.message, why)
  }
  await refused(await send('alice', 'bob', ''), 'empty')
  await refused(await send('alice', 'bob', '   \n  '), 'only spaces')
  await refused(await send('alice', 'bob', 'x'.repeat(2001)), '2001 characters')
  await refused(await alice('POST', '/direct_messages', { body: { recipient_id: 'no-such-user', body: 'hello?' } }), 'unknown recipient')
  await refused(await alice('POST', '/direct_messages', { body: { body: 'to whom?' } }), 'no recipient')
  await refused(await send('alice', 'alice', 'note to self'), 'yourself')
  await refused(await send('alice', 'vic', 'hi visitor'), 'another team\'s account')
  await refused(await send('vic', 'alice', 'hi home team'), 'from another team\'s account')
  assert.equal((await send('alice', 'bob', 'x'.repeat(2000))).status, 201, 'exactly 2000 is fine')
})

test('guests and team logins cannot be messaged: they have no Messages tab', async () => {
  for (const [who, why] of [['gail', 'guest tier'], ['gus', 'Guest tag'], ['tom', 'team account']]) {
    const res = await send('alice', who, 'hello?')
    assert.equal(res.status, 400, why)
    assert.equal(res.body?.code, '23514', why)
  }
  const mine = await alice('GET', '/direct_messages?select=recipient_id')
  const ids = new Set(['gail', 'gus', 'tom'].map(id))
  assert.ok(!mine.body.some((m) => ids.has(m.recipient_id)), 'nothing was stored')
})

test('guests and team logins cannot send either: 403, and nothing is stored', async () => {
  for (const [who, why] of [['gail', 'guest tier'], ['gus', 'Guest tag'], ['tom', 'team account']]) {
    const res = await send(who, 'alice', `from ${who}`)
    assert.equal(res.status, 403, why)
    assert.equal(res.body?.code, '42501', why)
    assert.match(res.body?.message || '', /Guests and team logins cannot send/, why)
  }
  const got = await alice('GET', '/direct_messages?select=body')
  assert.ok(!got.body.some((m) => /^from (gail|gus|tom)$/.test(m.body)), 'nothing was stored')
})

test('one send reaches at most 50 people, each once', async () => {
  const before = (await carol('GET', '/direct_messages?select=id')).body.length
  const fifty1 = Array.from({ length: 51 }, () => ({ recipient_id: crypto.randomUUID(), body: 'too many' }))
  const big = await carol('POST', '/direct_messages', { body: fifty1 })
  assert.equal(big.status, 400)
  assert.match(big.body?.message || '', /at most 50 people/)
  const twice = await carol('POST', '/direct_messages', { body: [{ recipient_id: id('alice'), body: 'one' }, { recipient_id: id('bob'), body: 'two' }, { recipient_id: id('alice'), body: 'three' }] })
  assert.equal(twice.status, 400)
  assert.match(twice.body?.message || '', /only once per send/)
  assert.equal((await carol('GET', '/direct_messages?select=id')).body.length, before, 'nothing was stored')
  const ok = await carol('POST', '/direct_messages', { body: [{ recipient_id: id('alice'), body: 'to many people' }, { recipient_id: id('bob'), body: 'to many people' }] })
  assert.equal(ok.status, 201, 'a send to several different people is fine')
  assert.equal(ok.body.length, 2)
})

test('nobody sends more than 120 messages a minute: the next is 429, and nothing of it is stored', async () => {
  for (let i = 0; i < 119; i++) assert.equal((await send('dan', 'eve', `n${i}`)).status, 201, `message ${i + 1}`)
  const over = await dan('POST', '/direct_messages', { body: [{ recipient_id: id('eve'), body: 'x' }, { recipient_id: id('alice'), body: 'x' }] })
  assert.equal(over.status, 429, 'two more would make 121')
  assert.match(over.body?.message || '', /120 messages a minute/)
  assert.equal((await send('dan', 'eve', 'n119')).status, 201, 'the 120th is fine')
  assert.equal((await send('dan', 'eve', 'n120')).status, 429, 'the 121st is not')
  assert.equal((await eve('GET', `/direct_messages?sender_id=eq.${id('dan')}&select=id`)).body.length, 120, 'exactly 120 stored')
  assert.equal((await send('eve', 'dan', 'still fine')).status, 201, "one person's limit is theirs alone")
})

// The two rules together: dm.js decides who can be messaged from the stored
// profile, and profiles-rule.js keeps people from changing their own standing.
test("a guest can't make themselves messageable, and a member can't promote themselves", async () => {
  const gail = as('gail')
  for (const [why, body] of [['tier', { authority_tier: 'teammate' }], ['tags', { function_tags: ['Programming'] }],
    ['both', { authority_tier: 'teammate', function_tags: ['Programming'] }]]) {
    assert.equal((await gail('PATCH', `/profiles?id=eq.${id('gail')}`, { body })).status, 403, `guest changes own ${why}`)
  }
  const upsert = await gail('POST', '/profiles', { body: { id: id('gail'), authority_tier: 'teammate' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })
  assert.equal(upsert.status, 403, 'guest upserts own tier')
  const res = await send('alice', 'gail', 'can you hear me now?')
  assert.equal(res.status, 400, 'still a guest, still not messageable')
  assert.equal(res.body?.code, '23514')

  assert.equal((await alice('PATCH', `/profiles?id=eq.${id('alice')}`, { body: { function_tags: ['Co-Founder'] } })).status, 403, 'member gives self Co-Founder')
  assert.equal((await alice('PATCH', `/profiles?id=eq.${id('bob')}`, { body: { authority_tier: 'guest' } })).status, 403, "member makes someone else a guest, to cut them off")
  assert.equal((await send('carol', 'bob', 'still here?')).status, 201, 'bob can still be messaged')
})

test('direct messages cannot be upserted', async () => {
  const r = await alice('POST', '/direct_messages', {
    body: { recipient_id: id('bob'), body: 'upsert' },
    headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
  })
  assert.equal(r.status, 403)
  assert.equal(r.body.code, '42501')
})

// ---- marking read ------------------------------------------------------------------

test('only the recipient marks a message read, and only read_at changes', async () => {
  const [msg] = (await send('alice', 'bob', 'read me')).body
  const at = `id=eq.${msg.id}`

  const bySender = await alice('PATCH', `/direct_messages?${at}`, { body: { read_at: new Date().toISOString() } })
  assert.equal(bySender.status, 403, 'the sender cannot mark it read')
  assert.equal(bySender.body.code, '42501')

  const byStranger = await carol('PATCH', `/direct_messages?${at}`, { body: { read_at: new Date().toISOString() } })
  assert.equal(byStranger.status, 200, 'a stranger matches nothing')
  assert.deepEqual(byStranger.body, [])

  const edit = await bob('PATCH', `/direct_messages?${at}`, { body: { body: 'changed' } })
  assert.equal(edit.status, 403, 'the recipient cannot change the text')
  const moved = await bob('PATCH', `/direct_messages?${at}`, { body: { read_at: new Date().toISOString(), sender_id: id('bob') } })
  assert.equal(moved.status, 403, 'nor anything else alongside read_at')

  let row = (await alice('GET', `/direct_messages?${at}`)).body[0]
  assert.equal(row.read_at, null, 'still unread after all that')
  assert.equal(row.body, 'read me')

  const read = await bob('PATCH', `/direct_messages?${at}`, { body: { read_at: '2001-01-01T00:00:00.000Z' } })
  assert.equal(read.status, 200)
  assert.ok(Date.now() - Date.parse(read.body[0].read_at) < 60000, 'read_at is the server\'s now, not the one sent')

  const cleared = await bob('PATCH', `/direct_messages?${at}`, { body: { read_at: null } })
  assert.equal(cleared.status, 200)
  row = (await alice('GET', `/direct_messages?${at}`)).body[0]
  assert.equal(row.read_at, read.body[0].read_at, 'once read, it stays read')
})

// ---- deleting ----------------------------------------------------------------------

test('only the sender deletes a message', async () => {
  const [msg] = (await send('alice', 'bob', 'delete me')).body
  const at = `id=eq.${msg.id}`

  const byRecipient = await bob('DELETE', `/direct_messages?${at}`)
  assert.equal(byRecipient.status, 403)
  assert.equal(byRecipient.body.code, '42501')

  const byStranger = await carol('DELETE', `/direct_messages?${at}`)
  assert.equal(byStranger.status, 200)
  assert.deepEqual(byStranger.body, [], 'a stranger matches nothing')

  assert.equal((await bob('GET', `/direct_messages?${at}`)).body.length, 1, 'still there')
  const bySender = await alice('DELETE', `/direct_messages?${at}`)
  assert.equal(bySender.status, 200)
  assert.equal(bySender.body.length, 1)
  assert.equal((await bob('GET', `/direct_messages?${at}`)).body.length, 0, 'gone')
})

// ---- hiding ("delete this conversation") -----------------------------------------------

test('either person hides a message from themselves only; hidden by both, it is deleted', async () => {
  const [msg] = (await send('alice', 'bob', 'hide me')).body
  const at = `id=eq.${msg.id}`

  const byStranger = await carol('PATCH', `/direct_messages?${at}`, { body: { hidden: true } })
  assert.equal(byStranger.status, 200)
  assert.deepEqual(byStranger.body, [], 'a stranger matches nothing')
  assert.equal((await bob('PATCH', `/direct_messages?${at}`, { body: { hidden: false } })).status, 400, 'hidden can only be true')
  assert.equal((await bob('PATCH', `/direct_messages?${at}`, { body: { hidden: true, body: 'x' } })).status, 403, 'nothing else alongside it')

  const hide = await bob('PATCH', `/direct_messages?${at}`, { body: { hidden: true } })
  assert.equal(hide.status, 200)
  assert.ok(!JSON.stringify(hide.body).includes('hidden'), 'who hid it is never sent back')
  assert.equal((await bob('GET', `/direct_messages?${at}`)).body.length, 0, 'gone for bob')
  const forAlice = (await alice('GET', `/direct_messages?${at}`)).body
  assert.equal(forAlice.length, 1, 'still there for alice')
  assert.ok(!JSON.stringify(forAlice).includes('hidden'), 'and alice is not told')
  assert.deepEqual((await alice('GET', `/direct_messages?${at}&hidden_for=not.is.null`)).body, [], 'nor can she filter on it')

  // What bob hid, he can no longer touch.
  assert.deepEqual((await bob('PATCH', `/direct_messages?${at}`, { body: { read_at: new Date().toISOString() } })).body, [])
  assert.equal((await alice('GET', `/direct_messages?${at}`)).body[0].read_at, null)

  // A new message in the same conversation is not hidden.
  const [next] = (await send('alice', 'bob', 'still talking')).body
  assert.equal((await bob('GET', `/direct_messages?id=eq.${next.id}`)).body.length, 1)

  assert.equal((await alice('PATCH', `/direct_messages?${at}`, { body: { hidden: true } })).status, 200)
  assert.equal((await alice('GET', `/direct_messages?${at}`)).body.length, 0, 'gone for alice too')
  const stored = execFileSync(pgTool('psql'), ['-h', '127.0.0.1', '-p', env.PGPORT, '-U', 'scrum', '-d', 'postgres', '-At', '-c',
    `select count(*) from rows where tbl = 'direct_messages' and id = '${msg.id}'`], { encoding: 'utf8' }).trim()
  assert.equal(stored, '0', 'hidden by both: the row is deleted')
})

test('hiding one conversation leaves the others, and a read stamp keeps the hide', async () => {
  const [toBob] = (await send('alice', 'bob', 'for bob')).body
  const [toCarol] = (await send('alice', 'carol', 'for carol')).body
  const wide = await alice('PATCH', `/direct_messages?sender_id=eq.${id('alice')}&recipient_id=eq.${id('bob')}`, { body: { hidden: true } })
  assert.equal(wide.status, 200)
  assert.equal((await alice('GET', `/direct_messages?id=eq.${toBob.id}`)).body.length, 0)
  assert.equal((await alice('GET', `/direct_messages?id=eq.${toCarol.id}`)).body.length, 1, "alice's other conversation is untouched")
  // Bob reads it: that must not bring it back for alice.
  assert.equal((await bob('PATCH', `/direct_messages?id=eq.${toBob.id}`, { body: { read_at: new Date().toISOString() } })).status, 200)
  assert.equal((await alice('GET', `/direct_messages?id=eq.${toBob.id}`)).body.length, 0, 'still hidden for alice after bob read it')
  assert.ok((await bob('GET', `/direct_messages?id=eq.${toBob.id}`)).body[0].read_at, 'and bob still has it, read')
})

test('other tables are as open as before', async () => {
  const note = await alice('POST', '/messages', { body: { sender: 'alice', content: 'team chat', channel: 'all' } })
  assert.equal(note.status, 201)
  assert.equal((await carol('GET', `/messages?id=eq.${note.body[0].id}`)).body.length, 1)
})

// ---- live ----------------------------------------------------------------------------

test('live: the recipient gets a message within a second, a third person never does', async () => {
  const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
  const got = { alice: [], bob: [], carol: [] }
  const clients = []
  for (const who of Object.keys(got)) {
    const c = new RealtimeClient(wsUrl, { params: { apikey: 'anon' } })
    await c.setAuth(people[who].token)
    clients.push(c)
    await new Promise((ok, fail) => {
      c.channel(`dm-${who}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, (p) => got[who].push(p))
        .subscribe((status) => { if (status === 'SUBSCRIBED') ok(); else if (status !== 'CLOSED') fail(new Error(`${who}: ${status}`)) })
    })
  }
  try {
    const started = Date.now()
    const [msg] = (await send('alice', 'bob', 'are you there?')).body
    while (!got.bob.some((p) => p.new?.id === msg.id) && Date.now() - started < 1000) await sleep(10)
    assert.ok(got.bob.some((p) => p.eventType === 'INSERT' && p.new.body === 'are you there?'), 'bob got it within a second')
    assert.ok(got.alice.some((p) => p.eventType === 'INSERT' && p.new.id === msg.id), 'alice got her own copy')

    await bob('PATCH', `/direct_messages?id=eq.${msg.id}`, { body: { read_at: 'now' } })
    await alice('DELETE', `/direct_messages?id=eq.${msg.id}`)
    await sleep(300)
    assert.ok(got.alice.some((p) => p.eventType === 'UPDATE' && p.new.read_at), 'alice sees it read')
    assert.ok(got.bob.some((p) => p.eventType === 'DELETE' && p.old.id === msg.id), 'bob sees it deleted')

    assert.deepEqual(got.carol, [], 'carol got nothing at all')
  } finally {
    for (const c of clients) c.disconnect()
  }
})

// ---- group conversations -----------------------------------------------------------

const group = (from, members, body, extra = {}) => as(from)('POST', '/direct_messages', { body: { members: members.map(id), body, ...extra } })
const reply = (from, cid, body, extra = {}) => as(from)('POST', '/direct_messages', { body: { conversation_id: cid, body, ...extra } })
const inGroup = async (who, cid) => (await as(who)('GET', `/direct_messages?conversation_id=eq.${cid}&order=created_at`)).body
const storedCount = (cid) => execFileSync(pgTool('psql'), ['-h', '127.0.0.1', '-p', env.PGPORT, '-U', 'scrum', '-d', 'postgres', '-At', '-c',
  `select count(*) from rows where tbl = 'direct_messages' and data->>'conversation_id' = '${cid}'`], { encoding: 'utf8' }).trim()

test('a group: one message, everyone in it reads it, nobody else does', async () => {
  const res = await group('alice', ['bob', 'carol'], 'team meeting at 6', { sender_id: id('lena') })
  assert.equal(res.status, 201)
  const [m] = res.body
  assert.equal(res.body.length, 1, 'one row, not one per person')
  assert.equal(m.sender_id, id('alice'), 'the sender is whoever is signed in')
  assert.equal(m.recipient_id, null)
  assert.ok(m.conversation_id)
  assert.deepEqual(m.members, [id('alice'), id('bob'), id('carol')].sort(), 'the sender is a member')
  for (const who of ['alice', 'bob', 'carol']) assert.equal((await inGroup(who, m.conversation_id)).length, 1, `${who} reads it`)
  for (const who of ['lena', 'dan', 'vic']) {
    assert.equal((await inGroup(who, m.conversation_id)).length, 0, `${who} doesn't`)
    assert.equal((await as(who)('GET', `/direct_messages?members=cs.{${id('alice')}}`)).body.length, 0, `${who} can't filter their way in`)
  }
})

test('a group: members and the conversation are fixed; outsiders cannot post into it', async () => {
  const [m] = (await group('alice', ['bob', 'carol'], 'fixed?')).body
  const cid = m.conversation_id
  const r = await reply('bob', cid, 'yes', { members: [id('bob'), id('lena')] })
  assert.equal(r.status, 201)
  assert.deepEqual(r.body[0].members, m.members, 'a reply copies the members, whatever it says')
  assert.equal((await inGroup('lena', cid)).length, 0, 'lena was not added')
  const lena = await reply('lena', cid, 'let me in')
  assert.equal(lena.status, 403, 'not a member')
  for (const body of [{ members: [id('alice'), id('lena')] }, { conversation_id: 'other' }, { body: 'edited' }, { read_by: { [id('bob')]: 'x' } }]) {
    assert.equal((await alice('PATCH', `/direct_messages?id=eq.${m.id}`, { body })).status, 403, JSON.stringify(body))
  }
  assert.deepEqual((await inGroup('alice', cid))[0].members, m.members)
  assert.equal((await reply('lena', 'no-such-conversation', 'hi')).status, 400, 'an unknown conversation without members')
})

test('a group needs 2 to 49 others on your team who can receive messages', async () => {
  assert.equal((await group('alice', ['bob'], 'just one')).status, 400, 'one other: a direct message instead')
  assert.equal((await group('alice', ['bob', 'alice'], 'me twice')).status, 400, 'yourself does not count')
  assert.equal((await group('alice', ['bob', 'gus'], 'with a guest')).status, 400, 'a guest')
  assert.equal((await group('alice', ['bob', 'tom'], 'with a team login')).status, 400, 'a team login')
  assert.equal((await group('alice', ['bob', 'vic'], 'with another team')).status, 400, 'another team')
  const many = await alice('POST', '/direct_messages', { body: { members: Array.from({ length: 50 }, () => crypto.randomUUID()), body: 'too big' } })
  assert.equal(many.status, 400, '50 others make 51 people')
  assert.match(many.body?.message || '', /at most 50/)
  assert.equal((await as('gus')('POST', '/direct_messages', { body: { members: [id('alice'), id('bob')], body: 'guest group' } })).status, 403, 'a guest cannot start one')
})

test('a group: each member marks it read for themselves only', async () => {
  const [m] = (await group('alice', ['bob', 'carol'], 'read me')).body
  const r = await carol('PATCH', `/direct_messages?conversation_id=eq.${m.conversation_id}`, { body: { read_at: '1999-01-01' } })
  assert.equal(r.status, 200)
  const [row] = await inGroup('alice', m.conversation_id)
  assert.deepEqual(Object.keys(row.read_by), [id('carol')], 'only carol, stamped by the server')
  assert.notEqual(row.read_by[id('carol')], '1999-01-01')
  await alice('PATCH', `/direct_messages?id=eq.${m.id}`, { body: { read_at: 'now' } })
  assert.deepEqual(Object.keys((await inGroup('alice', m.conversation_id))[0].read_by), [id('carol')], 'the sender needs no stamp')
})

test('a group: leaving hides all of it for you, stops what comes after, and the others carry on', async () => {
  const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
  const [first] = (await group('alice', ['bob', 'carol'], 'one')).body
  const cid = first.conversation_id
  await reply('bob', cid, 'two')
  // Carol leaves, naming only the first message: she leaves the whole group.
  const leave = await carol('PATCH', `/direct_messages?id=eq.${first.id}`, { body: { hidden: true } })
  assert.equal(leave.status, 200)
  assert.equal((await inGroup('carol', cid)).length, 0, 'all of it is gone for carol')
  assert.equal((await inGroup('alice', cid)).length, 2, 'alice keeps it')
  assert.ok(!JSON.stringify(await inGroup('alice', cid)).includes('hidden'), 'and is not told')
  assert.equal((await reply('carol', cid, 'back?')).status, 403, 'a member who left cannot post')

  const got = { bob: [], carol: [] }
  const clients = []
  for (const who of Object.keys(got)) {
    const c = new RealtimeClient(wsUrl, { params: { apikey: 'anon' } })
    await c.setAuth(people[who].token)
    clients.push(c)
    await new Promise((ok) => c.channel(`grp-${who}`).on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, (p) => got[who].push(p))
      .subscribe((status) => { if (status === 'SUBSCRIBED') ok() }))
  }
  try {
    const [after] = (await reply('alice', cid, 'three')).body
    await sleep(400)
    assert.ok(got.bob.some((p) => p.eventType === 'INSERT' && p.new.id === after.id), 'bob gets it live')
    assert.deepEqual(got.carol, [], 'carol gets nothing')
    assert.equal((await inGroup('carol', cid)).length, 0, 'nor by reading')
  } finally {
    for (const c of clients) c.disconnect()
  }
  for (const who of ['alice', 'bob']) await as(who)('PATCH', `/direct_messages?conversation_id=eq.${cid}`, { body: { hidden: true } })
  assert.equal(storedCount(cid), '0', 'everyone left: the messages are deleted')
})

test('one-to-one messages still work alongside groups', async () => {
  const [m] = (await send('bob', 'carol', 'just us')).body
  assert.equal(m.conversation_id ?? null, null)
  assert.equal(m.members ?? null, null)
  assert.equal((await carol('GET', `/direct_messages?id=eq.${m.id}`)).body.length, 1)
  assert.equal((await alice('GET', `/direct_messages?id=eq.${m.id}`)).body.length, 0)
})

// ---- typing --------------------------------------------------------------------------

const typing = async (from, to, extra = {}) => {
  const res = await api('POST', '/functions/v1/typing', { auth: people[from].token, body: { to, ...extra } })
  assert.equal(res.status, 200)
  assert.deepEqual(res.body, { ok: true }, 'the same answer whether or not anyone was told')
}

// Each of these people with Messages open; got[who] is the typing signals they
// had. heard(): what arrived since the last look, as { who: [signals] }.
async function listenTyping(names, run) {
  const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
  let got = {}
  const clients = []
  try {
    for (const who of names) {
      const c = new RealtimeClient(wsUrl, { params: { apikey: 'anon' } })
      await c.setAuth(people[who].token)
      clients.push(c)
      await new Promise((ok, fail) => {
        c.channel(`typing-${who}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, () => {})
          .on('broadcast', { event: 'typing' }, (p) => (got[who] ||= []).push(p.payload))
          .subscribe((status) => { if (status === 'SUBSCRIBED') ok(); else if (status !== 'CLOSED') fail(new Error(`${who}: ${status}`)) })
      })
    }
    await run(async () => {
      await sleep(300)
      const heard = got
      got = {}
      return heard
    })
  } finally {
    for (const c of clients) c.disconnect()
  }
}

test('typing, one-to-one: only the other person is told, and only in a conversation both still have', async () => {
  await listenTyping(['lena', 'eve', 'carol'], async (heard) => {
    await typing('lena', id('eve'))
    assert.deepEqual(await heard(), {}, 'no conversation yet: nobody is told')

    const [first] = (await send('lena', 'eve', 'hello eve')).body
    await typing('lena', id('eve'))
    assert.deepEqual(await heard(), { eve: [{ from: id('lena'), conversation: id('lena') }] }, 'eve, and not carol or lena')
    await typing('eve', id('lena'))
    assert.deepEqual(await heard(), { lena: [{ from: id('eve'), conversation: id('eve') }] }, 'and the other way')

    await typing('lena', id('eve'), { from: id('carol'), conversation: id('carol') })
    assert.deepEqual(await heard(), { eve: [{ from: id('lena'), conversation: id('lena') }] }, 'a made-up sender is ignored')
    await typing('carol', id('eve'))
    assert.deepEqual(await heard(), {}, 'carol has no conversation with eve')
    for (const to of [id('lena'), '', null, 7, ['x'], { a: 1 }, 'g:', 'no-such-user']) await typing('lena', to)
    assert.deepEqual(await heard(), {}, 'yourself, or nonsense')

    // Deleted by the one who got it, then (a new message) by the one who sent it.
    assert.equal((await eve('PATCH', `/direct_messages?id=eq.${first.id}`, { body: { hidden: true } })).status, 200)
    await typing('lena', id('eve'))
    await typing('eve', id('lena'))
    assert.deepEqual(await heard(), {}, 'eve deleted the conversation')
    const [second] = (await send('lena', 'eve', 'one more')).body
    await typing('lena', id('eve'))
    assert.equal((await heard()).eve?.length, 1, 'a new message starts it again')
    assert.equal((await as('lena')('PATCH', `/direct_messages?id=eq.${second.id}`, { body: { hidden: true } })).status, 200)
    await typing('lena', id('eve'))
    await typing('eve', id('lena'))
    assert.deepEqual(await heard(), {}, 'lena deleted it')
  })
})

test("typing, in a group: the other members are told; outsiders and people who left aren't, and can't send it", async () => {
  const [m] = (await group('alice', ['bob', 'carol', 'eve'], 'who is writing?')).body
  const key = `g:${m.conversation_id}`
  await listenTyping(['alice', 'bob', 'carol', 'eve', 'lena'], async (heard) => {
    const fromAlice = [{ from: id('alice'), conversation: key }]
    await typing('alice', key)
    assert.deepEqual(await heard(), { bob: fromAlice, carol: fromAlice, eve: fromAlice })
    await typing('lena', key)
    assert.deepEqual(await heard(), {}, 'an outsider cannot send it')

    assert.equal((await carol('PATCH', `/direct_messages?id=eq.${m.id}`, { body: { hidden: true } })).status, 200)
    await typing('alice', key)
    assert.deepEqual(await heard(), { bob: fromAlice, eve: fromAlice }, 'carol left')
    await typing('carol', key)
    assert.deepEqual(await heard(), {}, 'and cannot send it either')
    await typing('alice', 'g:no-such-conversation')
    assert.deepEqual(await heard(), {})
  })
})

test('typing (1.9.0): a flood is dropped, and no browser can fake the event', async () => {
  await send('lena', 'bob', 'are you there?')
  await listenTyping(['bob'], async (heard) => {
    await sleep(300)
    for (let i = 0; i < 6; i++) await typing('lena', id('bob'))
    assert.equal((await heard()).bob?.length, 1, 'many at once: one is passed on')

    // Lena, with a raw socket, joins Bob's channel name and broadcasts a typing
    // event: with no listener on direct messages, and then with one. Neither reaches Bob.
    const WebSocket = (await import(join(SERVER_DIR, 'node_modules/ws/index.js'))).default
    const sock = new WebSocket(`${wsUrl}/websocket?apikey=anon&vsn=1.0.0`)
    await new Promise((ok, fail) => { sock.on('open', ok); sock.on('error', fail) })
    try {
      const push = (m) => sock.send(JSON.stringify(m))
      const fake = { type: 'broadcast', event: 'typing', payload: { from: id('carol'), conversation: id('carol') } }
      push({ topic: 'realtime:typing-bob', event: 'phx_join', ref: '1', join_ref: '1', payload: { config: { postgres_changes: [] }, access_token: people.lena.token } })
      await sleep(200)
      push({ topic: 'realtime:typing-bob', event: 'broadcast', ref: '2', join_ref: '1', payload: fake })
      push({ topic: 'realtime:typing-bob', event: 'phx_join', ref: '3', join_ref: '3', payload: { config: { postgres_changes: [{ event: '*', schema: 'public', table: 'direct_messages' }] }, access_token: people.lena.token } })
      await sleep(200)
      push({ topic: 'realtime:typing-bob', event: 'broadcast', ref: '4', join_ref: '3', payload: fake })
      assert.deepEqual(await heard(), {}, 'a faked typing event is dropped')
    } finally { sock.close() }
  })
})

test('typing, signed out: refused', async () => {
  assert.equal((await api('POST', '/functions/v1/typing', { body: { to: id('bob') } })).status, 401)
})
