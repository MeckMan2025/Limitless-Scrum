// How a REST write is read: the Prefer header, the row an upsert lands on,
// and when an insert clashes. rest.js does the write with these, and every
// rule that checks a write (profiles-rule.js, invites-rule.js, dm.js, ...)
// asks the same functions which row it is about. When the two read a request
// differently, a rule checks one row and rest.js writes another: that is how
// `Prefer: ...,x-ignore-duplicates` and `on_conflict=<another column>` got
// past the rules.

import { looseEq } from '../src/lib/restQuery.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

// Columns that were UNIQUE in the Supabase schema, where the app relies on it.
// Compared without regard to case or surrounding spaces, and an email is
// stored lowercased.
export const UNIQUE = { approved_emails: ['email'] }

// Prefer, as PostgREST reads it: comma-separated name=value tokens, each
// matched whole. 'x-ignore-duplicates' is not 'resolution=ignore-duplicates'.
export function parsePrefer(header) {
  const tokens = String(header || '').split(',').map((t) => t.trim()).filter(Boolean)
  const values = (name) => tokens
    .filter((t) => t.toLowerCase().startsWith(`${name}=`))
    .map((t) => t.slice(name.length + 1).trim().toLowerCase())
  const res = [...new Set(values('resolution'))]
  const resolution = res.length === 0 ? null
    : res.length === 1 && (res[0] === 'merge-duplicates' || res[0] === 'ignore-duplicates') ? res[0]
      : 'invalid'
  return {
    resolution,
    invalid: resolution === 'invalid',
    upsert: resolution === 'merge-duplicates' || resolution === 'ignore-duplicates',
    ignore: resolution === 'ignore-duplicates',
    wantRows: values('return').includes('representation'),
    wantCount: values('count').some((v) => ['exact', 'planned', 'estimated'].includes(v)),
  }
}

// The on_conflict keys the app uses (grep src/ for on_conflict), besides id.
// Any other is refused (rest.js): a guard that judges a write by the incoming
// row's id is otherwise blind to an upsert that lands on a row by another
// column (on_conflict=created_at reached the team's shared documents).
export const CONFLICT_KEYS = {
  absence_notices: ['username,meeting_date,team_number'],
  standing_notices: ['username,weekday,team_number'],
  considered_teams: ['owner_team,team_number'],
  push_subscriptions: ['user_id,endpoint'],
  apns_tokens: ['user_id,token'],
}
// Is this request's on_conflict (if any) one the table allows?
export function conflictAllowed(table, query) {
  if (!query.has('on_conflict')) return true
  const key = conflictColumns(query).join(',')
  return key === 'id' || (CONFLICT_KEYS[table] || []).includes(key)
}

export const conflictColumns = (query) => (query.get('on_conflict') || 'id').split(',').map((c) => c.trim()).filter(Boolean)

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
const sameValue = (table, col, a, b) => ((UNIQUE[table] || []).includes(col) ? sameText(a, b) : looseEq(a, b))

// The column naming the team that owns a row, where upserts match on it. The
// app leaves it out for the home team (src/lib/teamScope.js stampTeam), so a
// home row has none: here a missing, blank or 9082 team all mean home, the
// way the database's NULL-safe unique index did. Without this every home save
// of a notice added another copy instead of changing the one there.
// (considered_teams.team_number is the team being considered, not the owner.)
const OWNER_TEAM = { absence_notices: 'team_number', standing_notices: 'team_number', considered_teams: 'owner_team' }
const homeKey = (t) => {
  const s = String(t ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? '' : s
}

// The index in `rows` of the row an upsert of `row` lands on, or -1.
export function upsertTarget(table, rows, row, cols) {
  const owner = OWNER_TEAM[table]
  return rows.findIndex((x) => cols.every((c) => (c === owner
    ? homeKey(x[c]) === homeKey(row?.[c])
    : row?.[c] !== undefined && sameValue(table, c, x[c], row[c]))))
}

// Does inserting `row` clash with a stored row (same id, or a UNIQUE column)?
export function insertClash(table, rows, row) {
  if (row?.id != null && rows.some((x) => String(x.id) === String(row.id))) return true
  return (UNIQUE[table] || []).some((c) => row?.[c] != null && rows.some((x) => sameText(x[c], row[c])))
}

// Tidy a body before anything reads it: emails in approved_emails are stored
// lowercased and trimmed, so one address can't be invited twice.
export function normalizeBody(table, body) {
  if (table !== 'approved_emails' || !body || typeof body !== 'object') return body
  for (const r of Array.isArray(body) ? body : [body]) {
    if (r && typeof r.email === 'string') r.email = r.email.trim().toLowerCase()
  }
  return body
}
