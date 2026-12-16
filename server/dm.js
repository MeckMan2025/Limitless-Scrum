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
//   hide     either of the two may hide a message from themselves, with a
//            PATCH of exactly { hidden: true }: that is "delete this
//            conversation" in the app. It is gone for them (reads, writes and
//            live updates alike) and untouched for the other person, who is
//            never told. Once both have hidden it, the row is deleted.
//   delete   only by the sender, and for both people.
//   live     a change goes only to the sockets of its sender and recipient.
//
// Group conversations: a message to several people is ONE row in a group,
// { conversation_id, members } (members: every account in it, the sender
// included, sorted), with recipient_id empty. Both are fixed when the first
// message creates the group, and every later message copies them.
//
//   read     every member, until they leave.
//   insert   the first message names members (2 to MAX_SEND - 1 others, each
//            once, on your team, able to receive); a later one names the
//            conversation_id, and only a member who hasn't left may post.
//   update   read_at from a member means "I've read it": the server stamps
//            read_by[that member] = now. Nothing else changes, by anyone.
//   hide     { hidden: true } on any message of a group is "leave": the whole
//            conversation is hidden from you, and every message posted after
//            arrives hidden from you too, so you stop getting it at once.
//            The others carry on, untold. Once every member has left, the
//            messages are deleted.
//   live     a group's changes go only to its members who haven't left.
//
// "Typing…" (functions.js 'typing'): only the people in an existing
// conversation are told, and only by someone who is in it (typingAudience).
// Nothing about it is stored.
//
// A refused write is answered the way PostgREST would: 400 23514 for input
// that breaks a rule of the table, 403 42501 for a write you are not allowed.
//
// Rows: { id, sender_id, recipient_id, body, created_at, read_at }. The ids are
// auth user ids, the same as profiles.id. A stored row may also carry
// hidden_for: the ids of those who hid it. That never leaves the server: rows
// handed to rest.js and realtime.js hold it under a symbol (HIDDEN), which no
// filter can name and JSON does not print, and toStore() puts it back in.

import { randomUUID } from 'node:crypto'
import { pool, readTable } from './db.js'
import { parsePrefer } from './restWrite.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

export const DM_TABLE = 'direct_messages'
export const MAX_BODY = 2000
// One send (a POST) reaches at most this many people, each once; a message to
// several people is one row each. And nobody sends more than RATE_LIMIT
// messages in RATE_WINDOW_MS: enough for any real conversation, not for spam.
export const MAX_SEND = 50
export const RATE_LIMIT = 120
export const RATE_WINDOW_MS = 60_000
const FIELDS = ['id', 'sender_id', 'recipient_id', 'body', 'created_at', 'read_at', 'conversation_id', 'members', 'read_by']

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

const HIDDEN = Symbol('hidden_for')
const hiddenFor = (row) => (Array.isArray(row?.[HIDDEN]) ? row[HIDDEN] : [])
// A stored row as the rest of the server holds it: the table's columns, with
// who hid it out of sight.
const fromStore = (data) => {
  const row = pick(data)
  const hidden = Array.isArray(data.hidden_for) ? data.hidden_for.map(String) : []
  if (hidden.length) row[HIDDEN] = hidden
  return row
}
// The row to write to the database.
export const toStore = (row) => {
  const hidden = hiddenFor(row)
  return hidden.length ? { ...pick(row), hidden_for: hidden } : pick(row)
}
// True once everyone the message belongs to has hidden it: delete it instead.
export const hiddenForAll = (row) => {
  const hidden = hiddenFor(row)
  if (isGroup(row)) return row.members.every((m) => hidden.includes(String(m)))
  return hidden.includes(String(row.sender_id)) && hidden.includes(String(row.recipient_id))
}

// A message in a group conversation (not one person to another).
export const isGroup = (row) => !!row?.conversation_id && Array.isArray(row?.members)

// May this signed-in person see this message (live or by reading)?
export function canSee(claims, row) {
  const id = me(claims)
  if (!id || !row || hiddenFor(row).includes(id)) return false
  if (isGroup(row)) return row.members.map(String).includes(id)
  return String(row.sender_id) === id || String(row.recipient_id) === id
}

// Every message the caller is part of. Narrowed in PostgreSQL, so nobody
// else's messages are ever read off disk for this caller.
export async function visibleRows(db, claims) {
  const id = me(claims)
  if (!id) return []
  const { rows } = await db.query(
    `select data from rows where tbl = $1 and (data->>'sender_id' = $2 or data->>'recipient_id' = $2 or data->'members' ? $2)`,
    [DM_TABLE, id],
  )
  return rows.map((r) => fromStore(r.data)).filter((r) => !hiddenFor(r).includes(id))
}

