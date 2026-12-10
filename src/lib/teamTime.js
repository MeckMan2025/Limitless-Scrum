// The team's clock: US Central (CST in winter, CDT in summer), whatever the
// device is set to.
//
// A school Chromebook or a shared computer left on UTC showed every time six
// hours ahead, and "today" rolled over at 6pm. Two things fix that:
//
//   - installTeamTime() makes every toLocaleString / toLocaleDateString /
//     toLocaleTimeString in the app print Central time unless the caller asks
//     for a zone of its own. Called once, before React mounts (main.jsx).
//   - todayKey() is today's date (YYYY-MM-DD) on the team's calendar, for the
//     places that used toISOString(), which is UTC.

export const TEAM_ZONE = 'America/Chicago'

const keyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TEAM_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

// YYYY-MM-DD in Central time, optionally some days from now.
export function todayKey(offsetDays = 0) {
  return keyFormat.format(new Date(Date.now() + offsetDays * 86400000))
}

let installed = false
export function installTeamTime() {
  if (installed) return
  installed = true
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const original = Date.prototype[name]
    Date.prototype[name] = function (locales, options) {
      // A caller that names a zone keeps it (the kickoff countdown is Eastern).
      if (options && options.timeZone) return original.call(this, locales, options)
      // Exactly midnight on this device is a calendar date, not a moment
      // (new Date('2026-12-10T00:00:00'), new Date(y, m, d)): it has no zone
      // to convert, and converting would show the day before.
      if (this.getHours() === 0 && this.getMinutes() === 0 && this.getSeconds() === 0 && this.getMilliseconds() === 0) {
        return original.call(this, locales, options)
      }
      try {
        return original.call(this, locales, { ...(options || {}), timeZone: TEAM_ZONE })
      } catch {
        return original.call(this, locales, options)
      }
    }
  }
}
