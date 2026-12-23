// What were Supabase Edge Functions, at /functions/v1/<name>.
//
// The account tools User Management calls (admin-create-user,
// admin-reset-password, admin-delete-user) are here in full, with the same
// rules as supabase/functions/_shared/adminAuth.ts: who may use them, and on
// whose accounts. send-push answers without doing anything: a browser can't have
// this server alert someone else's phone (push.js says what is sent).

import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { createUser, findUserByEmail, findUserById, hashPassword, MIN_PASSWORD } from './auth.js'
import { publish, sendTyping } from './realtime.js'
import { typingAudience, typingAllowed } from './dm.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { accountRoles } from '../src/lib/inviteRoles.js'
import { newUnknownRoles, unknownMessage } from '../src/lib/roleCatalog.js'
import { teamPositions, protectedRefusal } from './orgPositions.js'
import { handlePlanAction, isApproverAccountOrEmail } from './planRules.js'
import { handleNotify } from './notify.js'
import { fireDue } from './scheduled.js'
import { reportRefusal, visitReport, leaderboardRefusal, leaderboard, forgetVisits } from './appVisits.js'
import { noteActivity, sessionReport, forgetSessions } from './appSessions.js'
import { pollVoters } from './pollRules.js'
import { pushTest } from './push.js'

// Must match ACCOUNT_ADMIN_TAGS in src/hooks/usePermissions.js.
export const ADMIN_TAGS = [
  'Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead',
  'Programming Lead', 'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead',
  // The Presentation Lead has a Business co-lead's powers (Presentation is
  // under Business); a Co-Presentation Lead is a member with that title.
  'Presentation Lead',
]
// Must match SENIOR_TAGS in src/hooks/usePermissions.js.
export const SENIOR_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead']

// NULL, '' and our own number all mean the home team.
export const teamKey = (t) => {
  const s = String(t ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? null : s
}

export const isTeamLogin = (tags, email) => tags.includes('Team') || /^team\d+@teams\.radical$/i.test(email || '')

async function profileOf(id) {
  const rows = await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` }))
  return rows.find((r) => String(r.id) === String(id)) || null
}

// null: not allowed to use the account tools at all. tags and fullLead are the
// caller's positions and old full-lead flag as stored, which decide the
// protected positions they may give (orgPositions.js protectedRefusal).
export async function authorizeAdmin(caller) {
  const profile = await profileOf(caller.sub)
  const tags = profile?.function_tags || []
  const onHome = !!profile && teamKey(profile.team_number) === null && !isTeamLogin(tags, caller.email)
  const legacyLead = profile?.role === 'lead'
  const isLead = onHome && (legacyLead || tags.some((t) => ADMIN_TAGS.includes(t)))
  const isSenior = onHome && (legacyLead || tags.some((t) => SENIOR_TAGS.includes(t)))
  if (isLead) return { id: caller.sub, isLead, isSenior, team: null, tags, fullLead: legacyLead }

  const controlled = (await readTable(pool, 'team_accounts')).filter((r) => String(r.user_id) === String(caller.sub))
  const team = controlled[0]?.full_access ? teamKey(controlled[0].team_number) : null
  if (team) return { id: caller.sub, isLead: false, isSenior: false, team, tags, fullLead: legacyLead }
  return null
}

// Why this caller may not act on this account, or null if they may.
async function refuseTarget(who, userId, verb) {
  const target = await profileOf(userId)
  if (who.team) {
    if (!target || teamKey(target.team_number) !== who.team) return `You can only ${verb} your own team's members`
    return null
  }
  if (who.isSenior) return null
  const tags = target?.function_tags || []
  const controls = (await readTable(pool, 'team_accounts')).some((r) => String(r.user_id) === String(userId))
  const isProtected = target?.role === 'lead' || tags.includes('Team') || tags.some((t) => ADMIN_TAGS.includes(t)) || controls
  return isProtected ? `Only a mentor, coach or admin can ${verb} a lead's or a team's account` : null
}

// Write one profile row and tell everyone listening.
async function saveProfile(row, old) {
  await transaction(async (db) => {
    await lockTable(db, 'profiles')
    await putRow(db, 'profiles', row)
  })
  publish([{ table: 'profiles', type: old ? 'UPDATE' : 'INSERT', record: row, old_record: old || undefined }])
}

const fail = (status, error) => ({ status, body: { error } })

