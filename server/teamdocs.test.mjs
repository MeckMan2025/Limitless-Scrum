// The team's settings documents (server/teamDocs.js): a change merges into
// the server's copy, so nothing anyone else set is lost; only our own leads
// change them. Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'
import { mergePatch, diffPatch } from '../src/lib/mergePatch.js'
import { buildGroups, nameTaken, savePatch, removePatch, resetPatch } from '../src/lib/messageGroupRules.js'
import { peopleNeedReload } from '../src/lib/messagePeople.js'
import { PICKER_ROLES } from '../src/data/orgRoles.js'
import { addPositionPatch, groupPatch, removeGroupPatch, orderPatch, protectPatch } from '../src/lib/orgChartRules.js'

let captain, h, lead, pm, member, visitor, finance, cad, mfg, guest, cf2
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
    const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name, function_tags: roles ? roles.split(',') : [], authority_tier: roles ? 'teammate' : 'guest', ...extra } })
    assert.equal(r.status, 201, name)
    return who
  }
  lead = await make('lead@example.org', 'Pat Lead', 'Co-Founder')
  pm = await make('pm@example.org', 'Paula PM', 'Project Manager')
  member = await make('member@example.org', 'Mo Member', 'Programming')
  captain = await make('captain@example.org', 'Tia Captain', 'Team Lead')
  visitor = await make('visitor@example.org', 'Vee Visitor', 'Project Manager', { team_number: '1234' })
  finance = await make('finance@example.org', 'Fin Finance', 'Finance')
  cad = await make('cad@example.org', 'Cass CAD', 'CAD')
  mfg = await make('mfg@example.org', 'Mo Maker', 'Manufacturing')
  cf2 = await make('cf2@example.org', 'Cora Cofounder', 'Co-Founder')
  // Invited as a Guest: a plain invitation makes a member (inviteRoles.js).
  guest = await make('guest@example.org', 'Gil Guest', 'Guest', { authority_tier: 'guest' })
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
  // A document the server doesn't know: written whole, as before, by our members.
  const put = (data) => h.rest(member.token, 'POST', '/scouting_schedule', { body: { id: 'some_other_doc', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' } })
  assert.equal((await put({ a: 1, b: 2 })).status, 201)
  assert.equal((await put({ c: 3 })).status, 201)
  assert.deepEqual((await h.rest(member.token, 'GET', '/scouting_schedule?id=eq.some_other_doc&select=data')).body[0].data, { c: 3 })
  // A team setting can't ride along with another row.
  const mixed = await h.rest(lead.token, 'POST', '/scouting_schedule', { body: [{ id: 'feature_switches', data: { home: false } }, { id: 'some_other_doc', data: {} }], headers: { Prefer: 'resolution=merge-duplicates' } })
  assert.equal(mixed.status, 400)
  assert.equal((await doc()).home, true)
})


// ---- the other shared documents ---------------------------------------------

const item = (id, extra = {}) => ({ id, text: id, ...extra })
const read = async (id) => (await h.rest(member.token, 'GET', `/scouting_schedule?id=eq.${encodeURIComponent(id)}&select=data`)).body[0]?.data

test('lists of items: one at a time, and an old full copy never removes anything', () => {
  const t = { list: [item('a'), item('b')] }
  assert.deepEqual(mergePatch(t, { list: { $items: { c: item('c') } } }).list.map((x) => x.id), ['a', 'b', 'c'])
  assert.deepEqual(mergePatch(t, { list: { $items: { a: null } } }).list.map((x) => x.id), ['b'])
  assert.deepEqual(mergePatch(t, { list: { $items: { b: item('b', { done: true }) } } }).list[1], item('b', { done: true }))
  // A browser on the old code sends its whole list, which lacks b: b stays.
  assert.deepEqual(mergePatch(t, { list: [item('a', { done: true }), item('d')] }).list.map((x) => x.id), ['a', 'b', 'd'])
  assert.deepEqual(mergePatch({}, { list: { $items: { a: item('a') } } }), { list: [item('a')] })
  assert.deepEqual(mergePatch({ tags: ['x', 'y'] }, { tags: ['z'] }), { tags: ['z'] }, 'a plain list still replaces')
  // diffPatch then mergePatch gets back to the same place.
  for (const [before, after] of [
    [{ list: [item('a'), item('b')], n: 1 }, { list: [item('b'), item('c')], n: 2 }],
    [{ deadline: { label: 'x', date: '1' } }, { deadline: { label: 'y', date: '1' } }],
    [{ a: 1, b: 2 }, { a: 1 }],
    [{ promoted: ['x'] }, { promoted: [] }],
  ]) assert.deepEqual(mergePatch(before, diffPatch(before, after)), after)
  assert.deepEqual(diffPatch({ list: [item('a'), item('b')] }, { list: [item('a'), item('b', { done: true })] }), { list: { $items: { b: item('b', { done: true }) } } }, 'sends only the changed item')
})

test("comms promoted ids: two people promoting at once both count", async () => {
  assert.deepEqual(mergePatch({ promoted: ['a', 'b'] }, { promoted: { $add: ['c'], $remove: ['a'] } }), { promoted: ['b', 'c'] })
  assert.deepEqual(diffPatch({ promoted: ['a', 'b'] }, { promoted: ['b', 'c'] }), { promoted: { $add: ['c'], $remove: ['a'] } })
  assert.deepEqual(diffPatch({ promoted: ['a', 'b'] }, { promoted: ['b', 'a'] }), { promoted: ['b', 'a'] }, 'a new order goes whole')
  assert.equal((await save(lead, { promoted: ['d1'] }, 'comms_board')).status, 201)
  const r = await Promise.all([save(lead, { promoted: { $add: ['d2'] } }, 'comms_board'), save(pm, { promoted: { $add: ['d3'], $remove: ['d1'] } }, 'comms_board')])
  assert.ok(r.every((x) => x.status === 201))
  assert.deepEqual((await read('comms_board')).promoted.sort(), ['d2', 'd3'])
})

test('who writes each document: leads and the dashboard role; never guests or other teams', async () => {
  const cases = [
    ['finance_ledger', [lead, pm, finance], [member, cad]],
    ['comms_board', [lead, pm], [member, finance]],
    ['robot_status', [lead, pm, cad, mfg], [member, finance]],
    ['software_status', [lead, pm, member], [cad, finance]], // member holds Programming
    ['meeting_log', [lead, pm], [member, finance]],
    ['app_settings', [lead, pm], [member, cad]],
    ['season_goals', [lead, pm], [member, cad]],
  ]
  for (const [id, yes, no] of cases) {
    for (const who of yes) assert.equal((await save(who, { [`by_${who.id.slice(0, 6)}`]: 1 }, id)).status, 201, `${id}: allowed`)
    for (const who of [...no, guest, visitor]) assert.equal((await save(who, { sneaky: 1 }, id)).status, 403, `${id}: refused`)
    assert.equal((await read(id)).sneaky, undefined, `${id}: nothing from the refused`)
    assert.equal((await h.rest(lead.token, 'DELETE', `/scouting_schedule?id=eq.${id}`)).status, 403, `${id}: not deleted`)
  }
})

test('two people adding at once both keep theirs; an old browser removes nothing; null does', async () => {
  const add = (who, id) => save(who, { transactions: { $items: { [id]: item(id) } } }, 'finance_ledger')
  const results = await Promise.all([add(finance, 't1'), add(pm, 't2'), add(finance, 't3'), add(lead, 't4')])
  assert.ok(results.every((r) => r.status === 201))
  assert.deepEqual((await read('finance_ledger')).transactions.map((t) => t.id).sort(), ['t1', 't2', 't3', 't4'])
  // The old code: its whole list, from before t3 and t4 were added.
  assert.equal((await save(finance, { transactions: [item('t1'), item('t2', { amount: 5 })] }, 'finance_ledger')).status, 201)
  const after = (await read('finance_ledger')).transactions
  assert.deepEqual(after.map((t) => t.id).sort(), ['t1', 't2', 't3', 't4'], 'nothing wiped')
  assert.equal(after.find((t) => t.id === 't2').amount, 5)
  assert.equal((await save(finance, { transactions: { $items: { t1: null } } }, 'finance_ledger')).status, 201)
  assert.deepEqual((await read('finance_ledger')).transactions.map((t) => t.id).sort(), ['t2', 't3', 't4'])
  // A fresh browser sending only its own field keeps the lists.
  assert.equal((await save(finance, { budgetTarget: 500 }, 'finance_ledger')).status, 201)
  assert.equal((await read('finance_ledger')).transactions.length, 3)
})

test("role trackers: your own role's trackers only, unless you're a lead", async () => {
  const tr = (id, role, value = 0) => ({ id, role, name: id, type: 'number', value, visibility: 'public' })
  assert.equal((await save(lead, { trackers: [tr('prog-1', 'Programming'), tr('fin-1', 'Finance')], seedVersion: 2 }, 'role_trackers')).status, 201)
  const set = (who, t) => save(who, { trackers: { $items: { [t.id]: t } } }, 'role_trackers')
  assert.equal((await set(member, tr('prog-1', 'Programming', 7))).status, 201, 'Programming changes a Programming tracker')
  assert.equal((await set(member, tr('fin-1', 'Finance', 9))).status, 403, "but not Finance's")
  assert.equal((await set(member, tr('prog-1', 'Finance', 7))).status, 403, 'nor moves theirs to Finance')
  assert.equal((await save(member, { trackers: { $items: { 'fin-1': null } } }, 'role_trackers')).status, 403, "nor removes Finance's")
  assert.equal((await set(member, tr('prog-2', 'Programming'))).status, 201, 'adds one for their role')
  assert.equal((await set(guest, tr('prog-3', 'Programming'))).status, 403, 'guests: no')
  assert.equal((await set(pm, tr('fin-1', 'Finance', 3))).status, 201, 'a lead changes any')
  assert.equal((await set(mfg, tr('mfg-1', 'Manufacturing'))).status, 201, 'Manufacturing has a dashboard too')
  assert.equal((await set(mfg, tr('prog-1', 'Programming', 1))).status, 403, "but not Programming's")
  const t = (await read('role_trackers')).trackers
  assert.deepEqual(t.map((x) => [x.id, x.value]), [['prog-1', 7], ['fin-1', 3], ['prog-2', 0], ['mfg-1', 0]])
})

test('idea votes: co-founders only, each their own vote, none lost at once', async () => {
  const vote = (who, v) => save(who, { s1: v }, 'idea_votes')
  const both = await Promise.all([vote(lead, '+'), vote(cf2, '+')])
  assert.ok(both.every((r) => r.status === 201))
  assert.deepEqual((await read('idea_votes')).s1.sort(), ['Cora Cofounder', 'Pat Lead'])
  // The old code sends the whole list; Cora's copy lacks Pat and adds "Someone": only Cora's own name counts.
  assert.equal((await vote(cf2, ['Cora Cofounder', 'Someone'])).status, 201)
  assert.deepEqual((await read('idea_votes')).s1.sort(), ['Cora Cofounder', 'Pat Lead'])
  assert.equal((await vote(cf2, '-')).status, 201)
  assert.deepEqual((await read('idea_votes')).s1, ['Pat Lead'])
  assert.equal((await vote(pm, '+')).status, 403, 'reviewing ideas is for co-founders')
  assert.equal((await vote(member, '+')).status, 403)
})

test('team contract answers: only your own', async () => {
  const id = (who) => `team_contract_v1::${who.id}`
  assert.equal((await save(member, { answers: [1] }, id(member))).status, 201)
  assert.equal((await save(pm, { answers: [2] }, id(member))).status, 403, "not someone else's, even a lead")
  assert.equal((await save(visitor, { answers: [3] }, id(visitor))).status, 403, 'not a visiting team (one id space for both teams)')
})

test('any other document: our non-guest members, as before; not guests or other teams', async () => {
  const put = (who) => h.rest(who.token, 'POST', '/scouting_schedule', { body: { id: 'misc_doc', data: { x: 1 } }, headers: { Prefer: 'resolution=merge-duplicates' } })
  assert.equal((await put(member)).status, 201)
  assert.equal((await put(guest)).status, 403)
  assert.equal((await put(visitor)).status, 403)
  assert.equal((await h.rest(member.token, 'DELETE', '/scouting_schedule?id=eq.misc_doc')).status, 200, 'members may still remove them')
})

// The lead roles come from one list (src/lib/leadTags.js), shared with the
// app. teamDocs.js had its own copy without the Team Lead.
test("a Team Lead changes the team's settings, like any lead", async () => {
  const r = await save(captain, { calendar: false })
  assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.body)}`)
  assert.equal((await doc()).calendar, false)
  assert.equal((await save(captain, { calendar: true })).status < 300, true)
})

// ---- per-team documents: role descriptions --------------------------------------

// Ours is the plain id; a visiting team's carries its number (teamScope.js docTeam).
const HOME_ROLES = 'role_descriptions'
const VISIT_ROLES = 'role_descriptions@1234'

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
  assert.deepEqual((await h.rest(visitor.token, 'GET', `/scouting_schedule?id=eq.${encodeURIComponent(VISIT_ROLES)}&select=data`)).body[0]?.data, { CAD: { desc: 'Their CAD.' } })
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

test("role descriptions: each team reads only its own copy; a visiting member doesn't write theirs", async () => {
  // 21's repro: a visiting lead saves theirs and reads it back; our members read ours, not theirs.
  await save(lead, { CAD: { desc: 'Ours.' } }, HOME_ROLES)
  await save(visitor, { CAD: { desc: 'Theirs.' } }, VISIT_ROLES)
  const read = async (who, id) => (await h.rest(who.token, 'GET', `/scouting_schedule?id=eq.${encodeURIComponent(id)}&select=data`)).body[0]?.data
  assert.equal((await read(visitor, VISIT_ROLES))?.CAD.desc, 'Theirs.', 'the visiting lead reads back theirs')
  assert.equal((await read(member, HOME_ROLES))?.CAD.desc, 'Ours.')
  assert.equal(await read(member, VISIT_ROLES), undefined, "our members don't read theirs")
  assert.equal(await read(visitor, HOME_ROLES), undefined, "they don't read ours")
  const vm = await h.signup('vmember@example.org', 'Programming')
  await h.rest(vm.token, 'POST', '/profiles', { body: { id: vm.id, display_name: 'Val Member' } })
  await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${vm.id}`, { body: { team_number: '1234' } })
  assert.equal((await save(vm, { CAD: { desc: 'x' } }, VISIT_ROLES)).status, 403, 'a member of theirs')
  assert.equal((await save(visitor, { CAD: { desc: 'x' } }, 'role_descriptions@5555')).status, 403, 'nor a third team')
})

