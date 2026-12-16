// Who may write attendance (server/attendanceRules.js), against a real server
// and a throwaway PostgreSQL.
//
//   npm run test:server:db   (or: node --test server/attendance.test.mjs)
//
// Only accounts whose profile carries Project Manager, Co-Project Manager,
// Business Lead or Co-Business Lead may POST, PATCH or DELETE attendance
// sessions and records, unless an Admin changed which positions may (Settings ›
// Position permissions). Everyone signed in may still read them, and members
// still file their own absence notices. Removing a member through
// admin-delete-user takes their attendance with them.
//
// Needs PostgreSQL's initdb and pg_ctl (Homebrew postgresql@17 is found on its
// own; otherwise put them on PATH or set PG_BIN) and `npm ci` in server/.
// Everything lives in a fresh temporary folder that is removed afterwards.
// Tokens are never printed.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { startPostgres, startApp, pgTool } from './test-servers.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let dir, pgData, pgPort, appPort, server, env, base, db

function runCli(...args) {
  return execFileSync(process.execPath, [join(SERVER_DIR, 'cli.js'), ...args], { env, encoding: 'utf8' })
}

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
  return { status: res.status, body: json, text }
}
const rest = (who, method, path, opts = {}) => api(method, `/rest/v1${path}`, {
  auth: who?.token, ...opts, headers: { Prefer: 'return=representation', ...(opts.headers || {}) },
})

async function stored(tbl, id) {
  const { rows } = await db.query('select data from scrum.rows where tbl = $1 and id = $2', [tbl, String(id)])
  return rows[0]?.data ?? null
}
async function count(tbl) {
  const { rows } = await db.query('select count(*)::int as n from scrum.rows where tbl = $1', [tbl])
  return rows[0].n
}

// Everyone this file signs in, by what they are.
const people = {}
const ROLES = {
  pm: ['Project Manager'],
  coPm: ['Co-Project Manager'],
  bl: ['Business Lead'],
  coBl: ['Co-Business Lead', 'Outreach'],
  cofounder: ['Co-Founder'],
  mentor: ['Mentor'],
  coach: ['Coach'],
  techLead: ['Technical Lead'],
  progLead: ['Programming Lead'],
  coTechLead: ['Co-Technical Lead'],
  member: ['Programming'],
  noProfile: null,
}
const RECORDERS = ['pm', 'coPm', 'bl', 'coBl']
const OTHERS = ['cofounder', 'mentor', 'coach', 'techLead', 'progLead', 'coTechLead', 'member', 'noProfile']

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scrum-attendance-test-'))
  ;({ pgData, pgPort } = await startPostgres(dir))

  ;({ server, port: appPort, env } = await startApp(SERVER_DIR, (port) => ({
    PATH: process.env.PATH, HOME: process.env.HOME,
    PGHOST: '127.0.0.1', PGPORT: String(pgPort), PGUSER: 'scrum', PGDATABASE: 'postgres',
    PORT: String(port), BASE_PATH_1: '/scrum', ALLOW_SIGNUP: '1',
    UPLOAD_DIR: join(dir, 'uploads'), STORAGE_DIR: join(dir, 'uploads'),
  })))
  base = `http://127.0.0.1:${appPort}/scrum`
  db = new pg.Client({ host: '127.0.0.1', port: pgPort, user: 'scrum', database: 'postgres' })
  await db.connect()

  for (const [key, tags] of Object.entries(ROLES)) {
    const email = `att-${key.toLowerCase()}@example.org`
    // Invited with their roles, as a lead does it: a new profile takes its
    // roles from the invitation (server/profiles-rule.js).
    runCli('approve', email, ...(tags && tags.length ? [tags.join(',')] : []))
    const signup = await api('POST', '/auth/v1/signup', { body: { email, password: `test-password-${key}` } })
    assert.equal(signup.status, 200, `signup ${key}`)
    const who = { key, name: `Person ${key}`, token: signup.body.access_token, id: signup.body.user.id }
    if (tags) {
      const p = await rest(who, 'POST', '/profiles', { body: { id: who.id, display_name: who.name, email, function_tags: tags } })
      assert.equal(p.status, 201, `profile ${key}`)
    }
    people[key] = who
  }
})

