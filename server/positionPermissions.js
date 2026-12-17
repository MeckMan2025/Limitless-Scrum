// What our Admins changed about what each position can do (Settings › Position
// permissions), as the server reads it. The rule that uses it is hasPermission
// in src/lib/permissionRules.js; who may write it is in teamDocs.js.
//
// Imports only db.js: teamScope.js needs this, and nearly everything needs
// teamScope.js.

import { pool, readTable } from './db.js'

const DOC = 'position_permissions'

// The document, or {} when nobody has changed anything. Ours only: for anyone
// on a visiting team, a team login or a guest, callerScope doesn't ask.
export async function savedPermissions(db = pool) {
  const row = (await readTable(db, 'scouting_schedule', new URLSearchParams({ id: `eq.${DOC}` })))
    .find((r) => String(r.id) === DOC)
  return row?.data ?? {}
}
