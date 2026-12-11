// Limits on what one REST write may reach.
//
// 1. A PATCH or DELETE must say which rows: one with no row filter at all
//    (only select, order, limit, ...) would reach every row the caller may,
//    so it is refused with 400, on every table. (Polls and announcements had
//    this already; it is now the rule everywhere.)
// 2. One DELETE removes at most MAX_DELETE rows. A bigger one is refused
//    whole (400), nothing removed: deleting a team's suggestions, tasks or
//    anything else in bulk is not something the app does, and a slip or a
//    stolen sign-in shouldn't do it in one call. The server's own clean-ups
//    (the Trash purge, admin-delete-user) don't come through REST and aren't
//    limited.
//
//    The few bulk deletes the app does make are allowed by their shape
//    (BULK_DELETES), each only with exactly that filter:
//    - the team chat's 24-hour expiry: messages created before a time at
//      least 23 hours ago (QuickChat.jsx);
//    - a deleted alliance hub's messages: messages of one alliance-<id>
//      channel (AllianceHubs.jsx);
//    - one person's notifications or push subscriptions: clearing an inbox
//      (NotificationBell, HomeNotifications) or a deleted account's
//      (UserManagement). Who may is still notificationsRule.js's to say.

import { RESERVED } from '../src/lib/restQuery.js'

export const MAX_DELETE = 50
const CHAT_EXPIRY_MS = 23 * 60 * 60 * 1000

// The row filters of a query: its keys other than select, order, limit, ...
export const rowFilters = (query) => [...new Set(query.keys())].filter((k) => !RESERVED.has(k))

export function unfilteredRefusal(method, query) {
  if ((method === 'PATCH' || method === 'DELETE') && !rowFilters(query).length) {
    return 'Say which rows: a filter such as id=eq.<id> is needed'
  }
  return null
}

const only = (query, ...keys) => {
  const f = rowFilters(query)
  return f.length === keys.length && keys.every((k) => f.includes(k) && query.getAll(k).length === 1)
}

const BULK_DELETES = {
  messages: (q, now) => {
    if (only(q, 'channel') && /^eq\.alliance-[^,()]+$/.test(q.get('channel'))) return true
    // QuickChat's: its team (team_number) and created_at=lt.<a day ago>.
    const lt = /^lt\.(.+)$/.exec(q.get('created_at') || '')
    const t = lt ? Date.parse(lt[1]) : NaN
    const f = rowFilters(q)
    return !Number.isNaN(t) && t <= now - CHAT_EXPIRY_MS && q.getAll('created_at').length === 1 &&
      f.every((k) => k === 'created_at' || (k === 'team_number' && q.getAll(k).length === 1))
  },
  // notificationsRule.js adds its own user_id filter (the caller's, or removed
  // accounts' for an admin): the app's is the first.
  notifications: (q) => rowFilters(q).every((k) => k === 'user_id' || (k === 'read' && q.getAll(k).length === 1)) &&
    /^eq\./.test(q.get('user_id') || ''),
  push_subscriptions: (q) => (only(q, 'user_id') || only(q, 'user_id', 'endpoint')) && /^eq\./.test(q.get('user_id')),
}

// count: how many rows this DELETE would remove.
export function deleteCapRefusal(table, query, count, now = Date.now()) {
  if (count <= MAX_DELETE) return null
  if (BULK_DELETES[table]?.(query, now)) return null
  return `That would delete ${count} rows at once; at most ${MAX_DELETE} can go in one request`
}