after(async () => {
  await db?.end().catch(() => {})
  if (server && server.exitCode == null) {
    server.kill('SIGTERM')
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 6000) })
  }
  if (pgData && existsSync(pgData)) {
    try { execFileSync(pgTool('pg_ctl'), ['-D', pgData, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }) } catch {}
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const newSession = (date = '2026-12-01') => ({ id: randomUUID(), session_date: date, created_by: 'test', notes: '', created_at: new Date().toISOString() })
const newRecord = (sessionId, username = 'Person member', status = 'present') =>
  ({ id: randomUUID(), session_id: sessionId, username, status, marked_by: 'test', created_at: new Date().toISOString() })

function assertRefused(res, what) {
  assert.equal(res.status, 403, `${what}: expected 403, got ${res.status} ${res.text.slice(0, 200)}`)
  assert.equal(res.body?.code, '42501', `${what}: code`)
  assert.match(res.body?.message || '', /attendance/i, `${what}: says why`)
  // Names everyone who can (recordersText, from RECORDING_TAGS), the Team Lead included.
  assert.match(res.body?.message || '', /Team Lead.*Project Manager.*Business Lead/, `${what}: says who can`)
}

// A session and a record the refused writes aim at, made by the PM.
let target
test('setup: the Project Manager starts a meeting', async () => {
  const session = newSession('2026-11-20')
  assert.equal((await rest(people.pm, 'POST', '/attendance_sessions', { body: session })).status, 201)
  const record = newRecord(session.id)
  assert.equal((await rest(people.pm, 'POST', '/attendance_records', { body: record })).status, 201)
  target = { session, record }
})

test('the Project Manager, Business Lead and their co-leads can start, mark, correct and delete', async () => {
  for (const key of RECORDERS) {
    const who = people[key]
    const session = newSession(`2026-10-${10 + RECORDERS.indexOf(key)}`)
    assert.equal((await rest(who, 'POST', '/attendance_sessions', { body: session })).status, 201, `${key} starts a session`)
    const records = [newRecord(session.id, 'Person member'), newRecord(session.id, 'Person techLead', 'absent')]
    assert.equal((await rest(who, 'POST', '/attendance_records', { body: records })).status, 201, `${key} adds the roster`)
    const patch = await rest(who, 'PATCH', `/attendance_records?id=eq.${records[1].id}`, { body: { status: 'excused', marked_by: who.name } })
    assert.equal(patch.status, 200, `${key} corrects a mark`)
    assert.equal((await stored('attendance_records', records[1].id)).status, 'excused')
    const upsert = await rest(who, 'POST', '/attendance_records', {
      body: { ...records[0], status: 'absent' }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
    })
    assert.equal(upsert.status, 201, `${key} upserts a mark`)
    assert.equal((await rest(who, 'PATCH', `/attendance_sessions?id=eq.${session.id}`, { body: { duration_min: 200 } })).status, 200, `${key} sets the length`)
    assert.equal((await rest(who, 'DELETE', `/attendance_records?session_id=eq.${session.id}`)).status, 200, `${key} deletes records`)
    assert.equal((await rest(who, 'DELETE', `/attendance_sessions?id=eq.${session.id}`)).status, 200, `${key} deletes the session`)
    assert.equal(await stored('attendance_sessions', session.id), null)
  }
})

test('Co-Founders, mentors, coaches, other leads, members and profile-less accounts are refused every write', async () => {
  const sessions = await count('attendance_sessions')
  const records = await count('attendance_records')
  const before = { s: await stored('attendance_sessions', target.session.id), r: await stored('attendance_records', target.record.id) }
  for (const key of OTHERS) {
    const who = people[key]
    const attempts = [
      ['POST a session', 'POST', '/attendance_sessions', newSession('2026-11-21')],
      ['POST a record', 'POST', '/attendance_records', newRecord(target.session.id, who.name)],
      ['POST a batch', 'POST', '/attendance_records', [newRecord(target.session.id, 'a'), newRecord(target.session.id, 'b')]],
      ['PATCH a record', 'PATCH', `/attendance_records?id=eq.${target.record.id}`, { status: 'absent' }],
      ['PATCH every record', 'PATCH', '/attendance_records?id=not.is.null', { status: 'excused' }],
      ['PATCH a session', 'PATCH', `/attendance_sessions?id=eq.${target.session.id}`, { duration_min: 1 }],
      ['DELETE a record', 'DELETE', `/attendance_records?id=eq.${target.record.id}`],
      ['DELETE a session', 'DELETE', `/attendance_sessions?id=eq.${target.session.id}`],
      ['PUT a record', 'PUT', `/attendance_records?id=eq.${target.record.id}`, { ...target.record, status: 'absent' }],
    ]
    for (const [what, method, path, body] of attempts) {
      assertRefused(await rest(who, method, path, { body }), `${key}: ${what}`)
    }
    for (const resolution of ['merge-duplicates', 'ignore-duplicates']) {
      const res = await rest(who, 'POST', '/attendance_records', {
        body: { ...target.record, status: 'absent' }, headers: { Prefer: `return=representation,resolution=${resolution}` },
      })
      assertRefused(res, `${key}: upsert (${resolution})`)
    }
  }
  assert.equal(await count('attendance_sessions'), sessions, 'no session added or removed')
  assert.equal(await count('attendance_records'), records, 'no record added or removed')
  assert.deepEqual(await stored('attendance_sessions', target.session.id), before.s, 'the session is unchanged')
  assert.deepEqual(await stored('attendance_records', target.record.id), before.r, 'the record is unchanged')
})

test('anonymous writes are 401, as before', async () => {
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    const res = await api(method, `/rest/v1/attendance_records?id=eq.${target.record.id}`, { body: method === 'DELETE' ? undefined : { status: 'absent' } })
    assert.equal(res.status, 401, method)
  }
})

