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
