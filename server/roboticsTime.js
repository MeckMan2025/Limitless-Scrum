// Is a moment "during robotics"? App checks (appVisits.js) are split by it.
//
// Yes from the start to the end time, in Central time, of a Meeting or a
// Competition on our own team's calendar. Workshops, outreach, due dates and
// the other types don't count. Repeating events count on each of their dates,
// by the calendar's own rules (src/lib/calendarRecurrence.js).
//   - no start time: the whole day;
//   - a start but no end: 4 hours, stopping at midnight;
//   - an end at or before the start: until midnight.

import { keyOf } from './teamScope.js'
import { CATEGORIES } from '../src/lib/calendarReminder.js'
import { expandRecurrence, fromKey } from '../src/lib/calendarRecurrence.js'
import { shownOnCalendar } from '../src/lib/calendarShown.js'
import { TEAM_ZONE } from '../src/lib/teamTime.js'

const NO_END_MINUTES = 4 * 60
const MIDNIGHT = 24 * 60

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TEAM_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

// The team's calendar day (YYYY-MM-DD) and minutes since midnight on its clock.
function centralTime(ms) {
  const part = Object.fromEntries(clock.formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  return { day: `${part.year}-${part.month}-${part.day}`, minute: Number(part.hour) * 60 + Number(part.minute) }
}

// 'HH:MM' as minutes since midnight, or null when there is no time.
function minutesOf(time) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time ?? ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

// The type the calendar shows it as: one with no type is a Meeting there.
function isRobotics(event) {
  const type = CATEGORIES[event.category] || CATEGORIES[event.event_type] || CATEGORIES.meeting
  return type === CATEGORIES.meeting || type === CATEGORIES.competition
}

function covers(event, minute) {
  const start = minutesOf(event.start_time)
  if (start === null) return true
  const end = minutesOf(event.end_time) ?? start + NO_END_MINUTES
  return minute >= start && minute < (end <= start ? MIDNIGHT : end)
}

// events: calendar_events rows, any team's. ms: the moment.
export function duringRobotics(events, ms) {
  const { day, minute } = centralTime(ms)
  const date = fromKey(day)
  return events.some((e) => keyOf(e.team_number) === null && shownOnCalendar(e) && isRobotics(e)
    && covers(e, minute) && expandRecurrence(e, date, date).length > 0)
}