test("everyone on the team can still read attendance (an account with no profile yet: none)", async () => {
  for (const tbl of ['attendance_sessions', 'attendance_records']) {
    assert.deepEqual((await rest(people.noProfile, 'GET', `/${tbl}?select=*`)).body, [], `noProfile reads no ${tbl} (teamScope.js)`)
  }
  for (const key of [...RECORDERS, ...OTHERS].filter((k) => k !== 'noProfile')) {
    for (const tbl of ['attendance_sessions', 'attendance_records']) {
      const res = await rest(people[key], 'GET', `/${tbl}?select=*`)
      assert.equal(res.status, 200, `${key} reads ${tbl}`)
      assert.ok(res.body.some((r) => r.id === (tbl === 'attendance_sessions' ? target.session.id : target.record.id)), `${key} sees the meeting`)
    }
  }
})

test('members still file, change and withdraw their own absence notices', async () => {
  const notice = { id: randomUUID(), username: people.member.name, meeting_date: '2026-12-03', kind: 'out', reason: 'dentist', on_time: true, created_at: new Date().toISOString() }
  assert.equal((await rest(people.member, 'POST', '/absence_notices', { body: notice })).status, 201)
  assert.equal((await rest(people.member, 'PATCH', `/absence_notices?id=eq.${notice.id}`, { body: { reason: 'orthodontist' } })).status, 200)
  assert.equal((await rest(people.member, 'DELETE', `/absence_notices?id=eq.${notice.id}`)).status, 200)
})

