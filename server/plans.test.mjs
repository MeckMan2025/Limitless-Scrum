// Plans for approved suggestions (server/planRules.js): who may move a plan,
// and to where.
//
// The point of the design is that a click in the app authorizes code to ship,
// so these check the doors: only a plan approver's buttons approve a plan or
// put a release live, the agent's key only takes the agent's own steps, and
// plain REST can read plans but never write them.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'
import WebSocket from 'ws'

let h, agentKey
const P = {}
const APPROVER = 'andrew.meckley1981@gmail.com'   // built in (planRules.js)

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}: ${JSON.stringify(r.body)}`)
  P[key] = who
}
const agent = (method, path, body) => h.api(method, `/agent/v1${path}`, { auth: agentKey, body })
const act = (who, action, extra = {}) => h.api('POST', '/functions/v1/suggestion-plan', { auth: P[who].token, body: { action, ...extra } })
const plan = async (id) => (await agent('GET', '/plans')).body.find((p) => p.id === id)

async function suggestion(id, status = 'approved') {
  const r = await h.rest(P.lead.token, 'POST', '/suggestions', { body: { id, author: 'Ben Member', text: `Idea ${id}`, status } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
}
// The agent writes a ready plan of the given kind.
async function readyPlan(id, kind = 'change') {
  assert.equal((await agent('POST', `/plans/${id}`, { status: 'planning' })).status, 200)
  const r = await agent('POST', `/plans/${id}`, {
    status: 'plan_ready', kind, title: `Plan for ${id}`, problem: 'P', opportunity: 'O', plan: 'Do the thing',
    files: ['src/x.jsx'], whats_new: '✨ A thing', reply_draft: kind === 'change' ? '' : 'Thanks, this is already there.',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body
}

before(async () => {
  h = await start('scrum-plans-test-')
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  await person('andrew', APPROVER, 'Co-Founder', 'Andrew Approver')
  await person('lead', 'lead@example.org', 'Co-Founder', 'Lena Lead')
  await person('ben', 'ben@example.org', 'Programming', 'Ben Member')
  await person('ev', 'everett@example.org', 'Co-Founder', 'Ev Later')
  await person('mentor', 'mentor@example.org', 'Mentor', 'Mo Mentor')
  await person('pl', 'pl@example.org', 'Programming Lead', 'Pat Lead')
  // The built-in approver's account was made after the server started: the CLI
  // binds it (the server does at start-up when the account already exists).
  h.cli('plan-approver', 'list')
  agentKey = /(lsa_[A-Za-z0-9_-]+)/.exec(h.cli('agent-key'))?.[1]
  assert.ok(agentKey)
})
after(async () => {
  await (await import('./db.js')).pool.end().catch(() => {})
  await h?.stop()
})

test('the running version is public', async () => {
  const r = await h.api('GET', '/version')
  assert.equal(r.status, 200)
  assert.match(r.body.version, /^\d+\.\d+\.\d+$/)
})

test('only approvers are told they can approve; a Co-Founder is not one by role', async () => {
  assert.equal((await act('andrew', 'me')).body.canApprove, true)
  assert.equal((await act('lead', 'me')).body.canApprove, false)
  assert.equal((await act('ben', 'me')).body.canApprove, false)
  assert.equal((await h.api('POST', '/functions/v1/suggestion-plan', { body: { action: 'me' } })).status, 401)
})

test('plans are readable by our team and writable by nobody through REST', async () => {
  await suggestion('s-rest')
  await readyPlan('s-rest')
  const read = await h.rest(P.ben.token, 'GET', '/suggestion_plans?id=eq.s-rest')
  assert.equal(read.status, 200)
  assert.equal(read.body[0].status, 'plan_ready')
  for (const who of ['ben', 'lead', 'andrew']) {
    assert.equal((await h.rest(P[who].token, 'PATCH', '/suggestion_plans?id=eq.s-rest', { body: { status: 'approved' } })).status, 403)
    assert.equal((await h.rest(P[who].token, 'POST', '/suggestion_plans', { body: { id: 's-forged', status: 'go_live_requested' } })).status, 403)
    assert.equal((await h.rest(P[who].token, 'DELETE', '/suggestion_plans?id=eq.s-rest')).status, 403)
  }
  assert.equal((await plan('s-rest')).status, 'plan_ready')
})

test('the agent only plans approved suggestions and only takes its own steps', async () => {
  await suggestion('s-pending', 'pending')
  assert.equal((await agent('POST', '/plans/s-pending', { status: 'planning' })).status, 409)
  assert.equal((await h.api('POST', '/agent/v1/plans/s-pending', { body: { status: 'planning' } })).status, 401)

  await suggestion('s-agent')
  await readyPlan('s-agent')
  for (const status of ['approved', 'go_live_requested', 'closed', 'rejected', 'changes_requested']) {
    assert.equal((await agent('POST', '/plans/s-agent', { status })).status, 400, status)
  }
  // No skipping ahead: a ready plan isn't built, and nothing goes live from it.
  for (const status of ['building', 'on_preview', 'going_live', 'live']) {
    assert.equal((await agent('POST', '/plans/s-agent', { status })).status, 409, status)
  }
  // Approval fields it sends are dropped.
  await agent('POST', '/plans/s-agent', { status: 'needs_attention', failed_step: 'plan', approved_by: 'Agent', approved_plan: { plan: 'x' } })
  const p = await plan('s-agent')
  assert.equal(p.approved_by, undefined)
  assert.equal(p.approved_plan, undefined)
})

test('a non-approver cannot approve, reject, ask for changes or go live', async () => {
  await suggestion('s-deny')
  const ready = await readyPlan('s-deny')
  for (const who of ['lead', 'ben']) {
    for (const action of ['approve', 'reject', 'request_changes', 'go_live', 'retry', 'request_plan']) {
      const r = await act(who, action, { suggestionId: 's-deny', revision: ready.revision, feedback: 'x' })
      assert.equal(r.status, 403, `${who} ${action}`)
    }
  }
  assert.equal((await plan('s-deny')).status, 'plan_ready')
})

test('approve, build, preview, go live: the whole way, with a frozen copy of the plan', async () => {
  await suggestion('s-ship')
  const ready = await readyPlan('s-ship')
  // An approval of an older revision is refused.
  assert.equal((await act('andrew', 'approve', { suggestionId: 's-ship', revision: ready.revision - 1 })).status, 409)
  const ok = await act('andrew', 'approve', { suggestionId: 's-ship', revision: ready.revision })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.equal(ok.body.status, 'approved')
  assert.equal(ok.body.approved_plan.plan, 'Do the thing')
  assert.equal(ok.body.approved_by, 'Andrew Approver')

  // Going live is refused until it is on the preview.
  assert.equal((await act('andrew', 'go_live', { suggestionId: 's-ship' })).status, 409)
  assert.equal((await agent('POST', '/plans/s-ship', { status: 'building' })).status, 200)
  assert.equal((await agent('POST', '/plans/s-ship', { status: 'on_preview', version: '9.9.9', pr_url: 'https://example.org/pr/1' })).status, 200)
  // The agent can't start going live by itself.
  assert.equal((await agent('POST', '/plans/s-ship', { status: 'going_live' })).status, 409)
  assert.equal((await act('andrew', 'go_live', { suggestionId: 's-ship' })).status, 200)
  assert.equal((await agent('POST', '/plans/s-ship', { status: 'going_live' })).status, 200)
  const live = await agent('POST', '/plans/s-ship', { status: 'live' })
  assert.equal(live.status, 200)
  assert.ok(live.body.live_at)
  assert.deepEqual(live.body.history.map((x) => x.status),
    ['planning', 'plan_ready', 'approved', 'building', 'on_preview', 'go_live_requested', 'going_live', 'live'])
})

test('asking for changes needs words, and sends it back to the agent', async () => {
  await suggestion('s-change')
  const ready = await readyPlan('s-change')
  assert.equal((await act('andrew', 'request_changes', { suggestionId: 's-change' })).status, 400)
  const r = await act('andrew', 'request_changes', { suggestionId: 's-change', feedback: 'Smaller, please' })
  assert.equal(r.body.status, 'changes_requested')
  assert.equal(r.body.feedback, 'Smaller, please')
  const again = await readyPlan('s-change')
  assert.equal(again.revision, ready.revision + 1)
})

test("agreeing with a no-change plan closes it and sends Claude's draft reply, once", async () => {
  await suggestion('s-nochange')
  const ready = await readyPlan('s-nochange', 'no_change')
  const r = await act('andrew', 'approve', { suggestionId: 's-nochange', revision: ready.revision })
  assert.equal(r.body.status, 'closed')
  const s = (await h.rest(P.ben.token, 'GET', '/suggestions?id=eq.s-nochange')).body[0]
  assert.equal(s.reply, 'Thanks, this is already there.')
  assert.equal(s.replied_by, 'Andrew Approver')
})

test('a failed build is retried from the step that failed; rejecting is final', async () => {
  await suggestion('s-retry')
  const ready = await readyPlan('s-retry')
  await act('andrew', 'approve', { suggestionId: 's-retry', revision: ready.revision })
  await agent('POST', '/plans/s-retry', { status: 'building' })
  await agent('POST', '/plans/s-retry', { status: 'needs_attention', failed_step: 'build', error: 'build failed' })
  const retried = await act('andrew', 'retry', { suggestionId: 's-retry' })
  assert.equal(retried.body.status, 'approved')
  assert.equal(retried.body.error, null)

  await suggestion('s-reject')
  await readyPlan('s-reject')
  assert.equal((await act('andrew', 'reject', { suggestionId: 's-reject' })).body.status, 'rejected')
  assert.equal((await act('andrew', 'approve', { suggestionId: 's-reject', revision: 1 })).status, 409)
  assert.equal((await agent('POST', '/plans/s-reject', { status: 'building' })).status, 409)
})

test('an approver asks for a plan for an older approved idea; plan-approver add makes another approver', async () => {
  await suggestion('s-old')
  const r = await act('andrew', 'request_plan', { suggestionId: 's-old' })
  assert.equal(r.body.status, 'requested')
  assert.equal((await act('andrew', 'request_plan', { suggestionId: 's-old' })).status, 409)
  assert.equal((await agent('POST', '/plans/s-old', { status: 'planning' })).status, 200)

  assert.equal((await act('ev', 'me')).body.canApprove, false)
  // No account yet: pending, approves nothing, and said so.
  const pending = h.cli('plan-approver', 'add', 'later@example.org')
  assert.match(pending, /no account yet/)
  assert.match(pending, /later@example\.org.*PENDING/)
  const out = h.cli('plan-approver', 'add', 'Everett@Example.org')
  assert.match(out, /everett@example\.org/)
  assert.equal((await act('ev', 'me')).body.canApprove, true)
  assert.deepEqual((await agent('GET', '/approvers')).body.sort(), [APPROVER, 'everett@example.org'], 'bound approvers only')
  h.cli('plan-approver', 'remove', 'everett@example.org')
  h.cli('plan-approver', 'remove', 'later@example.org')
  assert.equal((await act('ev', 'me')).body.canApprove, false)
})

test("plans are our own team's: a visiting team reads none and hears none", async () => {
  // A visiting team's lead, and a team login whose profile lacks its team.
  assert.equal((await h.rest(P.lead.token, 'POST', '/approved_emails', { body: { email: 'vic@example.org', role: 'Team Lead', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'vic@example.org', password: 'test-password-1' } })
  P.vic = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await h.rest(P.vic.token, 'POST', '/profiles', { body: { id: P.vic.id, display_name: 'Vic Visitor' } })).status, 201)
  const tl = await h.signup('team1234@teams.radical', 'Team')
  assert.equal((await h.rest(tl.token, 'POST', '/profiles', { body: { id: tl.id, display_name: 'Team 1234' } })).status, 201)

  const heard = { vic: [], tl: [], ben: [] }
  const sockets = []
  for (const [k, token] of [['vic', P.vic.token], ['tl', tl.token], ['ben', P.ben.token]]) {
    const ws = new WebSocket(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1/websocket?apikey=anon&vsn=1.0.0`)
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j) })
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.event === 'postgres_changes') heard[k].push(m.payload?.data?.table) })
    ws.send(JSON.stringify({ topic: `realtime:plans-${k}`, event: 'phx_join', ref: '1', join_ref: '1', payload: { config: { postgres_changes: [{ event: '*', schema: 'public', table: 'suggestion_plans' }] }, access_token: token } }))
    sockets.push(ws)
  }
  await new Promise((r) => setTimeout(r, 500))
  await suggestion('s-ours')
  await readyPlan('s-ours')
  await new Promise((r) => setTimeout(r, 800))

  for (const [who, token] of [['the visitor', P.vic.token], ['the team login', tl.token]]) {
    assert.deepEqual((await h.rest(token, 'GET', '/suggestion_plans?select=*')).body, [], `${who}: the list`)
    assert.deepEqual((await h.rest(token, 'GET', '/suggestion_plans?id=eq.s-ours&select=*')).body, [], `${who}: by id`)
  }
  assert.equal(heard.vic.length, 0, 'the visitor hears no plan')
  assert.equal(heard.tl.length, 0, 'the team login hears no plan')
  assert.ok(heard.ben.length >= 1, 'our member hears it')
  assert.equal((await h.rest(P.ben.token, 'GET', '/suggestion_plans?id=eq.s-ours')).body[0]?.status, 'plan_ready', 'and reads it')
  for (const ws of sockets) ws.close()
})

