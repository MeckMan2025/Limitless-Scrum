// Who wrote what: every write through the API, kept 90 days.
//
// Every POST, PATCH, PUT and DELETE to /rest/v1, every account tool and plan
// action at /functions/v1, the suggestion agent's writes at /agent/v1 and
// uploads at /storage/v1 add one row to audit_log (db.js), refused ones
// included: when, who (their id, name and team, read on the server), the
// method, the table or tool, the answer's status, the ids of the rows it
// changed (the first MAX_IDS, and how many in all) and, for a delete, what
// the deleted rows held (up to MAX_DELETED bytes). One short line goes to
// the server's log as well. A direct message is private (dm.js): of a
// deleted or hidden one only its id is kept, never what it said.
//
// The rows a request changed come from realtime.js's publish(), which every
// write path already calls with each change (the old row for a delete): a
// request runs inside its own audit context (AsyncLocalStorage), so publish()
// hands its changes to that request's entry, whichever handler made them.
//
// audit_log is a table of its own, outside rows: REST can't read or write it
// whatever it is asked. `node server/cli.js audit` reads it.

import { AsyncLocalStorage } from 'node:async_hooks'
import { pool, readTable } from './db.js'
import { DM_TABLE } from './dm.js'

export const KEEP_DAYS = 90
export const MAX_IDS = 200
export const MAX_DELETED = 256 * 1024
const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])
// Function calls that change nothing: not worth a row each page load.
const READ_ONLY_ACTIONS = new Set(['me'])

const store = new AsyncLocalStorage()

// Called by realtime.js publish() for every change: kept for this request's entry.
export function noteChanges(changes) {
  const ctx = store.getStore()
  if (ctx && Array.isArray(changes)) ctx.changes.push(...changes)
}

// Is this API request one to record? kind: 'rest', 'functions', 'agent', 'storage'.
export function audited(kind, method, name, body) {
  // "Typing…" comes every few seconds while someone writes, and stores nothing.
  if (kind === 'functions' && name === 'typing') return false
  if (kind === 'functions') return !(name === 'suggestion-plan' && READ_ONLY_ACTIONS.has(String(body?.action ?? '')))
  return WRITES.has(method)
}

// Run one API request inside its own audit context; afterwards, record it.
// fn returns the response ({ status, ... }).
export async function withAudit(info, fn) {
  const ctx = { changes: [] }
  let result
  try {
    result = await store.run(ctx, fn)
    return result
  } finally {
    // Never let the record keep the answer from going out, nor fail it.
    record({ ...info, status: result?.status ?? 500 }, ctx.changes).catch((e) => console.error('audit: could not record:', e.message))
  }
}

// The entry for one request (pure: tested on its own).
export function entryFor({ method, target, status, claims, who }, changes) {
  const ids = []
  const seen = new Set()
  let deleted = []
  let deletedBytes = 0
  let deletedCut = 0
  for (const c of changes) {
    const row = c.type === 'DELETE' ? c.old_record : c.record
    const id = row?.id ?? row?.user_id
    const key = `${c.table}:${id}`
    if (id !== undefined && id !== null && !seen.has(key)) { seen.add(key); ids.push(c.table === target ? String(id) : key) }
    if (c.type === 'DELETE' && c.old_record) {
      const kept = c.table === DM_TABLE ? { id: c.old_record.id } : c.old_record
      const text = JSON.stringify(kept)
      if (deletedBytes + text.length <= MAX_DELETED) { deleted.push(kept); deletedBytes += text.length } else deletedCut++
    }
  }
  return {
    // The suggestion agent signs in with its key: 'agent' once the key was taken.
    caller: claims?.sub ? String(claims.sub) : (claims?.agent && status !== 401 ? 'agent' : null),
    name: who?.name ?? null,
    team: who?.team ?? null,
    method,
    target,
    status,
    row_ids: ids.slice(0, MAX_IDS),
    row_count: ids.length,
    deleted: deleted.length || deletedCut ? deleted : null,
    detail: deletedCut ? { deleted_not_kept: deletedCut } : null,
  }
}

// One line for the server's log.
export function logLine(e) {
  const who = e.caller ? `${e.caller}${e.name ? ` (${e.name}${e.team ? `, ${e.team}` : ''})` : ''}` : 'signed out'
  const ids = e.row_ids.slice(0, 5).join(',') + (e.row_count > 5 ? `,+${e.row_count - 5}` : '')
  return `audit ${e.method} ${e.target} ${e.status} by ${who} rows=${e.row_count}${ids ? ` [${ids}]` : ''}${e.deleted ? ` deleted=${e.deleted.length}` : ''}`
}

async function whoIs(claims) {
  if (!claims?.sub) return null
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` }))).find((r) => String(r.id) === String(claims.sub))
  const team = String(p?.team_number ?? '').trim()
  return { name: p?.display_name ?? claims.email ?? null, team: team || null }
}

async function record(info, changes) {
  const e = entryFor({ ...info, who: await whoIs(info.claims) }, changes)
  console.log(logLine(e))
  await pool.query(
    `insert into audit_log (caller, name, team, method, target, status, row_ids, row_count, deleted, detail)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [e.caller, e.name, e.team, e.method, e.target, e.status, JSON.stringify(e.row_ids), e.row_count,
      e.deleted ? JSON.stringify(e.deleted) : null, e.detail ? JSON.stringify(e.detail) : null],
  )
}

// Entries older than KEEP_DAYS go (index.js runs it daily).
export async function purgeAudit(days = KEEP_DAYS) {
  const r = await pool.query(`delete from audit_log where ts < now() - make_interval(days => $1)`, [days])
  return r.rowCount
}

// '2d', '12h', '30m' or a date: the time from which to read.
export function sinceTime(since, now = Date.now()) {
  const m = /^(\d+)([dhm])$/.exec(String(since || '').trim())
  if (m) return new Date(now - Number(m[1]) * { d: 86400000, h: 3600000, m: 60000 }[m[2]])
  const t = Date.parse(since)
  if (Number.isNaN(t)) throw new Error(`--since: give 2d, 12h, 30m or a date, not "${since}"`)
  return new Date(t)
}

// For cli.js audit: newest first.
export async function readAudit({ table, since = '2d', caller, method, limit = 200 } = {}) {
  const where = ['ts >= $1']
  const args = [sinceTime(since)]
  if (table) { args.push(table); where.push(`target = $${args.length}`) }
  if (method) { args.push(String(method).toUpperCase()); where.push(`method = $${args.length}`) }
  if (caller) { args.push(caller); where.push(`(caller = $${args.length} or name ilike $${args.length})`) }
  args.push(Math.min(Number(limit) || 200, 5000))
  const { rows } = await pool.query(`select * from audit_log where ${where.join(' and ')} order by ts desc, id desc limit $${args.length}`, args)
  return rows
}