test("the rule reads the stored profile: losing the role loses the right", async () => {
  // A Co-Founder (an account admin) takes Business Lead off someone; their
  // next write is refused.
  const who = people.bl
  assert.equal((await rest(people.cofounder, 'PATCH', `/profiles?id=eq.${who.id}`, { body: { function_tags: ['Finance'] } })).status, 200)
  assertRefused(await rest(who, 'POST', '/attendance_sessions', { body: newSession('2026-11-22') }), 'a former Business Lead')
  assert.equal((await rest(people.cofounder, 'PATCH', `/profiles?id=eq.${who.id}`, { body: { function_tags: ['Business Lead'] } })).status, 200)
  assert.equal((await rest(who, 'POST', '/attendance_sessions', { body: newSession('2026-11-22') })).status, 201, 'Business Lead again')
})

test('an Admin can change which positions take attendance, and the refusal names those', async () => {
  const permit = async (data) => assert.equal((await rest(people.cofounder, 'POST', '/scouting_schedule', {
    body: { id: 'position_permissions', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })).status, 201)
  const start = (key, date) => rest(people[key], 'POST', '/attendance_sessions', { body: newSession(date) })
  await permit({ 'Co-Founder': { attendance: true }, 'Project Manager': { attendance: false } })
  const made = await start('cofounder', '2026-11-24')
  assert.equal(made.status, 201, 'a ticked position')
  const refused = await start('pm', '2026-11-24')
  assert.equal(refused.status, 403, 'an unticked one')
  assert.match(refused.body.message, /^Only the Admin, the Team Lead, /)
  assert.ok(!refused.body.message.includes('the Project Manager'), refused.body.message)
  assert.equal((await rest(people.pm, 'DELETE', `/attendance_sessions?id=eq.${made.body[0].id}`)).status, 403)
  assert.equal((await rest(people.cofounder, 'DELETE', `/attendance_sessions?id=eq.${made.body[0].id}`)).status, 200)
  await permit({ 'Co-Founder': null, 'Project Manager': null })
  assertRefused(await start('cofounder', '2026-11-24'), 'an Admin, back to the usual')
  assert.equal((await start('pm', '2026-11-24')).status, 201, 'the Project Manager again')
})

test('removing a member through admin-delete-user removes their attendance, and only theirs', async () => {
  const leaving = people.coTechLead
  const session = newSession('2026-11-25')
  assert.equal((await rest(people.pm, 'POST', '/attendance_sessions', { body: session })).status, 201)
  const theirs = newRecord(session.id, leaving.name)
  const someoneElses = newRecord(session.id, people.member.name)
  const visiting = { ...newRecord(session.id, leaving.name), team_number: '1234' } // same name, another team
  assert.equal((await rest(people.pm, 'POST', '/attendance_records', { body: [theirs, someoneElses] })).status, 201)
  // Another team's row goes straight into the store: our PM can't write it (teamScope.js).
  await db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)', ['attendance_records', String(visiting.id), visiting])

  const res = await api('POST', '/functions/v1/admin-delete-user', { auth: people.cofounder.token, body: { userId: leaving.id } })
  assert.equal(res.status, 200, res.text.slice(0, 200))
  assert.equal(await stored('attendance_records', theirs.id), null, 'their record is gone')
  assert.ok(await stored('attendance_records', someoneElses.id), "someone else's record stays")
  assert.ok(await stored('attendance_records', visiting.id), "another team's person with the same name keeps theirs")
})

test('a member who gives themselves Project Manager still cannot record attendance', async () => {
  const who = people.member
  const self = await rest(who, 'PATCH', `/profiles?id=eq.${who.id}`, { body: { function_tags: ['Programming', 'Project Manager'] } })
  assert.equal(self.status, 403, 'harden-profiles refuses the self-promotion')
  const up = await rest(who, 'POST', '/profiles', { body: { id: who.id, function_tags: ['Project Manager'] }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })
  assert.equal(up.status, 403, 'and the upsert')
  const res = await rest(who, 'POST', '/attendance_sessions', { body: newSession('2026-11-23') })
  assertRefused(res, 'a self-made Project Manager')
})