// Who to tell that the caller is typing to `to`: a person's id, or 'g:' plus
// the conversation id for a group, as the app names conversations. Nobody
// unless the caller is in that conversation now, so a signal can't reach (or
// come from) anyone outside it.
// How often one person's typing is passed on (1.9.0): the app sends at most
// one every few seconds; more than this is dropped before any database work.
export const TYPING_GAP_MS = 250
export const TYPING_PER_MINUTE = 60
const typedAt = new Map() // sender id -> { last: Map(to -> ms), times: [ms] }
export function typingAllowed(claims, to, now = Date.now()) {
  const id = me(claims)
  const t = typedAt.get(id) || { last: new Map(), times: [] }
  t.times = t.times.filter((x) => now - x < 60_000)
  const key = String(to)
  if (now - (t.last.get(key) || 0) < TYPING_GAP_MS || t.times.length >= TYPING_PER_MINUTE) { typedAt.set(id, t); return false }
  t.last.set(key, now)
  if (t.last.size > 200) t.last = new Map([...t.last].slice(-100))
  t.times.push(now)
  typedAt.set(id, t)
  return true
}

export async function typingAudience(db, claims, to) {
  const id = me(claims)
  if (!id || typeof to !== 'string' || !to || to === id) return []
  // Only someone who could send a message there may say they're typing one:
  // not a guest or a team login, and one to one only on the same team (checkSend, newMessage).
  const teamLogin = /^team\d+@teams\.radical$/i.test(String(claims?.email || ''))
  const profiles = await readTable(db, 'profiles')
  const profileOf = (pid) => profiles.find((p) => String(p.id) === pid)
  if (teamLogin || !canReceive(profileOf(id))) return []
  if (!to.startsWith('g:') && teamKey(profileOf(to)?.team_number) !== teamKey(profileOf(id)?.team_number)) return []
  if (to.startsWith('g:')) {
    // Any one message will do: they all carry the members and who has left.
    const { rows } = await db.query(
      `select data from rows where tbl = $1 and data->>'conversation_id' = $2 limit 1`,
      [DM_TABLE, to.slice(2)],
    )
    const row = rows.length ? fromStore(rows[0].data) : null
    if (!isGroup(row) || !canSee(claims, row)) return []
    return row.members.map(String).filter((m) => m !== id && !hiddenFor(row).includes(m))
  }
  // One-to-one: a message between the two that neither has hidden.
  const { rowCount } = await db.query(
    `select 1 from rows where tbl = $1
       and ((data->>'sender_id' = $2 and data->>'recipient_id' = $3) or (data->>'sender_id' = $3 and data->>'recipient_id' = $2))
       and not (coalesce(data->'hidden_for', '[]'::jsonb) ?| array[$2, $3]::text[]) limit 1`,
    [DM_TABLE, id, to],
  )
  return rowCount ? [to] : []
}

// Refuse what a write can never do on this table, before any row is touched.
// Prefer is read the way rest.js reads it (restWrite.js).
// Before a send writes anything: who may send, how many at once, how often.
// Guests and team (shared) logins can't receive messages, so they can't send
// them either (canReceive below). Throws a refusal.
const sentAt = new Map() // sender id -> times of their recent messages
const recent = (id, now) => (sentAt.get(id) || []).filter((t) => now - t < RATE_WINDOW_MS)

export async function checkSend(rows, claims, now = Date.now()) {
  const id = me(claims)
  const profile = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` }))).find((p) => String(p.id) === id)
  const teamLogin = /^team\d+@teams\.radical$/i.test(String(claims?.email || ''))
  if (teamLogin || !canReceive(profile)) throw forbidden('Guests and team logins cannot send messages')
  if (rows.length > MAX_SEND) throw invalid(`One send can reach at most ${MAX_SEND} people`)
  // Each person, or each group, once per send.
  const to = rows.map((r) => (r?.conversation_id != null ? `c:${String(r.conversation_id).trim()}`
    : Array.isArray(r?.members) ? `m:${r.members.map(String).sort().join(',')}`
      : String(r?.recipient_id ?? '').trim()))
  if (new Set(to).size !== to.length) throw invalid('Each person can be sent a message only once per send')
  if (recent(id, now).length + rows.length > RATE_LIMIT) {
    throw refuse(429, '53400', `That's more than ${RATE_LIMIT} messages a minute. Wait a moment and send again.`)
  }
}

// After a send is written: count it toward the sender's limit.
export function noteSent(claims, count, now = Date.now()) {
  if (!count) return
  const id = me(claims)
  sentAt.set(id, [...recent(id, now), ...Array(count).fill(now)])
}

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
  if (input?.conversation_id != null || input?.members != null) return groupMessage(db, input, sender, body, now)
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