test("an upsert by another column can't reach a team's role descriptions either", async () => {
  await save(lead, { CAD: { desc: 'Draws the robot.' } }, HOME_ROLES)
  const stored = (await h.rest(lead.token, 'GET', `/scouting_schedule?id=eq.${HOME_ROLES}`)).body[0]
  for (const col of ['created_at', 'updated_at']) {
    for (const who of [member, visitor]) {
      const r = await h.rest(who.token, 'POST', `/scouting_schedule?on_conflict=${col}`, {
        body: { [col]: stored[col], data: { CAD: { desc: 'hijacked' } } },
        headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
      })
      assert.ok(r.status === 400 || r.status === 403, `${col}: ${r.status}`)
    }
  }
  assert.equal((await doc(HOME_ROLES)).CAD.desc, 'Draws the robot.')
})

test("an upsert can't reach a document by another column (on_conflict=created_at and the like)", async () => {
  // Every document, as its own writer leaves it.
  const IDS = ['feature_switches', 'home_screen', 'finance_ledger', 'comms_board', 'robot_status', 'software_status',
    'role_trackers', 'meeting_log', 'app_settings', 'season_goals', 'idea_votes']
  for (const id of IDS) {
    assert.ok([200, 201].includes((await save(lead, { probe: 'kept' }, id)).status), `seed ${id}`)
    const stored = (await h.rest(lead.token, 'GET', `/scouting_schedule?id=eq.${id}`)).body[0]
    const before = JSON.stringify(stored.data)
    // Whatever the stored row holds besides its id, a member keys an upsert on it.
    for (const col of Object.keys(stored).filter((c) => c !== 'id')) {
      for (const who of [member, visitor]) {
        const r = await h.rest(who.token, 'POST', `/scouting_schedule?on_conflict=${col}`, {
          body: { [col]: stored[col], data: { hijacked: true } },
          headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
        })
        assert.ok(r.status === 400 || r.status === 403, `${id} by ${col}: ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`)
      }
    }
    assert.equal(JSON.stringify((await h.rest(lead.token, 'GET', `/scouting_schedule?id=eq.${id}`)).body[0].data), before, `${id} untouched`)
  }
  // Even its own writer saves a document by id only.
  assert.equal((await h.rest(lead.token, 'POST', '/scouting_schedule?on_conflict=created_at', {
    body: { id: 'feature_switches', data: { x: 1 } }, headers: { Prefer: 'resolution=merge-duplicates' },
  })).status, 400)
})

