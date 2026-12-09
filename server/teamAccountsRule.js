// Who may write team_accounts.
//
// A row there makes its user_id a team's controller, with full_access the
// power to create, reset and delete that team's accounts (functions.js
// authorizeAdmin). Anyone signed in could write one for themselves. Now only
// our own account admins write it (User Management's Teams tab, which a
// visiting team's controller never sees): everyone else gets 403. Reading is
// unchanged; the app looks up who controls what.

import { authorizeAdmin } from './functions.js'

const deny = (message) => ({ status: 403, body: { code: '42501', message, details: null, hint: null }, headers: {} })

// null to go ahead, or the response to send.
export async function guardTeamAccounts(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') return null
  const who = await authorizeAdmin(claims)
  if (!who || who.team) return deny("Only our account admins can add or change a team's account")
  return null
}
