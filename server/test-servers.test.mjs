// test-servers.mjs: a start that lands on a port someone else already has is
// tried again on another, and "started" means OUR process is listening, not
// whatever answers on that port. Needs Postgres, like the other db suites.

import { test, after } from 'node:test'
import assert from 'node:assert'
import net from 'node:net'
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPostgres, stopPostgres, startApp, stopApp, freePort } from './test-servers.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'scrum-test-servers-'))
const cleanup = []
after(async () => { for (const f of cleanup.reverse()) await f(); rmSync(dir, { recursive: true, force: true }) })

// Someone else's server on a port: it answers /healthz like ours would.
async function squatter() {
  const s = http.createServer((req, res) => { res.writeHead(200); res.end('not yours') })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise((r) => s.close(r)))
  return s.address().port
}
// The taken port first, then real free ones.
const takenFirst = (taken) => { let n = 0; return () => (n++ === 0 ? taken : freePort()) }

let pgPort
test('Postgres on a taken port is started again on another', async () => {
  const taken = await squatter()
  const pg = await startPostgres(dir, { nextPort: takenFirst(taken) })
  cleanup.push(() => stopPostgres(pg.pgData))
  assert.notEqual(pg.pgPort, taken)
  pgPort = pg.pgPort
  // and it really is a Postgres we can reach on that port
  await new Promise((ok, fail) => { const c = net.connect(pg.pgPort, '127.0.0.1', () => { c.end(); ok() }); c.on('error', fail) })
})

test('the app on a taken port is started again on another, and the one we get is ours', async () => {
  const taken = await squatter()
  const { server, port } = await startApp(SERVER_DIR, (p) => ({
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(p), BASE_PATH_1: '/scrum', UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }), { nextPort: takenFirst(taken) })
  cleanup.push(() => stopApp(server))
  assert.notEqual(port, taken, 'not the squatter\'s port')
  assert.equal(server.exitCode, null)
  const r = await fetch(`http://127.0.0.1:${port}/scrum/healthz`)
  assert.equal(r.ok, true)
  assert.notEqual(await r.text(), 'not yours')
})

test('a start that fails for another reason is not retried', async () => {
  await assert.rejects(
    startApp(SERVER_DIR, (p) => ({ PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(p), PGHOST: '127.0.0.1', PGPORT: '1', PGUSER: 'nobody', PGDATABASE: 'none' }), { timeoutMs: 8000 }),
    /server did not start/,
  )
})
