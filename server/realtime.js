// Live updates: the part of Supabase Realtime the app uses, at
// /realtime/v1/websocket.
//
// The app subscribes with supabase.channel(...).on('postgres_changes', ...)
// and .on('presence', ...). supabase-js speaks the Phoenix channel protocol
// over a websocket; this answers it. Every write goes through this server
// (rest.js, admin.js), which calls publish() after it commits, so there is no
// need to read PostgreSQL's change stream: a change made on one computer
// reaches every other one that is listening.
//
// Messages are [join_ref, ref, topic, event, payload] (protocol 2.0.0) or the
// same as an object (1.0.0); a socket is answered in the shape it speaks.
//
// A socket that has not shown a valid sign-in token may join channels (the app
// joins some before sign-in) but is sent no changes and no presence. A signed-in
// one is sent only changes it could read over REST (readRules.js).

import { noteChanges } from './audit.js'
import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { filterRows } from '../src/lib/restQuery.js'
import { verifyJwt } from './auth.js'
import { readAllowed, primeReadAccess, shapeFor } from './readRules.js'
import { DM_TABLE, isPrivate, canSee } from './dm.js'

const sockets = new Set()
const presence = new Map() // topic -> Map(socket -> { key, ref, meta })
let nextBindingId = 1
let nextPresenceRef = 1

export function attachRealtime(server, wsPath) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    // Once Node hands over an upgrade, nothing else listens for this socket's
    // errors: an unhandled one (a reset mid-handshake) would stop the server.
    socket.on('error', () => socket.destroy())
    let url
    try { url = new URL(req.url, 'http://x') } catch { socket.destroy(); return }
    if (url.pathname !== wsPath) { socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const s = {
        ws, vsn: url.searchParams.get('vsn') || '1.0.0',
        claims: null, channels: new Map(), alive: true,
      }
      sockets.add(s)
      // A malformed frame (unmasked, bad opcode, too big) is reported here. With
      // no listener it was an unhandled 'error' that stopped the whole server.
      ws.on('error', (e) => {
        console.error(`realtime: socket dropped: ${e.code || e.message}`)
        ws.terminate()
      })
      ws.on('message', (data) => { onMessage(s, String(data)).catch(() => {}) })
      ws.on('pong', () => { s.alive = true })
      ws.on('close', () => {
        sockets.delete(s)
        for (const topic of s.channels.keys()) leavePresence(s, topic)
      })
    })
  })
  // Drop sockets whose browser went away without saying so.
  const timer = setInterval(() => {
    for (const s of sockets) {
      if (!s.alive) { s.ws.terminate(); continue }
      s.alive = false
      try { s.ws.ping() } catch { /* closing */ }
    }
  }, 30000)
  timer.unref()
}

function send(s, joinRef, ref, topic, event, payload) {
  if (s.ws.readyState !== 1) return
  const msg = s.vsn === '2.0.0'
    ? JSON.stringify([joinRef ?? null, ref ?? null, topic, event, payload])
    : JSON.stringify({ join_ref: joinRef ?? null, ref: ref ?? null, topic, event, payload })
  s.ws.send(msg)
}

const reply = (s, joinRef, ref, topic, response = {}, status = 'ok') =>
  send(s, joinRef, ref, topic, 'phx_reply', { status, response })

// supabase-js often joins a channel before it has the sign-in token and sends
// the token a moment later (access_token). Presence that was held back for want
// of a token is caught up then: the browser gets the list of who is here (it
// shows nobody until it has had one), and a track it sent early is applied.
async function authenticate(s, token) {
  if (!token) return
  const claims = await verifyJwt(token)
  if (!claims) return
  const wasSignedIn = !!s.claims
  s.claims = claims
  primeReadAccess(claims)
  if (wasSignedIn) return
  for (const [topic, ch] of s.channels) {
    if (ch.presenceOn) sendPresenceState(s, topic)
    if (ch.pendingTrack) {
      const meta = ch.pendingTrack
      ch.pendingTrack = null
      trackPresence(s, topic, ch, meta)
    }
  }
}

async function onMessage(s, text) {
  let msg
  try { msg = JSON.parse(text) } catch { return }
  const [joinRef, ref, topic, event, payload] = Array.isArray(msg)
    ? msg
    : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload]

  if (topic === 'phoenix' && event === 'heartbeat') return reply(s, null, ref, 'phoenix')

  if (event === 'phx_join') {
    await authenticate(s, payload?.access_token)
    const config = payload?.config || {}
    const bindings = (config.postgres_changes || []).map((b) => ({
      id: nextBindingId++, event: b.event, schema: b.schema, table: b.table, filter: b.filter,
    }))
    if (s.channels.has(topic)) leavePresence(s, topic)
    s.channels.set(topic, {
      joinRef, bindings,
      presenceKey: config.presence?.key || randomUUID(),
      presenceOn: !!config.presence?.enabled,
    })
    reply(s, joinRef, ref, topic, { postgres_changes: bindings })
    if (config.presence?.enabled) sendPresenceState(s, topic)
    return
  }

  const ch = s.channels.get(topic)

  if (event === 'access_token') {
    await authenticate(s, payload?.access_token)
    return reply(s, joinRef, ref, topic)
  }

  if (event === 'phx_leave') {
    leavePresence(s, topic)
    s.channels.delete(topic)
    reply(s, joinRef, ref, topic)
    return send(s, joinRef, null, topic, 'phx_close', {})
  }

  if (event === 'presence' && ch) {
    if (payload?.event === 'track') {
      // Not signed in yet: keep it until the token comes (see authenticate).
      if (s.claims) trackPresence(s, topic, ch, payload.payload || {})
      else ch.pendingTrack = payload.payload || {}
    }
    if (payload?.event === 'untrack') { ch.pendingTrack = null; leavePresence(s, topic) }
    return reply(s, joinRef, ref, topic)
  }

  if (event === 'broadcast' && ch && s.claims) {
    // "Someone is typing" comes only from the server (sendTyping below, after
    // dm.js says who may be told), never from a browser: a client broadcast
    // named typing, or any on a channel that listens to direct messages, is
    // dropped, so nobody can fake one into another person's Messages (1.9.0).
    if (payload?.event === 'typing' || ch.bindings.some((b) => b.table === DM_TABLE)) return reply(s, joinRef, ref, topic)
    for (const other of sockets) {
      if (other === s || !other.claims) continue
      const och = other.channels.get(topic)
      if (och) send(other, och.joinRef, null, topic, 'broadcast', payload)
    }
    return reply(s, joinRef, ref, topic)
  }

  if (ref != null) reply(s, joinRef, ref, topic)
}

