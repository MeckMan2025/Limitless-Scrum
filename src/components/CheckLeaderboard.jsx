import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { jsonHeaders } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'

// Who checked the app most in the last 7 days, on the home page, while the App
// check leaderboard and App check counts switches are both on. The server makes
// the list and decides who may read it (server/appVisits.js). Read when Home
// opens and when the size changes, not live. Draws nothing until the list is
// here, or if it can't be had, so it never gets in Home's way.
export default function CheckLeaderboard({ size }) {
  const { user } = useUser()
  const [people, setPeople] = useState(null)

  useEffect(() => {
    let gone = false
    setPeople(null)
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/app-check-leaderboard`, { method: 'POST', headers: jsonHeaders(), body: '{}' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => { if (!gone && Array.isArray(body?.people)) setPeople(body.people) })
      .catch(() => { /* no list, no card */ })
    return () => { gone = true }
  }, [size])

  if (!people) return null

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-4" aria-labelledby="home-leaderboard-title">
      <div className="flex items-center gap-2 mb-1">
        <Trophy size={18} className="text-brand-gold-dark" />
        <h2 id="home-leaderboard-title" className="font-semibold text-gray-700">Top app checkers</h2>
      </div>
      <p className="text-xs text-gray-600 mb-3">Last 7 days, today included. A check is opening the app, or coming back after at least 30 minutes away.</p>
      {people.length === 0 ? (
        <p className="text-sm text-gray-600">No checks counted yet.</p>
      ) : (
        <ol className="space-y-1">
          {people.map((p) => {
            const me = String(p.id) === String(user?.id)
            return (
              <li key={p.id} className={`flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-sm text-gray-700 ${me ? 'bg-brand-blue/20 font-semibold' : ''}`}>
                {/* The place, not the row's number: equal counts share one. */}
                <span className="shrink-0 w-6 h-6 rounded-full bg-brand-gold text-brand-black text-xs font-bold flex items-center justify-center tabular-nums">
                  {p.place}
                </span>
                <span className="flex-1 min-w-0 break-words [overflow-wrap:anywhere]">{p.name}{me && ' (you)'}</span>
                <span className="shrink-0 tabular-nums">{p.checks} {p.checks === 1 ? 'check' : 'checks'}</span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
