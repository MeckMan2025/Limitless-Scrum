// Who takes attendance: starts and closes meetings, marks people present,
// absent, late or excused, and corrects it afterwards.
//
// The Team Lead, the Project Manager and the Business Lead, and their co-leads,
// unless an Admin changed it (Settings › Position permissions: 'attendance' in
// permissionRules.js, which starts from this list). Everyone else, Co-Founders,
// mentors, coaches and the other leads included, can look but not change it.
// The team server applies the same rule to every write to the attendance
// tables (server/attendanceRules.js), so the two can't drift.

import { roleLabel } from '../data/orgRoles.js'

export const RECORDING_TAGS = ['Team Lead', 'Project Manager', 'Co-Project Manager', 'Business Lead', 'Co-Business Lead', 'Presentation Lead']

// Tables only those roles may write. Absence notices aren't here: members file
// their own.
export const ATTENDANCE_TABLES = ['attendance_sessions', 'attendance_records']

const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

// Who takes attendance, in words, built from RECORDING_TAGS so the copy
// can't drift from the rule: "the Team Lead, the Project Manager and the
// Business Lead (and their co-leads)".
const LEADS = RECORDING_TAGS.filter(t => !t.startsWith('Co-'))
const HAS_CO = RECORDING_TAGS.some(t => t.startsWith('Co-'))
const RECORDERS_TEXT = inWords(LEADS.map(t => `the ${t}`)) + (HAS_CO ? ' (and their co-leads)' : '')

// The same for the positions that take it now, which an Admin may have changed:
// recordersText(positionsWith('attendance', saved)), permissionRules.js. (They
// are passed in because that file reads the list above.)
export function recordersText(positions) {
  if (positions.length === RECORDING_TAGS.length && RECORDING_TAGS.every(t => positions.includes(t))) return RECORDERS_TEXT
  return positions.length ? inWords(positions.map(t => `the ${roleLabel(t)}`)) : 'people in a position an Admin picks'
}
