// The team's settings documents (server/teamDocs.js): a change merges into
// the server's copy, so nothing anyone else set is lost; only our own leads
// change them. Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'
import { mergePatch } from '../src/lib/mergePatch.js'

let h, lead, pm, member, visitor
const ON = ['home', 'calendar', 'attendance', 'onlineNow']
const doc = async (id = 'feature_switches') => (await h.rest(lead.token, 'GET', `/scouting_schedule?id=eq.${id}&select=data`)).body[0]?.data
// Exactly what teamDoc.set sends: only the change.
const save = (who, change, id = 'feature_switches') => h.rest(who.token, 'POST', '/scouting_schedule', {
  body: { id, data: change }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
})

before(async () => {
  h = await start('scrum-teamdocs-test-')
  const make = async (email, name, roles, extra = {}) => {
    const who = await h.signup(email, roles)
    const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, function_tags: roles ? roles.split(',') : [], ...extra } })
    assert.equal(r.status, 201, name)
    return who
  }
  lead = await make('lead@example.org', 'Pat Lead', 'Co-Founder')
  pm = await make('pm@example.org', 'Paula PM', 'Project Manager')
  member = await make('member@example.org', 'Mo Member', 'Programming')
  visitor = await make('visitor@example.org', 'Vee Visitor', 'Project Manager', { team_number: '1234' })
  // A visiting team's lead: on main their profile says team 1234 directly.
  await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${visitor.id}`, { body: { team_number: '1234' } })
})
after(async () => { await h?.stop() })

test('the merge itself: keys left out stay, objects merge, null removes', () => {
  assert.deepEqual(mergePatch({ a: true, b: true }, { b: false }), { a: true, b: false })
  assert.deepEqual(mergePatch({ hidden: { week: true } }, { hidden: { tasks: true } }), { hidden: { week: true, tasks: true } })
  assert.deepEqual(mergePatch({ background: { kind: 'color', color: '#123456' } }, { background: { kind: 'preset', preset: 'night', color: null, url: null } }),
    { background: { kind: 'preset', preset: 'night' } })
  assert.deepEqual(mergePatch(undefined, { a: [1, 2] }), { a: [1, 2] })
  assert.deepEqual(mergePatch({ a: { x: 1 } }, { a: [1] }), { a: [1] })
})

test("a lead flipping one switch on a fresh browser, before the load, keeps the team's others on", async () => {
  // What the team has on.
  assert.equal((await save(lead, Object.fromEntries(ON.map((k) => [k, true])))).status, 201)
  // A fresh browser: its cache is {}, so the old code sent every switch, all
  // but this one off. The new code sends only the one flipped.
  const r = await save(pm, { whatsNew: false })
  assert.equal(r.status, 201)
  const after = await doc()
  for (const k of ON) assert.equal(after[k], true, `${k} stays on`)
  assert.equal(after.whatsNew, false)
  assert.deepEqual(r.body[0].data, after, 'the answer is the merged document, for the screen to show')
})

test('two leads saving at the same moment both keep their change', async () => {
  const keys = ['logs', 'chat', 'orgChart', 'suggestions', 'notifications', 'popups', 'intro', 'aiManual', 'frcScouting', 'specialControls']
  const results = await Promise.all(keys.map((k, i) => save(i % 2 ? lead : pm, { [k]: true })))
  assert.ok(results.every((r) => r.status === 201))
  const after = await doc()
  for (const k of [...keys, ...ON]) assert.equal(after[k], true, `${k} survived`)
})

test('a PATCH merges too; nothing replaces the document wholesale', async () => {
  const r = await h.rest(lead.token, 'PATCH', '/scouting_schedule?id=eq.feature_switches', { body: { data: { intro: false } } })
  assert.equal(r.status, 200)
  const after = await doc()
  assert.equal(after.intro, false)
  for (const k of ON) assert.equal(after[k], true)
})

test('the home screen: hiding one widget keeps the others hidden; a new background clears the old', async () => {
  await save(lead, { hidden: { week: true } }, 'home_screen')
  await save(pm, { hidden: { tasks: true } }, 'home_screen')
  await save(lead, { background: { kind: 'color', color: '#123456' } }, 'home_screen')
  await save(pm, { background: { kind: 'preset', preset: 'night', color: null, url: null } }, 'home_screen')
  assert.deepEqual(await doc('home_screen'), { hidden: { week: true, tasks: true }, background: { kind: 'preset', preset: 'night' } })
})

test("only our own leads change the team's settings; nobody deletes them", async () => {
  const before = await doc()
  for (const [who, why] of [[member, 'a member'], [visitor, "a visiting team's lead"]]) {
    assert.equal((await save(who, { home: false })).status, 403, `${why}: POST`)
    assert.equal((await h.rest(who.token, 'PATCH', '/scouting_schedule?id=eq.feature_switches', { body: { data: { home: false } } })).status, 403, `${why}: PATCH`)
  }
  assert.equal((await h.rest(lead.token, 'DELETE', '/scouting_schedule?id=eq.feature_switches')).status, 403, 'not even a lead deletes them')
  assert.equal((await h.rest(member.token, 'DELETE', '/scouting_schedule?id=in.(feature_switches,home_screen)')).status, 403)
  assert.deepEqual(await doc(), before, 'unchanged')
  assert.equal((await h.api('POST', '/rest/v1/scouting_schedule', { body: { id: 'feature_switches', data: { home: false } } })).status, 401, 'signed out')
})

test('everyone still reads them, and the rest of scouting_schedule is as before', async () => {
  assert.equal((await h.rest(member.token, 'GET', '/scouting_schedule?id=eq.feature_switches&select=data')).body[0].data.home, true)
  // Other documents in the same table keep their old behaviour: replaced whole, by anyone signed in.
  const put = (data) => h.rest(member.token, 'POST', '/scouting_schedule', { body: { id: 'role_trackers', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' } })
  assert.equal((await put({ a: 1, b: 2 })).status, 201)
  assert.equal((await put({ c: 3 })).status, 201)
  assert.deepEqual((await h.rest(member.token, 'GET', '/scouting_schedule?id=eq.role_trackers&select=data')).body[0].data, { c: 3 })
  // A team setting can't ride along with another row.
  const mixed = await h.rest(lead.token, 'POST', '/scouting_schedule', { body: [{ id: 'feature_switches', data: { home: false } }, { id: 'role_trackers', data: {} }], headers: { Prefer: 'resolution=merge-duplicates' } })
  assert.equal(mixed.status, 400)
  assert.equal((await doc()).home, true)
})

// ---- per-team documents: role descriptions --------------------------------------

import { HOME_TEAM_NUMBER } from '../src/data/team.js'
const HOME_ROLES = `role_descriptions:${HOME_TEAM_NUMBER}`
const VISIT_ROLES = 'role_descriptions:1234'

test('role descriptions: each team keeps its own copy, changed by its own leads only', async () => {
  // Our leads and account admins change ours.
  assert.equal((await save(lead, { CAD: { desc: 'Draws the robot.' } }, HOME_ROLES)).status, 201)
  assert.equal((await save(pm, { Finance: { summary: 'Money.', objectives: ['Budget', 'Receipts'] } }, HOME_ROLES)).status, 201)
  assert.deepEqual(await doc(HOME_ROLES), { CAD: { desc: 'Draws the robot.' }, Finance: { summary: 'Money.', objectives: ['Budget', 'Receipts'] } })
  // A member, a visiting team's lead: not ours.
  assert.equal((await save(member, { CAD: { desc: 'x' } }, HOME_ROLES)).status, 403)
  assert.equal((await save(visitor, { CAD: { desc: 'x' } }, HOME_ROLES)).status, 403)
  assert.equal((await h.rest(visitor.token, 'PATCH', `/scouting_schedule?id=eq.${HOME_ROLES}`, { body: { data: { CAD: null } } })).status, 403)
  // The visiting team's lead changes theirs; our leads don't.
  assert.equal((await save(visitor, { CAD: { desc: 'Their CAD.' } }, VISIT_ROLES)).status, 201)
  assert.equal((await save(lead, { CAD: { desc: 'ours?' } }, VISIT_ROLES)).status, 403)
  assert.equal((await save(member, { CAD: { desc: 'x' } }, VISIT_ROLES)).status, 403)
  assert.deepEqual(await doc(VISIT_ROLES), { CAD: { desc: 'Their CAD.' } })
  assert.equal((await doc(HOME_ROLES)).CAD.desc, 'Draws the robot.', 'ours untouched')
  // Never deleted.
  assert.equal((await h.rest(lead.token, 'DELETE', `/scouting_schedule?id=eq.${HOME_ROLES}`)).status, 403)
})

test("role descriptions: a change merges; null puts a role back to its default", async () => {
  await save(lead, { Outreach: { desc: 'Events.' } }, HOME_ROLES)
  assert.equal((await save(lead, { Outreach: { summary: 'Community.' } }, HOME_ROLES)).status, 201)
  assert.deepEqual((await doc(HOME_ROLES)).Outreach, { desc: 'Events.', summary: 'Community.' })
  assert.equal((await save(lead, { Outreach: null }, HOME_ROLES)).status, 201)
  assert.equal((await doc(HOME_ROLES)).Outreach, undefined)
  assert.ok((await doc(HOME_ROLES)).CAD, 'the others stay')
})

test('role descriptions: only text, of sensible size', async () => {
  const bad = [
    [{ CAD: 'just text' }, 400], [{ CAD: { desc: 5 } }, 400], [{ CAD: { desc: 'x'.repeat(601) } }, 400],
    [{ CAD: { objectives: 'one line' } }, 400], [{ CAD: { objectives: Array(21).fill('a') } }, 400],
    [{ CAD: { owner: 'me' } }, 400], [{ ['x'.repeat(61)]: { desc: 'a' } }, 400], [{ '  ': { desc: 'a' } }, 400],
  ]
  for (const [change, status] of bad) assert.equal((await save(lead, change, HOME_ROLES)).status, status, JSON.stringify(change).slice(0, 60))
  assert.equal((await h.rest(lead.token, 'PATCH', `/scouting_schedule?id=eq.${HOME_ROLES}`, { body: { data: { CAD: { sources: [1] } } } })).status, 400)
  assert.equal((await doc(HOME_ROLES)).CAD.desc, 'Draws the robot.', 'nothing bad stored')
  // Saved alongside another row: refused, as for the other settings.
  const mixed = await h.rest(lead.token, 'POST', '/scouting_schedule', { body: [{ id: HOME_ROLES, data: {} }, { id: 'other-row', data: {} }] })
  assert.equal(mixed.status, 400)
})

test("role descriptions: a visiting team's controlling login runs its own team's copy", async () => {
  const ctl = await h.signup('ctl@example.org', 'Programming')
  await h.rest(ctl.token, 'POST', '/profiles', { body: { id: ctl.id, display_name: 'Cal Control' } })
  await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${ctl.id}`, { body: { team_number: '1234' } })
  assert.equal((await save(ctl, { CAD: { desc: 'x' } }, VISIT_ROLES)).status, 403, 'not yet a controller')
  assert.equal((await h.rest(lead.token, 'POST', '/team_accounts', { body: { user_id: ctl.id, team_number: '1234', full_access: true } })).status, 201)
  assert.equal((await save(ctl, { Finance: { desc: 'Their money.' } }, VISIT_ROLES)).status, 201)
  assert.equal((await save(ctl, { Finance: { desc: 'x' } }, HOME_ROLES)).status, 403, 'not ours')
  assert.equal((await save(ctl, { Finance: { desc: 'x' } }, 'role_descriptions:5555')).status, 403, 'nor a third team')
})
