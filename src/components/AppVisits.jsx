import { useEffect, useState } from 'react'
import { Activity, Download } from 'lucide-react'
import { jsonHeaders } from '../lib/restHeaders'
import { appCheckStats, appCheckCsv } from '../lib/appCheckStats'

// Analytics › App checks (AnalyticsView.jsx): how much of the team opens the app, and how many times
// each person opened it on each of the last 7 days, with weekly and monthly
// averages, also split into during and outside robotics. For Admins, while the App check counts switch is on. The server
// counts and decides who may see it (server/appVisits.js); the team figures are
// worked out here (appCheckStats.js). Download CSV saves every day the server
// still keeps, up to 30, as a file for Excel or Sheets.

// A day from the server (YYYY-MM-DD) is a calendar date, so it is read and
// printed in one zone, whatever the device is set to.
const dateText = (day, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { timeZone: 'UTC', ...options })
const weekday = (day) => dateText(day, { weekday: 'short' })
const fullDate = (day) => dateText(day, { weekday: 'long', month: 'long', day: 'numeric' })
const dayCount = (n) => `${n} ${n === 1 ? 'day' : 'days'}`
// Once in a month is not never.
const average = (n) => (n > 0 && n < 0.05 ? 'under 0.1' : n.toFixed(1))
const ofTeam = ({ count, percent }, size) => `${count} of ${size} (${percent}%)`

// One upright bar; the track behind it is the full scale. The value is always
// beside it as text, so screen readers skip the bar. A day before counting
// began keeps the space and draws nothing.
function Bar({ value, max, counted, size, track }) {
  return (
    <span className={`flex items-end mx-auto rounded-sm overflow-hidden ${size} ${counted ? track : ''}`} aria-hidden="true">
      {counted && value > 0 && <span className="block w-full min-h-[2px] bg-brand-blue-dark" style={{ height: `${(value / max) * 100}%` }} />}
    </span>
  )
}

// A day before counting began: not a 0, which would look like nobody came.
function NotCounted() {
  return <><span aria-hidden="true">–</span><span className="sr-only">Not counted</span></>
}

// What counts as robotics (server/roboticsTime.js), and since when checks are
// split by it. Once the split covers all 30 days its start no longer matters,
// and the server has by then deleted the older counts that showed it.
function SplitNote({ report }) {
  const { splitSince, splitWeekDays, splitMonthDays, weekDays, monthDays } = report
  return (
    <p className="text-xs text-gray-600 mb-3">
      During robotics means while a meeting or competition on the team calendar is happening. Every other check is outside robotics.
      {splitMonthDays === 0 && " The split starts tomorrow, because earlier checks can't be split."}
      {splitMonthDays > 0 && splitMonthDays < 30 && ` The split began on ${fullDate(splitSince)}.`}
      {splitMonthDays > 0 && splitMonthDays < monthDays &&
        ` It covers only ${dayCount(splitMonthDays)} so far, so the two parts may not add up to the ${splitWeekDays < weekDays ? '7-day and 30-day averages' : '30-day average'} yet.`}
    </p>
  )
}

// The split averages of the team or of one person, one line each.
function SplitLines({ of }) {
  return [['During robotics', of.weekDuring, of.monthDuring], ['Outside robotics', of.weekOutside, of.monthOutside]].map(([label, week, month]) => (
    <p key={label} className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-gray-600">
      <span className="w-28">{label}:</span>
      <span>7-day <span className="font-semibold text-gray-700 tabular-nums">{average(week)}</span></span>
      <span>30-day <span className="font-semibold text-gray-700 tabular-nums">{average(month)}</span></span>
    </p>
  ))
}