test("the menu order: a lead sets it for everyone; only places for menu items", async () => {
  const set = (who, change) => save(who, change, 'nav_order')
  assert.equal((await set(lead, { positions: { calendar: 0, home: 1, boards: 2 } })).status, 201)
  assert.deepEqual((await read('nav_order')).positions, { calendar: 0, home: 1, boards: 2 }, 'everyone reads it')
  // A change merges: someone else's places stay.
  assert.equal((await set(pm, { positions: { messages: 3 } })).status, 201)
  assert.deepEqual((await read('nav_order')).positions, { calendar: 0, home: 1, boards: 2, messages: 3 })
  // Not a member's, a guest's or a visiting team's to set.
  for (const [who, name] of [[member, 'member'], [guest, 'guest'], [visitor, 'visitor'], [finance, 'a role holder']]) {
    assert.equal((await set(who, { positions: { boards: 0 } })).status, 403, name)
  }
  // Nothing else rides along into what every screen reads.
  for (const bad of [
    { positions: { home: 'first' } }, { positions: { home: -1 } }, { positions: { home: 1.5 } },
    { positions: { '<img>': 0 } }, { positions: ['home'] }, { script: 'x' },
  ]) {
    const r = await set(lead, bad)
    assert.equal(r.status, 400, JSON.stringify(bad))
  }
  assert.deepEqual((await read('nav_order')).positions, { calendar: 0, home: 1, boards: 2, messages: 3 }, 'unchanged')
  // Back to the usual order: every place removed.
  assert.equal((await set(lead, { positions: { calendar: null, home: null, boards: null, messages: null } })).status, 201)
  assert.deepEqual((await read('nav_order')).positions ?? {}, {})
})

