import { useState, useEffect, useMemo } from 'react'
import { lazyRestHeaders, ensureUserToken } from '../lib/restHeaders'
import { supabase } from '../supabase'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { onlyMyTeam, teamScope } from '../lib/teamScope'
import AbsenceNotice from './AbsenceNotice'
import AttendanceGrid from './AttendanceGrid'
import NotificationBell from './NotificationBell'
import { ArrowLeft, ChevronRight, CalendarDays, CalendarX } from 'lucide-react'
import { presencePct, timingLabel } from '../lib/attendanceTiming'
import { excludedAttName, excludedNamesFrom } from '../lib/attendanceRoster'
import { channelName } from '../lib/realtimeChannel'

const REST_URL = import.meta.env.VITE_SUPABASE_URL
const REST_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
const REST_HEADERS = lazyRestHeaders

const STATUS_COLORS = {
  present: 'bg-green-100 text-green-700',
  absent: 'bg-red-100 text-red-700',
  excused: 'bg-orange-100 text-orange-700',
}

// Inline SVG line chart of presence % across recent meetings (no dependencies).
function TrendChart({ points, color = '#6366f1' }) {
  const pts = points.slice(-12) // last 12 meetings
  if (pts.length < 1) return null
  const W = 320, H = 132, padL = 26, padR = 10, padT = 10, padB = 22
  const plotW = W - padL - padR, plotH = H - padT - padB
  const n = pts.length
  const x = (i) => n <= 1 ? padL + plotW / 2 : padL + (i * plotW) / (n - 1)
  const y = (v) => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ')
  const area = `${line} L${x(n - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`
  const fmt = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const avg = Math.round(pts.reduce((a, b) => a + b.pct, 0) / n)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 150 }} preserveAspectRatio="xMidYMid meet">
      {[0, 50, 100].map(g => (
        <g key={g}>
          <line x1={padL} x2={W - padR} y1={y(g)} y2={y(g)} stroke="#eef2f7" strokeWidth="1" />
          <text x={padL - 5} y={y(g) + 3} textAnchor="end" fontSize="8" fill="#9ca3af">{g}</text>
        </g>
      ))}
      <path d={area} fill={color} opacity="0.08" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.pct)} r="2.6" fill={color} />)}
      {pts.map((p, i) => (i === 0 || i === n - 1 || (n >= 5 && i === Math.floor((n - 1) / 2))) ? (
        <text key={'x' + i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize="8" fill="#9ca3af">{fmt(p.date)}</text>
      ) : null)}
      <text x={W - padR} y={padT + 2} textAnchor="end" fontSize="9" fill={color} fontWeight="700">avg {avg}%</text>
    </svg>
  )
}

