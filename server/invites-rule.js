// Who may write invitations, at /rest/v1/approved_emails.
//
// An invitation decides what a new account starts with: sign-up copies its
// role onto the profile (profiles-rule.js), so writing one is as good as
// handing out roles. The same people who may change roles may invite:
//
//   - Account admins only (functions.js authorizeAdmin) for POST, PATCH,
//     DELETE and upserts; everyone else gets 403. A visiting team's
//     controller only for invitations to their own team.
//   - Co-Founder, Mentor, Coach (and the old full-lead role 'lead') in .role
//     are given or removed only by a senior lead, as on profiles.
//   - Reading the list is for account admins too (a visiting team's
//     controller sees their own team's); anyone else reads an empty list, the
//     way row security answers. The sign-up screen's question (the
//     check_approved_email RPC) still needs no sign-in at all.
//   - cli.js approve writes the database directly and is not affected.

import { pool, readTable } from './db.js'
import { filterRows } from '../src/lib/restQuery.js'
import { SENIOR_TAGS, teamKey, authorizeAdmin } from './functions.js'

const SENIOR = [...SENIOR_TAGS, 'lead']
const deny = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })
const rolesOf = (row) => String(row?.role ?? '').split(',').map((r) => r.trim()).filter(Boolean)
const seniorMoved = (before, after) => {
  const a = rolesOf(before), b = rolesOf(after)
  return SENIOR.filter((t) => a.includes(t) !== b.includes(t))
}
const sameEmail = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

// null to go ahead, or a response to send instead.
export async function guardInvites(method, query, body, req, claims) {
  const who = await authorizeAdmin(claims)
  if (method === 'GET' || method === 'HEAD') {
    if (!who) return { status: 200, body: method === 'HEAD' ? undefined : [], headers: { 'Content-Range': '*/0' } }
    if (who.team) query.append('team_number', `eq.${who.team}`)
    return null
  }
  if (!who) return deny('Only account admins can invite people or change invitations. Ask a lead in User Management.')

  const may = (row, next) => {
    if (who.team) {
      if (row && teamKey(row.team_number) !== who.team) return deny("You can only change your own team's invitations")
      if (next && teamKey(next.team_number ?? row?.team_number) !== who.team) return deny('You can only invite people to your own team')
    }
    if (!who.isSenior) {
      const moved = seniorMoved(row, next ?? {})
      if (moved.length) return deny(`Only a mentor, coach or co-founder can give or remove ${moved.join(', ')}`)
    }
    return null
  }

  const all = await readTable(pool, 'approved_emails')
  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : [])
    const prefer = String(req.headers.prefer || '')
    const upsert = /resolution=(merge|ignore)-duplicates/.test(prefer)
    const cols = (query.get('on_conflict') || 'id').split(',').map((c) => c.trim())
    for (const next of incoming) {
      const row = all.find((r) => cols.every((c) => next?.[c] !== undefined && (c === 'email' ? sameEmail(r.email, next.email) : String(r[c]) === String(next[c])))) || null
      if (row && (!upsert || prefer.includes('ignore-duplicates'))) continue // 409, or left as it is
      const r = may(row, { ...(row || {}), ...next })
      if (r) return r
    }
    return null
  }
  if (method === 'PATCH' || method === 'PUT') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    for (const row of filterRows(await readTable(pool, 'approved_emails', query), query)) {
      const r = may(row, { ...row, ...patch })
      if (r) return r
    }
    return null
  }
  if (method === 'DELETE') {
    for (const row of filterRows(await readTable(pool, 'approved_emails', query), query)) {
      const r = may(row, null)
      if (r) return r
    }
  }
  return null
}