// ---- message groups ---------------------------------------------------------

// Who can receive messages, as MessagesContext has them.
const PEOPLE = [
  { id: 'a', display_name: 'Ana', function_tags: ['CAD', 'Wiring'] },
  { id: 'b', display_name: 'Ben', function_tags: ['CAD'] },
  { id: 'c', display_name: 'Cy', function_tags: ['Finance', 'Guest', 'Team'] },
  { id: 'd', display_name: 'Di', function_tags: [] },
]
const TRAVEL = 'group:0b8e8a52-5a0e-4a53-9d0c-2f1f7d1c9a10'
const brief = (groups) => groups.map((g) => [g.id, g.name, g.members.map((p) => p.id).join('')])
// Only the groups with somebody in them.
const filled = (groups) => brief(groups).filter(([, , who]) => who)
const POSITIONS = PICKER_ROLES.filter((t) => t !== 'Guest').map((t) => `role:${t}`).sort()

test('message groups: with nothing saved, they are every position, the empty ones last', () => {
  const held = [['role:CAD', 'CAD', 'ab'], ['role:Wiring', 'Electrical', 'a'], ['role:Finance', 'Finance', 'c']]
  for (const nothing of [{}, undefined, null, [], 'x']) {
    const groups = brief(buildGroups(nothing, PEOPLE))
    assert.deepEqual(groups.slice(0, held.length), held)
    assert.ok(groups.slice(held.length).every(([, , who]) => who === ''), 'the rest are empty')
    assert.deepEqual(groups.map(([id]) => id).sort(), POSITIONS, 'each position once, no Guest or Team')
  }
  const nobody = buildGroups({}, [])
  assert.deepEqual(nobody.map((g) => g.id).sort(), POSITIONS, 'with no people loaded')
  assert.ok(nobody.every((g) => g.members.length === 0))
})

test('message groups: a held position outside the role picker has a group too', () => {
  const people = [...PEOPLE, { id: 'e', display_name: 'Ed', function_tags: ['Travel Lead'] }]
  assert.deepEqual(brief(buildGroups({}, people)).find(([id]) => id === 'role:Travel Lead'), ['role:Travel Lead', 'Travel Lead', 'e'])
  assert.ok(!buildGroups({}, PEOPLE).some((g) => g.id === 'role:Travel Lead'), 'only while somebody holds it')
})

test('message groups: an empty one can be deleted and reset, and fills when someone takes the position', () => {
  const driver = (saved, people = PEOPLE) => brief(buildGroups(saved, people)).find(([id]) => id === 'role:Driver')
  const taken = PEOPLE.map((p) => (p.id === 'd' ? { ...p, function_tags: ['Driver'] } : p))
  assert.deepEqual(driver({}), ['role:Driver', 'Driver', ''])
  assert.deepEqual(driver({}, taken), ['role:Driver', 'Driver', 'd'])
  // Renamed ahead of time: the name is waiting for them.
  assert.deepEqual(driver(savePatch('role:Driver', { name: 'Drivers', roles: ['Driver'], people: [] }), taken), ['role:Driver', 'Drivers', 'd'])
  const deleted = mergePatch({}, removePatch('role:Driver'))
  assert.equal(driver(deleted), undefined)
  assert.equal(driver(deleted, taken), undefined, 'stays deleted once somebody holds it')
  assert.equal(buildGroups(deleted, PEOPLE, { includeDeleted: true }).find((g) => g.id === 'role:Driver').deleted, true)
  assert.deepEqual(driver(mergePatch(deleted, resetPatch('role:Driver'))), ['role:Driver', 'Driver', ''])
})

test('message groups: rename, mix, delete and reset', () => {
  let saved = mergePatch({}, savePatch('role:CAD', { name: ' Designers ', roles: ['CAD'], people: [] }))
  assert.deepEqual(brief(buildGroups(saved, PEOPLE))[0], ['role:CAD', 'Designers', 'ab'])
  // Positions and people together, each person once; someone who has left counts for nothing.
  saved = mergePatch(saved, savePatch(TRAVEL, { name: 'Travel', roles: ['CAD', 'Finance'], people: ['a', 'd', 'left-the-team'] }))
  assert.deepEqual(brief(buildGroups(saved, PEOPLE))[0], [TRAVEL, 'Travel', 'abcd'])
  assert.ok(buildGroups(saved, PEOPLE)[0].people.includes('left-the-team'), 'kept for the form')
  // A name in use, whatever its capitals; not a group's own.
  assert.equal(nameTaken(buildGroups(saved, PEOPLE), ' travel', 'role:CAD'), true)
  assert.equal(nameTaken(buildGroups(saved, PEOPLE), 'TRAVEL', TRAVEL), false)
  // A deleted position's group is gone for everyone, and offered back in Settings.
  saved = mergePatch(saved, removePatch('role:CAD'))
  assert.deepEqual(saved['role:CAD'], { deleted: true })
  assert.ok(!buildGroups(saved, PEOPLE).some((g) => g.id === 'role:CAD'))
  assert.equal(buildGroups(saved, PEOPLE, { includeDeleted: true }).find((g) => g.id === 'role:CAD').deleted, true)
  // Saving it again brings it back; so does a reset, as the default.
  assert.equal(mergePatch(saved, savePatch('role:CAD', { name: 'CAD', roles: ['CAD'], people: [] }))['role:CAD'].deleted, undefined)
  saved = mergePatch(saved, resetPatch('role:CAD'))
  assert.deepEqual(brief(buildGroups(saved, PEOPLE)).find(([id]) => id === 'role:CAD'), ['role:CAD', 'CAD', 'ab'])
  saved = mergePatch(saved, removePatch(TRAVEL))
  assert.deepEqual(saved, {}, 'nothing left over')
})