// ---- 1.7.1 security fixes -----------------------------------------------------

test('approvers are accounts: a login email moved onto an approver address approves nothing', async () => {
  const fn = (who, name, body) => h.api('POST', `/functions/v1/${name}`, { auth: P[who].token, body })
  // A pending approver's address can't be invited, given to a new account, or moved onto one.
  h.cli('plan-approver', 'add', 'pending@example.org')
  assert.equal((await h.rest(P.lead.token, 'POST', '/approved_emails', { body: { email: 'Pending@Example.org ', role: 'member' } })).status, 403, 'invite')
  assert.equal((await h.rest(P.lead.token, 'POST', '/approved_emails?on_conflict=email', { body: { email: 'pending@example.org', role: 'member' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 400, 'upsert invite (not a key the app upserts on)')
  assert.equal((await fn('lead', 'admin-create-user', { email: 'pending@example.org', password: 'long-enough-1', displayName: 'Pen' })).status, 403, 'create')
  assert.equal((await fn('mentor', 'admin-reset-password', { userId: P.ben.id, newEmail: 'pending@example.org' })).status, 403, 'onto a pending address')
  // The built-in approver's account can't be moved off its address, nor a senior take it.
  assert.equal((await fn('mentor', 'admin-reset-password', { userId: P.andrew.id, newEmail: 'moved@example.org' })).status, 403, 'off the approver')
  assert.equal((await fn('mentor', 'admin-reset-password', { userId: P.ben.id, newEmail: APPROVER })).status, 403, 'onto the approver address')
  // Nor can anyone else reset an approver's password, or delete the account.
  assert.equal((await fn('mentor', 'admin-reset-password', { userId: P.andrew.id, newPassword: 'taken-over-123' })).status, 403, 'password')
  assert.equal((await fn('mentor', 'admin-delete-user', { userId: P.andrew.id })).status, 403, 'delete')
  assert.equal((await act('andrew', 'me')).body.canApprove, true, 'still the approver')
  // Only senior leads change login emails, and never their own this way.
  assert.equal((await fn('pl', 'admin-reset-password', { userId: P.ben.id, newEmail: 'ben2@example.org' })).status, 403, 'non-senior lead')
  assert.equal((await fn('mentor', 'admin-reset-password', { userId: P.mentor.id, newEmail: 'mo2@example.org' })).status, 403, 'own email')
  const ok = await fn('mentor', 'admin-reset-password', { userId: P.ben.id, newEmail: 'ben2@example.org' })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  await fn('mentor', 'admin-reset-password', { userId: P.ben.id, newEmail: 'ben@example.org' })
  // A pending address on its own approves nothing, even if an account gets it
  // outside the app (cli.js approve, sign-up); binding is the CLI's.
  h.cli('approve', 'pending@example.org')
  const su = await h.api('POST', '/auth/v1/signup', { body: { email: 'pending@example.org', password: 'test-password-1' } })
  assert.equal(su.status, 200)
  assert.equal((await h.api('POST', '/functions/v1/suggestion-plan', { auth: su.body.access_token, body: { action: 'me' } })).body.canApprove, false, 'pending until bound')
  h.cli('plan-approver', 'add', 'pending@example.org')
  assert.equal((await h.api('POST', '/functions/v1/suggestion-plan', { auth: su.body.access_token, body: { action: 'me' } })).body.canApprove, true, 'bound by the CLI')
  h.cli('plan-approver', 'remove', 'pending@example.org')
  assert.equal((await h.api('POST', '/functions/v1/suggestion-plan', { auth: su.body.access_token, body: { action: 'me' } })).body.canApprove, false)
})

test('the agent: nothing goes live from the preview without Go live; it never says which step failed', async () => {
  const ship = async (id, version) => {
    await suggestion(id)
    const ready = await readyPlan(id)
    assert.equal((await act('andrew', 'approve', { suggestionId: id, revision: ready.revision })).status, 200)
    assert.equal((await agent('POST', `/plans/${id}`, { status: 'building' })).status, 200)
    assert.equal((await agent('POST', `/plans/${id}`, { status: 'on_preview', version })).status, 200)
  }
  // Above every version the earlier tests put live (9.9.9).
  await ship('s-a', '10.0.1')
  assert.equal((await agent('POST', '/plans/s-a', { status: 'live' })).status, 409, 'no Go live')
  // A later release an approver put live takes the earlier one with it.
  await ship('s-b', '10.0.2')
  assert.equal((await act('andrew', 'go_live', { suggestionId: 's-b' })).status, 200)
  assert.equal((await agent('POST', '/plans/s-b', { status: 'going_live', version: '99.0.0' })).status, 200)
  assert.equal((await plan('s-b')).version, '10.0.2', 'the version is set at the preview only')
  assert.equal((await agent('POST', '/plans/s-b', { status: 'live' })).status, 200)
  assert.equal((await agent('POST', '/plans/s-a', { status: 'live' })).status, 200, 'released together')
  // ...but not a newer one still on the preview.
  await ship('s-c', '10.0.3')
  assert.equal((await agent('POST', '/plans/s-c', { status: 'live' })).status, 409)

  // failed_step comes from where the plan was, not from the agent: a failed
  // build can't be turned into a Go live by Try again.
  await suggestion('s-step')
  const ready = await readyPlan('s-step')
  await act('andrew', 'approve', { suggestionId: 's-step', revision: ready.revision })
  const na = await agent('POST', '/plans/s-step', { status: 'needs_attention', failed_step: 'live', error: 'x' })
  assert.equal(na.body.failed_step, 'build')
  assert.equal((await act('andrew', 'retry', { suggestionId: 's-step' })).body.status, 'approved')
})