export default function AttendanceView({ onOpenSessions }) {
  const [noticeOpen, setNoticeOpen] = useState(false)
  const { username } = useUser()
  const { canViewAllAttendance, canViewOwnAttendance, canRecordAttendance, myTeamNumber } = usePermissions()
  // One rule for whose rows these are — see lib/teamScope.js.
  const SCOPE = teamScope(myTeamNumber)

  const [sessions, setSessions] = useState([])
  const [records, setRecords] = useState([])
  const [selectedUser, setSelectedUser] = useState(null)
  const [profiles, setProfiles] = useState([])

  // Mentors and coaches are tagged, not named, so the roster rules need the
  // profile rows — records only carry a username.
  const excludedNames = useMemo(() => excludedNamesFrom(profiles), [profiles])
  const isExcluded = (name) => excludedAttName(name) || excludedNames.has(name)

  useEffect(() => {
    const headers = REST_HEADERS
    // Wait for a real token first: on a phone that was asleep the stored one
    // has often run out, and a request sent with the anon key comes back as
    // an empty history rather than an error.
    ensureUserToken().then(() => Promise.all([
      fetch(`${REST_URL}/rest/v1/attendance_sessions?${SCOPE}&select=*&order=session_date.desc`, { headers }).then(r => r.ok ? r.json() : []),
      // All records are loaded so everyone can see the team-average trend;
      // individual names/rates stay gated to leads in the Team Overview list.
      fetch(`${REST_URL}/rest/v1/attendance_records?${SCOPE}&select=*`, { headers }).then(r => r.ok ? r.json() : []),
      fetch(`${REST_URL}/rest/v1/profiles?${SCOPE}&select=display_name,function_tags,authority_tier`, { headers }).then(r => r.ok ? r.json() : []),
    ])).then(([s, r, p]) => {
      setSessions(s)
      setRecords(r)
      setProfiles(p)
    }).catch(() => {})
  }, [username, canViewAllAttendance])

  // Real-time
  useEffect(() => {
    const channel = supabase
      .channel(channelName('attendance-view-rt'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_sessions' }, onlyMyTeam((payload) => {
        if (payload.eventType === 'INSERT') {
          setSessions(prev => prev.some(s => s.id === payload.new.id) ? prev : [payload.new, ...prev])
        } else if (payload.eventType === 'UPDATE') {
          setSessions(prev => prev.map(s => s.id === payload.new.id ? payload.new : s))
        } else if (payload.eventType === 'DELETE') {
          setSessions(prev => prev.filter(s => s.id !== payload.old.id))
        }
      }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_records' }, onlyMyTeam((payload) => {
        if (payload.eventType === 'INSERT') {
          const rec = payload.new
          setRecords(prev => prev.some(r => r.id === rec.id) ? prev : [...prev, rec])
        } else if (payload.eventType === 'UPDATE') {
          setRecords(prev => prev.map(r => r.id === payload.new.id ? payload.new : r))
        } else if (payload.eventType === 'DELETE') {
          setRecords(prev => prev.filter(r => r.id !== payload.old.id))
        }
      }))
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [canViewAllAttendance, username])

  // Presence-weighted rate: average of "% of each meeting they were present for"
  // across all sessions (0 for absent/excused/no-record). The minutes somebody
  // missed are on their record, so a record and its session are all the maths needs.
  const recordFor = (name, sid) => records.find(r => r.session_id === sid && r.username === name)
  const statusFor = (name, sid) => recordFor(name, sid)?.status || 'no record'
  // Meetings this person was actually on the roster for. "No record" means they
  // were never marked either way — usually a meeting from before they joined —
  // so it shouldn't be averaged in as a zero against them.
  const countedFor = (name) => sessions.filter(s => statusFor(name, s.id) !== 'no record')
  const rateFor = (name) => {
    const mine = countedFor(name)
    return mine.length > 0
      ? Math.round(mine.reduce((sum, s) => sum + presencePct(recordFor(name, s.id), s), 0) / mine.length)
      : 0
  }

  // Personal stats
  const myRecords = records.filter(r => r.username === username)
  const myPresent = myRecords.filter(r => r.status === 'present').length
  const myExcused = myRecords.filter(r => r.status === 'excused').length
  const myAttendanceRate = rateFor(username)

  // Per-user session breakdown
  if (selectedUser) {
    const userRecords = records.filter(r => r.username === selectedUser)
    const userRecordMap = {}
    userRecords.forEach(r => { userRecordMap[r.session_id] = r })

    return (
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
          <div className="px-4 py-3 flex items-center justify-between text-gray-200">
            <div>
              <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
                Attendance
              </h1>
              <p className="text-sm text-gray-300">{selectedUser}'s record</p>
            </div>
            <NotificationBell />
          </div>
        </header>
        <div className="flex-1 p-4 overflow-y-auto">
          <div className="max-w-lg mx-auto space-y-4">
            <button
              onClick={() => setSelectedUser(null)}
              className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              <ArrowLeft size={14} /> Back to overview
            </button>

            <h2 className="text-lg font-semibold text-gray-800">{selectedUser}</h2>

            {sessions.length >= 1 && (
              <div className="bg-white rounded-2xl p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-gray-500 mb-2">Trend</h3>
                <TrendChart points={[...sessions].filter(s => userRecordMap[s.id]).reverse().map(s => ({ date: s.session_date, pct: presencePct(userRecordMap[s.id], s) }))} />
              </div>
            )}

            <div className="space-y-2">
              {sessions.map(s => {
                const rec = userRecordMap[s.id]
                const status = rec?.status || 'no record'
                const colorClass = STATUS_COLORS[status] || 'bg-gray-100 text-gray-400'
                const pct = presencePct(rec, s)
                const tag = timingLabel(rec)
                return (
                  <div key={s.id} className="bg-white rounded-xl p-3 shadow-sm flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-sm text-gray-700">
                        {new Date(s.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                      </span>
                      {status === 'present' && tag && <div className="text-[11px] text-gray-400">{tag}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {status === 'present' && <span className={`text-xs font-bold ${pct >= 80 ? 'text-green-600' : pct >= 50 ? 'text-yellow-600' : 'text-red-500'}`}>{pct}%</span>}
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${colorClass}`}>{status}</span>
                    </div>
                  </div>
                )
              })}
              {sessions.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-6">No sessions yet.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
        <div className="px-4 py-3 flex items-center justify-between text-gray-200">
          <div>
            <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
              Attendance
            </h1>
            <p className="text-sm text-gray-300">{canViewAllAttendance ? "The team's meeting attendance" : 'Your meeting attendance'}</p>
          </div>
          <div className="flex items-center gap-2 text-gray-200">
            <NotificationBell />
          </div>
        </div>
      </header>

      <div className="flex-1 p-4 overflow-y-auto">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="grid gap-4 md:grid-cols-2 items-start">
          {/* The meeting sessions themselves. Everyone can look; the buttons
              that change anything are for the attendance takers. */}
          <button
            onClick={() => onOpenSessions?.()}
            className="w-full bg-white rounded-2xl p-4 shadow-sm hover:shadow-md transition-all text-left flex items-center gap-3"
          >
            <CalendarDays size={18} className="text-brand-blue-dark shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-gray-700 text-sm">Meeting sessions</p>
              <p className="text-xs text-gray-400">
                {sessions.length} logged · {canRecordAttendance ? 'take attendance and correct a meeting' : 'view only'}
              </p>
            </div>
            <ChevronRight size={16} className="text-gray-300 shrink-0" />
          </button>

          {/* Folded away by default. It belongs on this page, but most visits
              are to check a percentage, not to file something — open it a
              whole form tall and it buries everything people came for. */}
          <section className="bg-white rounded-2xl shadow-sm overflow-hidden">
            <button
              onClick={() => setNoticeOpen(v => !v)}
              className="w-full px-4 py-3 flex items-center gap-2 text-left hover:bg-gray-50 transition-colors"
            >
              <CalendarX size={16} className="text-brand-blue-dark shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-gray-700 text-sm">Let us know you'll miss a meeting</p>
                <p className="text-xs text-gray-400">Out, or arriving late and leaving early</p>
              </div>
              <ChevronRight size={16}
                className={`text-gray-300 shrink-0 transition-transform ${noticeOpen ? 'rotate-90' : ''}`} />
            </button>
            {noticeOpen && (
              <div className="px-4 pb-4 border-t border-gray-100 pt-3">
                <AbsenceNotice embedded />
              </div>
            )}
          </section>

          </div>

          <AttendanceGrid
            sessions={sessions}
            records={records}
            profiles={profiles}
            setRecords={setRecords}
            username={username}
            myTeamNumber={myTeamNumber}
            viewAll={canViewAllAttendance}
            canRecord={canRecordAttendance}
            onOpenPerson={setSelectedUser}
          />

          <div className="grid gap-4 md:grid-cols-3 items-start">
          {/* Personal Stats Card */}
          {canViewOwnAttendance && (
            <div className="bg-white rounded-2xl p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-semibold text-gray-500">Your Attendance</h3>
              <div className="flex items-end gap-4">
                <div className="text-3xl font-bold text-gray-800">{myAttendanceRate}%</div>
                <div className="text-xs text-gray-400 pb-1">
                  {myPresent} present / {countedFor(username).length} meetings
                  {myExcused > 0 && ` (${myExcused} excused)`}
                </div>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-2.5">
                <div
                  className="h-2.5 rounded-full transition-all duration-500"
                  style={{
                    width: `${myAttendanceRate}%`,
                    background: myAttendanceRate >= 80 ? '#86efac' : myAttendanceRate >= 50 ? '#fde68a' : '#fca5a5',
                  }}
                />
              </div>
            </div>
          )}

          {/* Personal Trend */}
          {sessions.length >= 1 && (
            <div className="bg-white rounded-2xl p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-gray-500 mb-2">Your Trend</h3>
              <TrendChart points={[...countedFor(username)].reverse().map(s => ({ date: s.session_date, pct: presencePct(recordFor(username, s.id), s) }))} />
            </div>
          )}

          {/* Team Trend — visible to everyone (aggregate average, no names) */}
          {sessions.length >= 1 && (
            <div className="bg-white rounded-2xl p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-gray-500 mb-2">Team Trend (average)</h3>
              <TrendChart
                color="#10b981"
                points={[...sessions].reverse().map(s => {
                  const recs = records.filter(r => r.session_id === s.id && !isExcluded(r.username))
                  const vals = recs.map(r => presencePct(r, s))
                  return { date: s.session_date, pct: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0 }
                })}
              />
            </div>
          )}

          </div>
        </div>
      </div>
    </div>
  )
}
