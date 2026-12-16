// The team's side of Settings › App checks (AppVisits.jsx), worked out from the
// server's report (server/appVisits.js visitReport), without the app around it
// so it can be tested on its own.

const percentOf = (n, total) => (total ? Math.round((n * 100) / total) : 0)
const mean = (numbers) => (numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : 0)

// {
//   size: how many people are in the report, those with no checks included,
//   today, week: { count, percent } of them who opened the app today / in the last 7 days,
//   weekAverage, monthAverage: checks per person per day,
//   weekDuring, weekOutside, monthDuring, monthOutside: the same, during and
//     outside robotics; all 0 before the split begins,
//   counted: for each of report.days, whether counting had begun,
//   shares: for each day, the percent of the team that opened the app, or null before counting began,
//   highest: the most checks one person had in one day, the scale for everyone's bars,
//   percentiles: for each of report.people, the percent of the others whose
//     7-day average is lower, or null when there is nobody else
// }
export function appCheckStats({ since, days, people }) {
  const size = people.length
  const opened = (test) => {
    const count = people.filter(test).length
    return { count, percent: percentOf(count, size) }
  }
  // YYYY-MM-DD sorts as text.
  const counted = days.map((day) => Boolean(since) && day >= since)

  return {
    size,
    today: opened((p) => p.counts[days.length - 1] > 0),
    week: opened((p) => p.counts.some((n) => n > 0)),
    weekAverage: mean(people.map((p) => p.week)),
    monthAverage: mean(people.map((p) => p.month)),
    weekDuring: mean(people.map((p) => p.weekDuring)),
    weekOutside: mean(people.map((p) => p.weekOutside)),
    monthDuring: mean(people.map((p) => p.monthDuring)),
    monthOutside: mean(people.map((p) => p.monthOutside)),
    counted,
    shares: days.map((_, i) => (counted[i] ? opened((p) => p.counts[i] > 0).percent : null)),
    highest: people.reduce((top, p) => Math.max(top, ...p.counts), 0),
    // Strictly lower and rounded down: equal averages get the same number, and
    // nobody is told they are ahead of more people than they are.
    percentiles: people.map((p) => (size > 1
      ? Math.floor((people.filter((other) => other.week < p.week).length * 100) / (size - 1))
      : null)),
  }
}
