// Team isolation for team-owned tables: a row belongs to one team, and only
// that team reads or changes it, over REST (rest.js) and realtime
// (readRules.js) alike. Blank and our own number mean the home team.
//
// Before this, a visiting team's member could GET, PATCH and DELETE our tasks,
// suggestions and requests (and a visiting recorder our attendance), and heard every change to them live; the app only
// hid them on screen.
//
//   read     rows of your own team; others' are as good as not there.
//   insert   into your own team. A visitor's row with no team is stamped with
//            theirs; home rows keep a blank team (the app asks for
//            owner_team=is.null). Naming another team is 403.
//   change   your own team's rows; moving one to another team is 403.
//   delete   your own team's rows.
// Who you are comes from your profile's team_number. No profile yet: nothing.

import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { LEAD_TAGS } from '../src/lib/leadTags.js'
import { filterRows } from '../src/lib/restQuery.js'
import { hasPermission } from '../src/lib/permissionRules.js'
import { pool, readTable } from './db.js'
import { savedPermissions } from './positionPermissions.js'

// table -> the column holding its team. Every table here is its own team's:
// read, written, changed and deleted only there (special cases below).
export const TEAM_COLUMN = {
  tasks: 'owner_team', boards: 'owner_team', considered_teams: 'owner_team',
  suggestions: 'team_number', requests: 'team_number', request_reminders: 'team_number',
  attendance_sessions: 'team_number', attendance_records: 'team_number',
  absence_notices: 'team_number', standing_notices: 'team_number', cleanup_assignments: 'team_number',
  calendar_events: 'team_number', calendar_birthday_reactions: 'team_number', scheduled_notifications: 'team_number',
  design_matrices: 'team_number', announcements: 'team_number', announcement_votes: 'team_number',
  fun_quotes: 'team_number', season_photos: 'team_number', expense_log: 'team_number',
  outreach_log: 'team_number', past_members: 'team_number',
  // Special (RULES): who beyond the team, or less than all of it.
  messages: 'team_number', alliance_hubs: 'team_number', daily_pulse: 'team_number',
  team_survey_responses: 'team_number', interested_teams: 'team_number', team_accounts: 'team_number',
  // Plans for our approved ideas (planRules.js) are our own: the rows carry
  // no team, so they read as home's, and only our team reads them, over REST
  // and realtime. Writes stay planRules.js's (guardPlans refuses REST writes).
  suggestion_plans: 'team_number',
  // …and the releases they are grouped into (planRules.js), likewise.
  suggestion_releases: 'team_number',
  // The team's shared documents: whose is in the id (docTeam); teamDocs.js
  // decides who writes the known ones.
  scouting_schedule: 'team_number',
}

// Tables a person owns by user_id (no team): only they reach their rows; a
// home account admin may also delete them (removing a member).
const PERSONAL = new Set(['push_subscriptions', 'apns_tokens'])

// Other teams see these of a profile, no more: who someone is and their team
// (names on shared screens, alliance chat). Everything else stays in the team.
export const PUBLIC_PROFILE = ['id', 'display_name', 'team_number', 'avatar_url']

export const teamScoped = (table) => Object.hasOwn(TEAM_COLUMN, table) || PERSONAL.has(table)

