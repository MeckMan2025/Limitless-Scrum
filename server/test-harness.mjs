// A real server against a throwaway PostgreSQL, for tests (npm run test:server:db).
// Needs initdb and pg_ctl: Homebrew postgresql@17 is found by itself; otherwise
// put them on PATH or set PG_BIN. Everything is in a temporary folder, removed
// by stop(). Keys and tokens are never printed.

import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const PG_BIN = process.env.PG_BIN
  || ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin']
    .find((d) => existsSync(join(d, 'initdb')))
  || ''
const pgTool = (name) => (PG_BIN ? join(PG_BIN, name) : name)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer()
  s.on('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

export async function start(prefix = 'scrum-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const pgData = join(dir, 'pg')
  const pgPort = await freePort()
  execFileSync(pgTool('initdb'), ['-D', pgData, '-U', 'scrum', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' })
  execFileSync(pgTool('pg_ctl'), [
    '-D', pgData, '-l', join(dir, 'pg.log'), '-w',
    '-o', `-p ${pgPort} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir}`, 'start',
  ], { stdio: 'ignore' })
  const appPort = await freePort()
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(appPort), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1', UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }
  const base = `http://127.0.0.1:${appPort}/scrum`
  const server = spawn(process.execPath, [join(SERVER_DIR, 'index.js')], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  server.stderr.on('data', (d) => { errors += d })
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break
    if (i > 100 || server.exitCode != null) throw new Error(`server did not start: ${errors.slice(0, 500)}`)
    await sleep(100)
  }

  const cli = (...args) => execFileSync(process.execPath, [join(SERVER_DIR, 'cli.js'), ...args], { env, encoding: 'utf8' })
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
  const rest = (token, method, path, opts = {}) => api(method, `/rest/v1${path}`, {
    auth: token, ...opts, headers: { Prefer: 'return=representation', ...(opts.headers || {}) },
  })
  // An invited account, signed up the way the app does it. Returns { token, id }.
  async function signup(email, roles) {
    cli('approve', email, ...(roles ? [roles] : []))
    const r = await api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
    if (r.status !== 200) throw new Error(`signup ${email}: ${r.status}`)
    return { token: r.body.access_token, id: r.body.user.id, email }
  }

  async function stop() {
    if (server.exitCode == null) {
      server.kill('SIGTERM')
      await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
    }
    try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {}
    rmSync(dir, { recursive: true, force: true })
  }

  return { base, env, api, rest, cli, signup, stop }
}