test('message groups: an edited group whose position nobody holds still shows, and bad entries break nothing', () => {
  const g = buildGroups(savePatch('role:Media', { name: 'Photos', roles: ['Media'], people: [] }), PEOPLE).find((x) => x.id === 'role:Media')
  assert.deepEqual([g.name, g.members], ['Photos', []])
  const bad = {
    'role:CAD': { name: 5, roles: 'CAD', people: { a: 1 } }, 'role:Wiring': 'x', 'role:Guest': { name: 'Guests', roles: ['Guest'] },
    'role:': { name: 'x' }, other: { name: 'x' }, [TRAVEL]: { roles: ['Guest', 'Team', 7, null], people: [null, 3, 'd'] },
  }
  const groups = buildGroups(bad, PEOPLE)
  assert.deepEqual(filled(groups), [
    ['role:Wiring', 'Electrical', 'a'], ['role:Finance', 'Finance', 'c'], [TRAVEL, 'Unnamed group', 'd'],
  ])
  assert.deepEqual(brief(groups).find(([id]) => id === 'role:CAD'), ['role:CAD', 'CAD', ''])
  assert.deepEqual(groups.map((x) => x.id).sort(), [...POSITIONS, TRAVEL].sort(), 'no group from a bad id')
})

test("message groups: a person moves between groups when their positions change", () => {
  const now = PEOPLE.map((p) => (p.id === 'b' ? { ...p, function_tags: ['Finance'] } : p))
  const saved = savePatch(TRAVEL, { name: 'Travel', roles: ['CAD'], people: ['d'] })
  const members = (people) => Object.fromEntries(filled(buildGroups(saved, people)).map(([id, , who]) => [id, who]))
  assert.deepEqual(members(PEOPLE), { 'role:CAD': 'ab', 'role:Wiring': 'a', 'role:Finance': 'c', [TRAVEL]: 'abd' })
  assert.deepEqual(members(now), { 'role:CAD': 'a', 'role:Wiring': 'a', 'role:Finance': 'bc', [TRAVEL]: 'ad' }, 'picked by name stays')
})

test('message people: which live profile changes load the list again', () => {
  const ME = 'a'
  const list = [
    { id: 'a', display_name: 'Ana', avatar_url: null, authority_tier: 'teammate', function_tags: ['CAD', 'Wiring'] },
    { id: 'b', display_name: 'Ben', avatar_url: null, authority_tier: 'teammate', function_tags: ['CAD', 'Media'] },
  ]
  // A whole row, as the server sends a teammate's.
  const row = (extra = {}) => ({ ...list[1], team_number: null, last_seen_at: '2026-12-15T10:00:30Z', updated_at: '2026-12-15T10:00:30Z', ...extra })
  const update = (r, onTeam = true) => peopleNeedReload(list, { eventType: 'UPDATE', new: r, old: {} }, ME, onTeam)
  const insert = (r, onTeam = true) => peopleNeedReload(list, { eventType: 'INSERT', new: r, old: {} }, ME, onTeam)
  const remove = (id) => peopleNeedReload(list, { eventType: 'DELETE', new: {}, old: { id } }, ME, true)

  assert.equal(update(row({ function_tags: ['CAD', 'Media', 'Finance'] })), true, 'position added')
  assert.equal(update(row({ function_tags: ['CAD'] })), true, 'position removed')
  assert.equal(update(row({ function_tags: null })), true, 'all positions removed')
  assert.equal(update(row({ display_name: 'Benny' })), true, 'renamed')
  assert.equal(update(row({ avatar_url: '/ben.png' })), true, 'new photo')
  assert.equal(update(row({ authority_tier: 'leader' })), true, 'new tier')

  assert.equal(update(row()), false, 'last seen only')
  assert.equal(update(row({ function_tags: ['Media', 'CAD'] })), false, 'the same positions in another order')

  // Shortened rows: no positions in them, which is not "no positions".
  const short = (id, name) => ({ id, display_name: name, team_number: null, avatar_url: null })
  assert.equal(update(short('a', 'Ana')), false, "the viewer's own")
  assert.equal(update(short('b', 'Ben')), true, "a listed teammate's")
  assert.equal(update(short('z', 'Zed')), false, "someone not listed")

  assert.equal(insert(row({ id: 'n', display_name: 'New' })), true, 'new teammate')
  assert.equal(update(row({ id: 'n', display_name: 'New' })), true, 'a guest made a teammate')
  assert.equal(insert(row({ id: 'n', display_name: '' })), false, 'no name yet, so not listed')
  assert.equal(remove('b'), true, 'removed teammate')
  assert.equal(remove('z'), false, 'someone who was never listed')

  assert.equal(update(row({ authority_tier: 'guest' })), true, 'became a guest')
  assert.equal(update(row({ function_tags: ['Guest'] })), true, 'became a guest, by tag')
  assert.equal(update(row({ id: 'g', authority_tier: 'guest' })), false, "a guest's last seen")

  assert.equal(update({ ...short('b', 'Ben'), team_number: '1234' }, false), true, 'moved to another team')
  assert.equal(update({ ...short('v', 'Vee'), team_number: '1234' }, false), false, "another team's person")
  assert.equal(insert(row({ id: 'v', team_number: '1234' }), false), false, "another team's new person")
  assert.equal(peopleNeedReload(list, { eventType: 'UPDATE', new: {}, old: {} }, ME, true), false, 'nothing in it')
})

const GROUPS = 'message_groups'

test('message groups: only an Admin changes them; everyone on the team reads them', async () => {
  const travel = savePatch(TRAVEL, { name: 'Travel', roles: ['CAD'], people: [member.id] })
  assert.equal((await save(lead, travel, GROUPS)).status, 201)
  const stored = { [TRAVEL]: { name: 'Travel', roles: ['CAD'], people: [member.id] } }
  assert.deepEqual(await read(GROUPS), stored)
  for (const [who, name] of [[pm, 'a Project Manager'], [captain, 'a Team Lead'], [member, 'a member'], [guest, 'a guest'], [visitor, "another team's lead"]]) {
    assert.equal((await save(who, { [TRAVEL]: null }, GROUPS)).status, 403, name)
    assert.equal((await h.rest(who.token, 'PATCH', `/scouting_schedule?id=eq.${GROUPS}`, { body: { data: { [TRAVEL]: null } } })).status, 403, `${name}: PATCH`)
  }
  assert.equal((await save(pm, travel, GROUPS)).body.message, "Your positions don't let you change the message groups")
  assert.equal((await save(visitor, travel, `${GROUPS}@1234`)).status, 403, 'their own copy needs an Admin of theirs')
  assert.equal((await save(lead, travel, `${GROUPS}@1234`)).status, 403, 'nor ours')
  assert.equal((await h.rest(lead.token, 'DELETE', `/scouting_schedule?id=eq.${GROUPS}`)).status, 403)
  assert.deepEqual(await read(GROUPS), stored, 'unchanged')
})

