// Limitless Scrum's server, as it runs on the robotics server.
//
// One process serves the built app and stands in for the Supabase project it
// was written against, all under the app's path (BASE_PATH_1, e.g. /scrum):
//
//   /scrum/                         the app (dist/)
//   /scrum/healthz                  200 when the database answers (robotics.yml)
//   /scrum/api/version              the running release's version (public)
//   /scrum/api/push-key             the public key alerts are signed with    push.js
//   /scrum/api/auth/v1/...          accounts                       auth.js
//   /scrum/api/rest/v1/...          the app's tables               rest.js
//   /scrum/api/realtime/v1/websocket  live updates                 realtime.js
//   /scrum/api/storage/v1/...       uploaded files                 storage.js
//   /scrum/api/functions/v1/...     account tools                  functions.js
//   /scrum/api/agent/v1/...         the suggestion agent (data key) agent.js
//
// Every computer signed in to the same address sees the same boards, calendar
// and settings, and sees each other's changes as they are made.
//
//   node server/index.js                 run it (PG* variables say which database)
//   node server/cli.js approve <email>   invite someone (the first account, mostly)

import { startScheduler } from './scheduled.js'
import http from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool, migrate, backfillProfileEmails } from './db.js'
import { handleAuth, callerFrom } from './auth.js'
import { handleRest } from './rest.js'
import { withAudit, audited, purgeAudit } from './audit.js'
import { seedPolls } from './pollRules.js'
import { purgeTrash } from './taskTrash.js'
import { purgeVisits } from './appVisits.js'
import { purgeSessions } from './appSessions.js'
import { handleStorage, openFile } from './storage.js'
import { handleFunction } from './functions.js'
import { attachRealtime } from './realtime.js'
import { handleAgent } from './agent.js'
import { bindBuiltInApprovers } from './planRules.js'
import { pushPublicKey } from './push.js'
import { CHANGELOG } from '../src/data/changelog.js'

const BASE = (process.env.BASE_PATH_1 || process.env.BASE_PATH || '/scrum').replace(/\/+$/, '')
const PORT = Number(process.env.PORT || 8080)
// Tests set LISTEN_HOST=127.0.0.1 (server/test-servers.mjs), so a port another
// process already holds on 127.0.0.1 fails with EADDRINUSE instead of quietly
// sharing it. Unset, as on the robotics server: every interface, as before.
const LISTEN_HOST = process.env.LISTEN_HOST || undefined
const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const API = `${BASE}/api`
const MAX_JSON = 25 * 1024 * 1024

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
}

class TooLarge extends Error {}

function bodyReader(req) {
  let done = null
  return (limit) => (done ||= new Promise((ok, fail) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { fail(new TooLarge()); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => ok(Buffer.concat(chunks)))
    req.on('error', fail)
  }))
}

function sendJson(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { ...(text ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers })
  res.end(text)
}

async function serveFile(res, file, req, cacheForever) {
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return false
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    // Hashed build files never change; everything else is checked each time,
    // so a release reaches everyone on their next visit.
    'Cache-Control': cacheForever ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
  return true
}

// Folders that hold only files: nothing under them is a screen of this app.
const FILE_FOLDERS = ['/assets/', '/scouting/']

async function serveApp(req, res, path) {
  const rel = decodeURIComponent(path.slice(BASE.length)) || '/'
  const file = resolve(DIST, '.' + rel)
  if (file.startsWith(DIST + sep) && await serveFile(res, file, req, rel.startsWith('/assets/'))) return
  // A folder of its own pages (scouting/, the FRC Scouting app) opens its
  // index.html, rather than being taken for a screen inside this app.
  if (rel.endsWith('/') && file.startsWith(DIST + sep) && await serveFile(res, resolve(file, 'index.html'), req, false)) return
  // A missing file in a folder of real files is a 404. Handing back this
  // app's page instead told a browser (and the scouting app's offline cache)
  // that scouting/nope.html exists and is the Scrum app.
  if (FILE_FOLDERS.some((f) => rel.startsWith(f))) return sendJson(res, 404, { error: 'Not found' })
  // Anything else is a screen inside the app.
  const page = resolve(DIST, 'index.html')
  if (!(await serveFile(res, page, req, false))) sendJson(res, 503, { error: 'The app has not been built (npm run build)' })
}

async function serveApi(req, res, path, url) {
  const method = req.method.toUpperCase()
  if (method === 'OPTIONS') { res.writeHead(204); return res.end() }
  const readBody = bodyReader(req)
  const parseJson = async () => {
    const raw = await readBody(MAX_JSON)
    if (!raw.length) return null
    try { return JSON.parse(raw.toString()) } catch { return null }
  }
  const sub = path.slice(API.length)
  const claims = await callerFrom(req)

  if (sub.startsWith('/auth/v1/')) {
    const r = await handleAuth(method, sub.slice(8), url.searchParams, await parseJson(), req)
    return sendJson(res, r.status, r.body)
  }
  // Writes are recorded (audit.js): who, what, which rows.
  const audit = (kind, target, body, fn) => (audited(kind, method, target.split(':').pop(), body) ? withAudit({ method, target, claims }, fn) : fn())
  if (sub.startsWith('/rest/v1/')) {
    const body = ['POST', 'PATCH', 'PUT'].includes(method) ? await parseJson() : null
    const table = decodeURIComponent(sub.slice(9).split('/')[0].split('?')[0])
    const r = await audit('rest', table, body, () => handleRest(method, sub.slice(8), url.searchParams, body, req, claims))
    return sendJson(res, r.status, r.body, r.headers)
  }
  if (sub.startsWith('/storage/v1/')) {
    const r = await audit('storage', `storage:${sub.slice(12).split('/')[1] || ''}`, null, () => handleStorage(method, sub.slice(11), req, readBody, claims))
    if (!r.file) return sendJson(res, r.status, r.body)
    res.writeHead(200, { 'Content-Type': r.contentType, 'Content-Length': r.size, 'Cache-Control': r.private ? 'private, no-store' : 'public, max-age=3600' })
    if (method === 'HEAD') return res.end()
    return openFile(r.file).pipe(res)
  }
  if (sub.startsWith('/agent/v1/')) {
    const body = method === 'POST' ? await parseJson() : null
    const r = await (method === 'POST'
      ? withAudit({ method, target: `agent:${sub.slice(10).split('/')[0]}`, claims: { agent: true } }, () => handleAgent(method, sub.slice(9), url.searchParams, body, req))
      : handleAgent(method, sub.slice(9), url.searchParams, body, req))
    return sendJson(res, r.status, r.body)
  }
  if (sub.startsWith('/functions/v1/')) {
    const body = await parseJson()
    const name = sub.slice(14).split('/')[0]
    const r = await audit('functions', `fn:${name}`, body, () => handleFunction(method, sub.slice(14), body, claims))
    return sendJson(res, r.status, r.body)
  }
  return sendJson(res, 404, { error: 'Not found' })
}