// null: the home team; otherwise the team number.
export const keyOf = (t) => {
  const s = String(t ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? null : s
}

// Who the caller is, for these rules, or undefined when they have no profile
// yet (they then reach nothing). Their team is a team login's own address
// (team1234@teams.radical), else their profile's.
//   { id, team, tags, lead (a lead of their own team), homeCoFounder, homeAdmin,
//     fullLead (the old account flag), permissions (what our Admins changed
//     about what positions can do; {} for a visiting team, a team login or a
//     guest, who keep the usual rules) }
export async function callerScope(claims, db = pool) {
  const id = String(claims?.sub ?? '')
  if (!id) return undefined
  const p = (await readTable(db, 'profiles', new URLSearchParams({ id: `eq.${id}` }))).find((r) => String(r.id) === id)
  const loginTeam = /^team(\d+)@teams\.radical$/i.exec(String(claims?.email || ''))?.[1]
  if (!p && !loginTeam) return undefined
  const team = loginTeam && keyOf(loginTeam) !== null ? keyOf(loginTeam) : keyOf(p?.team_number)
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  const teamLogin = !!loginTeam || tags.includes('Team')
  const fullLead = !teamLogin && p?.role === 'lead'
  const lead = fullLead || (!teamLogin && tags.some((t) => LEAD_TAGS.includes(t)))
  const guest = !teamLogin && (p?.authority_tier === 'guest' || tags.includes('Guest'))
  return {
    id, team, tags, lead, fullLead, teamLogin, guest,
    permissions: team === null && !teamLogin && !guest ? await savedPermissions(db) : {},
    // Their name as the app shows it (profiles.display_name).
    name: String(p?.display_name ?? '').trim(),
    homeCoFounder: team === null && !teamLogin && tags.includes('Co-Founder'),
    // functions.js authorizeAdmin's home side (its ADMIN_TAGS is LEAD_TAGS).
    homeAdmin: team === null && lead,
  }
}

// A shared document's id says whose it is: 'feature_switches' is ours,
// 'feature_switches@1234' team 1234's own copy (Andrew: each team its own
// settings). Home keeps the plain ids, so nothing stored moves.
export function docTeam(id) {
  const m = /^(.+)@(\d+)$/.exec(String(id ?? ''))
  return m && keyOf(m[2]) !== null ? { base: m[1], team: m[2] } : { base: String(id ?? ''), team: null }
}

const own = (table, row, s) => (table === 'scouting_schedule'
  ? (docTeam(row?.id).team ?? keyOf(row?.team_number)) === s.team
  : keyOf(row?.[TEAM_COLUMN[table]]) === s.team)
const mine = (row, s) => String(row?.user_id ?? '') === s.id
// May they do something every lead can by default (a permissionRules.js key):
// a position of theirs allows it, or theirs is an older account marked as full
// lead, which no position takes away.
export const leadMay = (s, key) => !!s && !s.teamLogin && (s.fullLead || hasPermission(s.tags, key, s.permissions))

// Who may put events on the team's calendar: the app's canAddEvents
// (usePermissions.js): a lead, Outreach or Finance unless our Admins changed
// it, or the team's login; never a guest. Everyone else asks (a request a lead
// approves).
export const mayAddEvents = (s) => !!s && !s.guest && (s.teamLogin || leadMay(s, 'calendarEvents'))
// Changing or deleting one stays with the leads too, also one whose position
// may no longer add events: they keep the app's Edit and Delete buttons.
const mayEditEvents = (s) => mayAddEvents(s) || (!!s && !s.guest && s.lead)

// The name a message is posted under: the caller's own, never the body's. A
// team login's carries its team, as the app shows it (QuickChat).
export const senderFor = (s) => (s.teamLogin ? `${s.team ?? HOME_TEAM_NUMBER} ${s.name}`.trim() : s.name) || 'Someone'
const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
// Whose message: by the account stamped on it; one from before user_id was
// stamped, by the name it was posted under.
const authorOf = (r, s) => (r?.user_id != null && String(r.user_id) !== '' ? mine(r, s) : !!s.name && sameName(r?.sender, senderFor(s)))

// The teams a hub message belongs to, stamped on it when it was posted (prepareInsert).
const isHubMessage = (row) => Array.isArray(row?.hub_teams) && row.hub_teams.length > 0
const inHub = (row, s) => Array.isArray(row?.hub_teams) && row.hub_teams.some((t) => keyOf(t) === s.team)

// Special cases: [who reads, who changes or deletes, who deletes if not the
// same]. The rest: their team.
const RULES = {
  // Feedback on the app: our Co-Founders read and answer every team's.
  suggestions: [(r, s) => own('suggestions', r, s) || s.homeCoFounder, (r, s) => own('suggestions', r, s) || s.homeCoFounder],
  // A hub pairs two teams: both see it; the team that made it changes it.
  alliance_hubs: [(r, s) => own('alliance_hubs', r, s) || [r?.team1, r?.team2].some((t) => keyOf(t) === s.team), (r, s) => own('alliance_hubs', r, s)],
  // The team's chat, and a hub's chat for every team in the hub. A message is
  // its author's (stamped, prepareInsert) to change; its author or their own
  // team's leads delete it. Never another team (review: Security-2). In the
  // team's chat a teammate may still mark one seen (rowChangeRefusal).
  messages: [
    (r, s) => own('messages', r, s) || inHub(r, s),
    (r, s) => (isHubMessage(r) ? mine(r, s) : own('messages', r, s)),
    (r, s) => (isHubMessage(r) ? mine(r, s) || (own('messages', r, s) && s.lead) : own('messages', r, s) && (authorOf(r, s) || s.lead)),
  ],
  // The calendar: the team reads it; those who may add events and the leads
  // (mayEditEvents), or the event's own adder, change or delete one (review:
  // Security-2).
  calendar_events: [
    (r, s) => own('calendar_events', r, s),
    (r, s) => own('calendar_events', r, s) && (mayEditEvents(s) || (r?.added_by_user_id != null && String(r.added_by_user_id) === s.id)),
  ],
  // How someone feels: them and their team's leads.
  daily_pulse: [(r, s) => own('daily_pulse', r, s) && (mine(r, s) || s.lead), (r, s) => own('daily_pulse', r, s) && mine(r, s)],
  // Visiting teams' feedback, read by our Co-Founders.
  team_survey_responses: [(r, s) => own('team_survey_responses', r, s) || s.homeCoFounder, (r, s) => own('team_survey_responses', r, s)],
  // Teams that would like the app: our Co-Founders' list. Anyone may add to it.
  interested_teams: [(r, s) => s.homeCoFounder, (r, s) => s.homeCoFounder],
  // Shared logins: your own, your team's; all for our account admins (teamAccountsRule.js decides writes).
  team_accounts: [(r, s) => own('team_accounts', r, s) || mine(r, s) || s.homeAdmin, (r, s) => own('team_accounts', r, s) || mine(r, s) || s.homeAdmin],
}

// May this caller reach this row: read it (mode 'read'), change it
// ('write') or delete it ('delete')?
export function mayReach(table, row, scope, mode = 'read') {
  if (!scope) return false
  if (PERSONAL.has(table)) return mine(row, scope) || (mode !== 'read' && scope.homeAdmin)
  const rule = RULES[table]
  if (rule) return !!(mode === 'read' ? rule[0] : mode === 'delete' ? (rule[2] || rule[1]) : rule[1])(row, scope)
  return own(table, row, scope)
}

// What this caller may see of a row they read: all of it, or for another
// team's profile, PUBLIC_PROFILE only.
export function shapeRow(table, row, scope) {
  if (table !== 'profiles' || !row) return row
  if (scope && keyOf(row.team_number) === scope.team) return row
  const out = {}
  for (const k of PUBLIC_PROFILE) if (k in row) out[k] = row[k]
  return out
}

// The rows a change's filters pick, judged on what the caller may see of them
// (shapeRow), never on the rest: a PATCH filtered on another team's email or
// roles would otherwise answer 403 or 200 [] by what's hidden, and spell it
// out a letter at a time (review: Security-2).
export function matchRows(table, rows, query, scope) {
  if (table !== 'profiles') return filterRows(rows, query)
  const shaped = rows.map((r) => shapeRow(table, r, scope))
  const keep = new Set(filterRows(shaped, query))
  return rows.filter((_, i) => keep.has(shaped[i]))
}

// For a new row: null if it goes into the caller's own team (a visitor's
// blank team is stamped with theirs; home rows stay blank), else why not.
// Personal rows are the caller's own.
export function teamWriteRefusal(table, row, scope) {
  if (!scope) return 'Finish setting up your profile first'
  if (!row || typeof row !== 'object') return null
  if (PERSONAL.has(table) || table === 'daily_pulse') {
    if (row.user_id == null || String(row.user_id).trim() === '') row.user_id = scope.id
    if (String(row.user_id) !== scope.id) return 'That belongs to someone else'
    if (PERSONAL.has(table)) return null
  }
  // Our account admins set up other teams' logins (teamAccountsRule.js decides).
  if (table === 'team_accounts' && scope.homeAdmin) return null
  const col = TEAM_COLUMN[table]
  if (String(row[col] ?? '').trim() === '') {
    if (scope.team !== null) row[col] = scope.team
    return null
  }
  return keyOf(row[col]) === scope.team ? null : 'That belongs to another team'
}

// Before a new row is written, what only the server may decide on it: a hub
// message names the hub's teams (who reads it), and only a hub's teams post
// in it. null to go ahead, or why not.
export async function prepareInsert(table, row, scope, db = pool) {
  if (!row || typeof row !== 'object') return null
  // Who added an event: the sign-in, never the body.
  if (table === 'calendar_events') { row.added_by_user_id = scope.id; return null }
  if (table !== 'messages') return null
  delete row.hub_teams
  // Whose it is, and the name it is posted under: the server says, never the body.
  row.user_id = scope.id
  row.sender = senderFor(scope)
  const hubId = /^alliance-(.+)$/.exec(String(row.channel ?? ''))?.[1]
  if (!hubId) return null
  const hub = (await readTable(db, 'alliance_hubs', new URLSearchParams({ id: `eq.${hubId}` }))).find((h) => String(h.id) === hubId)
  if (!hub || !mayReach('alliance_hubs', hub, scope)) return "That alliance hub isn't yours"
  row.hub_teams = [...new Set([hub.team_number, hub.team1, hub.team2].map((t) => keyOf(t) ?? HOME_TEAM_NUMBER))]
  return null
}

// A change to a stored row: null, or why not. An event keeps its adder.
// A message: Its sender never changes.
// Its author changes it; in the team's chat anyone else may only add
// themselves to seen_by (QuickChat's read receipts).
const SEEN_KEYS = new Set(['seen_by']) // updated_at is the server's (rest.js)
export function rowChangeRefusal(table, row, patch, scope) {
  if (!patch || typeof patch !== 'object') return null
  // An event keeps who added it.
  if (table === 'calendar_events') return 'added_by_user_id' in patch && String(patch.added_by_user_id ?? '') !== String(row?.added_by_user_id ?? '') ? 'An event keeps who added it' : null
  if (table !== 'messages') return null
  if ('sender' in patch && String(patch.sender ?? '') !== String(row?.sender ?? '')) return 'A message keeps the name it was posted under'
  if (authorOf(row, scope)) return null
  if (Object.keys(patch).some((k) => !SEEN_KEYS.has(k) && JSON.stringify(patch[k]) !== JSON.stringify(row?.[k]))) return 'Only its author can change a message'
  if (!('seen_by' in patch)) return null
  const was = Array.isArray(row?.seen_by) ? row.seen_by : []
  const now = patch.seen_by
  if (!Array.isArray(now) || now.length < was.length || was.some((x, i) => now[i] !== x)) return 'You can only mark a message seen yourself'
  const me = [scope.name, senderFor(scope)]
  if (now.slice(was.length).some((x) => !me.some((n) => n && sameName(x, n)))) return 'You can only mark a message seen yourself'
  return null
}

// For a change: does it move the row to another team, or to another person,
// or rewrite what only the server sets?
export const movesTeam = (table, row, patch) => {
  if (!patch) return false
  if (PERSONAL.has(table) || table === 'daily_pulse') {
    if ('user_id' in patch && String(patch.user_id) !== String(row?.user_id)) return true
    if (PERSONAL.has(table)) return false
  }
  if (table === 'messages' && ('hub_teams' in patch || ('channel' in patch && patch.channel !== row?.channel)
    || ('user_id' in patch && String(patch.user_id) !== String(row?.user_id ?? '')))) return true
  const col = TEAM_COLUMN[table]
  return col in patch && keyOf(patch[col]) !== keyOf(row?.[col])
}
