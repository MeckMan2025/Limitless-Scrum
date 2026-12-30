// When, on what kind of device and on which screens each person used the app,
// for Admins' Analytics page.
//
// A session starts when someone opens the app, or comes back to it after at
// least 30 minutes away (the same rule as an app check, appVisits.js), and
// ends at their last activity before that. It is kept per person per device,
// so a phone and a computer used at once are two sessions. While the app is on
// screen it says every 30 seconds which screen is open and what kind of device
// it is (App.jsx, functions.js app-activity). The time since the last of those,
// at most MAX_STEP_MS, goes to that screen. When the app is hidden it says so
// at once (leaving), and the time until it is back goes to no screen. So
// hidden time counts neither in a session's length nor in any screen's; if
// that last word is lost, at most MAX_STEP_MS of it does.
//
// Kept: one row per session in app_sessions ({ id, user_id, device,
// started_at, last_at, screens: { screenId: seconds }, on_seconds: the total
// of its screens, away: true while the app is hidden }), for 30 days.
// Screens are src/lib/analyticsScreens.js, devices src/lib/deviceKind.js;
// anything else is refused. Recorded only while the appVisits switch is on, and
// only for our own team's people, never a shared team login or a guest.
//
// Who sees it: our Admins, through reportRefusal (appVisits.js) and
// sessionReport (functions.js app-sessions). rest.js refuses app_sessions to
// everyone, and the rows are never published, so there is no other way in.

import { randomUUID } from 'node:crypto'
import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { callerScope } from './teamScope.js'
import { AWAY_MS, KEEP_DAYS, switchedOn, reportProfiles, nameOf } from './appVisits.js'
import { SCREENS } from '../src/lib/analyticsScreens.js'
import { DEVICES } from '../src/lib/deviceKind.js'

export const SESSIONS_TABLE = 'app_sessions'
// A few missed beats at most: a longer gap is time the app wasn't on screen.
export const MAX_STEP_MS = 90 * 1000
const DAY = 24 * 60 * 60 * 1000

const iso = (ms) => new Date(ms).toISOString()
// The oldest started_at still kept.
const keptSince = (now) => iso(now - KEEP_DAYS * DAY)
// A session's time on screen: the total of its screens.
const onScreen = (screens) => Object.values(screens || {}).reduce((sum, seconds) => sum + seconds, 0)

// One beat of activity; leaving: true is the last one, as the app is hidden.
// Returns whether anything was recorded.
export async function noteActivity(claims, { screen, device, leaving } = {}, now = Date.now()) {
  if (!SCREENS.includes(screen) || !DEVICES.includes(device)) return false
  if (!(await switchedOn())) return false
  const scope = await callerScope(claims)
  if (!scope || scope.team !== null || scope.teamLogin || scope.guest) return false

  const id = String(claims.sub)
  return transaction(async (db) => {
    await lockTable(db, SESSIONS_TABLE)
    // Their latest session on this device. Times are ISO strings, which sort as times.
    const { rows } = await db.query(
      `select data from rows where tbl = $1 and data->>'user_id' = $2 and data->>'device' = $3
       order by data->>'last_at' desc limit 1`,
      [SESSIONS_TABLE, id, device],
    )
    const last = rows[0]?.data
    const since = now - Date.parse(last?.last_at ?? '')
    if (last && since < AWAY_MS) {
      const { away, ...session } = last
      // Never backwards: a beat that arrives late adds nothing. Nor does the
      // first one back, since the app was hidden until then.
      const step = away === true ? 0 : Math.round(Math.min(Math.max(since, 0), MAX_STEP_MS) / 1000)
      const screens = { ...(last.screens || {}) }
      screens[screen] = (screens[screen] ?? 0) + step
      await putRow(db, SESSIONS_TABLE, {
        ...session,
        screens,
        on_seconds: onScreen(screens),
        last_at: since > 0 ? iso(now) : last.last_at,
        ...(leaving === true ? { away: true } : {}),
      })
    } else {
      // Leaving is no reason to start a session.
      if (leaving === true) return false
      await putRow(db, SESSIONS_TABLE, { id: randomUUID(), user_id: id, device, started_at: iso(now), last_at: iso(now), screens: { [screen]: 0 }, on_seconds: 0 })
    }
    return true
  })
}

// {
//   people: [{ id, name, sessions: [{ id, device, started_at, last_at,
//     seconds (on screen, the total of its screens), screens: [{ screen,
//     seconds }], longest first }], newest first }], by name
// }
// Made from our team's profiles as they are now, as visitReport is: someone
// with no sessions is there with none. The "Administrator" account and team
// logins are left out.
export async function sessionReport(now = Date.now()) {
  const since = keptSince(now)
  const byPerson = new Map()
  for (const r of await readTable(pool, SESSIONS_TABLE)) {
    if (!(String(r.started_at) >= since)) continue
    const list = byPerson.get(String(r.user_id)) ?? []
    list.push({
      id: r.id,
      device: r.device,
      started_at: r.started_at,
      last_at: r.last_at,
      // From the screens, not on_seconds, which older rows don't have.
      seconds: onScreen(r.screens),
      screens: Object.entries(r.screens || {})
        .map(([screen, seconds]) => ({ screen, seconds }))
        .sort((a, b) => b.seconds - a.seconds || a.screen.localeCompare(b.screen)),
    })
    byPerson.set(String(r.user_id), list)
  }
  const people = (await reportProfiles())
    .map((p) => ({
      id: p.id,
      name: nameOf(p),
      sessions: (byPerson.get(String(p.id)) ?? []).sort((a, b) => b.started_at.localeCompare(a.started_at)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { people }
}

// ---- cleaning up -------------------------------------------------------------

// A deleted account's sessions go with it (functions.js).
export async function forgetSessions(userId) {
  await transaction(async (db) => {
    await lockTable(db, SESSIONS_TABLE)
    await db.query(`delete from rows where tbl = $1 and data->>'user_id' = $2`, [SESSIONS_TABLE, String(userId)])
  })
}

// Sessions that started over KEEP_DAYS ago go (index.js runs it daily). Returns how many.
export async function purgeSessions(now = Date.now()) {
  return transaction(async (db) => {
    await lockTable(db, SESSIONS_TABLE)
    const r = await db.query(`delete from rows where tbl = $1 and data->>'started_at' < $2`, [SESSIONS_TABLE, keptSince(now)])
    return r.rowCount
  })
}
