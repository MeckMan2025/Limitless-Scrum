// The PostgREST query language, as much of it as the app uses: filters,
// or=(...), order, and select's column list. Pure functions over plain rows,
// shared by the browser database (localDb.js) and the team server
// (server/rest.js), so the two answer every query the same way.

// ---- filters ---------------------------------------------------------------
export function parseValue(v) {
  if (v === 'null') return null
  if (v === 'true') return true
  if (v === 'false') return false
  return v
}
export function looseEq(a, b) {
  if (a === b) return true
  if (a == null || b == null) return false
  return String(a) === String(b)
}
// PostgREST's double-quoted values ("Pat, Lead"): " and \ inside are
// escaped with a backslash. An unquoted value is returned as it is.
export function unquote(v) {
  if (typeof v !== 'string' || v.length < 2 || v[0] !== '"' || v[v.length - 1] !== '"') return v
  return v.slice(1, -1).replace(/\\(.)/g, '$1')
}
// Split a list on commas that are not inside double quotes or brackets:
// a,"b,c",d(e,f) -> [a, "b,c", d(e,f)].
export function splitList(s) {
  const out = []
  let cur = '', depth = 0, inQ = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQ) {
      cur += c
      if (c === '\\' && i + 1 < s.length) cur += s[++i]
      else if (c === '"') inQ = false
      continue
    }
    if (c === '"') inQ = true
    else if (c === '(' || c === '{') depth++
    else if (c === ')' || c === '}') depth--
    else if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out
}
// like/ilike: % and * are any run of characters, _ is one, and a backslash
// makes the next character mean itself (PostgreSQL's default LIKE escape).
function likeToRegex(pattern, flags) {
  let esc = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '\\' && i + 1 < pattern.length) esc += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    else if (c === '%' || c === '*') esc += '.*'
    else if (c === '_') esc += '.'
    else esc += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${esc}$`, flags)
}
const listItems = (raw, open, close) => splitList(raw.replace(open, '').replace(close, ''))
  .map((x) => unquote(x.trim()))
function test(row, col, op, rawIn) {
  const val = row[col]
  // A quoted single value ("Pat, Lead") means the text inside. Lists unquote
  // each item themselves; not.op.value is tested on its inner value.
  const raw = ['in', 'cs', 'ov', 'not'].includes(op) ? rawIn : unquote(rawIn)
  switch (op) {
    case 'eq': return looseEq(val, parseValue(raw))
    case 'neq': return !looseEq(val, parseValue(raw))
    case 'gt': return val != null && val > raw
    case 'gte': return val != null && val >= raw
    case 'lt': return val != null && val < raw
    case 'lte': return val != null && val <= raw
    case 'like': return typeof val === 'string' && likeToRegex(raw, '').test(val)
    case 'ilike': return typeof val === 'string' && likeToRegex(raw, 'i').test(val)
    case 'is': return raw === 'null' ? val == null : raw === 'true' ? val === true : raw === 'false' ? val === false : looseEq(val, raw)
    case 'in': {
      const list = listItems(raw, /^\(/, /\)$/).map(parseValue)
      return list.some((x) => looseEq(val, x))
    }
    case 'cs': { // contains, for arrays: cs.{a,b}
      const list = listItems(raw, /^\{/, /\}$/).filter(Boolean)
      return Array.isArray(val) && list.every((x) => val.some((v) => looseEq(v, x)))
    }
    case 'ov': { // overlaps
      const list = listItems(raw, /^\{/, /\}$/).filter(Boolean)
      return Array.isArray(val) && list.some((x) => val.some((v) => looseEq(v, x)))
    }
    case 'not': { // not.op.value
      const i = raw.indexOf('.')
      return !test(row, col, raw.slice(0, i), raw.slice(i + 1))
    }
    default: return true
  }
}
// or=(a.eq.1,b.is.null) — one level, enough for the app.
function testOr(row, expr) {
  const inner = expr.replace(/^\(|\)$/g, '')
  // Split only on commas outside quotes and brackets, and only on the first
  // two dots, so a quoted name may hold commas and dots of its own.
  const parts = splitList(inner).map((p) => p.trim()).filter(Boolean)
  return parts.some((p) => {
    const a = p.indexOf('.'), b = p.indexOf('.', a + 1)
    if (a < 0 || b < 0) return false
    return test(row, p.slice(0, a), p.slice(a + 1, b), p.slice(b + 1))
  })
}
export const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

export function filterRows(rows, params) {
  return rows.filter((row) => {
    for (const [k, v] of params.entries()) {
      if (RESERVED.has(k)) continue
      if (k === 'or') { if (!testOr(row, v)) return false; continue }
      if (k === 'and') continue
      const i = v.indexOf('.')
      if (i < 0) continue
      const op = v.slice(0, i), raw = v.slice(i + 1)
      if (!test(row, k, op, raw)) return false
    }
    return true
  })
}
export function orderRows(rows, order) {
  if (!order) return rows
  const keys = order.split(',').map((o) => {
    const [col, ...mods] = o.split('.')
    return { col, desc: mods.includes('desc'), nullsFirst: mods.includes('nullsfirst') }
  })
  return [...rows].sort((a, b) => {
    for (const { col, desc, nullsFirst } of keys) {
      const x = a[col], y = b[col]
      if (x == null && y == null) continue
      if (x == null) return nullsFirst ? -1 : 1
      if (y == null) return nullsFirst ? 1 : -1
      if (x < y) return desc ? 1 : -1
      if (x > y) return desc ? -1 : 1
    }
    return 0
  })
}
// select=a,b,other(c) → keep the plain columns; embedded resources come back
// as empty arrays so callers that map over them don't throw.
export function project(row, select) {
  if (!select || select.trim() === '*') return row
  const out = {}
  const cols = select.match(/[^,(]+(\([^)]*\))?/g) || []
  let star = false
  for (const c of cols) {
    const s = c.trim()
    if (s === '*') { star = true; continue }
    const m = /^([\w]+)(?::([\w]+))?(\(|$)/.exec(s)
    if (!m) continue
    const [, name, alias, embed] = m
    if (embed === '(') out[alias || name] = []
    else out[alias || name] = row[name]
  }
  return star ? { ...row, ...out } : out
}