test('message groups: edits merge, and null resets', async () => {
  // Two Admins at once, each their own group.
  const both = await Promise.all([
    save(lead, savePatch('role:Assembly/Building', { name: 'Builders', roles: ['Assembly/Building'], people: [] }), GROUPS),
    save(cf2, removePatch('role:Media'), GROUPS),
  ])
  assert.ok(both.every((r) => r.status === 201))
  let now = await read(GROUPS)
  assert.equal(now['role:Assembly/Building'].name, 'Builders')
  assert.deepEqual(now['role:Media'], { deleted: true })
  assert.equal(now[TRAVEL].name, 'Travel', 'the others stay')
  assert.equal((await save(cf2, { [TRAVEL]: { name: 'Bus' } }, GROUPS)).status, 201)
  assert.deepEqual((await read(GROUPS))[TRAVEL], { name: 'Bus', roles: ['CAD'], people: [member.id] })
  assert.equal((await save(lead, { ...resetPatch('role:Assembly/Building'), ...resetPatch('role:Media') }, GROUPS)).status, 201)
  now = await read(GROUPS)
  assert.deepEqual(Object.keys(now), [TRAVEL])
})

test('message groups: only sensible ids, fields and sizes', async () => {
  const before = await read(GROUPS)
  const uuid = (n) => `group:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const bad = [
    { CAD: { name: 'x' } }, { 'role:': { name: 'x' } }, { [`role:${'x'.repeat(61)}`]: { name: 'x' } }, { 'group:1': { name: 'x' } },
    { [TRAVEL]: 'x' }, { [TRAVEL]: { owner: 'me' } }, { [TRAVEL]: { name: '  ' } }, { [TRAVEL]: { name: 'x'.repeat(61) } }, { [TRAVEL]: { name: 5 } },
    { [TRAVEL]: { roles: 'CAD' } }, { [TRAVEL]: { roles: [1] } }, { [TRAVEL]: { roles: Array(61).fill('CAD') } }, { [TRAVEL]: { roles: { $add: ['CAD'] } } },
    { [TRAVEL]: { people: Array(201).fill('a') } }, { [TRAVEL]: { people: [{ id: 'a' }] } }, { [TRAVEL]: { deleted: false } },
    Object.fromEntries(Array.from({ length: 101 }, (_, i) => [uuid(i), { name: `g${i}` }])),
  ]
  for (const change of bad) assert.equal((await save(lead, change, GROUPS)).status, 400, JSON.stringify(change).slice(0, 80))
  // Each within its limits, but more than the whole document may hold.
  const people = Array.from({ length: 200 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
  const big = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [uuid(i), { name: `g${i}`, roles: [], people }]))
  assert.equal((await save(lead, big, GROUPS)).status, 413)
  assert.deepEqual(await read(GROUPS), before, 'nothing bad stored')
})

// ---- the Org Chart ----------------------------------------------------------

const ORG = 'org_chart'
const gid = (n) => `group:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('the Org Chart: only an Admin of that team changes it; everyone on the team reads it', async () => {
  const change = { ...groupPatch(gid(1), { name: 'Travel', color: 'teal', parent: '' }), ...addPositionPatch('Travel Lead', { desc: 'Buses.', group: gid(1) }) }
  assert.equal((await save(lead, change, ORG)).status, 201)
  const stored = { groups: { [gid(1)]: { name: 'Travel', color: 'teal' } }, positions: { 'Travel Lead': { desc: 'Buses.' } }, placed: { 'Travel Lead': gid(1) } }
  assert.deepEqual(await read(ORG), stored)
  for (const [who, name] of [[pm, 'a Project Manager'], [captain, 'a Team Lead'], [member, 'a member'], [guest, 'a guest'], [visitor, "another team's lead"]]) {
    assert.equal((await save(who, { order: { safety: 0 } }, ORG)).status, 403, name)
    assert.equal((await h.rest(who.token, 'PATCH', `/scouting_schedule?id=eq.${ORG}`, { body: { data: { order: { safety: 0 } } } })).status, 403, `${name}: PATCH`)
  }
  assert.equal((await save(pm, change, ORG)).body.message, 'Only an Admin can change the Org Chart')
  // A visiting team's own copy is its own Admin's.
  const theirs = await h.signup('vadmin@example.org', 'Co-Founder')
  assert.equal((await h.rest(theirs.token, 'POST', '/profiles', { body: { id: theirs.id, display_name: 'Vic Admin' } })).status, 201)
  assert.equal((await h.rest(lead.token, 'PATCH', `/profiles?id=eq.${theirs.id}`, { body: { team_number: '1234' } })).status, 200)
  assert.equal((await save(theirs, { positions: { Cook: {} } }, `${ORG}@1234`)).status, 201)
  assert.equal((await save(theirs, { positions: { Cook: {} } }, ORG)).status, 403, 'not ours')
  assert.equal((await save(lead, { positions: { Cook: {} } }, `${ORG}@1234`)).status, 403, 'nor we theirs')
  assert.equal((await save(visitor, { positions: { Cook: {} } }, `${ORG}@1234`)).status, 403, 'nor a lead of theirs')
  assert.equal((await h.rest(lead.token, 'DELETE', `/scouting_schedule?id=eq.${ORG}`)).status, 403)
  assert.deepEqual(await read(ORG), stored, 'unchanged')
})

test('the Org Chart: edits merge; null takes one thing away, or the order', async () => {
  const both = await Promise.all([
    save(lead, orderPatch(['safety', 'business']), ORG),
    save(cf2, groupPatch(gid(2), { name: 'Awards', color: 'red', parent: 'business' }), ORG),
  ])
  assert.ok(both.every((r) => r.status === 201))
  assert.equal((await save(cf2, { groups: { [gid(2)]: { color: 'blue' } }, placed: { Finance: gid(2) } }, ORG)).status, 201)
  let now = await read(ORG)
  assert.deepEqual(now.groups[gid(2)], { name: 'Awards', color: 'blue', parent: 'business' })
  assert.deepEqual(now.order, { safety: 0, business: 1 })
  assert.deepEqual(now.placed, { 'Travel Lead': gid(1), Finance: gid(2) })
  assert.equal((await save(lead, { order: null, placed: { Finance: null } }, ORG)).status, 201)
  now = await read(ORG)
  assert.equal(now.order, undefined)
  assert.deepEqual(now.placed, { 'Travel Lead': gid(1) })
  assert.ok(now.positions['Travel Lead'], 'the rest stays')
})

test('protected positions: only an Admin of that team sets them; each team has its own list', async () => {
  const marks = async (who, id) => (await h.rest(who.token, 'GET', `/scouting_schedule?id=eq.${encodeURIComponent(id)}&select=data`)).body[0]?.data.protected
  const before = await read(ORG)
  assert.equal((await save(lead, protectPatch('Safety Captain', true), ORG)).status, 201)
  assert.equal((await save(cf2, protectPatch('Travel Lead', true), ORG)).status, 201)
  assert.deepEqual(await read(ORG), { ...before, protected: { 'Safety Captain': true, 'Travel Lead': true } })
  for (const [who, name] of [[pm, 'a Project Manager'], [captain, 'a Team Lead'], [member, 'a member'], [guest, 'a guest'], [visitor, "another team's lead"]]) {
    assert.equal((await save(who, protectPatch('Safety Captain', false), ORG)).status, 403, name)
    assert.equal((await h.rest(who.token, 'PATCH', `/scouting_schedule?id=eq.${ORG}`, { body: { data: protectPatch('CAD', true) } })).status, 403, `${name}: PATCH`)
  }
  // The visiting team's Admin, made in the test above.
  const r = await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'vadmin@example.org', password: 'test-password-1' } })
  assert.equal(r.status, 200)
  const theirs = { token: r.body.access_token }
  assert.equal((await save(theirs, protectPatch('CAD', true), `${ORG}@1234`)).status, 201)
  assert.equal((await save(theirs, protectPatch('CAD', true), ORG)).status, 403, 'not ours')
  assert.equal((await save(lead, protectPatch('CAD', false), `${ORG}@1234`)).status, 403, 'nor we theirs')
  assert.deepEqual(await marks(theirs, `${ORG}@1234`), { CAD: true })
  assert.deepEqual(await marks(member, ORG), { 'Safety Captain': true, 'Travel Lead': true })

  for (const bad of [
    { protected: null }, { protected: ['CAD'] }, { protected: true }, { protected: { CAD: false } }, { protected: { CAD: 'yes' } }, { protected: { CAD: { by: 'me' } } },
    { protected: { Guest: true } }, { protected: { Team: true } }, { protected: { FullAccess: true } }, { protected: { Admin: true } }, { protected: { cook: true } }, { protected: { 'Food, Drinks': true } },
  ]) assert.equal((await save(lead, bad, ORG)).status, 400, JSON.stringify(bad))
  assert.deepEqual(await marks(member, ORG), { 'Safety Captain': true, 'Travel Lead': true }, 'nothing bad stored')

  assert.equal((await save(lead, { protected: { 'Safety Captain': null, 'Travel Lead': null } }, ORG)).status, 201)
  assert.deepEqual(await marks(member, ORG), {})
})

