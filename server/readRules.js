// Who may hear about a change over realtime, for the tables whose REST reads
// are narrower than "everyone signed in". realtime.js publish asks
// readAllowed() once per change per socket; it must match the REST rule, or a
// socket subscribed with postgres_changes reads what GET would not show it.
//
//   approved_emails  account admins only; a visiting team's controller only
//                    their own team's invitations (invites-rule.js).
//   tasks, suggestions, requests, attendance_sessions, attendance_records:
//                    your own team's rows (teamScope.js);
//                    suggestions: every team's, for a home Co-Founder.
//   everything else  everyone signed in, as REST. profiles stays open: the
//                    app needs it everywhere for names and presence.
//
// publish() is synchronous and runs for every socket, so admin status is not
// read from the database there. It is looked up when a socket signs in and
// kept for a short while, refreshed in the background. When that person's own
// profile or team_accounts row changes, the old answer is dropped at once:
// until the new one is in, they are sent nothing from these tables (an event
// published in the same instant as a demotion can't slip through).

import { teamScoped, mayReach, callerScope, shapeRow } from './teamScope.js'

const TTL_MS = 30_000
const cache = new Map() // sub -> { who, at, pending }
const tableRules = {
  approved_emails: (who, row, teamKey) => !!who && (!who.team || teamKey(row?.team_number) === who.team),
}

let functions = null // loaded on first use, so realtime.js keeps no import cycle
const load = async () => (functions ??= await import('./functions.js'))

function refresh(claims) {
  const sub = claims?.sub
  if (!sub) return
  const entry = cache.get(sub) || { who: null, at: 0, known: false }
  if (entry.pending) return entry.pending
  const gen = entry.gen = (entry.gen || 0) + 1
  entry.pending = load()
    .then((f) => Promise.all([f.authorizeAdmin(claims), callerScope(claims)]))
    .then(([who, scope]) => { if (gen === entry.gen) { entry.who = who; entry.scope = scope; entry.known = true } }, () => { /* keep the last answer */ })
    .finally(() => { if (gen === entry.gen) { entry.at = Date.now(); entry.pending = null } })
  cache.set(sub, entry)
  return entry.pending
}

// Called when a socket shows a sign-in token.
export const primeReadAccess = (claims) => refresh(claims)

export function readAllowed(table, row, claims) {
  const sub = claims?.sub
  if (!sub) return false
  // This person's standing may just have changed: look again.
  if ((table === 'profiles' && String(row?.id) === String(sub))
    || (table === 'team_accounts' && String(row?.user_id) === String(sub))) {
    const entry = cache.get(sub)
    // Forget the old answer now, and any lookup already under way (it may
    // have read the old profile); ask again.
    if (entry) { entry.known = false; entry.who = null; entry.gen = (entry.gen || 0) + 1; entry.pending = null }
    refresh(claims)
  }

  // Notifications: their owner's alone (notificationsRule.js). Needs no
  // admin lookup, so it is answered here at once.
  if (table === 'notifications') return String(row?.user_id ?? '') === String(sub)

  const rule = tableRules[table]
  const scoped = teamScoped(table)
  if (!rule && !scoped) return true
  const entry = cache.get(sub)
  if (!entry?.known) { refresh(claims); return false } // not known yet: say nothing
  if (Date.now() - entry.at > TTL_MS) refresh(claims) // use the last answer meanwhile
  // Team-owned tables (teamScope.js): your own team's rows only.
  if (scoped) return mayReach(table, row, entry.scope)
  return rule(entry.who, row, functions.teamKey)
}

// What this socket may see of a row it may read: profiles of another team are
// cut to their public columns (teamScope.js shapeRow). Not known yet: public.
export function shapeFor(table, row, claims) {
  if (table !== 'profiles' || !row) return row
  const entry = cache.get(claims?.sub)
  return shapeRow(table, row, entry?.known ? entry.scope : undefined)
}

// For tests.
export const readRuleTables = () => Object.keys(tableRules)
