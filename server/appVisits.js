// How often each person opens the app ("App checks" in Settings), for Admins.
//
// A check is opening the app, or coming back to it, after at least 30 minutes
// away. The browser sends nothing extra for it: while the app is on screen it
// already writes last_seen_at on the person's profile every 30 seconds
// (App.jsx), and rest.js passes each of those heartbeats here. A phone and a
// computer used at once are one person's heartbeats, so they count once.
//
// Kept: one row per person per day in app_visits ({ id, user_id, day, count,
// robotics }), days on the team's calendar (Central time), for 30 days. Nothing
// here about which screens or on what device: Analytics' sessions are kept in
// appSessions.js. Counted while our team's appVisits switch is on
// (src/lib/features.js), which it is unless saved as off, and only for our own
// team's people, never a shared team login.
//
// robotics: how many of count were during a meeting or competition
// (roboticsTime.js), decided as each check is counted; no clock times are kept.
// Rows from before 1.8.28 lack it and can't be split afterwards.
//
// Who sees it: all of it, our Admins (the Co-Founder tag), through
// reportRefusal and visitReport (functions.js app-visits). While the
// checkLeaderboard switch is on too, our own team's members see the names and
// 7-day totals of the people at the top, through leaderboardRefusal and
// leaderboard (functions.js app-check-leaderboard). rest.js refuses app_visits
// to everyone, and the rows are never published, so there is no other way in.

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { callerScope, keyOf } from './teamScope.js'
import { duringRobotics } from './roboticsTime.js'
import { TEAM_ZONE } from '../src/lib/teamTime.js'
import { leaderboardSize } from '../src/lib/checkLeaderboard.js'

export const VISITS_TABLE = 'app_visits'
export const AWAY_MS = 30 * 60 * 1000
export const KEEP_DAYS = 30
const WEEK = 7
const MONTH = 30
const DAY = 24 * 60 * 60 * 1000
// The day counting began, in server_meta: the rows only go back 30 days.
const SINCE_KEY = 'app_visits_since'

// ---- days --------------------------------------------------------------------

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TEAM_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

