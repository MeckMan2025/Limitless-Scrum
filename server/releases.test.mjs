// Releases (server/planRules.js, since 1.9.0): an approver groups approved
// plans into a release, a version they choose; the agent builds each plan,
// then previews and puts live the release as a whole, and its plans follow it.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h, agentKey
const P = {}
const APPROVER = 'andrew.meckley1981@gmail.com'   // built in (planRules.js)

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201)
  P[key] = who
}
const agent = (method, path, body) => h.api(method, `/agent/v1${path}`, { auth: agentKey, body })
const act = (who, action, extra = {}) => h.api('POST', '/functions/v1/suggestion-plan', { auth: P[who].token, body: { action, ...extra } })
const plan = async (id) => (await agent('GET', '/plans')).body.find((p) => p.id === id)
const release = async (v) => (await agent('GET', '/releases')).body.find((r) => r.id === v)

// An approved suggestion with a ready plan.
async function ready(id) {
  assert.equal((await h.rest(P.lead.token, 'POST', '/suggestions', { body: { id, author: 'Ben', text: `Idea ${id}`, status: 'approved' } })).status, 201)
  assert.equal((await agent('POST', `/plans/${id}`, { status: 'planning' })).status, 200)
  const r = await agent('POST', `/plans/${id}`, { status: 'plan_ready', kind: 'change', title: `Plan ${id}`, plan: 'Do it', whats_new: `✨ ${id}` })
  assert.equal(r.status, 200)
  return r.body
}
// Approved into a release, then built by the agent.
async function built(id, v) {
  const r = await ready(id)
  const ok = await act('andrew', 'approve', { suggestionId: id, revision: r.revision, release: v })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.equal(ok.body.release, v)
  assert.equal((await agent('POST', `/plans/${id}`, { status: 'building' })).status, 200)
  const b = await agent('POST', `/plans/${id}`, { status: 'built', commit: 'abc123', branch: `suggestion/${id}` })
  assert.equal(b.status, 200, JSON.stringify(b.body))
}

before(async () => {
  h = await start('scrum-releases-test-')
  await person('andrew', APPROVER, 'Co-Founder', 'Andrew Approver')
  await person('lead', 'lead@example.org', 'Co-Founder', 'Lena Lead')
  await person('ben', 'ben@example.org', 'Programming', 'Ben Member')
  h.cli('plan-approver', 'list')
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(h.cli('agent-key'))?.[1]
})
after(async () => { await h?.stop() })

