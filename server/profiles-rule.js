// Who may write which profile, at /rest/v1/profiles.
//
// A profile decides what its owner may do: function_tags make a lead or a
// Co-Founder, the team number decides whose rows they see, a badge marks them
// present. So the REST layer, which otherwise lets any signed-in person write
// any row, asks here first for this one table (one line in rest.js).
//
//   - Your own profile: name, bio, status, preferences and the like, yes. The
//     fields that grant power (POWER below), no: 403. Two exceptions keep the
//     app's own flows working: clearing must_change_password after you set a
//     new password, and taking the role your invitation gave you at sign-up.
//   - A brand-new profile for yourself (sign-up): its powers are what your
//     invitation (approved_emails) gave you, whatever the request says.
//   - Anyone else's profile: account admins only, as functions.js's
//     authorizeAdmin defines them (and a visiting team's controller, for their
//     own team). Admins may change roles on others and on themselves; handing
//     out role 'lead' stays with mentors, coaches and co-founders, as in
//     admin-create-user, and so does giving or taking away the senior tags
//     (Co-Founder, Mentor, Coach), from anyone including themselves. A
//     position the team's Admins protected is given or taken away only by
//     them, its holders and those above it (orgPositions.js), also on your
//     own profile and when someone changes team.
//   - Never a change that leaves the team with no account admin at all.
//   - No deletes through REST: User Management deletes through
//     /functions/v1/admin-delete-user.
//   - A new display name may not be someone else's. (Names grant nothing:
//     Co-Founder comes only from the tag.)

import { pool, readTable } from './db.js'
import { approvedRole } from './auth.js'
import { callerScope, matchRows } from './teamScope.js'
import { parsePrefer, conflictColumns, upsertTarget, insertClash } from './restWrite.js'
import { inviteRoles } from '../src/lib/inviteRoles.js'
import { newUnknownTags, unknownMessage } from '../src/lib/roleCatalog.js'
import { ADMIN_TAGS, SENIOR_TAGS, teamKey, isTeamLogin, authorizeAdmin } from './functions.js'
import { teamPositions, protectedRefusal } from './orgPositions.js'

// Fields that grant power or reach. Must cover everything UserContext.jsx,
// usePermissions.js and functions.js read to decide what someone may do.
export const POWER = [
  'function_tags', 'role', 'secondary_roles', 'authority_tier', 'is_authority_admin',
  'primary_role_label', 'team_number', 'extra_teams', 'must_change_password', 'badge_id',
]

const deny = (message, status = 403) => ({
  status, body: { code: status === 409 ? '23505' : status === 400 ? '22023' : '42501', message, details: null, hint: null }, headers: {},
})
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const tagsOf = (row) => (Array.isArray(row?.function_tags) ? row.function_tags : [])
const normName = (s) => String(s ?? '').trim().toLowerCase()

// What an invitation gave this address: its role string, the tags in it, and
// the team it invites them to (a visiting team's controller sets one).
async function invited(email) {
  const role = await approvedRole(email)
  const { tags, tier } = inviteRoles(role)
  const addr = String(email || '').trim().toLowerCase()
  const row = (await readTable(pool, 'approved_emails')).find((r) => String(r.email || '').trim().toLowerCase() === addr)
  return { role: role || 'member', tags, tier, team: teamKey(row?.team_number) }
}

async function emailsById() {
  const { rows } = await pool.query('select id, email from auth_users')
  return new Map(rows.map((r) => [String(r.id), r.email]))
}

// An account admin of the home team, the way authorizeAdmin counts one.
const isHomeAdmin = (p, email) => {
  const tags = tagsOf(p)
  return teamKey(p.team_number) === null && !isTeamLogin(tags, email)
    && (p.role === 'lead' || tags.some((t) => ADMIN_TAGS.includes(t)))
}

// Refuse if these changes would leave no home account admin.
async function keepsAnAdmin(all, changed) {
  const emails = await emailsById()
  const before = all.filter((p) => isHomeAdmin(p, emails.get(String(p.id)))).length
  if (before === 0) return null
  const after = all.map((p) => changed.get(String(p.id)) || p)
    .filter((p) => isHomeAdmin(p, emails.get(String(p.id)))).length
  return after === 0
    ? deny('That would leave the team with no account admin (Admin, Mentor, Coach or another lead role). Give someone else an admin role first.')
    : null
}

function nameAllowed(all, row, next) {
  if (!('display_name' in next) || normName(next.display_name) === normName(row?.display_name)) return null
  const name = normName(next.display_name)
  if (name && all.some((p) => String(p.id) !== String(next.id ?? row?.id) && normName(p.display_name) === name)) {
    return deny('Someone already has that name. Add an initial or a nickname to tell you apart.', 409)
  }
  return null
}

// May `who` (authorizeAdmin's answer) change the powers of `target` to `next`?
function adminMay(who, target, next) {
  if (who.team) {
    if (teamKey(target?.team_number) !== who.team) return deny("You can only change your own team's members")
    if ('team_number' in next && teamKey(next.team_number) !== who.team) return deny("You can only put people on your own team")
  }
  if (!who.isSenior) {
    if (next.role === 'lead' && target?.role !== 'lead') return deny('Only a mentor, coach or admin can make someone a full lead')
    if ('function_tags' in next) {
      const before = tagsOf(target), after = tagsOf(next)
      const moved = SENIOR_TAGS.filter((t) => before.includes(t) !== after.includes(t))
      if (moved.length) return deny(`Only a mentor, coach or admin can give or remove ${moved.join(', ')}`)
    }
  }
  return null
}

