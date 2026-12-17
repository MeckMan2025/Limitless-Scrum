// What a team's Admins set in its Org Chart (Settings › Org chart) that
// decides which positions may be given, and by whom: on profiles
// (profiles-rule.js), invitations (invites-rule.js) and new accounts
// (functions.js).
//
//   - The positions they added, which may be given like the built-in roles.
//   - The positions they protected, which only Admins, the people who hold
//     them and the people above them give or take (src/lib/protectedPositions.js).
//
// They are in the team's shared document 'org_chart' (teamDocs.js), ours under
// its plain id and a visiting team's under 'org_chart@<number>'. Each name is
// checked again here, not only when it was saved, so a reserved one
// ("FullAccess", say) is never given, however it got into the document.

import { pool, readTable } from './db.js'
import { ownPositions, protectedTags } from '../src/lib/orgChartRules.js'
import { protectedChanges, mayChangeProtected, protectedMessage } from '../src/lib/protectedPositions.js'

// team: the team's number, or null for ours (functions.js teamKey).
async function savedChart(team) {
  const id = team === null ? 'org_chart' : `org_chart@${team}`
  const row = (await readTable(pool, 'scouting_schedule', new URLSearchParams({ id: `eq.${id}` })))
    .find((r) => String(r.id) === id)
  return row?.data
}

export const teamPositions = async (team) => ownPositions(await savedChart(team)).map((p) => p.tag)
export const teamProtected = async (team) => protectedTags(await savedChart(team))

// Why this caller may not make this change to someone's positions, or null.
//   who             functions.js authorizeAdmin's answer
//   before, after   { team, tags }: the team they are on and the positions they hold
// On another team the same position is another one, with that team's own list:
// moving someone takes their positions away on the old team and gives them on
// the new, so a change of team can't be used to get around the rule.
export async function protectedRefusal(who, before, after) {
  // A visiting team's main account runs its own roster without this limit,
  // and an Admin may always.
  if (who.team || who.tags.includes('Co-Founder')) return null
  let moved
  if (before.team === after.team) {
    if (JSON.stringify(before.tags) === JSON.stringify(after.tags)) return null
    moved = protectedChanges(await teamProtected(after.team), before.tags, after.tags)
  } else {
    moved = [...new Set([
      ...protectedChanges(await teamProtected(before.team), before.tags, []),
      ...protectedChanges(await teamProtected(after.team), [], after.tags),
    ])]
  }
  const refused = moved.filter((t) => !mayChangeProtected(who, t))
  return refused.length ? protectedMessage(refused) : null
}
