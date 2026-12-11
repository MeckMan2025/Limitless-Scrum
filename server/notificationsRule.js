// Who may see and change notifications.
//
// A notification belongs to one person (user_id): what it says can quote a
// direct message, a suggestion or a task. Anyone signed in could read every
// row, mark anyone's read and delete them, and realtime pushed every new one
// to every socket, visiting teams' included. Now:
//   - reading, marking read and changing: your own only (others' rows are as
//     good as not there, as with a row policy);
//   - deleting: your own, or an account admin's, as User Management does
//     when it removes a member (a visiting team's controller: their team's
//     members only);
//   - writing one for someone else stays open: that is how the app tells
//     people things (making that server-side is for later).
// Realtime applies the same "your own" rule (readRules.js).

import { pool, readTable } from './db.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { authorizeAdmin, teamKey } from './functions.js'

export const NOTIFICATIONS = 'notifications'

const deny = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })
const mine = (row, sub) => String(row?.user_id ?? '') === String(sub)

// For realtime: may this socket hear about this row?
export const notificationVisible = (row, claims) => !!claims?.sub && mine(row, claims.sub)

// null to go ahead (with `query` narrowed where needed), or the response.
export async function guardNotifications(method, query, body, req, claims) {
  const sub = String(claims.sub)
  if (method === 'GET' || method === 'HEAD' || method === 'PATCH') {
    if (method === 'PATCH' && body && typeof body === 'object' && 'user_id' in body && String(body.user_id) !== sub) {
      return deny("A notification can't be moved to someone else")
    }
    query.append('user_id', `eq.${sub}`)
    return null
  }
  if (method === 'DELETE') {
    const who = await authorizeAdmin(claims)
    if (!who) { query.append('user_id', `eq.${sub}`); return null }
    if (who.team) {
      // A visiting team's controller: their own team's members, and themselves.
      const ids = (await readTable(pool, 'profiles')).filter((p) => teamKey(p.team_number) === who.team).map((p) => String(p.id))
      query.append('user_id', `in.(${[...new Set([...ids, sub])].map((i) => `"${i}"`).join(',')})`)
    }
    return null
  }
  if (method === 'POST') {
    // A new one for anyone is fine; landing on someone else's existing one
    // (an upsert) would rewrite it.
    const pref = parsePrefer(req.headers.prefer)
    if (!pref.upsert) return null
    const incoming = Array.isArray(body) ? body : [body]
    const all = await readTable(pool, NOTIFICATIONS)
    const cols = conflictColumns(query)
    for (const next of incoming) {
      if (!next || typeof next !== 'object') continue
      const at = upsertTarget(NOTIFICATIONS, all, next, cols)
      if (at >= 0 && !mine(all[at], sub)) return deny("That is someone else's notification")
    }
    return null
  }
  return null
}