async function adminCreateUser(who, body) {
  const { email, password, displayName, role } = body || {}
  if (!email || !password || !displayName) return fail(400, 'email, password, and displayName are required')
  if (String(password).length < MIN_PASSWORD) return fail(400, `Password must be at least ${MIN_PASSWORD} characters`)
  // The built-in roles, and the positions added by the Admins of the team the
  // account is for (orgPositions.js).
  const unknown = newUnknownRoles('', role, await teamPositions(who.team))
  if (unknown.length) return fail(400, unknownMessage(unknown))
  // `role` is an invitation's (comma-separated) when the account is made from
  // one. A senior role, or 'lead', is only a senior lead's to give: anyone
  // else is refused, as inviting with it would be, rather than the role being
  // quietly dropped.
  const senior = String(role ?? '').split(',').map((r) => r.trim())
    .filter((r) => r === 'lead' || SENIOR_TAGS.includes(r))
  if (senior.length && !who.isSenior) return fail(403, `Only a mentor, coach or co-founder can give ${senior.join(', ')}`)
  // The roles and access a sign-up from that invitation would get
  // (inviteRoles.js accountRoles): "Programming" gives the Programming role.
  const given = accountRoles(role)
  const refused = await protectedRefusal(who, { team: who.team, tags: [] }, { team: who.team, tags: given.tags })
  if (refused) return fail(403, refused)
  const addr = String(email).toLowerCase().trim()
  if (await findUserByEmail(addr)) return fail(400, 'A user with this email address has already been registered')
  // A plan approver's address is theirs to sign up with (planRules.js), never an account made for it.
  if (await isApproverAccountOrEmail({ email: addr })) return fail(403, "That address belongs to a plan approver; it can't be given to an account here")
  const user = await createUser(addr, password)
  await saveProfile({
    id: user.id,
    display_name: String(displayName).trim(),
    role: given.role,
    authority_tier: given.tier,
    function_tags: given.tags,
    must_change_password: true,
    created_at: new Date().toISOString(),
    ...(who.team ? { team_number: who.team } : {}),
  })
  return { status: 200, body: { success: true, userId: user.id, displayName: String(displayName).trim() } }
}

async function adminResetPassword(who, body) {
  const { userId, newPassword, newEmail } = body || {}
  if (!userId || (!newPassword && !newEmail)) return fail(400, 'userId and one of newPassword or newEmail are required')
  const refusal = await refuseTarget(who, userId, 'reset passwords for')
  if (refusal) return fail(403, refusal)
  if (who.team && newEmail) return fail(403, 'Only leads can change a login email')
  if (newPassword && String(newPassword).length < MIN_PASSWORD) return fail(400, `Password must be at least ${MIN_PASSWORD} characters`)
  const user = await findUserById(userId)
  if (!user) return fail(400, 'User not found')
  // A plan approver's sign-in puts code live (planRules.js): nobody else resets
  // it from the app. On the server: node server/cli.js reset <email>.
  if (newPassword && String(userId) !== String(who.id) && await isApproverAccountOrEmail({ id: userId, email: user.email })) {
    return fail(403, "A plan approver's password is reset on the server (cli.js reset), not here")
  }
  if (newEmail) {
    const addr = String(newEmail).trim().toLowerCase()
    // A login email decides who someone is (plan approvers are bound to theirs,
    // planRules.js): only a mentor, coach or admin changes one, never their
    // own this way, and never onto or off a plan approver's account or address.
    if (String(userId) === String(who.id)) return fail(403, "You can't change your own login email here. Ask another mentor, coach or admin.")
    if (!who.isSenior) return fail(403, 'Only a mentor, coach or admin can change a login email')
    if (await isApproverAccountOrEmail({ id: userId, email: user.email }) || await isApproverAccountOrEmail({ email: addr })) {
      return fail(403, "A plan approver's login email can't be changed here, or given to another account")
    }
    const other = await findUserByEmail(addr)
    if (other && other.id !== userId) return fail(400, 'A user with this email address has already been registered')
    await pool.query('update auth_users set email = $2, updated_at = now() where id = $1', [userId, addr])
  }
  if (newPassword) {
    await pool.query('update auth_users set password_hash = $2, updated_at = now() where id = $1', [userId, await hashPassword(newPassword)])
    // The old password's sessions end with it.
    await pool.query('update auth_refresh_tokens set revoked_at = now() - interval \'1 minute\' where user_id = $1', [userId])
  }
  const old = await profileOf(userId)
  if (old) await saveProfile({ ...old, must_change_password: !!newPassword, updated_at: new Date().toISOString() }, old)
  return { status: 200, body: { success: true } }
}

// A removed member's attendance goes with them. It used to be deleted from the
// browser, but only the attendance takers may write those rows, and the person
// removing an account is often someone else.
async function purgeAttendance(profile) {
  if (!profile?.display_name) return
  const team = String(profile.team_number || '').trim()
  const mine = (r) => r.username === profile.display_name
    && (team && team !== HOME_TEAM_NUMBER ? String(r.team_number || '') === team : !r.team_number)
  const gone = await transaction(async (db) => {
    await lockTable(db, 'attendance_records')
    const rows = (await readTable(db, 'attendance_records', new URLSearchParams({ username: `eq.${profile.display_name}` }))).filter(mine)
    for (const r of rows) await deleteRow(db, 'attendance_records', r.id)
    return rows
  })
  publish(gone.map((r) => ({ table: 'attendance_records', type: 'DELETE', old_record: r })))
}

