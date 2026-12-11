// Presentation is part of Business (1.8.0). Its lead has a Business co-lead's
// powers: on the home team they manage accounts (ADMIN_TAGS in
// server/functions.js) and the team's shared settings (LEAD_TAGS in
// server/teamDocs.js), and they sign off Business tasks. A Co-Presentation
// Lead is a title only: a member like any other, as is a Presentation Member.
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

test('the Presentation Lead is an account admin, as a Business co-lead is; the Co-Presentation Lead is not', () => {
  for (const t of ['Presentation Lead', 'Business Lead', 'Co-Business Lead']) assert.ok(ADMIN_TAGS.includes(t), t)
  for (const t of ['Co-Presentation Lead', 'Presentation Member']) assert.ok(!ADMIN_TAGS.includes(t), t)
})

test('the invitation makes each presentation role', async () => {
  assert.deepEqual((await get(P.lead.id)).function_tags, ['Presentation Lead'])
  assert.deepEqual((await get(P.co.id)).function_tags, ['Co-Presentation Lead'])
  assert.deepEqual((await get(P.member.id)).function_tags, ['Presentation Member'])
})

test('a Presentation Lead changes a member\'s roles; a Co-Presentation Lead or Presentation Member cannot', async () => {
  const r0 = await setTags(P.lead, P.other, ['CAD', 'Presentation Member'])
  assert.equal(r0.status, 200, JSON.stringify(r0.body))
  assert.equal((await setTags(P.lead, P.other, ['CAD'])).status, 200)
  for (const who of [P.co, P.member]) {
    const r = await setTags(who, P.other, ['CAD', 'Presentation Lead'])
    assert.ok([401, 403].includes(r.status) || (r.body || []).length === 0, `${who.name}: ${r.status}`)
    assert.deepEqual((await get(P.other.id)).function_tags, ['CAD'], 'unchanged')
  }
})

test('a Presentation Member cannot make themselves a lead', async () => {
  await setTags(P.member, P.member, ['Presentation Lead'])
  assert.deepEqual((await get(P.member.id)).function_tags, ['Presentation Member'])
})

test('presentation leads change the team\'s settings; a member cannot', async () => {
  assert.ok([200, 201].includes((await setSwitch(P.lead, true)).status), 'lead')
  for (const who of [P.co, P.member]) {
    const r = await setSwitch(who, false)
    assert.equal(r.status, 403, `${who.name}: ${r.status}`)
  }
})

test('Presentation tasks are Business sign-off; the Presentation Lead signs Business tasks', () => {
  assert.ok(LEAD_TAGS.includes('Presentation Lead'))
  for (const t of ['Co-Presentation Lead', 'Presentation Member']) assert.ok(!LEAD_TAGS.includes(t), t)
  assert.deepEqual(signerTags('business'), ['Business Lead', 'Co-Business Lead', 'Presentation Lead'])
  assert.deepEqual(departmentsOf({ assignee: '__team_presentation__' }), ['business'])
  assert.deepEqual(departmentsOf({ board_id: 'business', assignees: ['__team_presentation__'] }), ['business'])
  assert.deepEqual(departmentsOf({ board_id: 'technical', assignees: ['__team_presentation__'] }).sort(), ['business', 'hardware'])
  assert.ok(canSign(['Presentation Lead'], 'business'))
  assert.ok(!canSign(['Presentation Lead'], 'hardware'))
  for (const t of ['Co-Presentation Lead', 'Presentation Member']) assert.ok(!canSign([t], 'business'), t)
})
