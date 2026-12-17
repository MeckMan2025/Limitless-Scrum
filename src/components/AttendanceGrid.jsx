import { useMemo, useRef, useState, useEffect, useCallback } from 'react'
import { Download } from 'lucide-react'
import { lazyHeadersWith } from '../lib/restHeaders'
import { stampTeam } from '../lib/teamScope'
import { genId, todayStr } from '../lib/attendanceSession'
import { recordersText } from '../lib/attendanceRoles'
import { positionsWith } from '../lib/permissionRules'
import { useSavedPermissions } from '../lib/positionPermissions'
import { buildGrid, gridCsv, patchForCode, CODES, CODE_LABELS, SUBTEAMS, DEFAULT_LATE_MIN } from '../lib/attendanceGrid'

const REST_URL = import.meta.env.VITE_SUPABASE_URL
const REST_JSON = lazyHeadersWith({ 'Content-Type': 'application/json', 'Prefer': 'return=representation' })

const CELL_COLORS = {
  P: 'bg-green-100 text-green-800',
  L: 'bg-yellow-100 text-yellow-800',
  A: 'bg-red-100 text-red-700',
  E: 'bg-orange-100 text-orange-700',
  '': 'bg-white text-gray-300',
}
const pctColor = (p) => p == null ? 'text-gray-300' : p >= 80 ? 'text-green-700' : p >= 50 ? 'text-yellow-700' : 'text-red-600'
const shortDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
const weekday = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' })

