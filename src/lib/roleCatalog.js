// Which role tags may be given: the role catalog (src/data/orgRoles.js, the
// same list as the role pickers) and 'Team', which marks a visiting team's
// login. Anything else, 'Admin' say, would grant nothing but could be shown
// like a real role ('Co-Founder' is shown as Admin), so it is refused when
// it is newly given. Tags a profile or invitation already holds (from
// before this check) stay, so those can still be edited.
// Shared by the server's rules (profiles, invitations, account creation and
// the CLI) so they agree. `extra` is the positions the team's Admins added
// (server/orgPositions.js); without it only the built-in roles count.

import { PICKER_ROLES } from '../data/orgRoles.js'

export const KNOWN_TAGS = new Set([...PICKER_ROLES, 'Team'])

// Words in an invitation's or a new account's role list that are access
// levels or the full-lead flag, not role tags (inviteRoles.js).
const NOT_TAGS = new Set(['member', 'teammate', 'guest', 'lead'])

// The tags in `after` that aren't in the catalog and weren't in `before`.
export function newUnknownTags(before, after, extra = []) {
  const had = new Set(Array.isArray(before) ? before : [])
  return (Array.isArray(after) ? after : []).filter((t) => !KNOWN_TAGS.has(t) && !had.has(t) && !extra.includes(t))
}

// The same for role lists written as text ("Programming, CAD"), as
// invitations and admin-create-user carry them.
const words = (role) => String(role ?? '').split(',').map((r) => r.trim()).filter((r) => r && !NOT_TAGS.has(r.toLowerCase()))
export const newUnknownRoles = (before, after, extra = []) => newUnknownTags(words(before), words(after), extra)

// The answer when some are refused.
export const unknownMessage = (tags) =>
  `${tags.map((t) => `"${t}"`).join(', ')} ${tags.length === 1 ? 'is not a role' : 'are not roles'} in the team's role list`