// What a member's own write may change. Returns a refusal or null.
async function selfMay(row, next, email) {
  for (const f of POWER) {
    if (!(f in next) || same(next[f], row[f])) continue
    if (f === 'must_change_password' && next[f] === false) continue
    if (f === 'role') {
      const inv = await invited(email)
      if (normName(row.role || 'member') === 'member' && next.role === inv.role) continue
    }
    if (f === 'function_tags' || f === 'role' || f === 'authority_tier') {
      return deny('Only an account admin can change roles. Ask a lead in User Management, or send a role request.')
    }
    return deny(`Only an account admin can change ${f}`)
  }
  return null
}

// The answer for a write to profiles: null to go ahead (body may have been
// adjusted in place), or a response to send instead.
export async function guardProfiles(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') return null
  if (method === 'DELETE') return deny('Profiles are removed with the account, in User Management')

  const me = String(claims.sub)
  const all = await readTable(pool, 'profiles')
  const byId = new Map(all.map((p) => [String(p.id), p]))
  let who
  const admin = async () => (who === undefined ? (who = await authorizeAdmin(claims)) : who)
  const changed = new Map()
  // Where each person's team and positions stand after the writes checked so
  // far: one request can hold several for the same person.
  const standing = new Map()

  // May an admin give and take the protected positions this write does? Judged
  // on the admin's own positions as stored before the request (authorizeAdmin
  // is asked once), so nobody gives themselves the right in the same save.
  const protectedMay = async (asAdmin, id, row, next) => {
    if (!('function_tags' in next) && !('team_number' in next)) return null
    const now = standing.get(id) || { team: teamKey(row?.team_number), tags: tagsOf(row) }
    const after = {
      team: 'team_number' in next ? teamKey(next.team_number) : now.team,
      tags: 'function_tags' in next ? tagsOf(next) : now.tags,
    }
    if (id) standing.set(id, after)
    const why = await protectedRefusal(asAdmin, now, after)
    return why ? deny(why) : null
  }

  // One write of `next` over `row` (row null: a new profile).
  const check = async (row, next) => {
    const id = String(row?.id ?? next.id ?? '')
    const asAdmin = await admin()
    const touchesPower = POWER.some((f) => f in next && !same(next[f], row?.[f]))
    const signUp = !row && id === me && !asAdmin
    if (signUp) {
      // Sign-up: powers come from the invitation, nothing else.
      const inv = await invited(claims.email)
      for (const f of POWER) delete next[f]
      Object.assign(next, { function_tags: inv.tags, role: inv.role, authority_tier: inv.tier })
      if (inv.team) next.team_number = inv.team
    } else if (id === me && !asAdmin) {
      const r = await selfMay(row, next, claims.email)
      if (r) return r
    } else if (!asAdmin) {
      return deny("You can only change your own profile")
    } else if (touchesPower || id !== me) {
      const r = adminMay(asAdmin, row, next) || await protectedMay(asAdmin, id, row, next)
      if (r) return r
    }
    // Only roles from the team's list can be given (roleCatalog.js), or
    // positions added by the Admins of the team they are on, or being moved
    // to (orgPositions.js); ones a profile already holds stay. After
    // who-may-do-it, so a member still hears 403. Not at sign-up: those come
    // from the invitation, checked when it was written.
    if (!signUp && 'function_tags' in next && newUnknownTags(tagsOf(row), tagsOf(next)).length) {
      const team = teamKey('team_number' in next ? next.team_number : row?.team_number)
      const bad = newUnknownTags(tagsOf(row), tagsOf(next), await teamPositions(team))
      if (bad.length) return deny(unknownMessage(bad), 400)
    }
    const n = nameAllowed(all, row, next)
    if (n) return n
    if (touchesPower) changed.set(id, { ...(row || {}), ...next })
    return null
  }

  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : [])
    // The row each one lands on, found exactly as rest.js finds it
    // (restWrite.js), so what is checked is what gets written.
    const { upsert, ignore } = parsePrefer(req.headers.prefer)
    const cols = conflictColumns(query)
    for (const next of incoming) {
      if (!next || typeof next !== 'object') continue
      const at = upsert ? upsertTarget('profiles', all, next, cols) : -1
      const row = at >= 0 ? all[at] : null
      if (row && ignore) continue // left as it is
      if (!row && insertClash('profiles', all, next)) continue // rest.js answers 409
      // An upsert keeps the stored row's id, whatever the body says.
      const r = await check(row, row ? { ...next, id: row.id } : next)
      if (r) return r
    }
  } else if (method === 'PATCH' || method === 'PUT') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    // Matched on what the caller may see (teamScope.js matchRows), as rest.js does.
    const matched = matchRows('profiles', await readTable(pool, 'profiles', query), query, await callerScope(claims))
    for (const row of matched) {
      const r = await check(row, { ...patch, id: row.id })
      if (r) return r
    }
  }

  return changed.size ? keepsAnAdmin(all, changed) : null
}
