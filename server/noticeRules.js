// Who may file, change and withdraw an absence or standing notice.
//
//   absence_notices   { id, username, meeting_date, team_number, reason, user_id, ... }
//   standing_notices  { id, username, weekday, team_number, reason, user_id, ... }
//
// A notice is one person's: they file it from their own sign-in
// (AbsenceNotice.jsx). username is free text, so it can't say whose a notice
// is; user_id, stamped here, does.
//
// - A new notice is the caller's: user_id is their id, and username must be
//   their name. An attendance recorder (the 'attendance' permission, as in
//   attendanceRules.js) may file one for anyone on their team; it is stamped
//   with that person's id when the name is theirs.
// - Only notices the caller reaches (teamScope.js mayReach) are judged: one
//   of another team's is skipped, never refused, so the answer can't say it exists.
// - Changing or deleting one, by PATCH, DELETE or an upsert that lands on it:
//   its owner, or a recorder of that team. Anyone else is refused, and so is a
//   change that would move a notice to another person.
// - Older notices with no user_id belong to the profile on their team whose
//   name they carry, and otherwise only to the recorders.
// - user_id is never taken from a request.

import { pool, readTable } from './db.js'
import { filterRows } from '../src/lib/restQuery.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { teamKey } from './functions.js'
import { callerScope, mayReach } from './teamScope.js'
import { hasPermission } from '../src/lib/permissionRules.js'

export const NOTICE_TABLES = ['absence_notices', 'standing_notices']

const refuse = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })
const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

async function caller(claims) {
  const scope = await callerScope(claims)
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub)) || null
  return {
    scope,
    id: String(claims.sub),
    name: p?.display_name || '',
    team: scope?.team ?? null,
    recorder: hasPermission(scope?.tags, 'attendance', scope?.permissions),
  }
}

const sameTeam = (row, me) => teamKey(row?.team_number) === me.team

function owns(row, me) {
  if (row.user_id != null && String(row.user_id) !== '') return String(row.user_id) === me.id
  return !!me.name && sameName(row.username, me.name) && sameTeam(row, me)
}

const mayChange = (row, me) => owns(row, me) || (me.recorder && sameTeam(row, me))

// null to go ahead (having tidied `body`), or the refusal.
export async function guardNotices(method, table, query, body, req, claims) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return null
  const me = await caller(claims)
  const rows = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : []
  for (const r of rows) delete r.user_id
  // Only the notices this caller reaches (teamScope.js): another team's are as
  // good as not there, so a refusal never tells a visitor whose notice exists.
  const mode = method === 'DELETE' ? 'delete' : 'write'
  const all = (await readTable(pool, table)).filter((r) => mayReach(table, r, me.scope, mode))

  if (method === 'POST') {
    const pref = parsePrefer(req.headers.prefer)
    const cols = conflictColumns(query)
    let profiles = null
    for (const r of rows) {
      const i = pref.upsert ? upsertTarget(table, all, r, cols) : -1
      if (i >= 0) {
        const target = all[i]
        if (!mayChange(target, me)) return refuse("Only its owner or a lead taking attendance can change someone's notice")
        if (r.username !== undefined && !sameName(r.username, target.username) && !me.recorder) {
          return refuse("A notice can't be moved to someone else")
        }
        // Whose it is doesn't change with an edit.
        if (target.user_id != null) r.user_id = target.user_id
        continue
      }
      // A new notice.
      if (r.username === undefined || sameName(r.username, me.name)) {
        r.username = r.username ?? me.name
        r.user_id = me.id
      } else {
        if (!me.recorder) return refuse('You can only file your own notice')
        profiles ??= await readTable(pool, 'profiles')
        const p = profiles.find((x) => sameName(x.display_name, r.username) && teamKey(x.team_number) === me.team)
        if (p) r.user_id = String(p.id)
      }
    }
    return null
  }

  // PATCH, PUT, DELETE: every notice the filter reaches.
  const matched = filterRows(all, query)
  for (const row of matched) {
    if (!mayChange(row, me)) return refuse("Only its owner or a lead taking attendance can change someone's notice")
  }
  if (method !== 'DELETE') {
    const input = rows[0] || {}
    if (input.username !== undefined && !me.recorder && matched.some((row) => !sameName(input.username, row.username))) {
      return refuse("A notice can't be moved to someone else")
    }
  }
  return null
}
