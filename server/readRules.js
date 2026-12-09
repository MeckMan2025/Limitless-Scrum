// Who may hear about a change over realtime, for the tables whose REST reads
// are narrower than "everyone signed in". realtime.js publish asks
// readAllowed() once per change per socket; it must match the REST rule, or a
// socket subscribed with postgres_changes reads what GET would not show it.
//
//   approved_emails  account admins only; a visiting team's controller only
//                    their own team's invitations (invites-rule.js).
//   everything else  everyone signed in, as REST. profiles stays open: the
//                    app needs it everywhere for names and presence.
//
// publish() is synchronous and runs for every socket, so admin status is not
// read from the database there. It is looked up when a socket signs in and
// kept for a short while, refreshed in the background, and refreshed at once
// when that person's own profile or team_accounts row changes.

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
  entry.pending = load()
    .then((f) => f.authorizeAdmin(claims))
    .then((who) => { entry.who = who; entry.known = true }, () => { /* keep the last answer */ })
    .finally(() => { entry.at = Date.now(); entry.pending = null })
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
    || (table === 'team_accounts' && String(row?.user_id) === String(sub))) refresh(claims)

  const rule = tableRules[table]
  if (!rule) return true
  const entry = cache.get(sub)
  if (!entry?.known) { refresh(claims); return false } // not known yet: say nothing
  if (Date.now() - entry.at > TTL_MS) refresh(claims) // use the last answer meanwhile
  return rule(entry.who, row, functions.teamKey)
}

// For tests.
export const readRuleTables = () => Object.keys(tableRules)