// One message in a group: the first creates it, later ones join the thread.
async function groupMessage(db, input, sender, body, now) {
  const cid = input?.conversation_id != null ? String(input.conversation_id).trim() : ''
  const id = input?.id != null && String(input.id).trim() ? String(input.id).trim() : null
  const existing = cid
    ? (await db.query(`select data from rows where tbl = $1 and data->>'conversation_id' = $2`, [DM_TABLE, cid])).rows.map((r) => fromStore(r.data))
    : []
  if (existing.length) {
    // Members and the conversation are fixed: copied, whatever the request says.
    const members = existing[0].members.map(String)
    if (!members.includes(sender)) throw forbidden('You are not in this conversation')
    const left = [...new Set(existing.flatMap(hiddenFor))]
    if (left.includes(sender)) throw forbidden('You left this conversation')
    const row = { id, sender_id: sender, recipient_id: null, conversation_id: cid, members, body, created_at: now, read_at: null, read_by: {} }
    if (left.length) row[HIDDEN] = left // those who left don't get it
    return row
  }
  if (!Array.isArray(input?.members)) throw invalid(cid ? 'That conversation does not exist' : 'A group needs its members')
  const others = [...new Set(input.members.map((m) => String(m ?? '').trim()).filter(Boolean))].filter((m) => m !== sender)
  if (others.length < 2) throw invalid('A group needs at least two other people. Message one person directly instead.')
  if (others.length + 1 > MAX_SEND) throw invalid(`A group can have at most ${MAX_SEND} people`)
  const profiles = await readTable(db, 'profiles')
  const profileOf = (pid) => profiles.find((p) => String(p.id) === pid)
  const teamOf = (pid) => teamKey(profileOf(pid)?.team_number)
  const { rows: known } = await db.query('select id from auth_users where id = any($1::text[])', [others])
  const real = new Set(known.map((r) => String(r.id)))
  for (const o of others) {
    if (!real.has(o) || teamOf(o) !== teamOf(sender)) throw invalid('One of those people does not exist')
    if (!canReceive(profileOf(o))) throw invalid('One of those people cannot receive messages')
  }
  return {
    id, sender_id: sender, recipient_id: null, conversation_id: cid || randomUUID(),
    members: [sender, ...others].sort(), body, created_at: now, read_at: null, read_by: {},
  }
}

// When someone leaves a group, they leave all of it: every message of each
// group among `matched` that they can see, not just the ones the filter named.
export function widenLeave(all, matched, patch) {
  if (!patch || patch.hidden !== true) return matched
  const groups = new Set(matched.filter(isGroup).map((r) => String(r.conversation_id)))
  if (!groups.size) return matched
  const ids = new Set(matched.map((r) => String(r.id)))
  return [...matched, ...all.filter((r) => isGroup(r) && groups.has(String(r.conversation_id)) && !ids.has(String(r.id)))]
}

// The row after the caller's PATCH, or a refusal. Only the recipient, only
// read_at; the server's clock decides when.
export function updatedMessage(row, patch, claims, now) {
  const keys = Object.keys(patch || {}).filter((k) => k !== 'updated_at')
  if (!keys.length) return row
  // Hide it from the caller: exactly { hidden: true }, by either of the two.
  // (Only someone who can see the row gets this far: visibleRows.)
  if (keys.length === 1 && keys[0] === 'hidden') {
    if (patch.hidden !== true) throw invalid('hidden can only be set to true')
    const hidden = { ...row }
    hidden[HIDDEN] = [...new Set([...hiddenFor(row), me(claims)])]
    return hidden
  }
  if (keys.some((k) => k !== 'read_at')) throw forbidden('Only read_at can be changed on a direct message')
  if (isGroup(row)) {
    // A member's own read stamp, nobody else's; the sender's own message needs none.
    const who = me(claims)
    if (String(row.sender_id) === who || row.read_by?.[who]) return row
    const read = pick({ ...row, read_by: { ...(row.read_by || {}), [who]: now } })
    if (hiddenFor(row).length) read[HIDDEN] = hiddenFor(row)
    return read
  }
  if (String(row.recipient_id) !== me(claims)) throw forbidden('Only the recipient can mark a message read')
  if (row.read_at) return row
  const read = pick({ ...row, read_at: now })
  if (hiddenFor(row).length) read[HIDDEN] = hiddenFor(row)
  return read
}

// Whether the caller may delete this (visible) row; throws if not.
export function checkDelete(row, claims) {
  if (String(row.sender_id) !== me(claims)) throw forbidden('Only the sender can delete a message')
}

// Only the table's own columns are ever stored or sent back.
export const pick = (row) => Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? null]))