test('the Org Chart: only sensible names, colors, places and sizes, one level deep', async () => {
  const before = await read(ORG)
  const g = (fields) => ({ groups: { [gid(3)]: { name: 'Hotels', color: 'red', ...fields } } })
  const many = (n, one) => Object.fromEntries(Array.from({ length: n }, (_, i) => one(i)))
  const bad = [
    { owner: 'me' }, { positions: null }, { positions: ['Cook'] }, { groups: null }, { placed: null }, { order: ['business'] },
    { positions: { cook: {} } }, { positions: { 'Food, Drinks': {} } }, { positions: { ['X'.repeat(41)]: {} } }, { positions: { 'Cook ': {} } },
    { positions: { Admin: {} } }, { positions: { FullAccess: {} } }, { positions: { FULLACCESS: {} } }, { positions: { Electrical: {} } }, { positions: { 'Team Lead': {} } },
    { positions: { Cook: 'x' } }, { positions: { Cook: { desc: 5 } } }, { positions: { Cook: { desc: 'x'.repeat(601) } } }, { positions: { Cook: { access: 'all' } } },
    { groups: { business: { name: 'x' } } }, { groups: { 'group:1': { name: 'x' } } }, g({ name: ' ' }), g({ name: 'x'.repeat(41) }), g({ name: null }), g({ color: 'pink' }), g({ owner: 'me' }),
    g({ parent: 'presentation' }), g({ parent: 'drive' }), g({ parent: gid(9) }), g({ parent: gid(3) }), g({ parent: gid(2) }),
    { groups: { [gid(1)]: { parent: 'business' }, [gid(3)]: { name: 'Hotels', color: 'red', parent: gid(1) } } },
    { placed: { 'Team Lead': 'business' } }, { placed: { 'Presentation Lead': 'business' } }, { placed: { CAD: 'nowhere' } }, { placed: { CAD: 5 } },
    { order: { business: -1 } }, { order: { business: 1.5 } }, { order: { business: '1' } }, { order: { nowhere: 1 } }, { order: { business: 1000 } },
    { positions: many(61, (i) => [`Cook ${i}`, {}]) }, { groups: many(31, (i) => [gid(100 + i), { name: `g${i}`, color: 'red' }]) },
  ]
  for (const change of bad) assert.equal((await save(lead, change, ORG)).status, 400, JSON.stringify(change).slice(0, 90))
  const big = { placed: many(2000, (i) => [`${'X'.repeat(35)}${i}`, 'software']) }
  assert.equal((await save(lead, big, ORG)).status, 413)
  assert.deepEqual(await read(ORG), before, 'nothing bad stored')
  // One level is fine, and a group with others inside can't go: they'd be left without one.
  assert.equal((await save(lead, g({ parent: gid(1) }), ORG)).status, 201)
  assert.equal((await save(lead, removeGroupPatch(gid(1)), ORG)).status, 400)
  assert.equal((await save(lead, removeGroupPatch(gid(3)), ORG)).status, 201)
})

