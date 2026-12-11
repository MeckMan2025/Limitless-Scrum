// Plans for approved suggestions: from Claude's plan to a live release.
//
// A Co-Founder approves an idea on the Suggestions page. The suggestion agent
// (tools/suggestion-agent/, on a mentor's Mac) reads the code and writes a plan
// for it: the problem, the opportunity, the plan itself, the files. A plan
// approver reads it in the app and approves it, asks for changes or rejects
// it. Once approved, the agent builds it, releases it and puts it on the
// preview; the approver presses Go live to put it on the live site.
//
// One row per suggestion in suggestion_plans (id = the suggestion's id). Who
// may move it, and where to:
//
//   status              set by                 next
//   requested           an approver            planning (agent)
//   planning            the agent              plan_ready (agent)
//   plan_ready          the agent              approved | closed | changes_requested | rejected (approver)
//   changes_requested   an approver            planning (agent)
//   approved            an approver            building (agent)
//   building            the agent              on_preview | needs_attention (agent)
//   on_preview          the agent              go_live_requested (approver), or live (agent:
//                                              released together with a later one)
//   go_live_requested   an approver            going_live (agent)
//   going_live          the agent              live | needs_attention (agent)
//   needs_attention     the agent              retry -> the step that failed, or rejected (approver)
//   live, closed, rejected                     final
//
// Our own team may read the plans (the team sees where their idea is);
// visiting teams never (teamScope.js). Only
// these two doors write them: an approver's buttons (handlePlanAction, at
// /functions/v1/suggestion-plan) and the agent's data key (agentPlans, at
// /agent/v1/plans). Plain REST writes are refused, so nobody can approve a plan
// by writing the row, and the agent can never approve its own plan or put
// anything live.
//
// Approvers: accounts, bound by id (see "approvers" below), never what the
// browser sends. BUILT_IN_APPROVERS below, plus the ones added on the robotics
// server with `node server/cli.js plan-approver add <email>` (kept in
// server_meta, so a teammate's address need not be in this public repository).
// User Management can't move a login email onto or off an approver, reset an
// approver's password or delete their account (functions.js), and an
// approver's address can't be invited from the app (invites-rule.js).

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { findUserById, findUserByEmail } from './auth.js'
import { publish } from './realtime.js'

export const PLAN_TABLE = 'suggestion_plans'
export const BUILT_IN_APPROVERS = ['andrew.meckley1981@gmail.com']
const META = 'plan_approvers'

const FINAL = ['live', 'closed', 'rejected']
const KINDS = ['change', 'no_change', 'needs_info']
const MAX_TEXT = 20000
const MAX_HISTORY = 60

// Where the agent may move a plan, and from where. A missing row counts as ''.
const AGENT_MOVES = {
  planning: ['', 'requested', 'changes_requested', 'planning'],
  plan_ready: ['planning'],
  building: ['approved', 'building'],
  on_preview: ['building'],
  going_live: ['go_live_requested', 'going_live'],
  // From on_preview only when it went live with a later release an approver
  // put live (agentPlans checks that); never on the agent's word alone.
  live: ['going_live', 'on_preview'],
  needs_attention: ['', 'requested', 'planning', 'changes_requested', 'approved', 'building', 'go_live_requested', 'going_live'],
}
// What the agent may write besides the status. Approval fields never.
const AGENT_FIELDS = {
  kind: 'kind', title: 300, summary: 1000, problem: MAX_TEXT, opportunity: MAX_TEXT, plan: MAX_TEXT,
  whats_new: 500, reply_draft: 2000, files: 'list', questions: 'list',
  version: 40, commit: 80, pr_url: 300, preview_url: 300, error: 4000,
}
// Which step failed, from where the plan was when the agent gave up: recorded
// here, never taken from the agent (approver's Try again goes back to it).
const STEP_OF = {
  '': 'plan', requested: 'plan', planning: 'plan', changes_requested: 'plan',
  approved: 'build', building: 'build', go_live_requested: 'live', going_live: 'live',
}
const vtuple = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '')); return m ? m.slice(1).map(Number) : null }
const vcmp = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }

const fail = (status, error) => ({ status, body: { error } })
const now = () => new Date().toISOString()

