// Absence and standing notices are their owner's (server/noticeRules.js):
// another teammate can't rewrite, withdraw or file one in someone's name, by
// PATCH, DELETE or an upsert; a lead who takes attendance can.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { start } from './test-harness.mjs'

let h
const P = {}
const UPSERT = { Prefer: 'resolution=merge-duplicates,return=representation' }

before(async () => {
  h = await start('scrum-notices-test-')
  for (const [key, email, roles, name] of [
    ['amy', 'amy@example.org', 'Programming', 'Amy Member'],
    ['ben', 'ben@example.org', 'Programming', 'Ben Member'],
    ['pm', 'pm@example.org', 'Project Manager', 'Paula PM'],
    ['cof', 'cof@example.org', 'Co-Founder', 'Cy Founder'],
  ]) {
    const who = await h.signup(email, roles)
    assert.equal((await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })).status, 201)
    P[key] = { ...who, name }
  }
  // A visiting team's Team Lead (a recorder, on their own team), invited the way User Management does.
  assert.equal((await h.rest(P.cof.token, 'POST', '/approved_emails', { body: { email: 'vic@example.org', role: 'Team Lead', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'vic@example.org', password: 'test-password-1' } })
  P.vic = { token: s.body.access_token, id: s.body.user.id, name: 'Vic Visitor' }
  assert.equal((await h.rest(P.vic.token, 'POST', '/profiles', { body: { id: P.vic.id, display_name: 'Vic Visitor' } })).status, 201)
})
after(async () => { await h?.stop() })

const TABLES = [
  ['absence_notices', 'username,meeting_date,team_number', (n) => ({ meeting_date: `2026-12-${String(10 + n).padStart(2, '0')}` })],
  ['standing_notices', 'username,weekday,team_number', (n) => ({ weekday: n % 7 })],
]

