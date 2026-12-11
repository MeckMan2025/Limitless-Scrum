// Who reviews suggestions: approving, denying or dismissing one (status), and
// answering it (reply). Only an approver: the Co-Founder tag, as the app
// shows it (usePermissions canReviewSuggestions), and not a shared team
// login. Which suggestions they reach is teamScope.js's: their own team's, or
// every team's for one of ours. The suggestion agent builds whatever is
// approved, so a member approving their own idea would have it built.
//
//   new      starts pending, unanswered, whoever sends it (an approver may
//            send a status).
//   change   status, reply and replied_by: approvers only. The author's own
//            fields are as before.
//   delete   approvers; the author, their own while it is still pending.
//
// Checked on the rows the caller reaches (mayReach), so a refusal says nothing
// about rows they can't see.

import { pool, readTable } from './db.js'
import { filterRows } from '../src/lib/restQuery.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { isTeamLogin } from './functions.js'
import { callerScope, mayReach } from './teamScope.js'

const REVIEW_FIELDS = ['status', 'reply', 'replied_by']
const json = (status, body) => ({ status, body, headers: {} })
const deny = (message) => json(403, { code: '42501', message, details: null, hint: null })
const pending = (row) => !row?.status || row.status === 'pending'
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim()

async function caller(claims) {
  const id = String(claims.sub)
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` }))).find((r) => String(r.id) === id) || null
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  return { id, name: p?.display_name || '', tags, approver: tags.includes('Co-Founder') && !isTeamLogin(tags, claims.email) }
}

// Is this the caller's own suggestion? By author_id where it has one, else by
// name (names are unique within a team, and the row is already in reach).
const isAuthor = (row, me) => (row.author_id != null ? String(row.author_id) === me.id : !!me.name && row.author === me.name)

// Does `input` change a review field of `row` (null for a new suggestion)?
const reviews = (input, row) => REVIEW_FIELDS.some((k) => k in input && (row
  ? !same(input[k], row[k])
  : k === 'status' ? !pending(input) : String(input[k] ?? '').trim() !== ''))

// null to go ahead, or the refusal.
export async function guardSuggestionReview(method, query, body, req, claims) {
  if (!['POST', 'PATCH', 'DELETE'].includes(method)) return null
  const me = await caller(claims)
  if (me.approver && method !== 'DELETE') return null
  const scope = await callerScope(claims)
  const reach = async () => (await readTable(pool, 'suggestions')).filter((r) => mayReach('suggestions', r, scope))

  if (method === 'POST') {
    const rows = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : []
    const upsert = parsePrefer(req.headers.prefer).upsert
    const mine = upsert ? await reach() : []
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue
      const target = upsert ? mine[upsertTarget('suggestions', mine, r, conflictColumns(query))] : null
      if (reviews(r, target || null)) return deny('Only a co-founder can approve, deny or answer a suggestion')
    }
    return null
  }

  if (method === 'PATCH') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    if (!REVIEW_FIELDS.some((k) => k in patch)) return null
    const matched = filterRows(await reach(), query)
    if (matched.some((r) => reviews(patch, r))) return deny('Only a co-founder can approve, deny or answer a suggestion')
    return null
  }

  // DELETE
  if (me.approver) return null
  const matched = filterRows(await reach(), query)
  if (matched.some((r) => !(isAuthor(r, me) && pending(r)))) {
    return deny('Only a co-founder can delete a suggestion; you can withdraw your own while it is pending')
  }
  return null
}