// ---- postgres_changes ----------------------------------------------------------

const matches = (b, table, type, row) => {
  if (b.schema && b.schema !== '*' && b.schema !== 'public') return false
  if (b.table && b.table !== '*' && b.table !== table) return false
  if (b.event && b.event !== '*' && b.event.toUpperCase() !== type) return false
  if (b.filter) {
    // 'col=op.value', the same language as a REST filter.
    const i = b.filter.indexOf('=')
    if (i < 0) return true
    const params = new URLSearchParams()
    params.set(b.filter.slice(0, i), b.filter.slice(i + 1))
    return filterRows([row || {}], params).length === 1
  }
  return true
}

// Tell every listener about committed changes:
// [{ table, type: 'INSERT'|'UPDATE'|'DELETE', record, old_record, only? }].
// only: a Set of user ids; when given, nobody else hears about the change.
export function publish(changes) {
  // The request making these changes records them (audit.js), sockets or not.
  noteChanges(changes)
  if (!changes?.length || !sockets.size) return
  const commit_timestamp = new Date().toISOString()
  for (const c of changes) {
    for (const s of sockets) {
      if (!s.claims) continue
      const row = c.type === 'DELETE' ? c.old_record : c.record
      // Only what this person could read over REST (readRules.js).
      if (!readAllowed(c.table, row, s.claims)) continue
      // A direct message goes only to its sender and its recipient (dm.js).
      if (isPrivate(c.table) && !canSee(s.claims, row)) continue
      // A change meant only for some people (polls: who voted) goes only to them.
      if (c.only && !c.only.has(String(s.claims.sub))) continue
      for (const [topic, ch] of s.channels) {
        // Matched on what this socket may see, so a filter can't probe the rest.
        const ids = ch.bindings.filter((b) => matches(b, c.table, c.type, shapeFor(c.table, row, s.claims))).map((b) => b.id)
        if (!ids.length) continue
        send(s, ch.joinRef, null, topic, 'postgres_changes', {
          ids,
          data: {
            schema: 'public', table: c.table, commit_timestamp, type: c.type, columns: [],
            // Shaped for this socket (another team's profile: its public columns).
            record: c.type === 'DELETE' ? {} : shapeFor(c.table, c.record, s.claims),
            old_record: c.type === 'INSERT' ? {} : (shapeFor(c.table, c.old_record, s.claims) || {}),
            errors: null,
          },
        })
      }
    }
  }
}

// ---- typing ----------------------------------------------------------------------

// Tell these people someone is typing to them. Who they are is decided by
// dm.js typingAudience, never by a browser. It goes over the channel their
// Messages already has open, the one listening to direct_messages.
export function sendTyping(userIds, payload) {
  const to = new Set(userIds.map(String))
  if (!to.size) return
  for (const s of sockets) {
    if (!s.claims || !to.has(String(s.claims.sub))) continue
    for (const [topic, ch] of s.channels) {
      if (!ch.bindings.some((b) => b.table === DM_TABLE)) continue
      send(s, ch.joinRef, null, topic, 'broadcast', { type: 'broadcast', event: 'typing', payload })
    }
  }
}

// ---- presence ------------------------------------------------------------------

const members = (topic) => presence.get(topic) || new Map()

function sendPresenceState(s, topic) {
  if (!s.claims) return
  const state = {}
  for (const { key, ref, meta } of members(topic).values()) {
    (state[key] ||= { metas: [] }).metas.push({ phx_ref: ref, ...meta })
  }
  const ch = s.channels.get(topic)
  send(s, ch?.joinRef, null, topic, 'presence_state', state)
}

function presenceDiff(topic, joins, leaves) {
  for (const s of sockets) {
    const ch = s.channels.get(topic)
    if (!ch || !s.claims) continue
    send(s, ch.joinRef, null, topic, 'presence_diff', { joins, leaves })
  }
}

function trackPresence(s, topic, ch, meta) {
  leavePresence(s, topic)
  const entry = { key: ch.presenceKey, ref: String(nextPresenceRef++), meta }
  if (!presence.has(topic)) presence.set(topic, new Map())
  presence.get(topic).set(s, entry)
  presenceDiff(topic, { [entry.key]: { metas: [{ phx_ref: entry.ref, ...meta }] } }, {})
}

function leavePresence(s, topic) {
  const m = presence.get(topic)
  const entry = m?.get(s)
  if (!entry) return
  m.delete(s)
  if (!m.size) presence.delete(topic)
  presenceDiff(topic, {}, { [entry.key]: { metas: [{ phx_ref: entry.ref, ...entry.meta }] } })
}