// ---- approvers ---------------------------------------------------------------
//
// An approver is an ACCOUNT (its id), not an address: approving a plan ships
// code, and a login email can be changed or claimed (an invitation and a
// sign-up, or User Management). The list lives in server_meta as
// [{ email, id }]. `cli.js plan-approver add <email>` binds the address to its
// account when one exists; an address with no account yet is kept as pending
// (id null) and approves nothing until the CLI is run again after they sign
// up. The built-in approvers are bound the same way when the server starts (and
// on any plan-approver command). Once bound, an entry keeps its id.

const clean = (e) => String(e || '').trim().toLowerCase()

// The stored entries: [{ email, id|null }]. Older lists of plain addresses read as pending.
export async function approverEntries(db = pool) {
  const { rows } = await db.query('select value from server_meta where key = $1', [META])
  let list = []
  try { list = rows.length ? JSON.parse(rows[0].value) : [] } catch { list = [] }
  const out = new Map()
  for (const e of Array.isArray(list) ? list : []) {
    const email = clean(typeof e === 'string' ? e : e?.email)
    if (!email.includes('@')) continue
    const id = typeof e === 'object' && e?.id ? String(e.id) : null
    out.set(email, { email, id: out.get(email)?.id || id })
  }
  return [...out.values()]
}

async function saveEntries(list) {
  const value = JSON.stringify([...list].sort((a, b) => a.email.localeCompare(b.email)))
  await pool.query(
    `insert into server_meta (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [META, value],
  )
}

// Bind `email` to its account, if it has one and isn't bound yet. Returns the entry.
export async function addApprover(email) {
  const addr = clean(email)
  const list = await approverEntries()
  let entry = list.find((e) => e.email === addr)
  if (!entry) { entry = { email: addr, id: null }; list.push(entry) }
  if (!entry.id) {
    const user = await findUserByEmail(addr)
    if (user) entry.id = String(user.id)
  }
  await saveEntries(list)
  return entry
}

export async function removeApprover(email) {
  const addr = clean(email)
  await saveEntries((await approverEntries()).filter((e) => e.email !== addr || BUILT_IN_APPROVERS.includes(addr)))
}

// Bind each built-in address that has an account and no binding yet.
export async function bindBuiltInApprovers() {
  const list = await approverEntries()
  for (const addr of BUILT_IN_APPROVERS.map(clean)) {
    if (list.some((e) => e.email === addr && e.id)) continue
    await addApprover(addr)
  }
}

// Every approver address, bound or pending (for alerts and the CLI's list).
export const allApprovers = async () =>
  [...new Set([...BUILT_IN_APPROVERS.map(clean), ...(await approverEntries()).map((e) => e.email)])]

// The bound approvers' sign-in addresses, for the agent's alerts.
export async function boundApproverEmails() {
  const out = []
  for (const e of await approverEntries()) {
    if (!e.id) continue
    const user = await findUserById(e.id)
    if (user?.email) out.push(clean(user.email))
  }
  return [...new Set(out)]
}

// Is this account, or this address, an approver's (bound or pending, built in included)?
// User Management may not move a login email onto or off one.
export async function isApproverAccountOrEmail({ id, email } = {}) {
  const entries = await approverEntries()
  if (id && entries.some((e) => e.id === String(id))) return true
  const addr = clean(email)
  return !!addr && (BUILT_IN_APPROVERS.map(clean).includes(addr) || entries.some((e) => e.email === addr))
}

// The caller's name and whether they may approve: by account id only.
async function approver(claims) {
  const id = String(claims?.sub || '')
  if (!id) return null
  const entry = (await approverEntries()).find((e) => e.id === id)
  if (!entry) return null
  const user = await findUserById(id)
  // Still the address it was bound with: a login email moved since (which the
  // app refuses) unbinds it until the CLI binds it again.
  if (!user || clean(user.email) !== entry.email) return null
  const profile = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` })))
    .find((r) => String(r.id) === id)
  return { id, name: profile?.display_name || clean(user.email) }
}

// ---- REST: read-only ---------------------------------------------------------

// null lets a read go ahead; any write is refused.
export function guardPlans(method) {
  if (method === 'GET' || method === 'HEAD') return null
  return {
    status: 403,
    body: { code: '42501', message: 'Plans change only through the buttons on the Suggestions page', details: null, hint: null },
    headers: {},
  }
}

