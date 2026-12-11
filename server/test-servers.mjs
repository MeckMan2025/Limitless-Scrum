// Starting a test's own PostgreSQL and app server, safely when several suites
// run at once on one machine (other agents, other worktrees).
//
// The old way asked the OS for a free port (listen on 0, read it, close) and
// then started Postgres or the app on it. Between the close and the start,
// another suite could take that port: Postgres then failed to start, or the
// app died with EADDRINUSE, or worse, /healthz answered from the OTHER suite's
// server and the tests ran against the wrong one.
//
// So here a start only counts when OUR process says it is listening: pg_ctl -w
// for Postgres, and the app's own "Limitless Scrum on :<port>" line (index.js)
// for the app. If it fails, it is tried again on fresh ports, up to TRIES
// times, and each retry is logged. (nextPort is for test-servers.test.mjs,
// which hands out a taken port on purpose.)

import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const TRIES = 5

const PG_BIN = process.env.PG_BIN
  || ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin']
    .find((d) => existsSync(join(d, 'initdb')))
  || ''
export const pgTool = (name) => (PG_BIN ? join(PG_BIN, name) : name)

// A port nothing is using right now. Only a guess: see the note at the top.
export const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer()
  s.on('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

const retrying = (what, attempt, port, why) =>
  console.error(`test-servers: ${what} on :${port} did not start (${why}); trying again on another port (${attempt + 1}/${TRIES})`)

// A new cluster in <dir>/pg, started on a port that is really ours. Returns
// { pgData, pgPort }. Stop it with stopPostgres(pgData).
export async function startPostgres(dir, { nextPort = freePort } = {}) {
  const pgData = join(dir, 'pg')
  execFileSync(pgTool('initdb'), ['-D', pgData, '-U', 'scrum', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' })
  for (let attempt = 1; ; attempt++) {
    const pgPort = await nextPort()
    try {
      execFileSync(pgTool('pg_ctl'), [
        '-D', pgData, '-l', join(dir, 'pg.log'), '-w',
        '-o', `-p ${pgPort} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir}`, 'start',
      ], { stdio: 'ignore' })
      return { pgData, pgPort }
    } catch (e) {
      if (attempt >= TRIES) throw new Error(`PostgreSQL did not start after ${TRIES} tries; see ${join(dir, 'pg.log')}`)
      retrying('PostgreSQL', attempt, pgPort, `pg_ctl exited ${e.status ?? e.code}`)
    }
  }
}

export function stopPostgres(pgData) {
  try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {}
}

// The app (server/index.js) on a port that is really ours. envFor(port) gives
// its environment for that port. Returns { server, port, env }; the caller
// reads stderr from server if it wants it (it is piped, as before).
export async function startApp(serverDir, envFor, { timeoutMs = 15000, nextPort = freePort } = {}) {
  for (let attempt = 1; ; attempt++) {
    const port = await nextPort()
    // 127.0.0.1 only (index.js): on all interfaces, macOS lets the app bind a
    // port someone holds on 127.0.0.1, and our requests then reach THEIR server.
    const env = { LISTEN_HOST: '127.0.0.1', ...envFor(port) }
    const server = spawn(process.execPath, [join(serverDir, 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', errors = ''
    server.stderr.on('data', (d) => { errors += d })
    const outcome = await new Promise((resolve) => {
      const done = (v) => { clearTimeout(timer); server.stdout.off('data', onOut); server.off('exit', onExit); resolve(v) }
      const onOut = (d) => { out += d; if (out.includes(`Limitless Scrum on :${port}`)) done('listening') }
      const onExit = (code) => done(`exited ${code}`)
      const timer = setTimeout(() => done('timed out'), timeoutMs)
      server.stdout.on('data', onOut)
      server.once('exit', onExit)
    })
    server.stdout.resume() // keep draining it so the app never blocks on a full pipe
    if (outcome === 'listening') return { server, port, env }
    if (server.exitCode == null) server.kill('SIGKILL')
    if (attempt >= TRIES || !/EADDRINUSE/.test(errors) && outcome !== 'timed out') {
      throw new Error(`server did not start (${outcome}): ${errors.slice(0, 500)}`)
    }
    retrying('the app', attempt, port, /EADDRINUSE/.test(errors) ? 'port in use' : outcome)
  }
}

export async function stopApp(server) {
  if (server && server.exitCode == null) {
    server.kill('SIGTERM')
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
  }
}
