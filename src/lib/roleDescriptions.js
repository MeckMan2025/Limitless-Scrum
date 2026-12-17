import { teamDoc } from './teamDoc'
import { HOME_TEAM_NUMBER } from '../data/team'
import { ROLE_DESC } from '../data/orgRoles'
import { ROLE_GUIDE } from '../data/roleGuide'
import { ownPositionDesc } from './orgChart'

// The team's own wording for its roles (Settings › Role descriptions), over
// the built-in defaults (orgRoles.js ROLE_DESC, roleGuide.js ROLE_GUIDE).
//
// Each team keeps its own copy, as every team settings document does: ours is
// 'role_descriptions', a visiting team's 'role_descriptions@<team number>'
// (teamScope.js storedDocId), changed by that team's leads only
// (server/teamDocs.js). Its data: { [role]: { desc, summary, objectives,
// sources } }, any of them left out meaning "the default"; saving null for a
// role puts it all back.
//
//   roleDesc(tag)            the short description: the team's, or the default;
//                            a position an Admin added has its own (orgChart.js)
//   roleGuide()              ROLE_GUIDE with the team's wording laid over it
//   useRoleDescriptions()    in a screen: re-renders when the team's copy
//                            changes; returns { overrides, save, reset }

const docs = {}
const myTeam = () => {
  let n = ''
  try { n = window.localStorage.getItem('scrum-team-number') || '' } catch { n = '' }
  return String(n).trim() || HOME_TEAM_NUMBER
}
// One per team signed in on this device, so a cached copy is never another team's.
const docFor = (team = myTeam()) =>
  (docs[team] ||= teamDoc('role_descriptions', `scrum-role-descriptions-${team}`))

const filled = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim() !== '')
const over = () => docFor().get()

export const roleDesc = (tag) => {
  const own = ownPositionDesc(tag)
  if (own !== undefined) return own
  const d = over()[tag]?.desc
  return filled(d) ? d : ROLE_DESC[tag]
}

export const roleGuide = () => {
  const o = over()
  return ROLE_GUIDE.map(g => ({
    ...g,
    roles: g.roles.map(r => {
      const mine = o[r.name] || {}
      const out = { ...r }
      for (const k of ['summary', 'objectives', 'sources']) if (filled(mine[k])) out[k] = mine[k]
      return out
    }),
  }))
}

export function useRoleDescriptions() {
  const doc = docFor()
  const overrides = doc.use()
  return {
    overrides,
    // Only what changed for this role; an empty field goes back to the default.
    save: (role, fields) => doc.set({
      [role]: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, filled(v) ? v : null])),
    }),
    reset: (role) => doc.set({ [role]: null }),
  }
}
