// Only a co-founder reviews suggestions (server/suggestionReview.js): status,
// reply and replied_by, and deleting. The author may withdraw their own while
// it is pending. On 1.6.0 any member could approve (and so have the agent
// build) their own idea, answer as if a lead, and delete anyone's.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)
let n = 0
async function idea(who, fields = {}) {
  const id = `idea-${++n}`
  const r = await as(who)('POST', '/suggestions', { body: { id, author: P[who].name, text: `idea ${n}`, status: 'pending', ...fields } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return id
}
const get = async (id) => (await as('co')('GET', `/suggestions?id=eq.${id}`)).body[0]

before(async () => {
  h = await start('scrum-suggestion-review-test-')
  for (const [k, roles, name] of [['co', 'Co-Founder', 'Cal Founder'], ['ann', 'Programming', 'Ann Author'], ['max', 'CAD', 'Max Member']]) {
    P[k] = { ...(await h.signup(`${k}@example.org`, roles)), name }
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
  for (const [k, email, role, name] of [['vic', 'vic@example.org', 'Co-Founder', 'Vic Visitor'], ['tl', 'team9082@teams.radical', 'Co-Founder', 'Team Login']]) {
    assert.equal((await as('co')('POST', '/approved_emails', { body: { email, role, team_number: k === 'vic' ? '1234' : null } })).status, 201)
    const s = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
    P[k] = { token: s.body.access_token, id: s.body.user.id, name }
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
})
after(async () => { await h?.stop() })

test("(a) a member can't approve, answer or delete someone else's suggestion", async () => {
  const id = await idea('ann')
  assert.equal((await as('max')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'approved' } })).status, 403)
  assert.equal((await as('max')('PATCH', `/suggestions?id=eq.${id}`, { body: { reply: 'Yes, building it' } })).status, 403)
  assert.equal((await as('max')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'reviewed' } })).status, 403, "the ideas panel's dismiss")
  assert.equal((await as('max')('DELETE', `/suggestions?id=eq.${id}`)).status, 403)
  const row = await get(id)
  assert.deepEqual([row.status, row.reply ?? null], ['pending', null], 'untouched')
})

test('(b) an author cannot approve their own, nor send one in approved', async () => {
  const id = await idea('ann')
  assert.equal((await as('ann')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'approved' } })).status, 403)
  assert.equal((await as('ann')('POST', '/suggestions', { body: { id: 'born-approved', author: 'Ann Author', text: 'x', status: 'approved' } })).status, 403)
  assert.equal((await as('ann')('POST', '/suggestions', { body: { id, author: 'Ann Author', text: 'x', status: 'approved' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403, 'nor by upsert')
  assert.equal((await get(id)).status, 'pending')
})

test('(c) a denied suggestion stays denied: its author cannot reopen it', async () => {
  const id = await idea('ann')
  assert.equal((await as('co')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'denied' } })).status, 200)
  assert.equal((await as('ann')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'pending' } })).status, 403)
  assert.equal((await get(id)).status, 'denied')
})

test('a co-founder approves, answers, dismisses and deletes; the answer is stamped with their name', async () => {
  const id = await idea('ann')
  assert.equal((await as('co')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'approved' } })).status, 200)
  const r = await as('co')('PATCH', `/suggestions?id=eq.${id}`, { body: { reply: 'On the list', replied_by: 'Someone Else' } })
  assert.equal(r.body[0].reply, 'On the list')
  assert.equal(r.body[0].replied_by, 'Cal Founder', 'stamped by the server')
  assert.equal((await as('co')('PATCH', `/suggestions?id=eq.${await idea('max')}`, { body: { status: 'reviewed' } })).status, 200)
  assert.equal((await as('co')('DELETE', `/suggestions?id=eq.${id}`)).body.length, 1)
})

test('an author withdraws their own while pending, not once reviewed, and not anyone else\'s', async () => {
  const mine = await idea('ann')
  assert.equal((await as('ann')('DELETE', `/suggestions?id=eq.${mine}`)).body.length, 1, 'withdrawn')
  const reviewed = await idea('ann')
  assert.equal((await as('co')('PATCH', `/suggestions?id=eq.${reviewed}`, { body: { status: 'approved' } })).status, 200)
  assert.equal((await as('ann')('DELETE', `/suggestions?id=eq.${reviewed}`)).status, 403)
  const theirs = await idea('max')
  assert.equal((await as('ann')('DELETE', `/suggestions?id=eq.${theirs}`)).status, 403)
  // Editing their own text is untouched by this rule.
  const own = await idea('ann')
  assert.equal((await as('ann')('PATCH', `/suggestions?id=eq.${own}`, { body: { text: 'better idea' } })).status, 200)
})

test("a visiting co-founder reviews their own team's only, and learns nothing of ours", async () => {
  const ours = await idea('ann')
  for (const [method, body] of [['PATCH', { status: 'approved' }], ['PATCH', { reply: 'hi' }], ['DELETE', undefined]]) {
    const r = await as('vic')(method, `/suggestions?id=eq.${ours}`, body ? { body } : {})
    assert.deepEqual([r.status, r.body], [200, []], `${method} ${JSON.stringify(body)}: as good as not there`)
  }
  assert.equal((await get(ours)).status, 'pending')
  const theirs = await idea('vic')
  assert.equal((await as('vic')('PATCH', `/suggestions?id=eq.${theirs}`, { body: { status: 'approved' } })).status, 200)
})

test('a shared team login is no approver, whatever its tags', async () => {
  const id = await idea('ann')
  assert.equal((await as('tl')('PATCH', `/suggestions?id=eq.${id}`, { body: { status: 'approved' } })).status, 403)
  assert.equal((await as('tl')('DELETE', `/suggestions?id=eq.${id}`)).status, 403)
})
