// The team's side of Analytics › Sessions (AppSessions.jsx), worked out from
// the server's report (server/appSessions.js sessionReport), without the app
// around it so it can be tested on its own.

import { TEAM_ZONE } from './teamTime.js'

const DAY = 24 * 60 * 60 * 1000
const GRAPH_DAYS = 14
const TOP_SCREENS = 8

const percentOf = (n, total) => (total ? Math.round((n * 100) / total) : 0)
// YYYY-MM-DD on the team's calendar (Central), as todayKey in teamTime.js.
const keyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TEAM_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const dayKey = (ms) => keyFormat.format(new Date(ms))
// A calendar date some days before another. Stepped on the date itself, not
// by 24 hours from now, which skips or repeats a day when the clocks change.
const daysBefore = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10)

function median(numbers) {
  if (!numbers.length) return 0
  const sorted = [...numbers].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// {
//   size: how many people are in the report, those with no sessions included,
//   total: sessions in the last 30 days; active: people with at least one,
//   perPerson7, perPerson30: sessions per person per day over the last 7 / 30 days,
//   avgLength, medianLength: session length in seconds; the median isn't
//     thrown by one session left open for hours,
//   avgScreenPerPerson7: on-screen minutes per person per day over the last 7 days,
//   devices: [{ device, sessions, percent }], most used first,
//   screens: [{ screen, seconds, percent }] of all screen time, most used first, top 8,
//   days: [{ day, sessions, people }] for the last 14 team-time days, oldest
//     first, today last, by when each session started
// }
// Every per-person figure divides by everyone, as App checks does.
export function sessionStats({ people = [] } = {}, now = Date.now()) {
  const size = people.length
  const since30 = now - 30 * DAY
  const since7 = now - 7 * DAY
  const today = dayKey(now)
  const days = Array.from({ length: GRAPH_DAYS }, (_, i) => daysBefore(today, GRAPH_DAYS - 1 - i))
  const dayIndex = new Map(days.map((day, i) => [day, i]))
  const dayPeople = days.map(() => new Set())
  const daySessions = days.map(() => 0)

  let total = 0
  let active = 0
  let week = 0
  let weekScreen = 0
  const lengths = []
  const devices = new Map()
  const screens = new Map()

  for (const p of people) {
    let had = false
    for (const s of p.sessions || []) {
      const start = Date.parse(s.started_at)
      if (!(start >= since30)) continue
      had = true
      total += 1
      lengths.push(s.seconds || 0)
      devices.set(s.device, (devices.get(s.device) ?? 0) + 1)
      let onScreen = 0
      for (const { screen, seconds } of s.screens || []) {
        onScreen += seconds || 0
        screens.set(screen, (screens.get(screen) ?? 0) + (seconds || 0))
      }
      if (start >= since7) {
        week += 1
        weekScreen += onScreen
      }
      const i = dayIndex.get(dayKey(start))
      if (i !== undefined) {
        daySessions[i] += 1
        dayPeople[i].add(String(p.id))
      }
    }
    if (had) active += 1
  }

  const screenTotal = [...screens.values()].reduce((sum, n) => sum + n, 0)
  return {
    size,
    total,
    active,
    perPerson7: size ? week / size / 7 : 0,
    perPerson30: size ? total / size / 30 : 0,
    avgLength: lengths.length ? lengths.reduce((sum, n) => sum + n, 0) / lengths.length : 0,
    medianLength: median(lengths),
    avgScreenPerPerson7: size ? weekScreen / 60 / size / 7 : 0,
    devices: [...devices]
      .map(([device, sessions]) => ({ device, sessions, percent: percentOf(sessions, total) }))
      .sort((a, b) => b.sessions - a.sessions || String(a.device).localeCompare(String(b.device))),
    screens: [...screens]
      .filter(([, seconds]) => seconds > 0)
      .map(([screen, seconds]) => ({ screen, seconds, percent: percentOf(seconds, screenTotal) }))
      .sort((a, b) => b.seconds - a.seconds || a.screen.localeCompare(b.screen))
      .slice(0, TOP_SCREENS),
    days: days.map((day, i) => ({ day, sessions: daySessions[i], people: dayPeople[i].size })),
  }
}
