// Tests for Home page polls (pollRules.js) against a real server and a
// throwaway PostgreSQL: who may make polls, one vote each that can't be forged,
// closed polls, guests, other teams (REST and realtime), and the one-time seed.
//
//   npm run test:server:db   (or: node --test server/polls.test.mjs)
//
// Needs PostgreSQL's initdb and pg_ctl (Homebrew postgresql@17 is found on its
// own; otherwise put them on PATH or set PG_BIN) and `npm ci` in server/.
// Everything lives in a fresh temporary folder that is removed afterwards;
// nothing touches a real database. Keys and tokens are never printed.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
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

const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer()
  s.on('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})


const ROOT = join(SERVER_DIR, '..')
const { RealtimeClient } = await import(join(ROOT, 'node_modules/@supabase/realtime-js/dist/main/index.js'))

let dir, pgData, pgPort, appPort, server, env, base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const U = {}

async function api(method, path, { body, auth, headers = {} } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, body: json }
}
const as = (who) => (method, path, body, headers = {}) => api(method, `/rest/v1${path}`, { auth: U[who].token, body, headers: { Prefer: 'return=representation', ...headers } })

async function startServer() {
  server = spawn(process.execPath, [join(SERVER_DIR, 'index.js')], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  server.stderr.on('data', (d) => { errors += d })
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break
    if (i > 100 || server.exitCode != null) throw new Error(`server did not start: ${errors.slice(0, 500)}`)
    await sleep(100)
  }
}
async function stopServer() {
  if (server && server.exitCode == null) {
    server.kill('SIGTERM')
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
  }
}

// Each account the way a real one is made: invited, signs up, makes its
// profile. A new profile takes its roles, access and team from the
// invitation (profiles-rule.js), so that is where they are set: 'teammate' is
// User Management's "Member". A visiting team's invitation comes from a lead,
// with its team. Every invitation makes at least a member, so 'nobody' (a
// profile from before, with no access level) is a member whose level a lead
// then clears.
async function account(key, name, invite, team) {
  const email = `${key}@example.org`
  if (team) {
    const inv = await as('lead')('POST', '/approved_emails', { email, role: invite, team_number: team })
    assert.equal(inv.status, 201, `invite ${key}`)
  } else execFileSync(process.execPath, [join(SERVER_DIR, 'cli.js'), 'approve', email, invite], { env, stdio: 'ignore' })
  const s = await api('POST', '/auth/v1/signup', { body: { email, password: `pw-${key}-polls-test` } })
  assert.equal(s.status, 200, `signup ${key}`)
  U[key] = { token: s.body.access_token, id: s.body.user.id, name }
  const p = await as(key)('POST', '/profiles', { id: s.body.user.id, display_name: name, email })
  assert.equal(p.status, 201, `profile ${key}`)
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scrum-polls-test-'))
  pgData = join(dir, 'pg')
  pgPort = await freePort()
  execFileSync(pgTool('initdb'), ['-D', pgData, '-U', 'scrum', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' })
  execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-l', join(dir, 'pg.log'), '-w',
    '-o', `-p ${pgPort} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir}`, 'start'], { stdio: 'ignore' })
  appPort = await freePort()
  env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(appPort), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1', UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  }
  base = `http://127.0.0.1:${appPort}/scrum`
  await startServer()
  await account('lead', 'Lee Lead', 'Project Manager')
  await account('ana', 'Ana Member', 'teammate')
  await account('ben', 'Ben Member', 'teammate')
  await account('gus', 'Gus Guest', 'Guest')
  await account('team', 'Team Login', 'Team')
  await account('nobody', 'No Tier', 'teammate')
  assert.equal((await as('lead')('PATCH', `/profiles?id=eq.${U.nobody.id}`, { authority_tier: null })).status, 200, 'nobody: no access level')
  await account('far', 'Far Member', 'teammate', '1234')
  await account('coach', 'Far Coach', 'teammate', '1234')
  // A visiting team's full-access controller is an admin of their own team.
  assert.equal((await as('lead')('POST', '/team_accounts', { user_id: U.coach.id, team_number: '1234', full_access: true })).status, 201)
})