// ---- shared ------------------------------------------------------------------

async function suggestionOf(db, id) {
  return (await readTable(db, 'suggestions')).find((s) => String(s.id) === String(id)) || null
}

async function planOf(db, id) {
  return (await readTable(db, PLAN_TABLE)).find((p) => String(p.id) === String(id)) || null
}

function withHistory(row, status, by) {
  const history = [...(row.history || []), { at: now(), status, by }].slice(-MAX_HISTORY)
  return { ...row, status, history, updated_at: now() }
}

async function save(db, row, old, changes) {
  await putRow(db, PLAN_TABLE, row)
  changes.push({ table: PLAN_TABLE, type: old ? 'UPDATE' : 'INSERT', record: row, ...(old ? { old_record: old } : {}) })
}

// ---- an approver's buttons ---------------------------------------------------

const ACTIONS = ['me', 'request_plan', 'approve', 'request_changes', 'reject', 'go_live', 'retry']

export async function handlePlanAction(claims, body) {
  const action = String(body?.action || '')
  if (!ACTIONS.includes(action)) return fail(400, `action must be one of ${ACTIONS.join(', ')}`)
  const who = await approver(claims)
  if (action === 'me') return { status: 200, body: { canApprove: !!who } }
  if (!who) return fail(403, 'Only a plan approver can do that')

  const id = String(body?.suggestionId || '')
  if (!id) return fail(400, 'suggestionId is required')
  const feedback = String(body?.feedback || '').trim().slice(0, 2000)
  const changes = []

  const result = await transaction(async (db) => {
    await lockTable(db, PLAN_TABLE)
    const old = await planOf(db, id)
    const status = old?.status || ''

    if (action === 'request_plan') {
      const s = await suggestionOf(db, id)
      if (!s || s.status !== 'approved') return fail(409, 'Only an approved suggestion gets a plan')
      if (old && !['rejected', 'closed', 'needs_attention'].includes(status)) return fail(409, `It already has a plan (${status})`)
      const row = withHistory({ ...(old || { id, suggestion_id: id, created_at: now(), revision: 0 }), error: null, failed_step: null }, 'requested', who.name)
      await save(db, row, old, changes)
      return { status: 200, body: row }
    }

    if (!old) return fail(404, 'That suggestion has no plan yet')

    if (action === 'approve') {
      if (status !== 'plan_ready') return fail(409, `Nothing to approve: the plan is ${status}`)
      if (Number(body?.revision) !== Number(old.revision)) return fail(409, 'The plan changed since you opened it. Read the new one, then approve.')
      if (old.kind !== 'change') {
        // Agreeing that no code change is needed: Claude's draft reply goes to
        // the teammate, unless a reviewer has already answered them.
        const row = withHistory({ ...old, approved_by: who.name, approved_at: now() }, 'closed', who.name)
        await save(db, row, old, changes)
        const s = await suggestionOf(db, id)
        if (s && old.reply_draft && !s.reply) {
          const reply = { ...s, reply: String(old.reply_draft).slice(0, 2000), replied_by: who.name, replied_at: now(), updated_at: now() }
          await putRow(db, 'suggestions', reply)
          changes.push({ table: 'suggestions', type: 'UPDATE', record: reply, old_record: s })
        }
        return { status: 200, body: row }
      }
      // What gets built is this copy, frozen at the moment of approval.
      const approved_plan = {
        revision: old.revision, title: old.title, problem: old.problem, opportunity: old.opportunity,
        plan: old.plan, files: old.files || [], whats_new: old.whats_new || '',
      }
      const row = withHistory({ ...old, approved_plan, approved_by: who.name, approved_at: now(), error: null, failed_step: null }, 'approved', who.name)
      await save(db, row, old, changes)
      return { status: 200, body: row }
    }

    if (action === 'request_changes') {
      if (status !== 'plan_ready') return fail(409, `Changes can be asked for on a plan that is ready, not one that is ${status}`)
      if (!feedback) return fail(400, 'Say what you want changed')
      const row = withHistory({ ...old, feedback, feedback_by: who.name, feedback_at: now() }, 'changes_requested', who.name)
      await save(db, row, old, changes)
      return { status: 200, body: row }
    }

    if (action === 'reject') {
      if (FINAL.includes(status) || ['building', 'going_live', 'on_preview', 'go_live_requested'].includes(status)) {
        return fail(409, `A plan that is ${status} can't be rejected here`)
      }
      const row = withHistory({ ...old }, 'rejected', who.name)
      await save(db, row, old, changes)
      return { status: 200, body: row }
    }

    if (action === 'go_live') {
      if (status !== 'on_preview') return fail(409, `Only a release on the preview can go live; this one is ${status}`)
      const row = withHistory({ ...old, go_live_by: who.name, go_live_at: now() }, 'go_live_requested', who.name)
      await save(db, row, old, changes)
      return { status: 200, body: row }
    }

    // retry
    if (status !== 'needs_attention') return fail(409, `Nothing to retry: the plan is ${status}`)
    const next = { live: 'go_live_requested', build: 'approved', plan: 'requested' }[old.failed_step] || 'requested'
    const row = withHistory({ ...old, error: null }, next, who.name)
    await save(db, row, old, changes)
    return { status: 200, body: row }
  })
  publish(changes)
  return result
}