// The attendance spreadsheet. Everyone who may see the whole team sees every
// row; everyone else sees their own. Only the attendance takers can change a
// cell: click it (click again to step through P, A, L, E), or move with the
// arrow keys and type P, A, L or E.
export default function AttendanceGrid({
  sessions, records, profiles, setRecords,
  username, myTeamNumber, viewAll, canRecord, onOpenPerson,
}) {
  const recorders = recordersText(positionsWith('attendance', useSavedPermissions()))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [subteam, setSubteam] = useState('all')
  const [sel, setSel] = useState(null) // { r, c }
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(0)
  const tableRef = useRef(null)

  const grid = useMemo(() => buildGrid({
    sessions, records, profiles, from, to, subteam: viewAll ? subteam : 'all', only: viewAll ? null : username,
  }), [sessions, records, profiles, from, to, subteam, viewAll, username])
  const { columns, rows, columnTotals } = grid

  // Open scrolled to the newest meetings, which are on the right.
  const scroller = useRef(null)
  const scrolledFor = useRef(0)
  useEffect(() => {
    if (scroller.current && columns.length !== scrolledFor.current) {
      scroller.current.scrollLeft = scroller.current.scrollWidth
      scrolledFor.current = columns.length
    }
  }, [columns.length])

  // A selection that fell off the grid (a filter changed) goes away.
  useEffect(() => {
    if (sel && (sel.r >= rows.length || sel.c >= columns.length)) setSel(null)
  }, [rows.length, columns.length]) // eslint-disable-line

  const setCell = useCallback(async (r, c, code) => {
    const row = rows[r], cell = row?.cells[c]
    if (!canRecord || !cell) return
    const patch = patchForCode(code, cell.record)
    if (!patch || cell.code === code) return
    setError('')
    setSaving(n => n + 1)
    const before = cell.record
    try {
      if (before) {
        const next = { ...before, ...patch, marked_by: username }
        setRecords(prev => prev.map(x => x.id === before.id ? next : x))
        const res = await fetch(`${REST_URL}/rest/v1/attendance_records?id=eq.${encodeURIComponent(before.id)}`, {
          method: 'PATCH', headers: REST_JSON, body: JSON.stringify({ ...patch, marked_by: username }),
        })
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || `The server said ${res.status}`)
      } else {
        // Nobody was marked for this meeting yet: a new record, the way the
        // meeting screen would have made it.
        const fresh = stampTeam({
          id: genId(), session_id: cell.session.id, username: row.name, marked_by: username,
          created_at: new Date().toISOString(),
          late_min: null, early_min: null, late_excused: null, early_excused: null,
          ...patch,
        }, myTeamNumber)
        setRecords(prev => [...prev, fresh])
        const res = await fetch(`${REST_URL}/rest/v1/attendance_records`, {
          method: 'POST', headers: REST_JSON, body: JSON.stringify(fresh),
        })
        if (!res.ok) {
          setRecords(prev => prev.filter(x => x.id !== fresh.id))
          throw new Error((await res.json().catch(() => null))?.message || `The server said ${res.status}`)
        }
      }
    } catch (err) {
      if (before) setRecords(prev => prev.map(x => x.id === before.id ? before : x))
      setError(`${row.name}, ${shortDate(cell.session.session_date)}: not saved. ${err.message}`)
    } finally {
      setSaving(n => n - 1)
    }
  }, [rows, canRecord, username, myTeamNumber, setRecords])

  const focusCell = (r, c) => {
    setSel({ r, c })
    const el = tableRef.current?.querySelector(`[data-cell="${r}-${c}"]`)
    el?.focus({ preventScroll: false })
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const onKeyDown = (e) => {
    if (!sel) return
    const { r, c } = sel
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0], Tab: [0, e.shiftKey ? -1 : 1] }
    if (moves[e.key]) {
      const [dr, dc] = moves[e.key]
      const nr = Math.max(0, Math.min(rows.length - 1, r + dr))
      const nc = Math.max(0, Math.min(columns.length - 1, c + dc))
      if (nr !== r || nc !== c || e.key !== 'Tab') e.preventDefault()
      focusCell(nr, nc)
      return
    }
    const code = e.key.toUpperCase()
    if (canRecord && CODES.includes(code) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      setCell(r, c, code)
    }
  }

  const onCellClick = (r, c) => {
    const already = sel && sel.r === r && sel.c === c
    focusCell(r, c)
    if (already && canRecord) {
      const now = rows[r].cells[c].code
      setCell(r, c, CODES[(CODES.indexOf(now) + 1) % CODES.length])
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([gridCsv(grid)], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `attendance-${from || 'start'}-to-${to || todayStr()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const selected = sel && rows[sel.r]?.cells[sel.c] ? { row: rows[sel.r], cell: rows[sel.r].cells[sel.c] } : null

  return (
    <section className="bg-white rounded-2xl shadow-sm overflow-hidden" aria-label="Attendance sheet">
      <div className="px-4 pt-3 pb-2 flex flex-wrap items-end gap-2 border-b border-gray-100">
        <div className="mr-auto">
          <h3 className="text-sm font-semibold text-gray-700">{viewAll ? 'Team attendance' : 'Your attendance'}</h3>
          <p className="text-[11px] text-gray-400">
            {canRecord
              ? 'Click a cell, or use the arrow keys and type P, A, L or E.'
              : `View only. ${recorders[0].toUpperCase()}${recorders.slice(1)} take attendance.`}
          </p>
        </div>
        <label className="text-[11px] text-gray-500 flex flex-col">From
          <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)}
            className="mt-0.5 px-2 py-1 rounded-lg border border-gray-200 text-xs text-gray-700" />
        </label>
        <label className="text-[11px] text-gray-500 flex flex-col">To
          <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)}
            className="mt-0.5 px-2 py-1 rounded-lg border border-gray-200 text-xs text-gray-700" />
        </label>
        {viewAll && (
          <label className="text-[11px] text-gray-500 flex flex-col">Subteam
            <select value={subteam} onChange={e => setSubteam(e.target.value)}
              className="mt-0.5 px-2 py-1 rounded-lg border border-gray-200 text-xs text-gray-700 bg-white">
              {SUBTEAMS.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
          </label>
        )}
        {(from || to) && (
          <button onClick={() => { setFrom(''); setTo('') }} className="text-[11px] text-gray-400 hover:text-gray-600 underline pb-1.5">All dates</button>
        )}
        <button onClick={download} disabled={rows.length === 0 || columns.length === 0}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 transition-colors text-gray-800">
          <Download size={13} /> Download CSV
        </button>
      </div>

      {canRecord && selected && (
        <div className="px-4 py-2 flex flex-wrap items-center gap-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-600">
          <span className="font-semibold">{selected.row.name}</span>
          <span className="text-gray-400">{weekday(selected.cell.session.session_date)} {shortDate(selected.cell.session.session_date)}</span>
          {CODES.map(code => (
            <button key={code} onClick={() => setCell(sel.r, sel.c, code)}
              className={`px-2.5 py-1 rounded-md font-bold ${CELL_COLORS[code]} ${selected.cell.code === code ? 'ring-2 ring-gray-500' : ''}`}
              title={CODE_LABELS[code]}>
              {code}
            </button>
          ))}
          {saving > 0 && <span className="text-gray-400">Saving…</span>}
        </div>
      )}
      {error && <p role="alert" className="px-4 py-2 text-xs text-red-600 bg-red-50 border-b border-red-100">{error}</p>}

      {columns.length === 0 || rows.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-8">
          {columns.length === 0 ? 'No meetings in these dates.' : 'Nobody to show for this subteam.'}
        </p>
      ) : (
        <div ref={scroller} className="overflow-auto max-h-[65vh]" onKeyDown={onKeyDown}>
          <table ref={tableRef} role="grid" aria-readonly={!canRecord} className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th scope="col" className="sticky top-0 left-0 z-30 bg-gray-100 text-left px-3 py-1.5 font-semibold text-gray-600 border-b border-r border-gray-200 min-w-[9rem]">Name</th>
                {columns.map(s => (
                  <th key={s.id} scope="col" title={s.notes || undefined}
                    className="sticky top-0 z-20 bg-gray-100 px-1.5 py-1 font-semibold text-gray-600 border-b border-gray-200 text-center whitespace-nowrap">
                    <div className="text-[10px] font-normal text-gray-400">{weekday(s.session_date)}</div>
                    {shortDate(s.session_date)}
                  </th>
                ))}
                {['P', 'L', 'A', 'E', '%'].map((h, i) => (
                  <th key={h} scope="col" className={`sticky top-0 z-20 bg-gray-200 px-2 py-1.5 font-semibold text-gray-600 border-b border-gray-300 text-center ${i === 0 ? 'border-l' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={row.name}>
                  <th scope="row" className="sticky left-0 z-10 bg-white text-left px-3 py-1 font-medium text-gray-700 border-b border-r border-gray-100 whitespace-nowrap">
                    {viewAll && onOpenPerson
                      ? <button onClick={() => onOpenPerson(row.name)} className="hover:underline text-left">{row.name}</button>
                      : row.name}
                  </th>
                  {row.cells.map((cell, c) => {
                    const isSel = sel && sel.r === r && sel.c === c
                    return (
                      <td key={cell.session.id} className="border-b border-gray-100 p-0 text-center">
                        <button
                          data-cell={`${r}-${c}`}
                          tabIndex={isSel || (!sel && r === 0 && c === columns.length - 1) ? 0 : -1}
                          onClick={() => onCellClick(r, c)}
                          onFocus={() => { if (!isSel) setSel({ r, c }) }}
                          aria-label={`${row.name}, ${cell.session.session_date}: ${CODE_LABELS[cell.code] || 'not marked'}`}
                          className={`w-9 h-7 font-bold outline-none ${CELL_COLORS[cell.code]} ${isSel ? 'ring-2 ring-inset ring-brand-blue-dark' : ''} ${canRecord ? 'cursor-pointer' : 'cursor-default'}`}
                        >
                          {cell.code || '·'}
                        </button>
                      </td>
                    )
                  })}
                  <td className="border-b border-l border-gray-200 px-2 text-center font-semibold text-gray-700 bg-gray-50">{row.totals.P + row.totals.L}</td>
                  <td className="border-b border-gray-200 px-2 text-center text-gray-600 bg-gray-50">{row.totals.L}</td>
                  <td className="border-b border-gray-200 px-2 text-center text-gray-600 bg-gray-50">{row.totals.A}</td>
                  <td className="border-b border-gray-200 px-2 text-center text-gray-600 bg-gray-50">{row.totals.E}</td>
                  <td className={`border-b border-gray-200 px-2 text-center font-bold bg-gray-50 ${pctColor(row.pct)}`}>{row.pct == null ? '–' : `${row.pct}%`}</td>
                </tr>
              ))}
            </tbody>
            {viewAll && (
            <tfoot>
              <tr>
                <th scope="row" className="sticky bottom-0 left-0 z-30 bg-gray-100 text-left px-3 py-1.5 font-semibold text-gray-600 border-t border-r border-gray-200">Present</th>
                {columnTotals.map((t, i) => (
                  <td key={columns[i].id} title={`${t.present} of ${t.marked} marked`}
                    className="sticky bottom-0 z-20 bg-gray-100 border-t border-gray-200 text-center font-semibold text-gray-700 py-1.5">{t.present}</td>
                ))}
                <td colSpan={5} className="sticky bottom-0 z-20 bg-gray-200 border-t border-l border-gray-300" />
              </tr>
            </tfoot>
            )}
          </table>
        </div>
      )}
      <p className="px-4 py-2 text-[11px] text-gray-400 border-t border-gray-100 flex flex-wrap gap-x-3">
        {CODES.map(code => <span key={code}><span className={`inline-block px-1 rounded font-bold ${CELL_COLORS[code]}`}>{code}</span> {CODE_LABELS[code]}</span>)}
        <span>L counts as {DEFAULT_LATE_MIN} minutes late until the meeting screen says otherwise. % is the share of each marked meeting they were there for.</span>
      </p>
    </section>
  )
}