after(async () => {
  await stopServer()
  if (pgData && existsSync(pgData)) { try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {} }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const newPoll = (who, body) => as(who)('POST', '/polls', body)
let poll

test('the start-up seed made the pizza poll on the home team, by Andrew', async () => {
  const rows = (await as('ana')('GET', '/polls?select=*')).body
  const pizza = rows.filter((p) => p.question === 'Should Franz buy Caleb a Pizza?')
  assert.equal(pizza.length, 1)
  assert.deepEqual(pizza[0].options, ['Yes', 'No'])
  assert.equal(pizza[0].created_by, 'Andrew')
  assert.equal(pizza[0].team_number, '9082')
  assert.equal(pizza[0].closed, false)
  assert.equal((await as('far')('GET', '/polls?select=*')).body.length, 0, 'another team does not see it')
})

test('only admins create polls; who made it and the team are stamped', async () => {
  for (const who of ['ana', 'gus', 'team', 'far']) {
    const r = await newPoll(who, { question: 'Nope?', options: ['a', 'b'] })
    assert.equal(r.status, 403, `${who} may not create a poll`)
  }
  const r = await newPoll('lead', { question: '  Lunch?  ', options: ['Tacos', 'Pizza', ''], created_by: 'Forged', team_number: '1234', id: 'chosen' })
  assert.equal(r.status, 201)
  poll = r.body[0]
  assert.equal(poll.question, 'Lunch?')
  assert.deepEqual(poll.options, ['Tacos', 'Pizza'])
  assert.equal(poll.created_by, 'Lee Lead')
  assert.equal(poll.team_number, '9082')
  assert.notEqual(poll.id, 'chosen')
  assert.equal((await newPoll('lead', { question: 'x', options: ['one'] })).status, 400, 'needs 2 options')
  assert.equal((await newPoll('lead', { question: 'x', options: ['1', '2', '3', '4', '5', '6', '7'] })).status, 400, 'at most 6')
  assert.equal((await newPoll('lead', { question: '', options: ['a', 'b'] })).status, 400, 'needs a question')
  assert.equal((await newPoll('lead', { question: 'x', options: ['a', 'A'] })).status, 400, 'no duplicate options')
})

test('one vote per person, stamped from the sign-in; changing it keeps one row', async () => {
  const v = await as('ana')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos', user_id: U.ben.id, voter_name: 'Ben Member', id: 'forged' },
    { Prefer: 'return=representation,resolution=merge-duplicates' })
  assert.equal(v.status, 201)
  assert.equal(v.body[0].id, `${poll.id}:${U.ana.id}`)
  assert.equal(v.body[0].user_id, U.ana.id)
  assert.equal(v.body[0].voter_name, 'Ana Member')
  await as('ana')('POST', '/poll_votes', { poll_id: poll.id, option: 'Pizza' })
  await as('ben')('POST', '/poll_votes', { poll_id: poll.id, option: 'Pizza' })
  const votes = (await as('lead')('GET', `/poll_votes?poll_id=eq.${poll.id}&select=*`)).body
  assert.equal(votes.length, 2)
  assert.deepEqual(votes.map((x) => [x.voter_name, x.option]).sort(), [['Ana Member', 'Pizza'], ['Ben Member', 'Pizza']])
  assert.equal((await as('ana')('POST', '/poll_votes', { poll_id: poll.id, option: 'Sushi' })).status, 400, 'not an option')
  // Ben can't take back Ana's vote.
  await as('ben')('DELETE', `/poll_votes?id=eq.${poll.id}:${U.ana.id}`)
  assert.equal((await as('lead')('GET', `/poll_votes?poll_id=eq.${poll.id}&select=*`)).body.length, 2)
  // Members can't change the poll itself.
  assert.equal((await as('ana')('PATCH', `/polls?id=eq.${poll.id}`, { closed: true })).status, 403)
  assert.equal((await as('ana')('DELETE', `/polls?id=eq.${poll.id}`)).status, 403)
})

test('guests and team logins see polls and votes but cannot vote', async () => {
  for (const who of ['gus', 'team', 'nobody']) {
    assert.equal((await as(who)('GET', '/polls?select=*')).body.some((p) => p.id === poll.id), true, `${who} sees the poll`)
    assert.equal((await as(who)('GET', `/poll_votes?poll_id=eq.${poll.id}`)).body.length, 2, `${who} sees who voted`)
    assert.equal((await as(who)('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })).status, 403, `${who} cannot vote`)
  }
})

test('other teams cannot see or vote, and their own admin cannot touch ours', async () => {
  assert.equal((await as('far')('GET', '/polls?select=*')).body.length, 0)
  assert.equal((await as('far')('GET', '/poll_votes?select=*')).body.length, 0)
  assert.equal((await as('far')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })).status, 404)
  assert.equal((await as('coach')('PATCH', `/polls?id=eq.${poll.id}`, { closed: true })).body.length, 0, 'coach of 1234 matched nothing of ours')
  assert.equal((await as('coach')('DELETE', `/polls?id=eq.${poll.id}`)).body.length, 0)
  // Their own poll is theirs alone.
  const theirs = await newPoll('coach', { question: 'Far poll?', options: ['y', 'n'] })
  assert.equal(theirs.status, 201)
  assert.equal(theirs.body[0].team_number, '1234')
  assert.equal((await as('far')('POST', '/poll_votes', { poll_id: theirs.body[0].id, option: 'y' })).status, 201)
  assert.equal((await as('ana')('GET', '/polls?select=*')).body.some((p) => p.question === 'Far poll?'), false)
  assert.equal((await as('ana')('POST', '/poll_votes', { poll_id: theirs.body[0].id, option: 'y' })).status, 404)
})

test('realtime: votes reach this team only', async () => {
  const listen = (who) => {
    const c = new RealtimeClient(`ws://127.0.0.1:${appPort}/scrum/api/realtime/v1`, { params: { apikey: 'anon' } })
    c.setAuth(U[who].token)
    const seen = []
    c.channel(`polls-${who}`).on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, (p) => seen.push(p.new?.voter_name)).subscribe()
    return { c, seen }
  }
  const ben = listen('ben'), far = listen('far')
  await sleep(800)
  await as('ana')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })
  await sleep(600)
  ben.c.disconnect(); far.c.disconnect()
  assert.deepEqual(ben.seen, ['Ana Member'], 'a teammate hears the vote')
  assert.deepEqual(far.seen, [], 'another team does not')
})

