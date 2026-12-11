// What the server hands out for the app's own addresses: the built app, the
// FRC Scouting app in its scouting/ folder, and this app's page for any
// screen inside it. Run after `npm run build` (it reads dist/):
// npm run test:server
//
// The database is stubbed out: none of this reads it.

import { test, mock, before } from 'node:test'
import assert from 'node:assert'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
const noop = async () => {}
const client = { query: async () => ({ rows: [] }), release() {} }
mock.module(ROOT + '/server/db.js', { namedExports: {
  pool: { query: client.query, connect: async () => client, on() {} },
  migrate: noop, backfillProfileEmails: async () => 0, jwtSecret: async () => 'x'.repeat(32), readTable: async () => [], putRow: noop, deleteRow: noop,
  lockTable: noop, transaction: async (f) => f(client), validTable: () => true,
}})

let base
before(async () => {
  if (!existsSync(ROOT + '/dist/index.html') || !existsSync(ROOT + '/dist/scouting/index.html')) {
    throw new Error('dist/ is missing or has no scouting/: run `npm run build` first')
  }
  // A free port for the server to listen on.
  const port = await new Promise((ok) => {
    const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)) })
  })
  process.env.PORT = String(port)
  delete process.env.BASE_PATH; delete process.env.BASE_PATH_1
  await import(ROOT + '/server/index.js')
  base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/scrum/'); return } catch { await new Promise(r => setTimeout(r, 50)) }
  }
})

const get = async (path) => {
  const res = await fetch(base + path)
  return { status: res.status, type: res.headers.get('content-type') || '', body: await res.text() }
}
const title = (html) => (html.match(/<title>([^<]*)/) || [])[1]

test('/scrum/scouting/ serves the scouting folder\'s index.html, not this app', async () => {
  const r = await get('/scrum/scouting/')
  assert.strictEqual(r.status, 200)
  assert.match(r.type, /text\/html/)
  assert.strictEqual(title(r.body), 'FRC Scouting')
  assert.match(r.body, /FRC-Scouting\.html/)
})

test('the scouting app and its offline files are served as themselves', async () => {
  const page = await get('/scrum/scouting/FRC-Scouting.html')
  assert.strictEqual(page.status, 200)
  assert.strictEqual(title(page.body), 'FRC Scouting')
  const sw = await get('/scrum/scouting/sw.js')
  assert.match(sw.type, /javascript/)
  assert.match(sw.body, /frc-scouting-/)
  const manifest = await get('/scrum/scouting/manifest.webmanifest')
  assert.match(manifest.type, /manifest\+json/)
  assert.strictEqual(JSON.parse(manifest.body).name, 'FRC Scouting')
})

test("this app's own pages still work", async () => {
  for (const path of ['/scrum/', '/scrum/tasks', '/scrum/some/screen', '/scrum/nothing-here/']) {
    const r = await get(path)
    assert.strictEqual(r.status, 200, path)
    assert.strictEqual(title(r.body), 'Limitless Scrum', path)
  }
  // A missing build file is a 404, not the app's page.
  assert.strictEqual((await get('/scrum/assets/nope.js')).status, 404)
})

test('a missing file under scouting/ is a 404, not this app\'s page', async () => {
  for (const path of ['/scrum/scouting/nope.html', '/scrum/scouting/missing/deeper.js', '/scrum/scouting/nope/']) {
    const r = await get(path)
    assert.strictEqual(r.status, 404, path)
    assert.notStrictEqual(title(r.body), 'Limitless Scrum', path)
  }
  // The folder itself and its real files are unaffected (tests above), and an
  // app screen whose name merely starts with "scouting" still opens the app.
  const screen = await get('/scrum/scouting-notes')
  assert.strictEqual(screen.status, 200)
  assert.strictEqual(title(screen.body), 'Limitless Scrum')
})

test('a folder address cannot reach outside the built app', async () => {
  const r = await get('/scrum/%2e%2e/%2e%2e/')
  assert.notStrictEqual(title(r.body), 'FRC Scouting')
  assert.doesNotMatch(r.body, /"name":\s*"limitless-scrum"/)
})