for (const [table, conflict, key] of TABLES) {
  const T = `/${table}`
  // As the app files one: an upsert, no team for the home team, no user_id.
  const file = (who, n, fields = {}) => h.rest(P[who].token, 'POST', `${T}?on_conflict=${conflict}`, { body: { username: P[who].name, ...key(n), reason: 'dentist', ...fields }, headers: UPSERT })
  const get = async (id) => (await h.rest(P.pm.token, 'GET', `${T}?id=eq.${id}`)).body[0]

  test(`${table}: a notice is stamped with its owner, never with a user_id from the request`, async () => {
    const r = await file('ben', 1, { user_id: P.amy.id })
    assert.equal(r.status, 201)
    assert.equal((await get(r.body[0].id)).user_id, P.ben.id)
  })

  test(`${table}: another teammate can't rewrite, withdraw or file one in someone's name`, async () => {
    const ben = (await file('ben', 2)).body[0]
    // The report: Amy PATCHes Ben's, or upserts on his username, date and team.
    assert.equal((await h.rest(P.amy.token, 'PATCH', `${T}?id=eq.${ben.id}`, { body: { reason: 'skipping' } })).status, 403)
    assert.equal((await h.rest(P.amy.token, 'POST', `${T}?on_conflict=${conflict}`, { body: { username: P.ben.name, ...key(2), reason: 'skipping' }, headers: UPSERT })).status, 403)
    assert.equal((await h.rest(P.amy.token, 'POST', `${T}?on_conflict=${conflict}`, { body: { username: ' ben member ', ...key(2), reason: 'skipping' }, headers: UPSERT })).status, 403, 'another spelling')
    // By a filter that reaches his and hers together.
    await file('amy', 2)
    assert.equal((await h.rest(P.amy.token, 'PATCH', `${T}?username=in.(Amy Member,Ben Member)`, { body: { reason: 'both' } })).status, 403)
    assert.equal((await h.rest(P.amy.token, 'DELETE', `${T}?id=eq.${ben.id}`)).status, 403)
    // A new one in his name.
    assert.equal((await h.rest(P.amy.token, 'POST', T, { body: { username: P.ben.name, ...key(3), reason: 'skipping' } })).status, 403)
    // Moving her own onto him.
    const amy = (await file('amy', 4)).body[0]
    assert.equal((await h.rest(P.amy.token, 'PATCH', `${T}?id=eq.${amy.id}`, { body: { username: P.ben.name } })).status, 403)
    const now = await get(ben.id)
    assert.equal(now.reason, 'dentist')
    assert.equal(now.user_id, P.ben.id)
  })

  test(`${table}: the owner changes and withdraws their own; a lead taking attendance can do anyone's`, async () => {
    const ben = (await file('ben', 5)).body[0]
    assert.equal((await file('ben', 5, { reason: 'orthodontist' })).status, 201, 'filing again corrects it')
    assert.equal((await get(ben.id)).reason, 'orthodontist')
    assert.equal((await get(ben.id)).user_id, P.ben.id)
    assert.equal((await h.rest(P.ben.token, 'PATCH', `${T}?id=eq.${ben.id}`, { body: { reason: 'orthodontist, 4pm' } })).status, 200)
    // The Project Manager records attendance: changes it, files one for him, withdraws it.
    assert.equal((await h.rest(P.pm.token, 'PATCH', `${T}?id=eq.${ben.id}`, { body: { reason: 'excused' } })).status, 200)
    assert.equal((await get(ben.id)).user_id, P.ben.id, 'still his')
    const forBen = await h.rest(P.pm.token, 'POST', `${T}?on_conflict=${conflict}`, { body: { username: P.ben.name, ...key(6), reason: 'told me' }, headers: UPSERT })
    assert.equal(forBen.status, 201)
    assert.equal((await get(forBen.body[0].id)).user_id, P.ben.id, "filed for him: his")
    assert.equal((await h.rest(P.pm.token, 'DELETE', `${T}?id=eq.${forBen.body[0].id}`)).status, 200)
    assert.equal((await h.rest(P.ben.token, 'DELETE', `${T}?id=eq.${ben.id}`)).status, 200)
    assert.equal(await get(ben.id), undefined)
  })

  test(`${table}: whoever the Admins let take attendance can change anyone's, and nobody else`, async () => {
    const permit = async (data) => assert.equal((await h.rest(P.cof.token, 'POST', '/scouting_schedule', {
      body: { id: 'position_permissions', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
    })).status, 201)
    const ben = (await file('ben', 8)).body[0]
    const edit = (who) => h.rest(P[who].token, 'PATCH', `${T}?id=eq.${ben.id}`, { body: { reason: 'excused' } })
    assert.equal((await edit('cof')).status, 403, 'an Admin, as usual')
    await permit({ 'Co-Founder': { attendance: true }, 'Project Manager': { attendance: false } })
    assert.equal((await edit('cof')).status, 200, 'ticked')
    assert.equal((await edit('pm')).status, 403, 'unticked')
    assert.equal((await edit('ben')).status, 200, 'the owner, always')
    await permit({ 'Co-Founder': null, 'Project Manager': null })
    assert.equal((await edit('cof')).status, 403)
    assert.equal((await edit('pm')).status, 200)
  })

  test(`${table}: an older notice with no user_id is its named person's, else only the leads'`, async () => {
    const db = new pg.Client({ host: '127.0.0.1', port: Number(h.env.PGPORT), user: 'scrum', database: 'postgres' })
    await db.connect()
    const put = (id, username) => db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)',
      [table, id, { id, username, ...key(0), reason: 'from before' }])
    await put(`${table}-old-ben`, 'Ben Member')
    await put(`${table}-old-gone`, 'Someone Who Left')
    await db.end()
    assert.equal((await h.rest(P.amy.token, 'PATCH', `${T}?id=eq.${table}-old-ben`, { body: { reason: 'x' } })).status, 403)
    assert.equal((await h.rest(P.ben.token, 'PATCH', `${T}?id=eq.${table}-old-ben`, { body: { reason: 'still out' } })).status, 200)
    assert.equal((await h.rest(P.amy.token, 'DELETE', `${T}?id=eq.${table}-old-gone`)).status, 403)
    assert.equal((await h.rest(P.ben.token, 'DELETE', `${T}?id=eq.${table}-old-gone`)).status, 403)
    assert.equal((await h.rest(P.pm.token, 'DELETE', `${T}?id=eq.${table}-old-gone`)).status, 200)
  })

  test(`${table}: to a visitor, our notices are as good as not there (no status oracle)`, async () => {
    const ben = (await file('ben', 7, { reason: 'secret reason' })).body[0]
    const as = (method, q, body) => h.rest(P.vic.token, method, `${T}?${q}`, body ? { body } : {})
    // Ours and made-up ones answer alike, by id, by name, by a pattern on the reason.
    for (const q of [`id=eq.${ben.id}`, 'id=eq.no-such-notice', 'username=eq.Ben Member', 'username=eq.Nobody', 'reason=like.secret*', 'reason=ilike.*REASON*', 'reason=like.zzz*']) {
      const p = await as('PATCH', q, { reason: 'changed' })
      assert.equal(p.status, 200, `PATCH ${q}`)
      assert.deepEqual(p.body, [], `PATCH ${q}`)
      const d = await as('DELETE', q)
      assert.equal(d.status, 200, `DELETE ${q}`)
      assert.deepEqual(d.body, [], `DELETE ${q}`)
    }
    const now = await get(ben.id)
    assert.equal(now.reason, 'secret reason', 'untouched')
  })
}
