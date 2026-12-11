// Presence (the sidebar's Online Now) through realtime.js, driven by the real
// supabase-js realtime client. Run: npm run test:server

import { test, mock } from 'node:test'
import assert from 'node:assert'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
mock.module(ROOT + '/server/auth.js', { namedExports: {
  verifyJwt: async (t) => (t && t.startsWith('good-') ? { sub: t, exp: 9e9 } : null),
}})
const { attachRealtime } = await import(ROOT + '/server/realtime.js')
const { RealtimeClient } = await import(ROOT + '/node_modules/@supabase/realtime-js/dist/main/index.js')

// Nothing here sleeps to give the server time: each test waits for the event it
// expects (a presence sync, a join reply), and fails with what it saw if that
// doesn't come within TIMEOUT. The 'late' delays below are part of what is
// being tested (a token that comes after the join), not waits for a result.
const TIMEOUT = 5000

async function room() {
  const server = http.createServer()
  attachRealtime(server, '/realtime/v1/websocket')
  await new Promise(r => server.listen(0, r))
  const url = `ws://127.0.0.1:${server.address().port}/realtime/v1`
  const seen = {}, history = {}, chans = {}, clients = {}, ready = {}
  const watchers = new Set()
  const changed = () => { for (const w of [...watchers]) w() }
  // mode: 'early' token, 'late' token after track, 'never', 'untrack-first' (track, untrack, then token)
  // ready[name] settles once everything the mode sends has been sent.
  const join = (name, mode, lateMs = 100) => {
    const c = new RealtimeClient(url, { params: { apikey: 'anon' } })
    clients[name] = c
    history[name] = []
    if (mode === 'early') c.setAuth('good-' + name)
    const ch = c.channel('online-presence', { config: { presence: { key: name } } })
    chans[name] = ch
    const later = (fn) => new Promise((r) => setTimeout(() => r(fn()), lateMs))
    ready[name] = new Promise((resolve) => {
      ch.on('presence', { event: 'sync' }, () => {
        seen[name] = Object.keys(ch.presenceState()).sort()
        history[name].push(seen[name])
        changed()
      }).subscribe(async (status) => {
        if (status !== 'SUBSCRIBED') return
        await ch.track({ online_at: new Date().toISOString() })
        if (mode === 'untrack-first') { await ch.untrack(); await later(() => c.setAuth('good-' + name)) }
        if (mode === 'late') await later(() => c.setAuth('good-' + name))
        resolve()
      })
    })
  }
  // Resolves when `name` sees exactly `who`; rejects after TIMEOUT with what it saw.
  const until = (name, who) => new Promise((resolve, reject) => {
    const want = [...who].sort()
    const check = () => {
      if (JSON.stringify(seen[name]) !== JSON.stringify(want)) return
      watchers.delete(check); clearTimeout(t); resolve()
    }
    const t = setTimeout(() => {
      watchers.delete(check)
      reject(new Error(`${name} never saw ${JSON.stringify(want)}; last saw ${JSON.stringify(seen[name])}, history ${JSON.stringify(history[name])}`))
    }, TIMEOUT)
    watchers.add(check); check()
  })
  // A round trip on name's socket, twice over: anything the server sent it
  // before this (a presence update) has arrived by the time it resolves.
  let flushes = 0
  const flush = async (name) => {
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`${name}: no reply to a join within ${TIMEOUT}ms`)), TIMEOUT)
        clients[name].channel(`flush-${++flushes}`).subscribe((st) => { if (st === 'SUBSCRIBED') { clearTimeout(t); resolve() } })
      })
    }
  }
  const done = () => { for (const c of Object.values(clients)) c.disconnect(); server.close() }
  return { join, until, flush, seen, history, chans, clients, ready, done }
}

// Both see each other, whether the token comes before the join or after it.
async function run(late) {
  const t = await room()
  try {
    t.join('alice', late ? 'late' : 'early', 50); t.join('bob', late ? 'late' : 'early', 50)
    await Promise.all([t.until('alice', ['alice', 'bob']), t.until('bob', ['alice', 'bob'])])
  } finally { t.done() }
}
test('token present at join', () => run(false))
test('token arrives after join', () => run(true))

// ---- more cases: mixed sign-in timing, leaving, untrack and token refresh ----

test('mixed: one early, one late (500ms), one never signed in', async () => {
  const t = await room()
  try {
    t.join('alice', 'early'); t.join('bob', 'late', 500); t.join('eve', 'never')
    await Promise.all([t.until('alice', ['alice', 'bob']), t.until('bob', ['alice', 'bob'])])
    await t.ready.eve
    await t.flush('eve')
    assert.ok(t.history.eve.every((w) => w.length === 0), 'unsigned socket gets no presence: ' + JSON.stringify(t.history.eve))
  } finally { t.done() }
})

test('late joiner after others are settled still sees everyone, and they see it', async () => {
  const t = await room()
  try {
    t.join('alice', 'late'); t.join('bob', 'late')
    await Promise.all([t.until('alice', ['alice', 'bob']), t.until('bob', ['alice', 'bob'])])
    t.join('carol', 'late', 300)
    await Promise.all(['alice', 'bob', 'carol'].map((n) => t.until(n, ['alice', 'bob', 'carol'])))
  } finally { t.done() }
})

