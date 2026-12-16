// Tests for phone alerts (push.js), against a real server and a throwaway
// PostgreSQL. No push service is ever contacted: sending is stood in for.
//   node --test server/push.test.mjs   (needs initdb and pg_ctl, see test-harness.mjs)

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { start } from './test-harness.mjs'

let h, push, db, ann, bob, agentKey
const APPLE = 'https://web.push.apple.com/'
const keys = () => {
  const e = createECDH('prime256v1')
  return { p256dh: e.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') }
}
const subscribe = async (who, endpoint) => {
  const r = await h.rest(who.token, 'POST', '/push_subscriptions?on_conflict=user_id,endpoint', {
    body: { user_id: who.id, endpoint, ...keys() }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
  })
  assert.equal(r.status, 201, JSON.stringify(r.body))
}
// An account with its profile, as the app makes one on first sign-in.
const person = async (email, name, roles) => {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, function_tags: [roles] } })
  assert.ok(r.status < 300, JSON.stringify(r.body))
  return who
}
const mine = async (who) => (await h.rest(who.token, 'GET', `/push_subscriptions?user_id=eq.${who.id}&select=*`)).body

before(async () => {
  h = await start('scrum-push-test-')
  for (const k of ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE']) process.env[k] = h.env[k]
  push = await import('./push.js')
  db = await import('./db.js')
  ann = await person('ann@example.org', 'Ann', 'Co-Founder')
  bob = await person('bob@example.org', 'Bob', 'Programming')
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(h.cli('agent-key'))[1]
})
after(async () => { await db?.pool.end(); await h?.stop() })

test('only the real push services are ever contacted', () => {
  for (const ok of [`${APPLE}abc`, 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://db5p.notify.windows.com/w/?token=x']) {
    assert.ok(push.isPushService(ok), ok)
  }
  for (const no of ['http://web.push.apple.com/x', 'https://127.0.0.1/x', 'https://localhost:8080/', 'https://web.push.apple.com.evil.org/x',
    'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a:b@fcm.googleapis.com/x', 'file:///etc/passwd', '', null]) {
    assert.ok(!push.isPushService(no), String(no))
  }
})

test('the public key is served, stays the same, and the private one is not readable', async () => {
  const a = await h.api('GET', '/push-key'), b = await h.api('GET', '/push-key')
  assert.equal(a.status, 200)
  assert.equal(Buffer.from(a.body.key, 'base64url').length, 65)
  assert.deepEqual(Object.keys(a.body), ['key'])
  assert.equal(a.body.key, b.body.key)
  assert.equal(await push.pushPublicKey(), a.body.key, 'another process uses the same key')
  const leak = await h.rest(ann.token, 'GET', '/server_meta?select=*')
  assert.ok(!JSON.stringify(leak.body).includes('privateKey'))
})

test('an alert goes to each device of the people named, signed with our key, and nobody else', async () => {
  await subscribe(ann, `${APPLE}ann-phone`)
  await subscribe(ann, 'https://fcm.googleapis.com/fcm/send/ann-laptop')
  await subscribe(ann, 'https://127.0.0.1/inside')
  await subscribe(bob, `${APPLE}bob-phone`)
  const calls = []
  const send = async (sub, payload, opts) => { calls.push({ sub, payload: JSON.parse(payload), opts }) }
  assert.equal(await push.sendPush([ann.id], { title: 'Live: x', body: 'y' }, { send }), 2)
  assert.deepEqual(calls.map((c) => c.sub.endpoint).sort(), ['https://fcm.googleapis.com/fcm/send/ann-laptop', `${APPLE}ann-phone`])
  assert.deepEqual(calls[0].payload, { title: 'Live: x', body: 'y' })
  assert.equal(calls[0].opts.vapidDetails.publicKey, (await h.api('GET', '/push-key')).body.key)
})

test('web-push can encrypt and sign for a saved device', async () => {
  const webpush = (await import('web-push')).default
  let req
  const send = async (sub, payload, opts) => { req = webpush.generateRequestDetails(sub, payload, opts) }
  assert.equal(await push.sendPush([bob.id], { title: 't' }, { send }), 1)
  assert.match(req.headers.Authorization, /^vapid t=/)
  assert.equal(req.headers['Content-Encoding'], 'aes128gcm')
})

test('a device that is gone is forgotten; another failure is not', async () => {
  const fail = (code) => async (sub) => { if (sub.endpoint.endsWith('ann-phone')) throw Object.assign(new Error('x'), { statusCode: code }) }
  assert.equal(await push.sendPush([ann.id], { title: 't' }, { send: fail(500) }), 1)
  assert.equal((await mine(ann)).length, 3)
  assert.equal(await push.sendPush([ann.id], { title: 't' }, { send: fail(410) }), 1)
  assert.ok(!(await mine(ann)).some((s) => s.endpoint.endsWith('ann-phone')))
})

test('nobody who turned notifications off is alerted', async () => {
  await h.rest(bob.token, 'PATCH', `/profiles?id=eq.${bob.id}`, { body: { notification_prefs: { enabled: false } } })
  let n = 0
  assert.equal(await push.sendPush([bob.id], { title: 't' }, { send: async () => { n++ } }), 0)
  assert.equal(n, 0)
})

test("the agent's notify still fills the bell, and says how many devices it reached", async () => {
  const cat = await person('cat@example.org', 'Cat', 'Programming')
  const r = await h.api('POST', '/agent/v1/notify', { auth: agentKey, body: { emails: ['cat@example.org'], title: 'Plan ready', body: 'b' } })
  assert.deepEqual(r, { status: 200, body: { notified: 1, pushed: 0 } })
  assert.equal((await h.rest(cat.token, 'GET', `/notifications?user_id=eq.${cat.id}&select=*`)).body.length, 1)
})

test('the test button needs a sign-in, and waits between presses', async () => {
  assert.equal((await h.api('POST', '/functions/v1/push-test', { body: {} })).status, 401)
  const eve = await person('eve@example.org', 'Eve', 'Programming')
  assert.deepEqual(await h.api('POST', '/functions/v1/push-test', { auth: eve.token, body: {} }), { status: 200, body: { sent: 0 } })
  assert.equal((await h.api('POST', '/functions/v1/push-test', { auth: eve.token, body: {} })).status, 429)
})
