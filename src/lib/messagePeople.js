// Who can be sent a message, and when a live profile change means that list
// is out of date. Plain functions, no browser or Supabase imports, so the
// server tests run them too (server/teamdocs.test.mjs).

// Guests and team (shared) logins have no Messages tab, so they are not
// offered as recipients. The server refuses them too (server/dm.js canReceive).
export const canReceive = (p) => {
  const tags = Array.isArray(p.function_tags) ? p.function_tags : []
  return p.authority_tier !== 'guest' && !tags.includes('Guest') && !tags.includes('Team')
}

// The server cuts a profile to these columns (server/teamScope.js
// PUBLIC_PROFILE) when it is another team's, and for a moment whenever it is
// looking up who the viewer is, which every change to their own row sets off.
const PUBLIC_COLUMNS = ['id', 'display_name', 'team_number', 'avatar_url']
const isShortened = (row) => Object.keys(row).every((k) => PUBLIC_COLUMNS.includes(k))

const positions = (p) => JSON.stringify(Array.isArray(p.function_tags) ? [...p.function_tags].sort() : [])

// Does this live change to profiles mean the people must be loaded again?
//   people  the list as it is now (MessagesContext)
//   change  { eventType, new, old }, as supabase-js hands it over
//   me      the viewer's id
//   onTeam  whether the changed row is on the viewer's team (teamScope.js rowIsMine)
// Every open app saves a "last seen" time every 30 seconds, so a change that
// touches nothing the list shows has to answer no.
export function peopleNeedReload(people, change, me, onTeam) {
  const deleted = change?.eventType === 'DELETE'
  const row = deleted ? change.old : change?.new
  if (!row?.id) return false
  const id = String(row.id)
  const listed = people.find((p) => String(p.id) === id)
  if (deleted) return !!listed

  // A shortened row says nothing about positions, so it is never read as
  // having none. The viewer's own always comes that way, "last seen" included.
  const shortened = isShortened(row)
  if (shortened && id === String(me)) return false
  if (shortened || !onTeam) return !!listed

  // The same rule the list is made with (MessagesContext loadPeople).
  const belongs = !!row.display_name && canReceive(row)
  if (!listed || !belongs) return belongs !== !!listed
  return row.display_name !== listed.display_name
    || (row.avatar_url || '') !== (listed.avatar_url || '')
    || (row.authority_tier || '') !== (listed.authority_tier || '')
    || positions(row) !== positions(listed)
}