test('untrack before the token arrives: never shown', async () => {
  const t = await room()
  try {
    t.join('alice', 'early'); t.join('ghost', 'untrack-first', 200)
    await t.until('alice', ['alice'])
    await t.ready.ghost        // ghost has tracked, untracked and sent its token
    await t.flush('ghost')     // ... and the server has dealt with all of it
    await t.flush('alice')     // ... and anything it told alice has arrived
    assert.ok(t.history.alice.every((w) => !w.includes('ghost')), 'ghost never shown: ' + JSON.stringify(t.history.alice))
    assert.deepStrictEqual(t.seen.alice, ['alice'])
  } finally { t.done() }
})

test('a late-signed-in client that leaves disappears for the others', async () => {
  const t = await room()
  try {
    t.join('alice', 'late'); t.join('bob', 'late')
    await t.until('alice', ['alice', 'bob'])
    t.clients.bob.disconnect()
    await t.until('alice', ['alice'])
  } finally { t.done() }
})

test('token refresh (setAuth again) does not duplicate presence', async () => {
  const t = await room()
  try {
    t.join('alice', 'late'); t.join('bob', 'early')
    await Promise.all([t.until('alice', ['alice', 'bob']), t.until('bob', ['alice', 'bob'])])
    await t.ready.alice
    await t.clients.alice.setAuth('good-alice')
    await t.flush('alice')
    await t.flush('bob')
    assert.equal(t.chans.bob.presenceState().alice?.length, 1, 'alice has one presence entry')
  } finally { t.done() }
})

// ---- a bad client must not stop the server ----
// A websocket frame from a browser is always masked. An unmasked one makes ws
// report an error on the socket; with nobody listening for it, that stopped the
// whole server (seen on live, 2026-12-09).

import net from 'node:net'

async function sturdyServer() {
  const server = http.createServer((req, res) => { res.writeHead(200); res.end('ok') })
  attachRealtime(server, '/realtime/v1/websocket')
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  return { server, port: server.address().port }
}

const UPGRADE = (path) => `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
  'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n'

// Opens a raw connection, writes `first`, then (once the server answers) `then`.
// Resolves with what the server sent and whether it closed the connection.
function raw(port, first, then, { reset = false } = {}) {
  return new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1')
    let got = Buffer.alloc(0), sentThen = false
    const done = (closed) => { clearTimeout(t); c.destroy(); resolve({ text: got.toString('latin1'), closed }) }
    const t = setTimeout(() => done(false), 5000)
    c.on('connect', () => { c.write(first); if (reset) c.resetAndDestroy() })
    c.on('data', (d) => {
      got = Buffer.concat([got, d])
      if (then && !sentThen && got.includes('\r\n\r\n')) { sentThen = true; c.write(then) }
    })
    c.on('error', () => {})
    c.on('close', () => done(true))
  })
}

async function stillWorks(port) {
  const res = await fetch(`http://127.0.0.1:${port}/anything`)
  assert.equal(res.status, 200, 'the server still answers HTTP')
  assert.equal(await res.text(), 'ok')
  const c = new RealtimeClient(`ws://127.0.0.1:${port}/realtime/v1`, { params: { apikey: 'anon' } })
  await c.setAuth('good-carol')
  const status = await new Promise((resolve) => {
    const t = setTimeout(() => resolve('timed out'), 5000)
    c.channel('after-bad-client').subscribe((s) => { if (s === 'SUBSCRIBED') { clearTimeout(t); resolve(s) } })
  })
  c.disconnect()
  assert.equal(status, 'SUBSCRIBED', 'a normal client can still connect and join')
}

test('an unmasked frame drops that socket, not the server', async () => {
  const { server, port } = await sturdyServer()
  const errors = mock.method(console, 'error', () => {})
  try {
    // FIN + text opcode, mask bit clear, 2 bytes: "hi"
    const r = await raw(port, UPGRADE('/realtime/v1/websocket?vsn=1.0.0'), Buffer.from([0x81, 0x02, 0x68, 0x69]))
    assert.match(r.text, /^HTTP\/1\.1 101/, 'the handshake succeeded')
    assert.ok(r.closed, 'the server closed the bad socket')
    assert.ok(errors.mock.calls.some(c => /WS_ERR_EXPECTED_MASK/.test(String(c.arguments[0]))), 'it logged one short line')
    assert.ok(errors.mock.calls.every(c => !String(c.arguments.join(' ')).includes('hi')), 'without the frame contents')
    await stillWorks(port)
  } finally { errors.mock.restore(); server.close() }
})

test('a reset mid-upgrade, a bad upgrade URL and a garbage request do not stop the server', async () => {
  const { server, port } = await sturdyServer()
  const errors = mock.method(console, 'error', () => {})
  try {
    await raw(port, UPGRADE('/realtime/v1/websocket'), null, { reset: true })
    for (let i = 0; i < 5; i++) await raw(port, UPGRADE('/realtime/v1/websocket').slice(0, 60), null, { reset: true })
    const bad = await raw(port, UPGRADE('http://[::1'), null)
    assert.ok(bad.closed && !/101/.test(bad.text), 'an unparsable upgrade URL is refused')
    const other = await raw(port, UPGRADE('/not-realtime'), null)
    assert.ok(other.closed && !/101/.test(other.text), 'an upgrade to another path is refused')
    const junk = await raw(port, 'NOT HTTP AT ALL\r\n\r\n', null)
    assert.ok(junk.closed, 'a garbage request is closed')
    await stillWorks(port)
  } finally { errors.mock.restore(); server.close() }
})