async function adminDeleteUser(who, caller, body) {
  const { userId } = body || {}
  if (!userId) return fail(400, 'userId is required')
  if (userId === caller.sub) return fail(400, 'You cannot delete your own account')
  const refusal = await refuseTarget(who, userId, 'delete')
  if (refusal) return fail(403, refusal)
  const user = await findUserById(userId)
  // Deleting a plan approver's account would free their address (planRules.js).
  if (await isApproverAccountOrEmail({ id: userId, email: user?.email })) {
    return fail(403, "A plan approver's account is removed on the server (cli.js plan-approver remove first), not here")
  }
  await pool.query('delete from auth_users where id = $1', [userId])
  const old = await profileOf(userId)
  if (old) {
    await transaction(async (db) => { await lockTable(db, 'profiles'); await deleteRow(db, 'profiles', userId) })
    publish([{ table: 'profiles', type: 'DELETE', old_record: old }])
    await purgeAttendance(old)
  }
  await forgetVisits(userId)
  await forgetSessions(userId)
  return { status: 200, body: { success: true, email: user?.email ?? null } }
}

// name is what follows /functions/v1/. claims: the signed-in person, or null.
export async function handleFunction(method, name, body, claims) {
  if (method !== 'POST') return fail(405, 'Method not allowed')
  if (!claims) return fail(401, 'Missing authorization')

  if (name === 'admin-create-user' || name === 'admin-reset-password' || name === 'admin-delete-user') {
    const who = await authorizeAdmin(claims)
    if (!who) {
      const what = { 'admin-create-user': 'create accounts', 'admin-reset-password': 'reset passwords', 'admin-delete-user': 'delete accounts' }[name]
      return fail(403, `Only leads can ${what}`)
    }
    if (name === 'admin-create-user') return adminCreateUser(who, body)
    if (name === 'admin-reset-password') return adminResetPassword(who, body)
    return adminDeleteUser(who, claims, body)
  }

  // A plan approver's buttons on the Suggestions page (planRules.js).
  if (name === 'suggestion-plan') return handlePlanAction(claims, body)
  // How often each person opens the app, for our Admins (appVisits.js).
  if (name === 'app-visits') {
    const refusal = await reportRefusal(claims)
    return refusal ? fail(403, refusal) : { status: 200, body: await visitReport() }
  }
  // The app's beat: which screen is open, on what kind of device (appSessions.js).
  // The same answer whatever happened, and it never fails the app.
  if (name === 'app-activity') {
    await noteActivity(claims, body || {}).catch((e) => console.error('analytics: could not record:', e.message))
    return { status: 204 }
  }
  // Each person's sessions of the last 30 days, for our Admins (appSessions.js).
  if (name === 'app-sessions') {
    const refusal = await reportRefusal(claims)
    return refusal ? fail(403, refusal) : { status: 200, body: await sessionReport() }
  }
  // Who opened it most in the last 7 days, for our team's home page (appVisits.js).
  if (name === 'app-check-leaderboard') {
    const refusal = await leaderboardRefusal(claims)
    return refusal ? fail(403, refusal) : { status: 200, body: await leaderboard() }
  }
  // Who voted for what on an anonymous poll, for Admins and Team Leads
  // (pollRules.js). Only ever answered to the caller: never publish any of it.
  if (name === 'poll-voters') return pollVoters(claims, body?.poll_id)
  // Notifications are made by the server from the event they are about (notify.js).
  if (name === 'notify') return handleNotify(body, claims)

  // "John is typing…" in Messages: passed on to the others in the conversation
  // (dm.js) and not stored. The answer is always the same, so it doesn't say
  // whether a conversation exists.
  if (name === 'typing') {
    const to = body?.to
    // Too often: dropped before any work, with the same answer (dm.js).
    if (!typingAllowed(claims, to)) return { status: 200, body: { ok: true } }
    const audience = await typingAudience(pool, claims, to)
    if (audience.length) {
      const from = String(claims.sub)
      // The conversation as the others know it: the group, or the person typing.
      sendTyping(audience, { from, conversation: to.startsWith('g:') ? to : from })
    }
    return { status: 200, body: { ok: true } }
  }

  // A test alert to the caller's own devices (push.js).
  if (name === 'push-test') return pushTest(claims)
  if (name === 'send-push') return { status: 200, body: { ok: true, sent: 0 } }
  // The server fires these itself every minute (scheduled.js); a poke only
  // fires what is already due, early.
  if (name === 'process-scheduled') {
    if (!(await authorizeAdmin(claims))) return { status: 200, body: { ok: true, sent: 0 } }
    return { status: 200, body: { ok: true, sent: await fireDue() } }
  }
  return fail(404, `No function named ${name}`)
}
