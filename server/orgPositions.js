// The positions a team's Admins added to its Org Chart (Settings › Org chart),
// which may be given like the built-in roles: on profiles (profiles-rule.js),
// invitations (invites-rule.js) and new accounts (functions.js).
//
// They are in the team's shared document 'org_chart' (teamDocs.js), ours under
// its plain id and a visiting team's under 'org_chart@<number>'. Each name is
// checked again here, not only when it was saved, so a reserved one
// ("FullAccess", say) is never given, however it got into the document.

import { pool, readTable } from './db.js'
import { ownPositions } from '../src/lib/orgChartRules.js'

// team: the team's number, or null for ours (functions.js teamKey).
export async function teamPositions(team) {
  const id = team === null ? 'org_chart' : `org_chart@${team}`
  const row = (await readTable(pool, 'scouting_schedule', new URLSearchParams({ id: `eq.${id}` })))
    .find((r) => String(r.id) === id)
  return ownPositions(row?.data).map((p) => p.tag)
}
