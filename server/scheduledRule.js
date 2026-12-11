// Who may store and change scheduled notifications (calendar reminders,
// fired by the server: scheduled.js).
//   - making one: for a calendar event on your own team, as yourself; it is
//     stored pending, with your team and your id, whatever was sent. No
//     upserts (that would rewrite another's);
//   - changing one: only to cancel it while pending (the calendar does that
//     when an event is edited or deleted), and only your own unless you are
//     a lead. Nothing can be put back to pending or marked sent;
//   - deleting: your own, or a lead's.
// Reading is as before.

import { pool, readTable } from './db.js'
import { parsePrefer } from './restWrite.js'
import { authorizeAdmin, teamKey } from './functions.js'

export const SCHEDULED = 'scheduled_notifications'
const deny = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

// Narrow `query` to the rows the caller may change: their own, or as a lead
// any (a visiting team's lead: their team's).
async function ownOrLead(query, claims) {
  const admin = await authorizeAdmin(claims)
  if (!admin) query.append('created_by_user_id', `eq.${claims.sub}`)
  else if (admin.team) query.append('team_number', `eq.${admin.team}`)
}

export async function guardScheduled(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') return null
  if (method === 'POST') {
    if (parsePrefer(req.headers.prefer).upsert) return deny('Reminders are only ever added')
    const rows = Array.isArray(body) ? body : [body]
    if (!rows.length || !rows.every(isPlain)) return deny('A reminder is an object')
    const me = (await readTable(pool, 'profiles')).find((p) => String(p.id) === String(claims.sub))
    if (!me) return deny('Make your profile first')
    const team = teamKey(me.team_number)
    const events = await readTable(pool, 'calendar_events')
    for (const r of rows) {
      const ev = events.find((e) => String(e.id) === String(r.event_id))
      if (!ev || teamKey(ev.owner_team ?? ev.team_number) !== team) return deny("That isn't your team's event")
      if (Number.isNaN(Date.parse(r.send_at))) return deny('When should it be sent? (send_at)')
      // Stamped here: pending, ours, never already fired.
      delete r.fired_at
      Object.assign(r, { status: 'pending', created_by_user_id: String(claims.sub), created_by: me.display_name })
      if (team === null) delete r.team_number
      else r.team_number = team
    }
    return null
  }
  if (method === 'PATCH') {
    const keys = isPlain(body) ? Object.keys(body) : []
    if (keys.length !== 1 || keys[0] !== 'status' || body.status !== 'cancelled') return deny('A reminder can only be cancelled')
    query.append('status', 'eq.pending')
    await ownOrLead(query, claims)
    return null
  }
  if (method === 'DELETE') { await ownOrLead(query, claims); return null }
  return deny('Not allowed')
}
