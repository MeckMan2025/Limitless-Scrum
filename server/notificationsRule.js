// Who may see and change notifications.
//
// A notification belongs to one person (user_id): what it says can quote a
// direct message, a suggestion or a task. Anyone signed in could read every
// row, mark anyone's read and delete them, and realtime pushed every new one
// to every socket, visiting teams' included. Now:
//   - reading, marking read and changing: your own only (others' rows are as
//     good as not there, as with a row policy);
//   - deleting: your own; an account admin also clears the notifications of
//     accounts that no longer exist (User Management's purge after removing one);
//   - writing one for someone else stays open: that is how the app tells
//     people things (making that server-side is for later).
// Realtime applies the same "your own" rule (readRules.js).

import { pool, readTable } from './db.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { authorizeAdmin } from './functions.js'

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
    // An account admin also clears what a removed account left behind (User
    // Management purges after admin-delete-user): notifications whose owner no
    // longer exists. Nobody else's, a Co-Founder's included.
    const owners = [...new Set((await readTable(pool, NOTIFICATIONS)).map((n) => String(n.user_id ?? '')).filter(Boolean))]
    const { rows: alive } = await pool.query('select id from auth_users where id = any($1::text[])', [owners])
    const live = new Set(alive.map((r) => String(r.id)))
    const gone = owners.filter((id) => !live.has(id))
    query.append('user_id', `in.(${[sub, ...gone].map((i) => `"${i}"`).join(',')})`)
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