test('only an approver makes releases, newer than what is running, each once', async () => {
  const running = (await h.api('GET', '/version')).body.version
  assert.equal((await act('lead', 'create_release', { release: '50.0.0' })).status, 403)
  assert.equal((await act('andrew', 'create_release', { release: running })).status, 409, 'not the running one')
  assert.equal((await act('andrew', 'create_release', { release: 'soon' })).status, 400)
  const r = await act('andrew', 'create_release', { release: 'v50.0.0' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.id, '50.0.0')
  assert.equal(r.body.status, 'open')
  assert.equal((await act('andrew', 'create_release', { release: '50.0.0' })).status, 409, 'already there')
  // Read over REST by the team, never written there.
  assert.equal((await h.rest(P.ben.token, 'GET', '/suggestion_releases?id=eq.50.0.0')).body.length, 1)
  assert.equal((await h.rest(P.lead.token, 'PATCH', '/suggestion_releases?id=eq.50.0.0', { body: { status: 'go_live_requested' } })).status, 403)
  assert.equal((await h.rest(P.lead.token, 'POST', '/suggestion_releases', { body: { id: '60.0.0', status: 'open' } })).status, 403)
  // An empty open release can be removed.
  assert.equal((await act('andrew', 'delete_release', { release: '50.0.0' })).status, 200)
  assert.equal(await release('50.0.0'), undefined)
})

test('plans built into one release preview and go live together', async () => {
  await built('r-a', '51.0.0')
  await built('r-b', '51.0.0')
  await ready('r-c')
  assert.equal((await plan('r-a')).status, 'built')

  // Not while something in it isn't built; then the approver sends it.
  const c = await plan('r-c')
  assert.equal((await act('andrew', 'approve', { suggestionId: 'r-c', revision: c.revision, release: '51.0.0' })).status, 200)
  assert.equal((await act('andrew', 'preview_release', { release: '51.0.0' })).status, 409, 'r-c is not built yet')
  // Move it to a later release instead.
  const moved = await act('andrew', 'assign_release', { suggestionId: 'r-c', release: '51.1.0' })
  assert.equal(moved.status, 200, JSON.stringify(moved.body))
  assert.equal(moved.body.release, '51.1.0')
  assert.equal((await release('51.1.0')).status, 'open', 'made by moving into it')

  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'preparing' })).status, 409, 'the agent waits for the approver')
  assert.equal((await act('lead', 'preview_release', { release: '51.0.0' })).status, 403)
  const sent = await act('andrew', 'preview_release', { release: '51.0.0' })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  assert.deepEqual([...sent.body.plan_ids].sort(), ['r-a', 'r-b'])
  // Locked now: nothing moves in or out.
  assert.equal((await act('andrew', 'assign_release', { suggestionId: 'r-a', release: '51.1.0' })).status, 409)
  assert.equal((await act('andrew', 'assign_release', { suggestionId: 'r-c', release: '51.0.0' })).status, 409)

  const listed = (await agent('GET', '/releases?status=preview_requested')).body
  assert.deepEqual(listed.map((r) => r.id), ['51.0.0'])
  assert.deepEqual(listed[0].plans.map((p) => p.id).sort(), ['r-a', 'r-b'])

  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'preparing' })).status, 200)
  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'live' })).status, 409, 'not straight to live')
  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'on_preview', commit: 'def456', preview_url: 'https://dev.example/scrum/' })).status, 200)
  for (const id of ['r-a', 'r-b']) {
    const p = await plan(id)
    assert.equal(p.status, 'on_preview', id)
    assert.equal(p.version, '51.0.0')
    assert.equal(p.preview_url, 'https://dev.example/scrum/')
  }
  assert.equal((await plan('r-c')).status, 'approved', 'the moved plan stays behind')

  // A plan in a release goes live only with it.
  assert.equal((await act('andrew', 'go_live', { suggestionId: 'r-a' })).status, 409)
  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'going_live' })).status, 409, 'not without Go live')
  assert.equal((await act('andrew', 'go_live_release', { release: '51.0.0' })).status, 200)
  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'going_live' })).status, 200)
  assert.equal((await agent('POST', '/releases/51.0.0', { status: 'live' })).status, 200)
  for (const id of ['r-a', 'r-b']) assert.equal((await plan(id)).status, 'live', id)
  assert.equal((await release('51.0.0')).status, 'live')
  assert.equal((await act('andrew', 'assign_release', { suggestionId: 'r-c', release: '51.0.0' })).status, 409, 'not into a live release')
})

test('a failed preview is retried with what is built in the release then', async () => {
  await built('r-d', '52.0.0')
  assert.equal((await act('andrew', 'preview_release', { release: '52.0.0' })).status, 200)
  assert.equal((await agent('POST', '/releases/52.0.0', { status: 'preparing' })).status, 200)
  const failed = await agent('POST', '/releases/52.0.0', { status: 'needs_attention', error: 'merge conflict in r-d' })
  assert.equal(failed.status, 200)
  assert.equal(failed.body.failed_step, 'preview')
  // Fixable by moving a plan out, then Try again.
  await built('r-e', '52.0.0')
  assert.equal((await act('andrew', 'assign_release', { suggestionId: 'r-d', release: '52.1.0' })).status, 200)
  const again = await act('andrew', 'retry_release', { release: '52.0.0' })
  assert.equal(again.status, 200, JSON.stringify(again.body))
  assert.equal(again.body.status, 'preview_requested')
  assert.deepEqual(again.body.plan_ids, ['r-e'])
  assert.equal(again.body.error, null)
})

test('a plan approved with no release keeps the older one-release-each way', async () => {
  const r = await ready('r-old')
  const ok = await act('andrew', 'approve', { suggestionId: 'r-old', revision: r.revision })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.release, null)
  assert.equal((await agent('POST', '/plans/r-old', { status: 'building' })).status, 200)
  assert.equal((await agent('POST', '/plans/r-old', { status: 'on_preview', version: '53.0.0' })).status, 200)
  assert.equal((await act('andrew', 'go_live', { suggestionId: 'r-old' })).status, 200)
})