test('no votes on a closed or expired poll; leads close, reopen and delete', async () => {
  assert.equal((await as('lead')('PATCH', `/polls?id=eq.${poll.id}`, { closed: true })).status, 200)
  assert.equal((await as('ben')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })).status, 403, 'closed')
  await as('ana')('DELETE', `/poll_votes?id=eq.${poll.id}:${U.ana.id}`)
  assert.equal((await as('lead')('GET', `/poll_votes?poll_id=eq.${poll.id}`)).body.length, 2, 'a vote on a closed poll stays')
  await as('lead')('PATCH', `/polls?id=eq.${poll.id}`, { closed: false, closes_at: new Date(Date.now() - 1000).toISOString() })
  assert.equal((await as('ben')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })).status, 403, 'expired')
  await as('lead')('PATCH', `/polls?id=eq.${poll.id}`, { closes_at: new Date(Date.now() + 3600e3).toISOString() })
  assert.equal((await as('ben')('POST', '/poll_votes', { poll_id: poll.id, option: 'Tacos' })).status, 201, 'open again')
  assert.equal((await as('ana')('DELETE', `/poll_votes?id=eq.${poll.id}:${U.ana.id}`)).body.length, 1, 'Ana takes hers back')
  const del = await as('lead')('DELETE', `/polls?id=eq.${poll.id}`)
  assert.equal(del.body.length, 1)
  assert.equal((await as('lead')('GET', `/poll_votes?poll_id=eq.${poll.id}`)).body.length, 0, 'its votes went with it')
})

test('the seed runs once ever: deleting the pizza poll and restarting does not bring it back', async () => {
  const pizza = (await as('lead')('GET', '/polls?select=*')).body.find((p) => p.question === 'Should Franz buy Caleb a Pizza?')
  assert.equal((await as('lead')('DELETE', `/polls?id=eq.${pizza.id}`)).body.length, 1)
  await stopServer()
  await startServer()
  assert.equal((await as('lead')('GET', '/polls?select=*')).body.some((p) => p.question === 'Should Franz buy Caleb a Pizza?'), false)
})
