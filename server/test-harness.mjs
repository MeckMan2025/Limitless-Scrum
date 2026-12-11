// A real server against a throwaway PostgreSQL, for tests (npm run test:server:db).
// Needs initdb and pg_ctl: Homebrew postgresql@17 is found by itself; otherwise
// put them on PATH or set PG_BIN. Everything is in a temporary folder, removed
// by stop(). Keys and tokens are never printed.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPostgres, stopPostgres, startApp, stopApp } from './test-servers.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))

// Safe to run alongside other suites: test-servers.mjs retries on fresh ports.
export async function start(prefix = 'scrum-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const { pgData, pgPort } = await startPostgres(dir)
  const { server, port: appPort, env } = await startApp(SERVER_DIR, (port) => ({
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(port), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1', UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }))
  const base = `http://127.0.0.1:${appPort}/scrum`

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
    await stopApp(server)
    stopPostgres(pgData)
    rmSync(dir, { recursive: true, force: true })
  }

  return { base, env, api, rest, cli, signup, stop, server }
}
