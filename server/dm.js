// Direct messages: who may see and change which, in one place.
//
// Every other table is open to anyone signed in (rest.js). direct_messages is
// not: a message is its sender's and its recipient's, and nobody else's. The
// rules, which rest.js (reads and writes) and realtime.js (live updates) both
// ask here:
//
//   read     only rows where you are the sender or the recipient. Anyone
//            else's rows are simply not there for you, as with a database
//            row-level policy: no error, just your own.
//   insert   sender_id is you, from the sign-in token, whatever the request
//            says; created_at is now; read_at is empty. The body is 1 to 2000
//            characters after trimming, and the recipient is another account
//            that exists, on your team.
//   update   only read_at, and only by the recipient. The server sets it to
//            now; it cannot be cleared or back-dated.
//   delete   only by the sender.
//   live     a change goes only to the sockets of its sender and recipient.
//
// A refused write is answered the way PostgREST would: 400 23514 for input
// that breaks a rule of the table, 403 42501 for a write you are not allowed.
//
// Rows: { id, sender_id, recipient_id, body, created_at, read_at }. The ids are
// auth user ids, the same as profiles.id.

import { readTable } from './db.js'
import { parsePrefer } from './restWrite.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

export const DM_TABLE = 'direct_messages'
export const MAX_BODY = 2000
const FIELDS = ['id', 'sender_id', 'recipient_id', 'body', 'created_at', 'read_at']

export const isPrivate = (table) => table === DM_TABLE

const refuse = (status, code, message) => {
  const e = new Error(message)
  e.pgrst = { status, body: { code, message, details: null, hint: null }, headers: {} }
  return e
}
const invalid = (message) => refuse(400, '23514', message)
const forbidden = (message) => refuse(403, '42501', message)

const me = (claims) => String(claims?.sub ?? '')
const teamKey = (t) => {
  const s = String(t ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? null : s
}

// May this signed-in person see this message (live or by reading)?
export function canSee(claims, row) {
  const id = me(claims)
  return !!id && !!row && (String(row.sender_id) === id || String(row.recipient_id) === id)
}

// Every message the caller is part of. Narrowed in PostgreSQL, so nobody
// else's messages are ever read off disk for this caller.
export async function visibleRows(db, claims) {
  const id = me(claims)
  if (!id) return []
  const { rows } = await db.query(
    `select data from rows where tbl = $1 and (data->>'sender_id' = $2 or data->>'recipient_id' = $2)`,
    [DM_TABLE, id],
  )
  return rows.map((r) => r.data)
}

// Refuse what a write can never do on this table, before any row is touched.
// Prefer is read the way rest.js reads it (restWrite.js).
export function checkWrite(method, prefer) {
  if (method === 'POST' && parsePrefer(prefer).upsert) {
    throw forbidden('Direct messages cannot be upserted')
  }
}

// The row to store for one message the caller sends. Throws a refusal.
// db: a connection (inside the write's transaction).
// Whether this profile can be messaged: not a guest (authority_tier 'guest' or
// the Guest tag) and not a team account (the Team tag). No profile yet counts
// as a teammate, as on the team check above. The picker in
// src/contexts/MessagesContext.jsx keeps the same rule.
export function canReceive(profile) {
  if (!profile) return true
  const tags = Array.isArray(profile.function_tags) ? profile.function_tags : []
  return profile.authority_tier !== 'guest' && !tags.includes('Guest') && !tags.includes('Team')
}

export async function newMessage(db, input, claims, now) {
  const sender = me(claims)
  const recipient = String(input?.recipient_id ?? '').trim()
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  if (!body) throw invalid('A message needs some text')
  if (body.length > MAX_BODY) throw invalid(`A message can be at most ${MAX_BODY} characters`)
  if (!recipient) throw invalid('A message needs a recipient')
  if (recipient === sender) throw invalid('You cannot send a message to yourself')

  const { rowCount } = await db.query('select 1 from auth_users where id = $1', [recipient])
  if (!rowCount) throw invalid('That recipient does not exist')
  // On the same team: a visiting team's login and our members do not message
  // each other. An account with no profile yet counts as the home team.
  const profiles = await readTable(db, 'profiles')
  const teamOf = (id) => teamKey(profiles.find((p) => String(p.id) === id)?.team_number)
  if (teamOf(recipient) !== teamOf(sender)) throw invalid('That recipient does not exist')
  // Guests and team (shared) logins have no Messages tab, so nothing sent to
  // them would ever be read.
  if (!canReceive(profiles.find((p) => String(p.id) === recipient))) throw invalid('That person cannot receive messages')

  const id = input?.id != null && String(input.id).trim() ? String(input.id).trim() : null
  return { id, sender_id: sender, recipient_id: recipient, body, created_at: now, read_at: null }
}

// The row after the caller's PATCH, or a refusal. Only the recipient, only
// read_at; the server's clock decides when.
export function updatedMessage(row, patch, claims, now) {
  const keys = Object.keys(patch || {}).filter((k) => k !== 'updated_at')
  if (!keys.length) return row
  if (keys.some((k) => k !== 'read_at')) throw forbidden('Only read_at can be changed on a direct message')
  if (String(row.recipient_id) !== me(claims)) throw forbidden('Only the recipient can mark a message read')
  if (row.read_at) return row
  return pick({ ...row, read_at: now })
}

// Whether the caller may delete this (visible) row; throws if not.
export function checkDelete(row, claims) {
  if (String(row.sender_id) !== me(claims)) throw forbidden('Only the sender can delete a message')
}

// Only the table's own columns are ever stored or sent back.
export const pick = (row) => Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? null]))