function TeamBlock({ stats, days, split }) {
  const figures = [
    ['Opened the app today', ofTeam(stats.today, stats.size)],
    ['Opened it in the last 7 days', ofTeam(stats.week, stats.size)],
    ['Team 7-day average', average(stats.weekAverage), 'checks per person per day'],
    ['Team 30-day average', average(stats.monthAverage), 'checks per person per day'],
  ]
  return (
    <div className="mb-4">
      <h4 className="text-sm font-semibold text-gray-700 mb-1">Team</h4>
      <p className="text-xs text-gray-600 mb-2">Team figures include people with no checks, and today is still counting.</p>
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
        {figures.map(([label, value, unit]) => (
          <div key={label} className="px-3 py-2 rounded-lg bg-gray-50">
            <dt className="text-xs text-gray-600">{label}</dt>
            <dd className="text-sm font-semibold text-gray-700 tabular-nums">
              {value}
              {unit && <span className="block text-xs font-normal text-gray-600">{unit}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {split && (
        <div className="px-3 py-2 mb-3 rounded-lg bg-gray-50">
          <p className="text-xs text-gray-600">Team averages, checks per person per day</p>
          <SplitLines of={stats} />
        </div>
      )}
      <h5 className="text-xs font-semibold text-gray-700 mb-1.5">Share of the team that opened the app each day</h5>
      <dl className="grid grid-cols-7 text-center">
        {days.map((day, i) => (
          // Reversed: the day is read first, and shown under its bar.
          <div key={day} title={fullDate(day)} className="flex flex-col-reverse">
            <dt className="text-xs text-gray-600 mt-1">{i === days.length - 1 ? 'Today' : weekday(day)}</dt>
            <dd className="text-xs font-semibold text-gray-700 tabular-nums">
              {stats.counted[i] ? `${stats.shares[i]}%` : <NotCounted />}
              <Bar value={stats.shares[i]} max={100} counted={stats.counted[i]} size="mt-1 h-24 w-6 sm:w-8" track="bg-gray-100" />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export default function AppVisits() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let gone = false
    setError('')
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/app-visits`, { method: 'POST', headers: jsonHeaders(), body: '{}' })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok || !body) throw new Error(body?.error || `The server said ${res.status}`)
        if (!gone) setReport(body)
      })
      .catch((e) => { if (!gone) setError(e instanceof TypeError ? 'Could not reach the server' : e.message) })
    return () => { gone = true }
  }, [attempt])

  const people = report?.people || []
  const empty = report && (!report.since || people.length === 0)
  const stats = report && !empty ? appCheckStats(report) : null
  const split = report?.splitMonthDays > 0 // false until the split begins
  // A server from before the download sends no allDays: no button then.
  const canDownload = Boolean(stats) && Array.isArray(report.allDays) && report.allDays.length > 0

  const download = () => {
    const url = URL.createObjectURL(new Blob([appCheckCsv(report)], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url
    // The file starts at the later of the day counting began and the oldest day kept.
    const first = report.since > report.allDays[0] ? report.since : report.allDays[0]
    a.download = `app-checks-${first}-to-${report.allDays.at(-1)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 flex items-center gap-2 mb-3">
        <Activity size={16} className="shrink-0 text-brand-blue-ink" />
        App checks
      </h3>
      {canDownload && (
        <div className="mb-3 flex justify-end">
          <button onClick={download}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-yellow hover:bg-brand-yellow-dark transition-colors text-gray-800">
            <Download size={13} /> Download CSV
          </button>
        </div>
      )}
      <p className="text-xs text-gray-600 mb-3">
        How many times a day each person opens the app. A check is opening the app, or coming back to it, after at least 30 minutes away. Using a phone and a computer at the same time counts once. Only Admins see this full report. When the App check leaderboard is on, it shows the top people's 7-day totals to the team. Download CSV holds each person's daily checks for up to the last 30 days.
      </p>
      {!report && !error && <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading app checks...</p>}
      {error && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't load the app checks: {error}</p>
          <button onClick={() => setAttempt(n => n + 1)} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}
      {empty && (
        <p className="text-sm text-gray-600">No checks counted yet. The first one is counted when someone opens the app after at least 30 minutes away.</p>
      )}
      {stats && (
        <>
          <p className="text-xs text-gray-600 mb-3">
            Counting began on {fullDate(report.since)}. The averages are checks per day over the last 7 and the last 30 days, today included.
            {report.weekDays < 7
              ? ` There ${report.weekDays === 1 ? 'is' : 'are'} only ${dayCount(report.weekDays)} of counts so far, so for now both averages are over ${dayCount(report.weekDays)}.`
              : report.monthDays < 30 && ` There are only ${dayCount(report.monthDays)} of counts so far, so for now the 30-day average is over ${dayCount(report.monthDays)}.`}
          </p>
          <SplitNote report={report} />
          <TeamBlock stats={stats} days={report.days} split={split} />
          <ul className="space-y-2" aria-label="App checks by person">
            {people.map((p, n) => (
              <li key={p.id} className="px-3 py-2 rounded-lg bg-gray-50">
                <p className="text-sm font-medium text-gray-700 break-words">{p.name}</p>
                <dl className="grid grid-cols-7 my-1.5 text-center">
                  {report.days.map((day, i) => (
                    <div key={day} title={fullDate(day)}>
                      <dt className="text-xs text-gray-600">{weekday(day)}</dt>
                      <dd className="text-sm font-semibold text-gray-700 tabular-nums">
                        {/* One scale for everyone, so cards can be compared. */}
                        <Bar value={p.counts[i]} max={stats.highest} counted={stats.counted[i]} size="my-1 h-8 w-4" track="bg-gray-200" />
                        {stats.counted[i] ? p.counts[i] : <NotCounted />}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="flex flex-wrap gap-x-4 text-xs text-gray-600">
                  <span>7-day average: <span className="font-semibold text-gray-700 tabular-nums">{average(p.week)}</span></span>
                  <span>30-day average: <span className="font-semibold text-gray-700 tabular-nums">{average(p.month)}</span></span>
                </p>
                {split && <SplitLines of={p} />}
                {stats.percentiles[n] !== null && (
                  <p className="mt-0.5 text-xs text-gray-600">7-day average is higher than {stats.percentiles[n]}% of teammates</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
