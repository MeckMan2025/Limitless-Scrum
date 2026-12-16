// Who may write attendance: the same rule the app shows (src/lib/attendanceRoles.js),
// applied here so it holds for every request, not only the ones the app sends.
//
// Reads and writes reach only your own team's attendance (teamScope.js). Writes
// (POST, PATCH, DELETE) to the attendance tables come only from accounts holding
// a position that takes attendance: the recording roles, unless our Admins
// changed it (the 'attendance' permission, src/lib/permissionRules.js). The
// badge kiosk needs nothing extra: it runs signed in as the person who opened it.

import { ATTENDANCE_TABLES, recordersText } from '../src/lib/attendanceRoles.js'
import { hasPermission, positionsWith } from '../src/lib/permissionRules.js'
import { callerScope } from './teamScope.js'

const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

// null when the request may go ahead; otherwise the refusal to send back. The
// positions are the stored profile's (callerScope), never anything the request
// says about itself.
export async function attendanceWriteRefusal(method, table, claims) {
  if (!WRITES.has(method) || !ATTENDANCE_TABLES.includes(table)) return null
  const me = await callerScope(claims)
  if (hasPermission(me?.tags, 'attendance', me?.permissions)) return null
  return {
    status: 403,
    body: {
      code: '42501',
      message: `Only ${recordersText(positionsWith('attendance', me?.permissions))} can take or change attendance.`,
      details: null,
      hint: null,
    },
    headers: {},
  }
}