// YYYY-MM-DD in Central time.
export const dayOf = (ms) => dayFormat.format(new Date(ms))
// Calendar days, not 24-hour steps: a day is 23 or 25 hours when the clocks change.
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`)
const shiftDay = (day, n) => new Date(dayMs(day) + n * DAY).toISOString().slice(0, 10)

// ---- counting ----------------------------------------------------------------

// Each person's latest heartbeat, by this server's clock (a device's may be wrong).
const lastBeat = new Map()

const isSplit = (row) => typeof row.robotics === 'number'

// One of our team's shared documents (teamDocs.js), {} when nobody has saved it.
async function teamDoc(id) {
  const rows = await readTable(pool, 'scouting_schedule', new URLSearchParams({ id: `eq.${id}` }))
  return rows.find((r) => r.id === id)?.data ?? {}
}
// On unless saved as off, as in features.js: a team that never saved it counts.
// Analytics' sessions (appSessions.js) follow the same switch.
export const switchedOn = async () => (await teamDoc('feature_switches')).appVisits !== false

// One heartbeat, saved. old: the person's profile as it was before it.
// Returns whether it counted as a check. The database is only asked when
// someone returns after AWAY_MS.
export async function noteHeartbeat(old, claims, now = Date.now()) {
  const id = String(claims.sub)
  // After a restart nothing is remembered: the stored time says how long they
  // were away. None stored: their first ever.
  const before = lastBeat.get(id) ?? Date.parse(old?.last_seen_at ?? '')
  // Remembered before anything is awaited, so two devices at once count once.
  lastBeat.set(id, now)
  if (!Number.isNaN(before) && now - before < AWAY_MS) return false

  if (!(await switchedOn())) return false
  const scope = await callerScope(claims)
  if (!scope || scope.team !== null || scope.teamLogin) return false

  const day = dayOf(now)
  const during = duringRobotics(await readTable(pool, 'calendar_events'), now)
  await transaction(async (db) => {
    await lockTable(db, VISITS_TABLE)
    // The first count, or the first since the old ones all expired: counting begins today.
    const kept = await db.query(`select 1 from rows where tbl = $1 and data->>'day' >= $2 limit 1`, [VISITS_TABLE, shiftDay(day, -KEEP_DAYS)])
    if (!kept.rowCount) {
      await db.query('insert into server_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [SINCE_KEY, day])
    }
    const rowId = `${id}:${day}`
    const { rows } = await db.query('select data from rows where tbl = $1 and id = $2', [VISITS_TABLE, rowId])
    const old = rows[0]?.data
    const row = { id: rowId, user_id: id, day, count: (old?.count ?? 0) + 1 }
    // A row already holding unsplit checks stays unsplit: starting at 0 here
    // would call those outside robotics.
    if (!old || isSplit(old)) row.robotics = (old?.robotics ?? 0) + (during ? 1 : 0)
    await putRow(db, VISITS_TABLE, row)
  })
  return true
}

// ---- the report --------------------------------------------------------------

const isTeamLogin = (p) => (Array.isArray(p.function_tags) && p.function_tags.includes('Team')) || /^team\d+@teams\.radical$/i.test(p.email || '')
// "Administrator" is an admin login, not a teammate, so it would skew the
// team's averages.
const isAdministrator = (p) => String(p.display_name ?? '').trim().toLowerCase() === 'administrator'
// The people a report is about: our own team's profiles, without the team
// logins and the "Administrator" account. Analytics' sessions use it too.
export const reportProfiles = async () => (await readTable(pool, 'profiles'))
  .filter((p) => keyOf(p.team_number) === null && !isTeamLogin(p) && !isAdministrator(p))
export const nameOf = (p) => String(p.display_name ?? '').trim() || 'No name yet'

// Why this caller may not see the report, or null. Same rule as
// canViewAppVisits in src/hooks/usePermissions.js, plus the switch.
export async function reportRefusal(claims) {
  const scope = await callerScope(claims)
  if (!scope?.homeCoFounder || scope.guest) return 'Only an Admin can see the app checks'
  return (await switchedOn()) ? null : 'App check counts are switched off'
}

// {
//   since: the day counting began, or null when nothing is counted yet,
//   days: the last 7 days, oldest first,
//   weekDays, monthDays: how many days each average divides by,
//   splitSince: the first day of the split into during and outside robotics
//     (tomorrow while today has unsplit counts), or null when nothing is counted yet,
//   splitWeekDays, splitMonthDays: how many days each split average divides by,
//     0 before the split begins,
//   allDays: the last 30 days, oldest first, for the CSV download,
//   people: [{ id, name, counts (one per day above), week, month,
//     weekDuring, weekOutside, monthDuring, monthOutside,
//     allCounts (one per day in allDays),
//     allDuring (one per day in allDays: the checks during robotics, or null
//       for a day before splitSince, whose checks can't be split) }], by name
// }
// Made from our team's profiles as they are now: someone with no checks is
// there with zeros, and a new name keeps its counts. The "Administrator"
// account is left out; its checks are still counted, and since and splitSince
// come from all the stored counts, its own too.
export async function visitReport(now = Date.now()) {
  const today = dayOf(now)
  const rows = await readTable(pool, VISITS_TABLE)
  const meta = await pool.query('select value from server_meta where key = $1', [SINCE_KEY])
  const since = rows.length ? [...rows.map((r) => r.day), ...meta.rows.map((r) => r.value)].sort()[0] : null
  const daysFrom = (day) => (day ? Math.max(0, Math.round((dayMs(today) - dayMs(day)) / DAY) + 1) : 0)
  const age = daysFrom(since)
  const weekDays = Math.min(WEEK, age)
  const monthDays = Math.min(MONTH, age)
  // One person's unsplit row makes the whole day unsplit, so everyone's split
  // averages are over the same days.
  const lastUnsplit = rows.filter((r) => !isSplit(r)).map((r) => r.day).sort().at(-1)
  const splitSince = lastUnsplit ? shiftDay(lastUnsplit, 1) : since
  const splitWeekDays = Math.min(WEEK, daysFrom(splitSince))
  const splitMonthDays = Math.min(MONTH, daysFrom(splitSince))

  const lastDays = (n) => Array.from({ length: n }, (_, i) => shiftDay(today, i - n + 1))
  const days = lastDays(WEEK)
  const month = lastDays(MONTH)
  const counts = new Map(rows.map((r) => [r.id, r.count]))
  const average = (id, over, by, from = counts) => (by ? over.reduce((sum, d) => sum + (from.get(`${id}:${d}`) ?? 0), 0) / by : 0)
  const splitRows = rows.filter((r) => r.day >= splitSince)
  const during = new Map(splitRows.map((r) => [r.id, r.robotics]))
  const outside = new Map(splitRows.map((r) => [r.id, r.count - r.robotics]))

  const people = (await reportProfiles())
    .map((p) => ({
      id: p.id,
      name: nameOf(p),
      counts: days.map((d) => counts.get(`${p.id}:${d}`) ?? 0),
      week: average(p.id, days, weekDays),
      month: average(p.id, month, monthDays),
      weekDuring: average(p.id, days, splitWeekDays, during),
      weekOutside: average(p.id, days, splitWeekDays, outside),
      monthDuring: average(p.id, month, splitMonthDays, during),
      monthOutside: average(p.id, month, splitMonthDays, outside),
      allCounts: month.map((d) => counts.get(`${p.id}:${d}`) ?? 0),
      allDuring: month.map((d) => (splitSince && d >= splitSince ? during.get(`${p.id}:${d}`) ?? 0 : null)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { since, days, weekDays, monthDays, splitSince, splitWeekDays, splitMonthDays, allDays: month, people }
}

// ---- the leaderboard ---------------------------------------------------------

// Why this caller may not see the leaderboard, or null. Any member of our own
// team may, while both switches are on.
export async function leaderboardRefusal(claims) {
  const scope = await callerScope(claims)
  if (!scope || scope.team !== null || scope.teamLogin || scope.guest) return "Only our own team's members can see the app check leaderboard"
  const switches = await teamDoc('feature_switches')
  if (switches.appVisits === false) return 'App check counts are switched off'
  return switches.checkLeaderboard === true ? null : 'The app check leaderboard is switched off'
}

// { size, people: [{ id, name, checks, place }] }: the most checks over the
// report's 7 days first, then by name. Equal counts share a place (1, 2, 2, 4).
// The whole team reads this, so nothing else of the report goes in it, and
// nobody is shown to have no checks. The "Administrator" account is not in the
// report, so it is not here either.
export async function leaderboard(now = Date.now()) {
  const size = leaderboardSize((await teamDoc('home_screen')).checkLeaderboardSize)
  const ranked = (await visitReport(now)).people
    .map(({ id, name, counts }) => ({ id, name, checks: counts.reduce((sum, n) => sum + n, 0) }))
    .filter((p) => p.checks > 0)
    .sort((a, b) => b.checks - a.checks || a.name.localeCompare(b.name))
  const people = ranked.slice(0, size).map((p) => ({ ...p, place: ranked.findIndex((q) => q.checks === p.checks) + 1 }))
  return { size, people }
}

// ---- cleaning up -------------------------------------------------------------

// A deleted account's counts go with it (functions.js).
export async function forgetVisits(userId) {
  lastBeat.delete(String(userId))
  await transaction(async (db) => {
    await lockTable(db, VISITS_TABLE)
    await db.query(`delete from rows where tbl = $1 and data->>'user_id' = $2`, [VISITS_TABLE, String(userId)])
  })
}

// Counts older than KEEP_DAYS go (index.js runs it daily). Returns how many.
export async function purgeVisits(now = Date.now()) {
  return transaction(async (db) => {
    await lockTable(db, VISITS_TABLE)
    const r = await db.query(`delete from rows where tbl = $1 and data->>'day' < $2`, [VISITS_TABLE, shiftDay(dayOf(now), -KEEP_DAYS)])
    return r.rowCount
  })
}
