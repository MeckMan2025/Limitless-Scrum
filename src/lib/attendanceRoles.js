// Who takes attendance: starts and closes meetings, marks people present,
// absent, late or excused, and corrects it afterwards.
//
// The Team Lead, the Project Manager and the Business Lead, and their co-leads.
// Everyone else, Co-Founders, mentors, coaches and the other leads included, can look
// but not change it. The team server applies the same list to every write to
// the attendance tables (server/attendanceRules.js), so the two can't drift.

export const RECORDING_TAGS = ['Team Lead', 'Project Manager', 'Co-Project Manager', 'Business Lead', 'Co-Business Lead', 'Presentation Lead']

// Tables only those roles may write. Absence notices aren't here: members file
// their own.
export const ATTENDANCE_TABLES = ['attendance_sessions', 'attendance_records']

// Who takes attendance, in words, built from RECORDING_TAGS so the copy
// can't drift from the rule: "the Team Lead, the Project Manager and the
// Business Lead (and their co-leads)".
const LEADS = RECORDING_TAGS.filter(t => !t.startsWith('Co-'))
const HAS_CO = RECORDING_TAGS.some(t => t.startsWith('Co-'))
const listed = LEADS.map(t => `the ${t}`)
export const RECORDERS_TEXT = (listed.length > 1 ? `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}` : listed[0])
  + (HAS_CO ? ' (and their co-leads)' : '')

export function hasRecordingRole(functionTags) {
  return Array.isArray(functionTags) && functionTags.some(t => RECORDING_TAGS.includes(t))
}