const server = http.createServer(async (req, res) => {
  const started = Date.now()
  const url = new URL(req.url, 'http://local')
  const path = url.pathname
  res.on('finish', () => {
    if (res.statusCode >= 500) console.error(`${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`)
  })
  try {
    if (path === `${BASE}/healthz`) {
      await pool.query('select 1')
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      return res.end('ok')
    }
    // Which release is running (the newest What's New entry). Public: the
    // suggestion agent checks it to know a release really went live.
    if (path === `${API}/version`) return sendJson(res, 200, { version: CHANGELOG[0]?.version || null }, { 'Cache-Control': 'no-store' })
    // Public by design: a browser needs it to turn notifications on.
    if (path === `${API}/push-key`) return sendJson(res, 200, { key: await pushPublicKey() }, { 'Cache-Control': 'no-store' })
    if (path === API || path.startsWith(`${API}/`)) return await serveApi(req, res, path, url)
    if (path === BASE || path === '/') { res.writeHead(302, { Location: `${BASE}/` }); return res.end() }
    if (path.startsWith(`${BASE}/`)) return await serveApp(req, res, path)
    return sendJson(res, 404, { error: 'Not found' })
  } catch (e) {
    if (e instanceof TooLarge) return sendJson(res, 413, { error: 'Too large' })
    console.error(`${req.method} ${path} failed:`, e)
    if (!res.headersSent) sendJson(res, 500, { message: 'Server error' })
    else res.end()
  }
})

attachRealtime(server, `${API}/realtime/v1/websocket`)

// The tables have to be right before anything runs, so a failed migration
// still stops the server (and the old version keeps running).
await migrate()
// Listen straight after: /healthz must answer within seconds, or a release
// never goes live. The steps below work on the live database, which can be
// slow or surprising, so they run afterwards and none of them can stop it.
server.listen(PORT, LISTEN_HOST, () => console.log(`Limitless Scrum on :${PORT}${BASE}/`))
// Calendar reminders, every minute (scheduled.js).
startScheduler()

// Tasks over 30 days in the Trash go for good: at startup, and every three hours.
const purge = () => purgeTrash().then((n) => { if (n) console.log(`Trash: removed ${n} task(s) deleted over 30 days ago`) }, (e) => console.error('Trash purge failed:', e.message))
setInterval(purge, 3 * 60 * 60 * 1000).unref()
// The audit log keeps 90 days (audit.js): at startup, and daily.
const purgeLog = () => purgeAudit().then((n) => { if (n) console.log(`Audit log: removed ${n} entr${n === 1 ? 'y' : 'ies'} over 90 days old`) }, (e) => console.error('Audit purge failed:', e.message))
setInterval(purgeLog, 24 * 60 * 60 * 1000).unref()
// App check counts and Analytics' sessions are kept 30 days (appVisits.js,
// appSessions.js): at startup, and daily. Each goes on if the other fails.
const purgeChecks = () => Promise.all([
  purgeVisits().then((n) => { if (n) console.log(`App checks: removed ${n} daily count(s) over 30 days old`) }, (e) => console.error('App checks purge failed:', e.message)),
  purgeSessions().then((n) => { if (n) console.log(`Analytics: removed ${n} session(s) over 30 days old`) }, (e) => console.error('Analytics purge failed:', e.message)),
])
setInterval(purgeChecks, 24 * 60 * 60 * 1000).unref()

// One step at a time, in order. A step that fails is logged and the next one
// still runs; the time each takes is logged so a slow one shows up.
async function startupSteps() {
  const steps = [
    // Profiles made before the server stamped emails (db.js putRow).
    ['backfillProfileEmails', async () => {
      const stamped = await backfillProfileEmails()
      if (stamped) console.log(`Profiles: ${stamped} given their sign-in's email`)
    }],
    ['seedPolls', seedPolls],
    // Plan approvers are accounts: bind the built-in ones to theirs, if made (planRules.js).
    ['bindBuiltInApprovers', bindBuiltInApprovers],
    ['purge', purge],
    ['purgeLog', purgeLog],
    ['purgeChecks', purgeChecks],
  ]
  for (const [name, step] of steps) {
    const started = Date.now()
    try {
      await step()
      console.log(`Startup: ${name} done in ${Date.now() - started}ms`)
    } catch (e) {
      console.error(`Startup: ${name} failed: ${e?.message || e}`)
    }
  }
}
startupSteps()

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close()
    pool.end().finally(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
