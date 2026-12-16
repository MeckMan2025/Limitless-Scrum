// The suggestion agent's door into the app, at /api/agent/v1.
//
// The agent (tools/suggestion-agent/, on a mentor's Mac) turns suggestions a
// Co-Founder approved in the app into plans, shown on the Suggestions page. It
// builds and releases the ones a plan approver approves there, and puts a
// release live when the approver presses Go live. It needs very little from here:
//
//   GET  /suggestions?status=approved   approved suggestions: id, text, team, date, status, priority, reply
//   GET  /suggestions/<id>              one suggestion, the same fields
//   GET  /plans[?status=a,b]            the plans (planRules.js)
//   POST /plans/<suggestion id>         move a plan along, only the agent's own steps (planRules.js)
//   GET  /releases[?status=a,b]         the releases approvers grouped plans into, with their plans
//   POST /releases/<version>            move a release along, only the agent's own steps (planRules.js)
//   GET  /approvers                     the plan approvers' emails, for alerts
//   POST /notify  {emails, title, body} an in-app notification to those accounts (at most 10),
//                                       and a phone alert to the plan approvers among them who
//                                       turned them on (push.js)
//
// Never the author's name: the agent only needs the idea. It cannot read any
// other table or change anything else, and it can never approve a plan or
// ask for a release to go live: only an approver's buttons do that.
//
// It signs in with a data key, not an account. Make one on the robotics server
// (printed once; making a new one turns the old one off):
//   sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key
// and turn it off with `agent-key off`. Only a SHA-256 of the key is stored.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { agentPlans, agentReleases, boundApproverEmails, approverEntries } from './planRules.js'

// The most accounts one alert goes to (the approvers and the agent's few extra addresses).
const MAX_NOTIFY = 10
import { sendPush } from './push.js'

const META = 'agent_key_sha256'
const sha256 = (s) => createHash('sha256').update(String(s)).digest()

export async function makeAgentKey() {
  const key = `lsa_${randomBytes(32).toString('base64url')}`
  await pool.query(
    `insert into server_meta (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [META, sha256(key).toString('hex')],
  )
  return key
}

export async function removeAgentKey() {
  await pool.query('delete from server_meta where key = $1', [META])
}

async function keyMatches(req) {
  const m = /^Bearer\s+(lsa_[A-Za-z0-9_-]{20,})$/.exec(String(req.headers.authorization || ''))
  if (!m) return false
  const { rows } = await pool.query('select value from server_meta where key = $1', [META])
  if (!rows.length) return false
  const want = Buffer.from(rows[0].value, 'hex')
  const got = sha256(m[1])
  return want.length === got.length && timingSafeEqual(want, got)
}

const json = (status, body) => ({ status, body })

const view = (s) => ({
  id: s.id,
  text: s.text ?? '',
  team_number: s.team_number ?? null,
  created_at: s.created_at ?? null,
  status: s.status || 'pending',
  priority: s.priority ?? null,
  reply: s.reply ?? null,
})

// path is what follows /api/agent/v1.
export async function handleAgent(method, path, query, body, req) {
  if (!(await keyMatches(req))) return json(401, { error: 'A valid agent key is required' })

  if (method === 'GET' && path === '/suggestions') {
    const status = query.get('status')
    const rows = (await readTable(pool, 'suggestions'))
      .filter((s) => !status || (s.status || 'pending') === status)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
    return json(200, rows.map(view))
  }

  const one = /^\/suggestions\/([^/]+)$/.exec(path)
  if (method === 'GET' && one) {
    const id = decodeURIComponent(one[1])
    const row = (await readTable(pool, 'suggestions')).find((s) => String(s.id) === id)
    return row ? json(200, view(row)) : json(404, { error: 'No such suggestion' })
  }

  if (path === '/plans' || path.startsWith('/plans/')) return agentPlans(method, path, query, body)
  if (path === '/releases' || path.startsWith('/releases/')) return agentReleases(method, path, query, body)

  if (method === 'GET' && path === '/approvers') return json(200, await boundApproverEmails())

  if (method === 'POST' && path === '/notify') {
    const emails = Array.isArray(body?.emails) ? body.emails.map((e) => String(e).trim().toLowerCase()).filter(Boolean) : []
    const title = String(body?.title || '').slice(0, 120)
    const text = String(body?.body || '').slice(0, 400)
    if (!emails.length || !title) return json(400, { error: 'emails and title are required' })
    if (emails.length > MAX_NOTIFY) return json(400, { error: `At most ${MAX_NOTIFY} accounts at once` })
    const { rows: users } = await pool.query('select id from auth_users where lower(email) = any($1)', [emails])
    const changes = []
    await transaction(async (db) => {
      await lockTable(db, 'notifications')
      for (const u of users) {
        const row = {
          id: randomUUID(), user_id: u.id, type: 'suggestion', title, body: text,
          read: false, created_at: new Date().toISOString(),
        }
        await putRow(db, 'notifications', row)
        changes.push({ table: 'notifications', type: 'INSERT', record: row })
      }
    })
    publish(changes)
    // A phone alert looks like the app itself speaking, and the agent reads text any
    // teammate wrote: only the plan approvers ever get one from here (1.9.0).
    const approverIds = new Set((await approverEntries()).filter((e) => e.id).map((e) => e.id))
    const pushed = await sendPush(users.map((u) => String(u.id)).filter((id) => approverIds.has(id)), { title, body: text })
    return json(200, { notified: users.length, pushed })
  }

  return json(404, { error: 'Not found' })
}
