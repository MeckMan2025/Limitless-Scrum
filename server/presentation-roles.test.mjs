// The presentation team's leads are department leads like the others: on the
// home team they manage accounts (ADMIN_TAGS in server/functions.js) and the
// team's shared settings (LEAD_TAGS in server/teamDocs.js). A Presentation
// Member is a member like any other.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'
import { ADMIN_TAGS } from './functions.js'
import { LEAD_TAGS } from '../src/lib/leadTags.js'
import { departmentsOf, signerTags, canSign } from '../src/lib/taskSignoff.js'

let h
const P = {}
const get = async (id) => (await h.rest(P.lead.token, 'GET', `/profiles?id=eq.${id}`)).body[0]
const setTags = (who, target, tags) => h.rest(who.token, 'PATCH', `/profiles?id=eq.${target.id}`, { body: { function_tags: tags } })
const setSwitch = (who, on) => h.rest(who.token, 'POST', '/scouting_schedule', {
  body: { id: 'feature_switches', data: { polls: on } },
  headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
})

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  assert.equal((await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })).status, 201, key)
  P[key] = { ...who, name }
}

before(async () => {
  h = await start('scrum-presentation-test-')
  await person('lead', 'plead@example.org', 'Presentation Lead', 'Pia Lead')
  await person('co', 'pco@example.org', 'Co-Presentation Lead', 'Cole Co')
  await person('member', 'pmember@example.org', 'Presentation Member', 'Mia Member')
  await person('other', 'pother@example.org', 'CAD', 'Otto Other')
})
after(async () => { await h?.stop() })

test('both presentation leads are account admins, as every department lead is', () => {
  for (const t of ['Presentation Lead', 'Co-Presentation Lead', 'Business Lead', 'Co-Business Lead']) assert.ok(ADMIN_TAGS.includes(t), t)
  assert.ok(!ADMIN_TAGS.includes('Presentation Member'))
})

test('the invitation makes each presentation role', async () => {
  assert.deepEqual((await get(P.lead.id)).function_tags, ['Presentation Lead'])
  assert.deepEqual((await get(P.co.id)).function_tags, ['Co-Presentation Lead'])
  assert.deepEqual((await get(P.member.id)).function_tags, ['Presentation Member'])
})

test('a Presentation Lead and Co-Lead change a member\'s roles; a Presentation Member cannot', async () => {
  for (const [who, tags] of [[P.lead, ['CAD', 'Presentation Member']], [P.co, ['CAD']]]) {
    const r = await setTags(who, P.other, tags)
    assert.equal(r.status, 200, `${who.name}: ${JSON.stringify(r.body)}`)
    assert.deepEqual((await get(P.other.id)).function_tags, tags)
  }
  const r = await setTags(P.member, P.other, ['CAD', 'Presentation Lead'])
  assert.ok([401, 403].includes(r.status) || (r.body || []).length === 0, `member: ${r.status}`)
  assert.deepEqual((await get(P.other.id)).function_tags, ['CAD'], 'unchanged')
})

test('a Presentation Member cannot make themselves a lead', async () => {
  await setTags(P.member, P.member, ['Presentation Lead'])
  assert.deepEqual((await get(P.member.id)).function_tags, ['Presentation Member'])
})

test('presentation leads change the team\'s settings; a member cannot', async () => {
  assert.ok([200, 201].includes((await setSwitch(P.lead, true)).status), 'lead')
  assert.ok([200, 201].includes((await setSwitch(P.co, false)).status), 'co-lead')
  const r = await setSwitch(P.member, true)
  assert.equal(r.status, 403, `member: ${r.status}`)
})

test('the presentation leads are on the shared lead list, and sign for Presentation tasks only', () => {
  for (const t of ['Presentation Lead', 'Co-Presentation Lead']) assert.ok(LEAD_TAGS.includes(t), t)
  assert.ok(!LEAD_TAGS.includes('Presentation Member'))
  assert.deepEqual(signerTags('presentation'), ['Presentation Lead', 'Co-Presentation Lead'])
  assert.deepEqual(departmentsOf({ assignee: '__team_presentation__' }), ['presentation'])
  assert.deepEqual(departmentsOf({ board_id: 'business', assignees: ['__team_presentation__'] }).sort(), ['business', 'presentation'])
  assert.deepEqual(departmentsOf({ board_id: 'business' }), ['business'], 'no Presentation unless given to that team')
  assert.ok(!canSign(['Presentation Lead'], 'business'))
  assert.ok(!canSign(['Presentation Member'], 'presentation'))
})