// ---- position permissions (src/lib/permissionRules.js) -------------------------

const PERMS = 'position_permissions'

test('position permissions: only an Admin of our own team writes them; no visiting team has any', async () => {
  assert.equal((await save(lead, { CAD: { polls: true } }, PERMS)).status, 201)
  assert.equal((await save(cf2, { CAD: { announcements: true }, 'Travel Lead': { calendarEvents: true } }, PERMS)).status, 201, 'a position the team added too')
  const stored = { CAD: { polls: true, announcements: true }, 'Travel Lead': { calendarEvents: true } }
  assert.deepEqual(await read(PERMS), stored, 'changes merge')

  const login = await h.signup('teamlogin@example.org', 'Team')
  assert.equal((await h.rest(login.token, 'POST', '/profiles', { body: { id: login.id, display_name: 'Team Login' } })).status, 201)
  // The visiting team's Admin, made in an Org Chart test above.
  const r = await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'vadmin@example.org', password: 'test-password-1' } })
  assert.equal(r.status, 200)
  const theirs = { token: r.body.access_token }
  const grab = { Programming: { polls: true } }
  for (const [who, name] of [[pm, 'a Project Manager'], [captain, 'a Team Lead'], [member, 'a member'], [guest, 'a guest'], [login, 'a team login'], [visitor, "another team's lead"], [theirs, "another team's Admin"]]) {
    assert.equal((await save(who, grab, PERMS)).status, 403, name)
    assert.equal((await h.rest(who.token, 'PATCH', `/scouting_schedule?id=eq.${PERMS}`, { body: { data: grab } })).status, 403, `${name}: PATCH`)
  }
  for (const [who, name] of [[theirs, 'their Admin'], [visitor, 'their lead'], [lead, 'our Admin']]) {
    assert.equal((await save(who, grab, `${PERMS}@1234`)).status, 403, `a visiting team's copy: ${name}`)
  }
  assert.equal((await h.rest(lead.token, 'DELETE', `/scouting_schedule?id=eq.${PERMS}`)).status, 403)
  assert.deepEqual(await read(PERMS), stored, 'unchanged')
  assert.equal((await save(lead, { CAD: null, 'Travel Lead': null }, PERMS)).status, 201)
  assert.deepEqual(await read(PERMS), {}, 'back to the usual')
})

test('position permissions: only real positions, permissions that can be changed, on or off', async () => {
  for (const bad of [
    { CAD: { accounts: true } }, { CAD: { positionPermissions: true } }, { 'Co-Founder': { positionPermissions: false } }, { 'Co-Founder': { orgChart: false } },
    { CAD: { reviewSuggestions: true } }, { CAD: { pollVoters: true } }, { CAD: { editContent: true } }, { CAD: { accounts: null } }, { CAD: { nonsense: true } },
    { Guest: { polls: true } }, { Team: { polls: true } }, { FullAccess: { polls: true } }, { cook: { polls: true } }, { 'Food, Drinks': { polls: true } },
    { CAD: { polls: 'yes' } }, { CAD: { polls: 1 } }, { CAD: { polls: { on: true } } }, { CAD: true }, { CAD: ['polls'] },
    Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`Cook ${i}`, { polls: true }])),
  ]) assert.equal((await save(lead, bad, PERMS)).status, 400, JSON.stringify(bad).slice(0, 80))
  assert.deepEqual(await read(PERMS), {}, 'nothing bad stored')
  // Each within its limits, but more than the whole document may hold.
  const all = { announcements: true, polls: true, calendarEvents: true, attendance: true, teamSettings: true, roleDescriptions: true, messageGroups: true }
  const many = (from, value) => Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${'X'.repeat(36)}${from + i}`, value]))
  assert.equal((await save(lead, many(1000, all), PERMS)).status, 201)
  assert.equal((await save(lead, many(2000, all), PERMS)).status, 413)
  assert.equal((await save(lead, many(1000, null), PERMS)).status, 201)
  assert.deepEqual(await read(PERMS), {})
})

test('position permissions: team settings, role descriptions and message groups follow them', async () => {
  const cases = [
    ['teamSettings', 'feature_switches', { calendar: true }],
    ['teamSettings', 'home_screen', { hidden: { week: true } }],
    ['teamSettings', 'nav_order', { positions: { home: 1 } }],
    ['roleDescriptions', HOME_ROLES, { CAD: { desc: 'Draws the robot.' } }],
    ['messageGroups', GROUPS, resetPatch('role:Media')],
  ]
  for (const [key, id, change] of cases) {
    const usual = key === 'messageGroups' ? lead : pm
    const usualTag = key === 'messageGroups' ? 'Co-Founder' : 'Project Manager'
    const what = `${key}: ${id}`
    assert.equal((await save(cad, change, id)).status, 403, `${what}, before`)
    assert.equal((await save(usual, change, id)).status, 201, `${what}, the usual people`)
    assert.equal((await save(lead, { CAD: { [key]: true }, [usualTag]: { [key]: false } }, PERMS)).status, 201)
    assert.equal((await save(cad, change, id)).status, 201, `${what}, ticked`)
    assert.equal((await save(usual, change, id)).status, 403, `${what}, unticked`)
    assert.equal((await save(guest, change, id)).status, 403, `${what}, a guest`)
    assert.equal((await save(lead, { CAD: null, [usualTag]: null }, PERMS)).status, 201, 'an Admin can always put it back')
    assert.equal((await save(cad, change, id)).status, 403, `${what}, back to the usual`)
    assert.equal((await save(usual, change, id)).status, 201, `${what}, the usual people again`)
  }
  // A visiting team keeps the usual rules, whatever our Admins changed.
  assert.equal((await save(lead, { 'Project Manager': { roleDescriptions: false } }, PERMS)).status, 201)
  assert.equal((await save(visitor, { CAD: { desc: 'Theirs.' } }, VISIT_ROLES)).status, 201)
  assert.equal((await save(lead, { 'Project Manager': null }, PERMS)).status, 201)
})
