// Who may change what on a suggestion. rest.js stores suggestions with its
// generic code; this runs first and refuses or tidies the write.
//
//   suggestions  { id, author, author_id, text, team_number, status, priority,
//                  reply, replied_by, replied_at, edited_at, edited_by, ... }
//
// - Approvers are the people the app lets review suggestions: the Co-Founder
//   tag (usePermissions canReviewSuggestions), not a shared team login.
// - priority (1 to 5, or none) is set only by an approver: when approving,
//   and later.
// - The text can be edited by its author while it is pending or approved, and
//   by an approver at any time. An edit is stamped edited_at/edited_by here.
// - author_id is who sent it, from the sign-in. A suggestion from before had
//   none: its author is then the profile with its name on its team.
// - A new suggestion starts pending (unless it says otherwise, which
//   suggestionReview.js decides on), with no priority and no edit stamps,
//   whatever the request says. An upsert onto an existing suggestion is checked as an edit.
// - Status, reply and deleting are suggestionReview.js's (it runs first); this
//   is priority and text only. Both check only the rows the caller reaches
//   (teamScope.js mayReach), so a refusal says nothing about other teams'.

import { pool, readTable } from './db.js'
import { filterRows } from '../src/lib/restQuery.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { teamKey, isTeamLogin } from './functions.js'
import { callerScope, mayReach } from './teamScope.js'

export const MAX_SUGGESTION = 5000
const STAMPS = ['edited_at', 'edited_by', 'author_id']
const json = (status, body) => ({ status, body, headers: {} })
const refuse = (status, message) => json(status, { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null })

// Team and roles are teamScope.js's (callerScope), as every guard reads them;
// only the name, for edited_by and older rows' authors, is looked up here.
async function caller(claims, scope) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub)) || null
  const tags = scope?.tags || []
  return {
    id: String(claims.sub),
    name: p?.display_name || claims.email || 'Someone',
    team: scope?.team ?? null,
    approver: tags.includes('Co-Founder') && !isTeamLogin(tags, claims.email),
  }
}

const isAuthor = (row, me) => (row.author_id != null
  ? String(row.author_id) === me.id
  : !!row.author && row.author === me.name && teamKey(row.team_number) === me.team)

const editable = (row) => !row.status || row.status === 'pending' || row.status === 'approved'

// A priority as sent: null, or a whole number 1 to 5. Returns an error message or the value.
function cleanPriority(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 'Priority is a number from 1 to 5'
}

// The checks for one write of `input` over an existing suggestion `row`.
// Returns a refusal, or null (having tidied `input`).
function checkEdit(row, input, me, now) {
  if ('priority' in input) {
    const p = cleanPriority(input.priority)
    if (typeof p === 'string') return refuse(400, p)
    if (p !== (row.priority ?? null) && !me.approver) return refuse(403, 'Only an approver can set a priority')
    input.priority = p
  }
  if ('text' in input) {
    const text = String(input.text ?? '').trim()
    if (text !== String(row.text ?? '').trim()) {
      if (!me.approver && !(isAuthor(row, me) && editable(row))) {
        return refuse(403, isAuthor(row, me) ? 'A denied suggestion can\'t be edited' : 'Only its author or an approver can edit a suggestion')
      }
      if (!text) return refuse(400, 'A suggestion needs some text')
      if (text.length > MAX_SUGGESTION) return refuse(400, `A suggestion can be at most ${MAX_SUGGESTION} characters`)
      input.text = text
      input.edited_at = now
      input.edited_by = me.name
    }
  }
  return null
}

export async function guardSuggestions(method, query, body, req, claims) {
  if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') return null
  const rows = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : []
  for (const r of rows) for (const k of STAMPS) delete r[k]
  const scope = await callerScope(claims)
  const me = await caller(claims, scope)
  const now = new Date().toISOString()
  const all = (await readTable(pool, 'suggestions')).filter((r) => mayReach('suggestions', r, scope))

  if (method === 'POST') {
    const pref = parsePrefer(req.headers.prefer)
    for (const r of rows) {
      const target = pref.upsert ? all[upsertTarget('suggestions', all, r, conflictColumns(query))] : null
      if (target) {
        const no = checkEdit(target, r, me, now)
        if (no) return no
        // The author of a stored suggestion stays who it was.
        delete r.author
      } else {
        if ('priority' in r && r.priority != null && !me.approver) return refuse(403, 'Only an approver can set a priority')
        if ('priority' in r) { const p = cleanPriority(r.priority); if (typeof p === 'string') return refuse(400, p); r.priority = p }
        r.author_id = me.id
        // Every new one waits for review: the Ideas panel lists status=pending.
        if (r.status == null || r.status === '') r.status = 'pending'
      }
    }
    return null
  }

  // PATCH (and PUT, which rest.js refuses anyway): every row it reaches is checked.
  const input = rows[0] || {}
  const matched = filterRows(all, query)
  for (const row of matched) {
    const no = checkEdit(row, { ...input }, me, now)
    if (no) return no
  }
  // The same patch lands on every matched row: tidy it once.
  if ('priority' in input) {
    const p = cleanPriority(input.priority)
    if (typeof p === 'string') return refuse(400, p)
    input.priority = p
  }
  if ('text' in input) {
    input.text = String(input.text ?? '').trim()
    if (matched.some((r) => input.text !== String(r.text ?? '').trim())) Object.assign(input, { edited_at: now, edited_by: me.name })
  }
  return null
}
