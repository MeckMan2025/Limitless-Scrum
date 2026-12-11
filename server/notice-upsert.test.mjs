// Saving a notice again changes it instead of adding a copy (restWrite.js
// upsertTarget). The app upserts absence and standing notices on
// username + date (or weekday) + team_number, and leaves team_number out for
// the home team, so on 1.6.0 no home save ever matched: every correction was
// a new row. A missing, blank or 9082 team now all mean home; another team's
// number matches only itself.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
let me
let vee
const UPSERT = { Prefer: 'resolution=merge-duplicates,return=representation' }

before(async () => {
  h = await start('scrum-notice-upsert-test-')
  me = await h.signup('nia@example.org', 'Programming')
  assert.equal((await h.rest(me.token, 'POST', '/profiles', { body: { id: me.id, display_name: 'Nia Member' } })).status, 201)
  // Another team's member, filing their own notices (a notice is its owner's,
  // noticeRules.js; display names are unique, so theirs is under their name).
  const lead = await h.signup('lead@example.org', 'Co-Founder')
  assert.equal((await h.rest(lead.token, 'POST', '/profiles', { body: { id: lead.id, display_name: 'Lee Lead' } })).status, 201)
  assert.equal((await h.rest(lead.token, 'POST', '/approved_emails', { body: { email: 'vee@example.org', role: 'Programming', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'vee@example.org', password: 'test-password-1' } })
  vee = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await h.rest(vee.token, 'POST', '/profiles', { body: { id: vee.id, display_name: 'Vee Visitor' } })).status, 201)
})
after(async () => { await h?.stop() })

const cases = [
  ['absence_notices', 'username,meeting_date,team_number', { username: 'Nia Member', meeting_date: '2026-12-14' }],
  ['standing_notices', 'username,weekday,team_number', { username: 'Nia Member', weekday: 2 }],
]

for (const [table, conflict, key] of cases) {
  test(`${table}: saving again changes the notice, for home and for another team alike`, async () => {
    const save = (fields, who = me) => h.rest(who.token, 'POST', `/${table}?on_conflict=${conflict}`, { body: { ...key, ...(who === vee ? { username: 'Vee Visitor' } : {}), ...fields }, headers: UPSERT })
    const mine = async (who = me) => (await h.rest(who.token, 'GET', `/${table}?username=eq.${who === vee ? 'Vee Visitor' : 'Nia Member'}`)).body
    // Home, the app's way: no team_number at all.
    assert.equal((await save({ reason: 'dentist' })).status, 201)
    assert.equal((await save({ reason: 'orthodontist' })).status, 201)
    let rows = await mine()
    assert.equal(rows.length, 1, `one notice, not ${rows.length}`)
    assert.equal(rows[0].reason, 'orthodontist')
    // Blank and 9082 are home too.
    await save({ reason: 'blank', team_number: '' })
    await save({ reason: 'ours', team_number: '9082' })
    rows = await mine()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].reason, 'ours')
    // Another team's notice for the same day is its own, and updates in place
    // too: by their team's number, or with none (the server stamps theirs).
    await save({ reason: 'theirs', team_number: '1234' }, vee)
    await save({ reason: 'theirs again', team_number: '1234' }, vee)
    await save({ reason: 'theirs, unstamped' }, vee)
    rows = await mine(vee)
    assert.deepEqual(rows.map((r) => r.reason), ['theirs, unstamped'])
    assert.deepEqual((await mine()).map((r) => r.reason), ['ours'], 'ours untouched, and only ours shown')
  })
}
