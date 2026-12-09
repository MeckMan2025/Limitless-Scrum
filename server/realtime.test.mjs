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
