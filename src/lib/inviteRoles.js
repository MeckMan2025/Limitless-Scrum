// What an invitation (approved_emails.role) gives a new account at sign-up.
// Shared by the app (UserContext, User Management, ProfileView) and the
// server (server/profiles-rule.js), so both read it the same way.
//
// .role is comma-separated. Most entries are roles (tags): "Programming,CAD".
// Three words are access levels, not roles, and never become tags:
//   member    what `cli.js approve <email>` writes with no roles: a member
//   teammate  what User Management's "Member" choice writes: the same
//   guest     what its "Guest" choice writes: the Guest role, limited access
// Only "guest" (or the Guest role alone) gives guest access. An empty role
// is no invitation at all, so it gives guest access too: nothing is assumed.
// Before this, "teammate" and "guest" turned into tags of those names, and a
// guest invitation made a full teammate.

const LEVELS = ['member', 'teammate', 'guest']

export function inviteRoles(role) {
  const words = String(role ?? '').split(',').map((r) => r.trim()).filter(Boolean)
  const lower = words.map((w) => w.toLowerCase())
  const tags = words.filter((w) => !LEVELS.includes(w.toLowerCase()))
  if (lower.includes('guest') && !tags.includes('Guest')) tags.push('Guest')
  const onlyGuest = tags.length === 1 && tags[0] === 'Guest'
  const member = tags.length > 0 || lower.includes('teammate') || lower.includes('member')
  const tier = onlyGuest || !member ? 'guest' : 'teammate'
  return { tags, tier }
}

// An account a lead makes from an invitation (admin-create-user): the same
// roles and access a sign-up from it gets, plus 'lead', the old full-lead
// flag, which is the profile's role and never a role tag.
export function accountRoles(role) {
  const words = String(role ?? '').split(',').map((r) => r.trim()).filter(Boolean)
  const { tags, tier } = inviteRoles(words.filter((r) => r !== 'lead').join(',') || 'member')
  return { role: words.includes('lead') ? 'lead' : 'member', tags, tier }
}
