// Presence (the sidebar's Online Now) through realtime.js, driven by the real
// supabase-js realtime client. Run: npm run test:server

import { test, mock } from 'node:test'
import assert from 'node:assert'
import http from 'node:http'
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
mock.module(ROOT + '/server/auth.js', { namedExports: {
  verifyJwt: async (t) => (t && t.startsWith('good-') ? { sub: t, exp: 9e9 } : null),
}})
const { attachRealtime } = await import(ROOT + '/server/realtime.js')
const { RealtimeClient } = await import(ROOT + '/node_modules/@supabase/realtime-js/dist/main/index.js')

const wait = (ms) => new Promise(r => setTimeout(r, ms))

async function run(late) {
  const server = http.createServer()
  attachRealtime(server, '/realtime/v1/websocket')
  await new Promise(r => server.listen(0, r))
  const url = `ws://127.0.0.1:${server.address().port}/realtime/v1`
  const seen = {}
  const clients = []
  for (const name of ['alice', 'bob']) {
    // late: as often happens in the app, the channel joins before the token comes.
    const c = new RealtimeClient(url, { params: { apikey: 'anon' } })
    if (!late) await c.setAuth('good-' + name)
    clients.push(c)
    const ch = c.channel('online-presence', { config: { presence: { key: name } } })
    ch.on('presence', { event: 'sync' }, () => { seen[name] = Object.keys(ch.presenceState()).sort() })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (late) setTimeout(() => c.setAuth('good-' + name), 50)
          await ch.track({ online_at: new Date().toISOString() })
        }
      })
  }
  await wait(1500)
  for (const c of clients) c.disconnect()
  server.close()
  assert.deepStrictEqual(seen.alice, ['alice', 'bob'], 'alice sees: ' + JSON.stringify(seen.alice))
  assert.deepStrictEqual(seen.bob, ['alice', 'bob'], 'bob sees: ' + JSON.stringify(seen.bob))
}
test('token present at join', () => run(false))
test('token arrives after join', () => run(true))

// ---- more cases: mixed sign-in timing, leaving, untrack and token refresh ----

async function room() {
  const server = http.createServer()
  attachRealtime(server, '/realtime/v1/websocket')
  await new Promise(r => server.listen(0, r))
  const url = `ws://127.0.0.1:${server.address().port}/realtime/v1`
  const seen = {}, chans = {}, clients = {}
  // mode: 'early' token, 'late' token after track, 'never', 'untrack-first' (track, untrack, then token)
  const join = (name, mode, lateMs = 100) => {
    const c = new RealtimeClient(url, { params: { apikey: 'anon' } })
    clients[name] = c
    if (mode === 'early') c.setAuth('good-' + name)
    const ch = c.channel('online-presence', { config: { presence: { key: name } } })
    chans[name] = ch
    ch.on('presence', { event: 'sync' }, () => { seen[name] = Object.keys(ch.presenceState()).sort() })
      .subscribe(async (status) => {
        if (status !== 'SUBSCRIBED') return
        await ch.track({ online_at: new Date().toISOString() })
        if (mode === 'untrack-first') { await ch.untrack(); setTimeout(() => c.setAuth('good-' + name), lateMs) }
        if (mode === 'late') setTimeout(() => c.setAuth('good-' + name), lateMs)
      })
  }
  const done = () => { for (const c of Object.values(clients)) c.disconnect(); server.close() }
  return { join, seen, chans, clients, done }
}

test('mixed: one early, one late (500ms), one never signed in', async () => {
  const t = await room()
  t.join('alice', 'early'); t.join('bob', 'late', 500); t.join('eve', 'never')
  await wait(1800)
  t.done()
  assert.deepStrictEqual(t.seen.alice, ['alice', 'bob'])
  assert.deepStrictEqual(t.seen.bob, ['alice', 'bob'])
  assert.ok(!t.seen.eve || t.seen.eve.length === 0, 'unsigned socket gets no presence: ' + JSON.stringify(t.seen.eve))
})

test('late joiner after others are settled still sees everyone, and they see it', async () => {
  const t = await room()
  t.join('alice', 'late'); t.join('bob', 'late')
  await wait(800)
  t.join('carol', 'late', 300)
  await wait(1200)
  t.done()
  for (const n of ['alice', 'bob', 'carol']) assert.deepStrictEqual(t.seen[n], ['alice', 'bob', 'carol'], n)
})

test('untrack before the token arrives: never shown', async () => {
  const t = await room()
  t.join('alice', 'early'); t.join('ghost', 'untrack-first', 200)
  await wait(1200)
  t.done()
  assert.deepStrictEqual(t.seen.alice, ['alice'])
})

test('a late-signed-in client that leaves disappears for the others', async () => {
  const t = await room()
  t.join('alice', 'late'); t.join('bob', 'late')
  await wait(900)
  assert.deepStrictEqual(t.seen.alice, ['alice', 'bob'])
  t.clients.bob.disconnect()
  await wait(600)
  t.done()
  assert.deepStrictEqual(t.seen.alice, ['alice'])
})

test('token refresh (setAuth again) does not duplicate presence', async () => {
  const t = await room()
  t.join('alice', 'late'); t.join('bob', 'early')
  await wait(800)
  t.clients.alice.setAuth('good-alice')
  await wait(500)
  const metas = t.chans.bob.presenceState().alice?.length
  t.done()
  assert.equal(metas, 1, 'alice has one presence entry')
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
    const t = setTimeout(() => done(false), 1500)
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
    const t = setTimeout(() => resolve('timed out'), 2000)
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
