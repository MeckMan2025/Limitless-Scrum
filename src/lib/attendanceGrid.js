// The attendance spreadsheet: people down the side, meetings across the top.
//
// Pure functions over the rows the Attendance page already loads, so the grid,
// its totals and the CSV download all come from one place and agree.

import { presencePct } from './attendanceTiming.js'
import { excludedFromAttendance, excludedAttName } from './attendanceRoster.js'
import { DEPARTMENTS, DRIVE_TEAM_ROLES } from '../data/orgRoles.js'

// What a cell shows. Late is a present record with minutes late on it: the
// minutes are what the attendance % already uses, so L is not a fourth status.
export const CODES = ['P', 'A', 'L', 'E']
export const CODE_LABELS = { P: 'Present', A: 'Absent', L: 'Late', E: 'Excused' }

// How many minutes late an L means when nobody has typed a number yet. The
// exact minutes can be changed on the meeting's own screen.
export const DEFAULT_LATE_MIN = 15

export function cellCode(record) {
  if (!record) return ''
  if (record.status === 'present') return Number(record.late_min) > 0 ? 'L' : 'P'
  if (record.status === 'absent') return 'A'
  if (record.status === 'excused') return 'E'
  return ''
}

// The fields a key press writes to a record.
export function patchForCode(code, record) {
  if (code === 'P') return { status: 'present', late_min: 0 }
  if (code === 'L') return { status: 'present', late_min: Number(record?.late_min) > 0 ? Number(record.late_min) : DEFAULT_LATE_MIN }
  if (code === 'A') return { status: 'absent' }
  if (code === 'E') return { status: 'excused' }
  return null
}

// Subteams, the same groups as the role pickers and the Org Chart, built from
// the role catalog (data/orgRoles.js) so a role added there is counted here:
// Business (with Media), Mechanical (with Pit Crew; key 'hardware' as on the
// boards), Software (with Strategy/Scouting) and the Drive Team. Leads sit in
// the department they lead as well as in Leadership. Tags are what's stored;
// the labels people see come from roleLabel().
export const SUBTEAMS = [
  { key: 'all', label: 'Everyone', tags: null },
  { key: 'leadership', label: 'Leadership', tags: ['Co-Founder', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
    'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead', 'Presentation Lead', 'Co-Presentation Lead'] },
  ...DEPARTMENTS.map(d => ({ key: d.key, label: d.label, tags: [d.leadTag, d.coLeadTag, ...d.roles.map(r => r.tag)] })),
  { key: 'drive', label: 'Drive Team', tags: DRIVE_TEAM_ROLES.map(r => r.tag) },
]

export const recordKey = (sessionId, name) => `${sessionId}|${name}`

// Everything the grid shows.
//   sessions, records, profiles: as loaded (profiles need display_name,
//     function_tags and authority_tier).
//   from, to: 'YYYY-MM-DD' or '' for open-ended.
//   subteam: a SUBTEAMS key.
//   only: a name, to show just that person's row (members see only their own).
export function buildGrid({ sessions = [], records = [], profiles = [], from = '', to = '', subteam = 'all', only = null }) {
  const columns = sessions
    .filter(s => s?.session_date && (!from || s.session_date >= from) && (!to || s.session_date <= to))
    .sort((a, b) => a.session_date.localeCompare(b.session_date) || String(a.created_at || '').localeCompare(String(b.created_at || '')))

  const byKey = new Map()
  for (const r of records) {
    const k = recordKey(r.session_id, r.username)
    if (!byKey.has(k)) byKey.set(k, r)
  }

  const tagsOf = new Map()
  const excluded = new Set()
  for (const p of profiles) {
    if (!p?.display_name) continue
    if (excludedFromAttendance(p) || p.authority_tier === 'guest') excluded.add(p.display_name)
    else tagsOf.set(p.display_name, p.function_tags || [])
  }
  // People with records but no profile any more still have a history.
  const names = new Set(tagsOf.keys())
  for (const r of records) {
    if (r.username && !excluded.has(r.username) && !excludedAttName(r.username)) names.add(r.username)
  }

  const group = SUBTEAMS.find(g => g.key === subteam)
  const inGroup = (name) => !group?.tags || (tagsOf.get(name) || []).some(t => group.tags.includes(t))

  const rows = [...names]
    .filter(n => (only == null || n === only) && inGroup(n))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(name => {
      const cells = columns.map(s => {
        const record = byKey.get(recordKey(s.id, name)) || null
        return { session: s, record, code: cellCode(record) }
      })
      const totals = { P: 0, L: 0, A: 0, E: 0 }
      for (const c of cells) if (c.code) totals[c.code]++
      // The same rate as everywhere else in the app: the average share of each
      // meeting they were there for, over the meetings they were marked for.
      const marked = cells.filter(c => c.code)
      const pct = marked.length
        ? Math.round(marked.reduce((sum, c) => sum + presencePct(c.record, c.session), 0) / marked.length)
        : null
      return { name, cells, totals, marked: marked.length, pct }
    })

  const columnTotals = columns.map((s, i) => {
    let present = 0, marked = 0
    for (const r of rows) {
      const code = r.cells[i].code
      if (code) marked++
      if (code === 'P' || code === 'L') present++
    }
    return { present, marked }
  })

  return { columns, rows, columnTotals }
}

// A cell that starts with = + - @ is a formula to Excel; a leading ' keeps it
// text. Quotes are doubled, and every cell is quoted.
function csvCell(v) {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

// The grid as a CSV that Excel opens as a sheet (the byte-order mark tells it
// the file is UTF-8, so names with accents survive).
export function gridCsv({ columns, rows, columnTotals }) {
  const header = ['Name', ...columns.map(s => s.session_date), 'Present', 'Late', 'Absent', 'Excused', 'Attendance %']
  const body = rows.map(r => [
    r.name,
    ...r.cells.map(c => c.code),
    r.totals.P + r.totals.L, r.totals.L, r.totals.A, r.totals.E,
    r.pct == null ? '' : r.pct,
  ])
  const footer = ['Present', ...columnTotals.map(t => t.present), '', '', '', '', '']
  return '﻿' + [header, ...body, footer].map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
