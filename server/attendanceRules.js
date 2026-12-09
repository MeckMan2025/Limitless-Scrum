// Who may write attendance: the same rule the app shows (src/lib/attendanceRoles.js),
// applied here so it holds for every request, not only the ones the app sends.
//
// Reads stay open to every signed-in person, as before. Writes (POST, PATCH,
// DELETE) to the attendance tables come only from accounts whose profile
// function_tags include a recording role. The badge kiosk needs nothing extra:
// it runs signed in as the person who opened it.

import { pool, readTable } from './db.js'
import { ATTENDANCE_TABLES, hasRecordingRole as tagsRecord } from '../src/lib/attendanceRoles.js'

const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

// Does this sign-in hold a recording role? Read from the stored profile, never
// from anything the request says about itself.
export async function hasRecordingRole(claims) {
  if (!claims?.sub) return false
  const rows = await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` }))
  const me = rows.find((r) => String(r.id) === String(claims.sub))
  return tagsRecord(me?.function_tags)
}

// null when the request may go ahead; otherwise the refusal to send back.
export async function attendanceWriteRefusal(method, table, claims) {
  if (!WRITES.has(method) || !ATTENDANCE_TABLES.includes(table)) return null
  if (await hasRecordingRole(claims)) return null
  return {
    status: 403,
    body: {
      code: '42501',
      message: 'Only the Project Manager, Business Lead and their co-leads can take or change attendance.',
      details: null,
      hint: null,
    },
    headers: {},
  }
}
