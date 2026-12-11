// Scheduled notifications (calendar reminders), fired by the server.
//
// The calendar stores a row in scheduled_notifications when an event is made
// (CalendarView scheduleReminder): { event_id, send_at, team_number, status }.
// Every minute the server takes the pending rows that are due and, in one
// transaction, marks each fired and writes its notifications, so two servers
// (or a timer and a poke) can never send one twice. Leads' browsers used to
// poll for this; they no longer need to.
//
// What a reminder says and who gets it come from the event as stored, never
// from the row: the event must exist and be the row's team's, and the row
// must be due at most a week before it starts. Whoever stored the row only
// chooses when.

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { teamKey } from './functions.js'
import { writeNotificationsIn, pushRows, onTeam } from './notify.js'
import { reminderText } from '../src/lib/calendarReminder.js'

const TABLE = 'scheduled_notifications'
const DAY = 24 * 60 * 60 * 1000
export const TICK_MS = 60 * 1000

const startOf = (e) => Date.parse(`${e.date_key}T${e.start_time || '08:00'}:00`)

// Fire whatever is due at `now`. Returns how many notifications were written.
export async function fireDue(now = Date.now()) {
  let changes = []
  let written = []
  await transaction(async (db) => {
    await lockTable(db, TABLE)
    const due = (await readTable(db, TABLE, new URLSearchParams({ status: 'eq.pending' })))
      .filter((r) => r.status === 'pending' && Date.parse(r.send_at) <= now)
    if (!due.length) return
    const events = await readTable(db, 'calendar_events')
    const people = await readTable(db, 'profiles')
    for (const row of due) {
      const event = events.find((e) => String(e.id) === String(row.event_id))
      const team = teamKey(row.team_number)
      const start = event ? startOf(event) : NaN
      let status = 'sent'
      if (!event || teamKey(event.owner_team ?? event.team_number) !== team) status = 'cancelled'
      else if (Number.isNaN(start) || start - Date.parse(row.send_at) > 7 * DAY || now > start + DAY) status = 'expired'
      await putRow(db, TABLE, { ...row, status, fired_at: new Date(now).toISOString() })
      changes.push({ table: TABLE, type: 'UPDATE', record: { ...row, status }, old_record: row })
      if (status !== 'sent') continue
      const { title, body } = reminderText(event)
      // Sent as the event's maker (or, for an older event, whoever set the
      // reminder): counted against them like anything else they send.
      const sender = event.added_by_user_id ?? row.created_by_user_id ?? null
      const out = await writeNotificationsIn(db, onTeam(people, team).map((p) => ({
        to: p, type: 'calendar_event', title, body, key: `reminder:${event.id}:${event.date_key}`, self: true,
      })), { sender, team, kind: 'calendar_reminder', ref: String(event.id), windowMs: 6 * 60 * 60 * 1000 })
      changes = changes.concat(out.changes)
      written = written.concat(out.rows)
    }
  })
  publish(changes)
  pushRows(written)
  return written.length
}

let timer = null
export function startScheduler(ms = TICK_MS) {
  if (timer) return
  const tick = () => fireDue().catch((e) => console.error('scheduled notifications:', e))
  timer = setInterval(tick, ms)
  timer.unref?.()
  tick()
}
export function stopScheduler() { clearInterval(timer); timer = null }
