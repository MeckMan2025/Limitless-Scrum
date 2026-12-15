import { useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import { jsonHeaders } from '../lib/restHeaders'

// Settings › App checks: how many times each person opened the app on each of
// the last 7 days, with weekly and monthly averages. For Admins, while the App
// check counts switch is on. The server counts and decides who may see it
// (server/appVisits.js).

// A day from the server (YYYY-MM-DD) is a calendar date, so it is read and
// printed in one zone, whatever the device is set to.
const dateText = (day, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { timeZone: 'UTC', ...options })
const weekday = (day) => dateText(day, { weekday: 'short' })
const fullDate = (day) => dateText(day, { weekday: 'long', month: 'long', day: 'numeric' })
const dayCount = (n) => `${n} ${n === 1 ? 'day' : 'days'}`
// Once in a month is not never.
const average = (n) => (n > 0 && n < 0.05 ? 'under 0.1' : n.toFixed(1))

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

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <Activity size={16} className="text-brand-blue-ink" />
        App checks
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        How many times a day each person opens the app. A check is opening the app, or coming back to it, after at least 30 minutes away. Using a phone and a computer at the same time counts once. Only Admins see this.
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
      {report && !empty && (
        <>
          <p className="text-xs text-gray-600 mb-3">
            Counting began on {fullDate(report.since)}. The averages are checks per day over the last 7 and the last 30 days, today included.
            {report.weekDays < 7
              ? ` There ${report.weekDays === 1 ? 'is' : 'are'} only ${dayCount(report.weekDays)} of counts so far, so for now both averages are over ${dayCount(report.weekDays)}.`
              : report.monthDays < 30 && ` There are only ${dayCount(report.monthDays)} of counts so far, so for now the 30-day average is over ${dayCount(report.monthDays)}.`}
          </p>
          <ul className="space-y-2" aria-label="App checks by person">
            {people.map(p => (
              <li key={p.id} className="px-3 py-2 rounded-lg bg-gray-50">
                <p className="text-sm font-medium text-gray-700 break-words">{p.name}</p>
                <dl className="grid grid-cols-7 my-1.5 text-center">
                  {report.days.map((day, i) => (
                    <div key={day} title={fullDate(day)}>
                      <dt className="text-xs text-gray-600">{weekday(day)}</dt>
                      <dd className="text-sm font-semibold text-gray-700 tabular-nums">{p.counts[i]}</dd>
                    </div>
                  ))}
                </dl>
                <p className="flex flex-wrap gap-x-4 text-xs text-gray-600">
                  <span>7-day average: <span className="font-semibold text-gray-700 tabular-nums">{average(p.week)}</span></span>
                  <span>30-day average: <span className="font-semibold text-gray-700 tabular-nums">{average(p.month)}</span></span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
