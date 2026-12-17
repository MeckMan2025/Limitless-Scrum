// Which dates a calendar event falls on: shared by the calendar
// (CalendarView.jsx) and the server, which tells checks made during a meeting
// from the others (server/roboticsTime.js), so both follow the same repeat rules.

// ---------------------------------------------------------------------------
// Date helpers (string-based, "YYYY-MM-DD" — avoids timezone surprises)
// ---------------------------------------------------------------------------
export const pad2 = (n) => String(n).padStart(2, '0')
export const toKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
export const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r }

// Expand a recurring event into concrete date_keys within [from, to] (inclusive).
export function expandRecurrence(event, from, to) {
  if (!event.date_key) return []
  const start = fromKey(event.date_key)
  if (Number.isNaN(start.getTime())) return []
  const exceptions = new Set(event.exception_dates || [])
  if (!event.recurrence || event.recurrence === 'none') {
    if (start < from || start > to) return []
    return exceptions.has(toKey(start)) ? [] : [toKey(start)]
  }
  const until = event.recurrence_until ? fromKey(event.recurrence_until) : to
  const stop = until < to ? until : to
  const keys = []
  let cursor = new Date(start)
  for (let i = 0; i < 366 * 5 && cursor <= stop; i++) {
    const k = toKey(cursor)
    if (cursor >= from && !exceptions.has(k)) keys.push(k)
    if (event.recurrence === 'daily')   cursor = addDays(cursor, 1)
    else if (event.recurrence === 'weekly')  cursor = addDays(cursor, 7)
    else if (event.recurrence === 'monthly') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate())
    else if (event.recurrence === 'yearly')  cursor = new Date(cursor.getFullYear() + 1, cursor.getMonth(), cursor.getDate())
    else break
  }
  return keys
}
