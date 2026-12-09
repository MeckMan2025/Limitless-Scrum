// What an invitation (approved_emails.role) gives a new account at sign-up.
// Shared by the app (UserContext, User Management, ProfileView) and the
// server (server/profiles-rule.js), so both read it the same way.
//
// .role is comma-separated. Most entries are roles (tags): "Programming,CAD".
// Three words are access levels, not roles, and never become tags:
//   member    the plain default
//   teammate  what User Management's "Member" choice writes
//   guest     what its "Guest" choice writes: the Guest role, limited access
// Before this, "teammate" and "guest" turned into tags of those names, and a
// guest invitation made a full teammate.

const LEVELS = ['member', 'teammate', 'guest']

export function inviteRoles(role) {
  const words = String(role ?? '').split(',').map((r) => r.trim()).filter(Boolean)
  const lower = words.map((w) => w.toLowerCase())
  const tags = words.filter((w) => !LEVELS.includes(w.toLowerCase()))
  if (lower.includes('guest') && !tags.includes('Guest')) tags.push('Guest')
  const onlyGuest = tags.length === 1 && tags[0] === 'Guest'
  const tier = onlyGuest ? 'guest' : (tags.length > 0 || lower.includes('teammate') ? 'teammate' : 'guest')
  return { tags, tier }
}
