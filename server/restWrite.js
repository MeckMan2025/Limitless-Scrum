// How a REST write is read: the Prefer header, the row an upsert lands on,
// and when an insert clashes. rest.js does the write with these, and every
// rule that checks a write (profiles-rule.js, invites-rule.js, dm.js, ...)
// asks the same functions which row it is about. When the two read a request
// differently, a rule checks one row and rest.js writes another: that is how
// `Prefer: ...,x-ignore-duplicates` and `on_conflict=<another column>` got
// past the rules.

import { looseEq } from '../src/lib/restQuery.js'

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

export const conflictColumns = (query) => (query.get('on_conflict') || 'id').split(',').map((c) => c.trim()).filter(Boolean)

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
const sameValue = (table, col, a, b) => ((UNIQUE[table] || []).includes(col) ? sameText(a, b) : looseEq(a, b))

// The index in `rows` of the row an upsert of `row` lands on, or -1.
export function upsertTarget(table, rows, row, cols) {
  return rows.findIndex((x) => cols.every((c) => row?.[c] !== undefined && sameValue(table, c, x[c], row[c])))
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
