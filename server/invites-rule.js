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
//     are given or removed only by a senior lead, as on profiles. So are the
//     positions the team's Admins protected, by those who may give them
//     (orgPositions.js protectedRefusal). Deleting an invitation isn't limited
//     by that: it gives nobody anything.
//   - Reading the list is for account admins too (a visiting team's
//     controller sees their own team's); anyone else reads an empty list, the
//     way row security answers. The sign-up screen's question (the
//     check_approved_email RPC) still needs no sign-in at all.
//   - cli.js approve writes the database directly and is not affected.

import { pool, readTable } from './db.js'
import { filterRows } from '../src/lib/restQuery.js'
import { parsePrefer, conflictColumns, upsertTarget, insertClash } from './restWrite.js'
import { SENIOR_TAGS, teamKey, authorizeAdmin } from './functions.js'
import { newUnknownRoles, unknownMessage } from '../src/lib/roleCatalog.js'
import { isApproverAccountOrEmail } from './planRules.js'
import { teamPositions, protectedRefusal } from './orgPositions.js'

const SENIOR = [...SENIOR_TAGS, 'lead']
const deny = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })
const rolesOf = (row) => String(row?.role ?? '').split(',').map((r) => r.trim()).filter(Boolean)
const addrOf = (row) => String(row?.email ?? '').trim().toLowerCase()
const seniorMoved =(before, after) => {
  const a = rolesOf(before), b = rolesOf(after)
  return SENIOR.filter((t) => a.includes(t) !== b.includes(t))
}

// null to go ahead, or a response to send instead.
export async function guardInvites(method, query, body, req, claims) {
  const who = await authorizeAdmin(claims)
  if (method === 'GET' || method === 'HEAD') {
    if (!who) return { status: 200, body: method === 'HEAD' ? undefined : [], headers: { 'Content-Range': '*/0' } }
    if (who.team) query.append('team_number', `eq.${who.team}`)
    return null
  }
  if (!who) return deny('Only account admins can invite people or change invitations. Ask a lead in User Management.')

  const may = async (row, next) => {
    if (who.team) {
      if (row && teamKey(row.team_number) !== who.team) return deny("You can only change your own team's invitations")
      if (next && teamKey(next.team_number ?? row?.team_number) !== who.team) return deny('You can only invite people to your own team')
    }
    if (!who.isSenior) {
      const moved = seniorMoved(row, next ?? {})
      if (moved.length) return deny(`Only a mentor, coach or admin can give or remove ${moved.join(', ')}`)
    }
    if (next) {
      const after = { team: teamKey(next.team_number), tags: rolesOf(next) }
      // An invitation pointed at another address is a new one for that person.
      const samePerson = !!row && addrOf(row) === addrOf(next)
      const why = samePerson
        ? await protectedRefusal(who, { team: teamKey(row.team_number), tags: rolesOf(row) }, after)
        : await protectedRefusal(who, { team: after.team, tags: [] }, after)
      if (why) return deny(why)
    }
    // Only roles from the team's list (roleCatalog.js), or positions added by
    // the Admins of the team it invites to (orgPositions.js); ones the
    // invitation already holds stay. After who-may-do-it.
    if (next && 'role' in next && newUnknownRoles(row?.role, next.role).length) {
      const bad = newUnknownRoles(row?.role, next.role, await teamPositions(teamKey(next.team_number)))
      if (bad.length) return { status: 400, body: { code: '22023', message: unknownMessage(bad), details: null, hint: null }, headers: {} }
    }
    return null
  }

  // A plan approver's address (planRules.js) is never invited from the app: an
  // invitation lets whoever uses it first sign up as that address.
  const approverAddr = async (next) => !!next && typeof next === 'object' && 'email' in next
    && await isApproverAccountOrEmail({ email: next.email })
  const APPROVER_DENY = 'That address belongs to a plan approver; invite it on the server (cli.js approve), not here'

  const all = await readTable(pool, 'approved_emails')
  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : [])
    // The row each one lands on, found exactly as rest.js finds it
    // (restWrite.js), so what is checked is what gets written.
    const { upsert, ignore } = parsePrefer(req.headers.prefer)
    const cols = conflictColumns(query)
    for (const next of incoming) {
      if (!next || typeof next !== 'object') continue
      if (await approverAddr(next)) return deny(APPROVER_DENY)
      const at = upsert ? upsertTarget('approved_emails', all, next, cols) : -1
      const row = at >= 0 ? all[at] : null
      if (row && ignore) continue // left as it is
      if (!row && insertClash('approved_emails', all, next)) continue // rest.js answers 409
      const r = await may(row, { ...(row || {}), ...next })
      if (r) return r
    }
    return null
  }
  if (method === 'PATCH' || method === 'PUT') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    if (await approverAddr(patch)) return deny(APPROVER_DENY)
    for (const row of filterRows(await readTable(pool, 'approved_emails', query), query)) {
      const r = await may(row, { ...row, ...patch })
      if (r) return r
    }
    return null
  }
  if (method === 'DELETE') {
    for (const row of filterRows(await readTable(pool, 'approved_emails', query), query)) {
      const r = await may(row, null)
      if (r) return r
    }
  }
  return null
}
