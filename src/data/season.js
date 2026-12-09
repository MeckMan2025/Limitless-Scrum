// Active competition season — derived automatically from the current date so
// new notebook entries are always filed under the correct season without anyone
// having to remember to bump a constant each year.
//
// FRC seasons are named "<startYear>-<endYear>" and kick off in the fall. We
// roll over to the new season in MAY (after the prior season's championship),
// so summer offseason prep is filed under the UPCOMING season, not the one that
// just ended. Adjust `ROLLOVER_MONTH` if your team's boundary differs.
const ROLLOVER_MONTH = 5 // May

function seasonForDate(now) {
  const y = now.getFullYear()
  const m = now.getMonth() + 1 // 1-12
  return m >= ROLLOVER_MONTH ? `${y}-${y + 1}` : `${y - 1}-${y}`
}

export const ACTIVE_SEASON = seasonForDate(new Date())

// When this season actually kicks off. Before it, the About the Team greets
// visitors with a holding page instead of season content, with the archive one
// tap away. Set this to your real kickoff date; it flips itself on the day.
export const SEASON_STARTS = '2026-09-13'
export const SEASON_STARTED = new Date() >= new Date(SEASON_STARTS + 'T00:00:00')
export const seasonStartLabel = () =>
  new Date(SEASON_STARTS + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

// The season immediately before the active one (used for untagged/legacy entries).
export const PREVIOUS_SEASON = (() => {
  const [start, end] = ACTIVE_SEASON.split('-').map(Number)
  return `${start - 1}-${end - 1}`
})()

// The season an entry belongs to (falls back to the previous season for untagged/legacy entries)
export const seasonOf = (entry) => (entry && entry.season) || PREVIOUS_SEASON

// FRC games by year. The game, and its Competition Manual, changes at kickoff
// in January, partway through the season above. Add next year's game here once
// FIRST names it; everything that shows the game (the AI Manual tab) switches
// over at the kickoff time by itself.
export const GAMES = [
  { year: 2026, name: 'REBUILT', kickoff: '2026-01-10T12:00:00-05:00' },
  { year: 2027, name: 'BIOCORE', kickoff: '2027-01-09T12:00:00-05:00' },
]

// The game being played now: the newest one whose kickoff has passed.
export const currentGame = (now = new Date()) =>
  [...GAMES].reverse().find(g => new Date(g.kickoff) <= now) || GAMES[0]

// The next game still to be revealed, or null once the newest listed one is out.
export const nextGame = (now = new Date()) =>
  GAMES.find(g => new Date(g.kickoff) > now) || null

// How far off a game's kickoff is, in calendar days in Eastern time (FIRST's
// kickoff is set in ET): 'today', 'tomorrow' or 'in N days'. Null once it has
// started. Counting hours instead would call the morning of kickoff, a few
// hours before noon, "tomorrow".
const KICKOFF_ZONE = 'America/New_York'
const easternDay = (d) => {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: KICKOFF_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  return Date.UTC(...ymd.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) / 86400000
}
export function kickoffWhen(game, now = new Date()) {
  const kickoff = new Date(game.kickoff)
  if (kickoff <= now) return null
  const days = easternDay(kickoff) - easternDay(now)
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
}