// ---- the agent's side (data key; agent.js checks the key first) --------------

function agentFields(body) {
  const out = {}
  for (const [k, rule] of Object.entries(AGENT_FIELDS)) {
    if (!(k in (body || {}))) continue
    const v = body[k]
    if (rule === 'kind') { if (KINDS.includes(v)) out[k] = v; continue }
    if (rule === 'list') { out[k] = Array.isArray(v) ? v.map((x) => String(x).slice(0, 300)).slice(0, 40) : []; continue }
    out[k] = v == null ? null : String(v).slice(0, rule)
  }
  return out
}

// path is what follows /agent/v1 and starts with /plans.
export async function agentPlans(method, path, query, body) {
  if (method === 'GET' && path === '/plans') {
    const want = (query.get('status') || '').split(',').filter(Boolean)
    const rows = (await readTable(pool, PLAN_TABLE)).filter((p) => !want.length || want.includes(p.status))
    return { status: 200, body: rows }
  }
  const one = /^\/plans\/([^/]+)$/.exec(path)
  if (method !== 'POST' || !one) return fail(404, 'Not found')

  const id = decodeURIComponent(one[1])
  const next = String(body?.status || '')
  if (!AGENT_MOVES[next]) return fail(400, `The agent can't set a plan to "${next}"`)
  const changes = []
  const result = await transaction(async (db) => {
    await lockTable(db, PLAN_TABLE)
    const old = await planOf(db, id)
    const from = old?.status || ''
    if (!AGENT_MOVES[next].includes(from)) return fail(409, `A plan can't go from "${from || 'none'}" to "${next}" here`)
    if (!old) {
      const s = await suggestionOf(db, id)
      if (!s || s.status !== 'approved') return fail(409, 'Only an approved suggestion gets a plan')
    }
    if (next === 'live' && from === 'on_preview') {
      // Released together with a later one: only if a plan an approver put
      // live (Go live) is live now at this version or newer.
      const mine = vtuple(old?.version)
      const covered = mine && (await readTable(db, PLAN_TABLE)).some((p) => p.id !== id && p.status === 'live'
        && p.go_live_by && vtuple(p.version) && vcmp(vtuple(p.version), mine) >= 0)
      if (!covered) return fail(409, 'A plan on the preview goes live only with Go live (or with a later release that went live)')
    }
    const fields = agentFields(body)
    // The version is the build's: set when it reaches the preview, not later.
    if (next !== 'on_preview') delete fields.version
    let row = { ...(old || { id, suggestion_id: id, created_at: now(), revision: 0 }), ...fields }
    if (next === 'needs_attention') row.failed_step = STEP_OF[from] || 'plan'
    if (next === 'plan_ready') {
      if (!KINDS.includes(row.kind) || !row.title) return fail(400, 'A ready plan needs a kind and a title')
      row.revision = Number(row.revision || 0) + 1
      row.error = null
      row.failed_step = null
    }
    if (next === 'live') row.live_at = now()
    row = withHistory(row, next, 'Suggestion agent')
    await save(db, row, old, changes)
    return { status: 200, body: row }
  })
  publish(changes)
  return result
}
