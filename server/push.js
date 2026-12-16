// Phone and browser alerts (Web Push), sent by this server under the app's own
// name, so they arrive with the Limitless logo and open Limitless.
//
// Who can be reached: anyone who turned notifications on in Settings. Their
// browser saved where to reach it in push_subscriptions (usePushNotifications.js).
//
// What is sent: the suggestion agent's alerts (agent.js /notify) and the test
// button in Settings (functions.js push-test). The app's other notifications
// stay in the bell.
//
// The signing keys are made once and kept in the database (server_meta), so
// nobody has to put a secret on the server by hand; the preview and the live
// site each have their own. The browser asks for the public one (index.js,
// /api/push-key). The private one is never sent anywhere or logged.

import webpush from 'web-push'
import { pool, readTable, deleteRow } from './db.js'

const META = 'vapid_keys'
// Push services want a way to reach the sender: the site's own address.
const SUBJECT = 'https://9082.firstpvrobotics.com'
const MAX_DEVICES = 20      // per person, newest first
const TIMEOUT_MS = 8000

let keysCache = null
async function vapidKeys() {
  if (keysCache) return keysCache
  await pool.query(
    'insert into server_meta (key, value) values ($1, $2) on conflict (key) do nothing',
    [META, JSON.stringify(webpush.generateVAPIDKeys())],
  )
  const { rows } = await pool.query('select value from server_meta where key = $1', [META])
  return (keysCache = JSON.parse(rows[0].value))
}

export const pushPublicKey = async () => (await vapidKeys()).publicKey

// The addresses come from the browser, so anyone signed in could save any URL.
// Only the real push services are ever contacted, never another address (this
// server's own network included).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
]
export function isPushService(endpoint) {
  try {
    const u = new URL(String(endpoint))
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((h) => h.test(u.hostname))
  } catch { return false }
}

const usable = (s) => isPushService(s?.endpoint) && typeof s.p256dh === 'string' && typeof s.auth === 'string'

// Send { title, body } to every device of these people. Never throws: an alert
// that can't be delivered must not undo what it was about. People who turned
// notifications off in Settings are skipped. Returns how many were accepted.
export async function sendPush(userIds, { title, body = '' }, { send = webpush.sendNotification.bind(webpush) } = {}) {
  let sent = 0
  try {
    const ids = new Set(userIds.map(String))
    const off = new Set((await readTable(pool, 'profiles'))
      .filter((p) => ids.has(String(p.id)) && p.notification_prefs?.enabled === false).map((p) => String(p.id)))
    const devices = new Map()   // by endpoint: one alert per device
    const perPerson = new Map()
    const subs = (await readTable(pool, 'push_subscriptions'))
      .filter((s) => ids.has(String(s.user_id)) && !off.has(String(s.user_id)) && usable(s))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    for (const s of subs) {
      const n = perPerson.get(s.user_id) || 0
      if (n >= MAX_DEVICES || devices.has(s.endpoint)) continue
      perPerson.set(s.user_id, n + 1)
      devices.set(s.endpoint, s)
    }
    if (!devices.size) return 0

    const { publicKey, privateKey } = await vapidKeys()
    const payload = JSON.stringify({ title: String(title).slice(0, 120), body: String(body).slice(0, 400) })
    const options = { vapidDetails: { subject: SUBJECT, publicKey, privateKey }, TTL: 24 * 60 * 60, timeout: TIMEOUT_MS }
    await Promise.all([...devices.values()].map(async (s) => {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options)
        sent++
      } catch (e) {
        // Gone for good (removed from the Home Screen, or turned off): forget it.
        if (e?.statusCode === 404 || e?.statusCode === 410) await deleteRow(pool, 'push_subscriptions', s.id).catch(() => {})
        else console.error(`Push to ${new URL(s.endpoint).hostname} failed: ${e?.statusCode || e?.message || e}`)
      }
    }))
  } catch (e) {
    console.error('Push failed:', e?.message || e)
  }
  return sent
}

// The test button in Settings: only ever to the caller's own devices, and one
// every few seconds at most.
const lastTest = new Map()
export async function pushTest(claims) {
  const id = String(claims?.sub ?? '')
  if (!id) return { status: 401, body: { error: 'Missing authorization' } }
  const now = Date.now()
  for (const [k, t] of lastTest) if (now - t > 5000) lastTest.delete(k)
  if (lastTest.has(id)) return { status: 429, body: { error: 'Wait a few seconds, then try again.' } }
  lastTest.set(id, now)
  const sent = await sendPush([id], { title: 'Limitless Scrum notifications work', body: 'Alerts from Limitless will look like this.' })
  return { status: 200, body: { sent } }
}
