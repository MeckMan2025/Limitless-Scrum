import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { jsonHeaders } from '../lib/restHeaders'
import { TEAM_ZONE } from '../lib/teamTime'
import { SCREEN_LABELS } from '../lib/analyticsScreens'
import { DEVICE_LABELS } from '../lib/deviceKind'

// Analytics › Sessions (AnalyticsView.jsx): one person's sessions of the last
// 30 days, newest first, each with when it started, how long it lasted, the
// kind of device and the screens opened. For Admins, while the App check counts
// switch is on. The server keeps them and decides who may see them
// (server/appSessions.js).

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
