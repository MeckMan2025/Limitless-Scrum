import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { jsonHeaders } from '../lib/restHeaders'
import { TEAM_ZONE } from '../lib/teamTime'
import { SCREEN_LABELS } from '../lib/analyticsScreens'
import { DEVICE_LABELS } from '../lib/deviceKind'
import { sessionStats } from '../lib/sessionStats'

// Analytics › Sessions (AnalyticsView.jsx): the team's figures and graphs, then
// one person's sessions of the last 30 days, newest first, each with when it
// started, how long it lasted, the kind of device and the screens opened. For
// Admins, while the App check counts switch is on. The server keeps them and
// decides who may see them (server/appSessions.js); the team figures are worked
// out here (sessionStats.js).

// When it started, on the team's clock (Central), whatever the device is set to.
const startText = (at) => new Date(at).toLocaleString([], {
  timeZone: TEAM_ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})
const minutes = (seconds) => (seconds < 60 ? 'under 1 min' : `${Math.round(seconds / 60)} min`)
function lengthText(seconds) {
  const m = Math.round(seconds / 60)
  if (m < 60) return minutes(seconds)
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

// A day of the graph (YYYY-MM-DD) is a calendar date, so it is read and
// printed in one zone, whatever the device is set to.
const dateText = (day, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString([], { timeZone: 'UTC', ...options })
const fullDate = (day) => dateText(day, { weekday: 'long', month: 'long', day: 'numeric' })
// Once in a month is not never.
const average = (n) => (n > 0 && n < 0.05 ? 'under 0.1' : n.toFixed(1))
const screenMinutes = (m) => (m > 0 && m < 1 ? 'under 1 min' : `${Math.round(m)} min`)

// One upright bar, as in AppVisits.jsx; the track behind it is the full scale.
// The count is always under it as text, so screen readers skip the bar.
function Bar({ value, max }) {
  return (
    <span className="flex items-end mx-auto mt-1 h-24 w-3 sm:w-5 rounded-sm overflow-hidden bg-gray-100" aria-hidden="true">
      {value > 0 && <span className="block w-full min-h-[2px] bg-brand-blue-dark" style={{ height: `${(value / max) * 100}%` }} />}
    </span>
  )
}

// A list of shares, one horizontal bar each, the text beside it.
function Shares({ title, rows }) {
  return (
    <div className="mb-3">
      <h5 className="text-xs font-semibold text-gray-700 mb-1.5">{title}</h5>
      <ul className="space-y-1">
        {rows.map(({ key, label, value, percent }) => (
          <li key={key} className="flex items-center gap-2 text-xs text-gray-600">
            <span className="w-24 sm:w-32 shrink-0 truncate" title={label}>{label}</span>
            <span className="flex-1 min-w-0 h-2 rounded-sm overflow-hidden bg-gray-100" aria-hidden="true">
              <span className="block h-full bg-brand-blue-dark" style={{ width: `${percent}%` }} />
            </span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold text-gray-700">{value}</span> ({percent}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function TeamBlock({ stats }) {
  const figures = [
    ['Sessions per person per day (7-day)', average(stats.perPerson7)],
    ['Sessions per person per day (30-day)', average(stats.perPerson30)],
    ['Average session', lengthText(stats.avgLength), `median ${lengthText(stats.medianLength)}`],
    ['Screen time per person per day (7-day)', screenMinutes(stats.avgScreenPerPerson7)],
  ]
  const highest = Math.max(0, ...stats.days.map((d) => d.sessions))
  return (
    <div className="mb-4">
      <h4 className="text-sm font-semibold text-gray-700 mb-1">Team</h4>
      {stats.total === 0 ? (
        <p className="text-sm text-gray-600">No sessions yet.</p>
      ) : (
        <>
          <p className="text-xs text-gray-600 mb-2">Team figures include people with no sessions. Today is still counting.</p>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-2">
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
          <p className="text-xs text-gray-600 mb-3">
            <span className="font-semibold text-gray-700 tabular-nums">{stats.active}</span> of <span className="tabular-nums">{stats.size}</span> people used the app in the last 30 days
          </p>
          <h5 className="text-xs font-semibold text-gray-700 mb-1.5">Sessions each day, last 14 days</h5>
          <dl className="flex mb-3 text-center">
            {stats.days.map(({ day, sessions }, i) => (
              // Reversed: the day is read first, and shown under its bar.
              <div key={day} title={fullDate(day)} className="flex-1 min-w-0 flex flex-col-reverse">
                <dt className="text-[10px] sm:text-xs text-gray-600 mt-1 whitespace-nowrap">
                  {i === stats.days.length - 1 ? 'Today' : (
                    <>
                      <span className="sm:hidden">{dateText(day, { weekday: 'narrow' })}</span>
                      <span className="hidden sm:inline">{dateText(day, { weekday: 'short' })}</span>
                    </>
                  )}
                </dt>
                <dd className="text-[10px] sm:text-xs font-semibold text-gray-700 tabular-nums">
                  {sessions}
                  <Bar value={sessions} max={highest} />
                </dd>
              </div>
            ))}
          </dl>
          <Shares
            title="Devices"
            rows={stats.devices.map((d) => ({
              key: d.device, label: DEVICE_LABELS[d.device] || d.device,
              value: `${d.sessions} ${d.sessions === 1 ? 'session' : 'sessions'}`, percent: d.percent,
            }))}
          />
          {stats.screens.length > 0 && (
            <Shares
              title="Most used screens"
              rows={stats.screens.map((s) => ({
                key: s.screen, label: SCREEN_LABELS[s.screen] || s.screen, value: minutes(s.seconds), percent: s.percent,
              }))}
            />
          )}
        </>
      )}
    </div>
  )
}

export default function AppSessions() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [personId, setPersonId] = useState('')

  useEffect(() => {
    let gone = false
    setError('')
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/app-sessions`, { method: 'POST', headers: jsonHeaders(), body: '{}' })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok || !body) throw new Error(body?.error || `The server said ${res.status}`)
        if (!gone) setReport(body)
      })
      .catch((e) => { if (!gone) setError(e instanceof TypeError ? 'Could not reach the server' : e.message) })
    return () => { gone = true }
  }, [attempt])

  const people = report?.people || []
  const person = people.find((p) => String(p.id) === personId)

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 flex items-center gap-2 mb-3">
        <Clock size={16} className="shrink-0 text-brand-blue-ink" />
        Sessions
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        A session starts when someone opens the app, or comes back to it after at least 30 minutes away, and ends at their last activity. A phone and a computer used at the same time are two sessions. Screen minutes count only while the app is on screen. Times are team time (Central).
      </p>
      {!report && !error && <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading sessions...</p>}
      {error && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't load the sessions: {error}</p>
          <button onClick={() => setAttempt(n => n + 1)} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}
      {report && (
        <>
          <TeamBlock stats={sessionStats(report)} />
          <label className="block text-xs font-semibold text-gray-700 mb-1" htmlFor="app-sessions-person">Person</label>
          <select
            id="app-sessions-person"
            value={personId}
            onChange={(e) => setPersonId(e.target.value)}
            className="w-full mb-3 px-3 py-2 rounded-lg border border-gray-200 bg-white text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-blue-dark"
          >
            <option value="">Choose a person</option>
            {people.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
          </select>
          {person && person.sessions.length === 0 && (
            <p className="text-sm text-gray-600">No sessions in the last 30 days.</p>
          )}
          {person && person.sessions.length > 0 && (
            <ul className="space-y-2" aria-label={`${person.name}'s sessions`}>
              {person.sessions.map((s) => (
                <li key={s.id} className="px-3 py-2 rounded-lg bg-gray-50">
                  <p className="flex flex-wrap gap-x-3 text-sm text-gray-700">
                    <span className="font-medium">{startText(s.started_at)}</span>
                    <span className="tabular-nums">{lengthText(s.seconds)}</span>
                    <span className="text-gray-600">{DEVICE_LABELS[s.device] || s.device}</span>
                  </p>
                  {s.screens.length > 0 && (
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-600" aria-label="Screens opened">
                      {s.screens.map(({ screen, seconds }) => (
                        <li key={screen}>
                          {SCREEN_LABELS[screen] || screen}: <span className="font-semibold text-gray-700 tabular-nums">{minutes(seconds)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
