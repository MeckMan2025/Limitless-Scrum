// The team's shared documents: rows in scouting_schedule whose data is one
// JSON object everyone on the team works on (feature switches, the home
// screen, the role dashboards, the meeting log, idea votes, ...).
//
// 1. A write to a known document is a change, not the whole document: it is
//    merged into what the server holds (src/lib/mergePatch.js), under the
//    table lock. So a browser that hasn't loaded the document yet, or has an
//    old copy, can't undo what others did, and two people saving at once both
//    keep their change. Items in lists go one at a time and only ever leave
//    when a change says so, even from a browser still on the old code.
// 2. Who may write each one is below (WRITERS), always someone on the
//    document's own team. Each team has its own copy: ours keep their plain
//    ids, a visiting team's carry theirs ('app_settings@1234', teamScope.js
//    docTeam). Never a guest or a team login. Nobody deletes a known document.
// 3. Each team reads its own (teamScope.js).
//
// Any other id in the table: written whole, as before, by non-guest members
// of our own team.
//
// 4. Some documents' contents are checked before they are merged (CHECKS):
//    the role descriptions (Settings › Role descriptions) are text only, the
//    message groups (Settings › Message groups) names, positions and people,
//    the Org Chart (Settings › Org chart) positions, groups, places and which
//    positions are protected, and the position permissions (Settings ›
//    Position permissions) only what an Admin can change, on or off.

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { filterRows } from '../src/lib/restQuery.js'
import { parsePrefer, conflictColumns, upsertTarget } from './restWrite.js'
import { mergePatch } from '../src/lib/mergePatch.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
// The lead roles, the same list the app uses (usePermissions), Team Lead included.
import { LEAD_TAGS } from '../src/lib/leadTags.js'
import { positionNameRefusal, isPositionKey, canProtect, isGroupId, isOwnGroupId, BUILT_IN_PARENTS, GROUP_COLORS } from '../src/lib/orgChartRules.js'
import { hasPermission, isEditablePermission } from '../src/lib/permissionRules.js'
import { callerScope, docTeam, leadMay } from './teamScope.js'

const TABLE = 'scouting_schedule'

// The roles with a dashboard: DASHBOARD_ROLES in src/data/roleTrackers.js.
const DASHBOARD_ROLES = ['Communications', 'Finance', 'Outreach', 'CAD', 'Manufacturing', 'Assembly/Building', 'Wiring', 'Programming', 'Scouting']

const tagsOf = (p) => (Array.isArray(p?.function_tags) ? p.function_tags : [])
const isLead = (p) => p.role === 'lead' || tagsOf(p).some((t) => LEAD_TAGS.includes(t))
const holds = (...roles) => (p) => isLead(p) || tagsOf(p).some((t) => roles.includes(t))
const leads = (p) => isLead(p)
// Every lead, unless our Admins changed it (src/lib/permissionRules.js).
const permitted = (key) => (p, scope) => leadMay(scope, key)

// Who may change each document, given their stored profile and scope (already
// known to be on the document's team and not a guest). These follow the
// screens that edit them (RoleSpec: a lead, or the dashboard's own role).
const WRITERS = {
  feature_switches: permitted('teamSettings'),
  home_screen: permitted('teamSettings'),
  finance_ledger: holds('Finance'),
  comms_board: holds('Communications'),
  // TODO: add 'Pit Crew' and the drive roles once the FRC role catalog
  // (src/data/orgRoles.js on feature-frc-people) is on main.
  robot_status: holds('CAD', 'Manufacturing', 'Assembly/Building', 'Wiring'),
  software_status: holds('Programming'),
  // Anyone with a dashboard role; which trackers they may touch is checked
  // item by item (trackersRefusal).
  role_trackers: holds(...DASHBOARD_ROLES),
  meeting_log: leads,
  app_settings: leads,
  season_goals: leads,
  // The order of the left menu (Settings, src/lib/navOrder.js): { positions:
  // { <item>: <place> } }, the team's, set by an admin (our leads).
  nav_order: permitted('teamSettings'),
  // The team's wording for its roles (Settings › Role descriptions).
  role_descriptions: permitted('roleDescriptions'),
  // The groups a new message can go to (Settings › Message groups): Admins,
  // as the app shows the Co-Founder tag, not every lead, unless an Admin
  // ticked others. The old full-lead flag never counted here.
  message_groups: (p, scope) => hasPermission(scope.tags, 'messageGroups', scope.permissions),
  // What each position can do (Settings › Position permissions): our own
  // Admins, always. No visiting team has one: its copy is refused.
  position_permissions: (p, scope) => scope.team === null && tagsOf(p).includes('Co-Founder'),
  // The Org Chart's own positions, groups and order (Settings › Org chart):
  // Admins too.
  org_chart: (p) => tagsOf(p).includes('Co-Founder'),
  // Reviewing ideas is the co-founders' (the bell's Ideas panel). Each changes
  // only their own vote (votes).
  idea_votes: (p) => tagsOf(p).includes('Co-Founder'),
}
// What someone who may not is told; the rest get the line in refusal().
const SETTINGS_REFUSAL = "Your positions don't let you change the team's settings"
const REFUSALS = {
  idea_votes: 'Only a co-founder votes on ideas',
  org_chart: 'Only an Admin can change the Org Chart',
  position_permissions: 'Only an Admin of our own team can change what positions can do',
  message_groups: "Your positions don't let you change the message groups",
  role_descriptions: "Your positions don't let you change the role descriptions",
  feature_switches: SETTINGS_REFUSAL,
  home_screen: SETTINGS_REFUSAL,
  nav_order: SETTINGS_REFUSAL,
}
const CONTRACT = 'team_contract_v1::' // + the user's id: only that user


// Role descriptions (Settings > Role descriptions): { [role]: null (back to
// the default) or { desc, summary, objectives: [], sources: [] } }.
const MAX_TEXT = 600, MAX_ITEMS = 20, MAX_ROLES = 120, MAX_BYTES = 64 * 1024
const shortText = (v) => v === null || (typeof v === 'string' && v.length <= MAX_TEXT)
const textList = (v) => v === null || (Array.isArray(v) && v.length <= MAX_ITEMS && v.every((x) => typeof x === 'string' && x.length <= MAX_TEXT))
function checkRoleDescriptions(data) {
  const roles = Object.entries(data)
  if (roles.length > MAX_ROLES) return 'Too many roles at once'
  for (const [role, d] of roles) {
    if (!role.trim() || role.length > 60) return 'A role name is 1 to 60 characters'
    if (d === null) continue
    if (!isPlain(d)) return `${role}: a role's description is an object`
    for (const [k, v] of Object.entries(d)) {
      if (k === 'desc' || k === 'summary') { if (!shortText(v)) return `${role}: ${k} is text of at most ${MAX_TEXT} characters` }
      else if (k === 'objectives' || k === 'sources') { if (!textList(v)) return `${role}: ${k} is a list of at most ${MAX_ITEMS} lines` }
      else return `${role}: ${k} can't be set`
    }
  }
  return null
}

// Message groups (src/lib/messageGroupRules.js): { [id]: null (gone, or back
// to the position's default) or { name, roles: [], people: [], deleted: true } }.
// An id is 'role:<stored tag>' or 'group:<uuid>'.
const GROUP_ID = /^(role:(?=.*\S).{1,60}|group:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
const MAX_GROUPS = 100, MAX_GROUP_ROLES = 60, MAX_GROUP_PEOPLE = 200, MAX_GROUP_BYTES = 128 * 1024
const idList = (v, most) => Array.isArray(v) && v.length <= most && v.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= 60)
function checkMessageGroups(data) {
  const groups = Object.entries(data)
  if (groups.length > MAX_GROUPS) return 'Too many groups at once'
  for (const [id, g] of groups) {
    if (!GROUP_ID.test(id)) return "That isn't a message group's id"
    if (g === null) continue
    if (!isPlain(g)) return 'A message group is an object'
    for (const [k, v] of Object.entries(g)) {
      if (!['name', 'roles', 'people', 'deleted'].includes(k)) return `A message group's ${k} can't be set`
      if (v === null) continue
      if (k === 'name' && !(typeof v === 'string' && v.trim() && v.trim().length <= 60)) return "A group's name is 1 to 60 characters"
      if (k === 'roles' && !idList(v, MAX_GROUP_ROLES)) return `A group has at most ${MAX_GROUP_ROLES} positions`
      if (k === 'people' && !idList(v, MAX_GROUP_PEOPLE)) return `A group has at most ${MAX_GROUP_PEOPLE} people picked by name`
      if (k === 'deleted' && v !== true) return 'A group is deleted or it is not'
    }
  }
  return null
}

// The Org Chart (src/lib/orgChartRules.js, which says what each part holds):
// { positions, groups, placed, order, protected }. null takes one entry away,
// or all of order (back to the usual order). A position's name is checked here and again
// whenever it is given to someone (orgPositions.js).
const MAX_OWN_POSITIONS = 60, MAX_OWN_GROUPS = 30, MAX_ORG_GROUP_NAME = 40, MAX_ORDER = 999
const ORG_CHART = {
  positions(name, p) {
    const why = positionNameRefusal(name)
    if (why) return why
    if (!isPlain(p) || Object.keys(p).some((k) => k !== 'desc')) return `${name}: a position has only a description`
    return 'desc' in p && !shortText(p.desc) ? `${name}: a description is text of at most ${MAX_TEXT} characters` : null
  },
  groups(id, g) {
    if (!isOwnGroupId(id)) return "That isn't the id of a group an Admin added"
    if (!isPlain(g)) return 'A group is an object'
    for (const [k, v] of Object.entries(g)) {
      if (k === 'name') { if (!(typeof v === 'string' && v.trim() && v.trim().length <= MAX_ORG_GROUP_NAME)) return `A group's name is 1 to ${MAX_ORG_GROUP_NAME} characters` }
      else if (k === 'color') { if (!GROUP_COLORS.includes(v)) return `A group's color is one of ${GROUP_COLORS.join(', ')}` }
      else if (k === 'parent') { if (v !== null && !BUILT_IN_PARENTS.includes(v) && !isOwnGroupId(v)) return "A group can't be part of that" }
      else return `A group's ${k} can't be set`
    }
    return null
  },
  placed: (tag, id) => (isPositionKey(tag) && isGroupId(id) ? null : 'Only a position that is not a leadership role can be moved, and only to a group'),
  order: (key, n) => ((isGroupId(key) || isPositionKey(key)) && Number.isInteger(n) && n >= 0 && n <= MAX_ORDER
    ? null : 'A place in the order is a group or position and a whole number'),
  // Here and not in role_descriptions, which every lead can write.
  protected: (tag, on) => (canProtect(tag) && on === true ? null : 'Only a position can be protected, and it is protected or it is not'),
}
function checkOrgChart(data) {
  for (const [field, entries] of Object.entries(data)) {
    if (!Object.hasOwn(ORG_CHART, field)) return `The Org Chart's ${field} can't be set`
    if (field === 'order' && entries === null) continue
    if (!isPlain(entries)) return `The Org Chart's ${field} is an object`
    for (const [key, v] of Object.entries(entries)) {
      const why = v === null ? null : ORG_CHART[field](key, v)
      if (why) return why
    }
  }
  return null
}
// What only the whole document can show: how many there are, and that every
// group's parent is there and isn't inside another group itself.
function checkWholeOrgChart(doc) {
  const groups = doc.groups ?? {}
  if (Object.keys(doc.positions ?? {}).length > MAX_OWN_POSITIONS) return `At most ${MAX_OWN_POSITIONS} positions can be added`
  if (Object.keys(groups).length > MAX_OWN_GROUPS) return `At most ${MAX_OWN_GROUPS} groups can be added`
  for (const [id, { parent }] of Object.entries(groups)) {
    if (!parent || BUILT_IN_PARENTS.includes(parent)) continue
    if (parent === id || !Object.hasOwn(groups, parent)) return 'A group must be part of another group that is there'
    if (groups[parent].parent) return 'A group inside another group can\'t have groups of its own'
  }
  return null
}

// Position permissions (src/lib/permissionRules.js): { [position]: null (back
// to the usual) or { [key]: true, false, or null (back to the usual) } }, only
// for what an Admin can change.
const MAX_PERMISSION_POSITIONS = 200
function checkPositionPermissions(data) {
  const positions = Object.entries(data)
  if (positions.length > MAX_PERMISSION_POSITIONS) return 'Too many positions at once'
  for (const [tag, changes] of positions) {
    if (!canProtect(tag)) return "That isn't a position whose permissions can be changed"
    if (changes === null) continue
    if (!isPlain(changes)) return `${tag}: a position's permissions are an object`
    for (const [key, on] of Object.entries(changes)) {
      if (!isEditablePermission(key)) return `${tag}: that permission can't be changed`
      if (on !== null && typeof on !== 'boolean') return `${tag}: a permission is on or off`
    }
  }
  return null
}

// By base id, every team's copy alike: a change is checked before it is
// merged; the merged document may be at most maxBytes, and passes checkWhole.
const CHECKS = {
  role_descriptions: { check: checkRoleDescriptions, maxBytes: MAX_BYTES },
  message_groups: { check: checkMessageGroups, maxBytes: MAX_GROUP_BYTES },
  org_chart: { check: checkOrgChart, checkWhole: checkWholeOrgChart, maxBytes: MAX_BYTES },
  position_permissions: { check: checkPositionPermissions, maxBytes: MAX_BYTES },
}

// Known by its base id: 'app_settings' and a visiting team's 'app_settings@1234' alike.
const known = (id) => { const { base } = docTeam(id); return Object.hasOwn(WRITERS, base) || base.startsWith(CONTRACT) }
const json = (status, body) => ({ status, body, headers: {} })
const refuse = (status, code, message) => json(status, { code, message, details: null, hint: null })
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

async function profileOf(claims) {
  return (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub)) || null
}

// Why this person may not write this document, or null. A document is its
// own team's (docTeam): only that team's members write it, by WRITERS.
function refusal(p, claims, id, scope) {
  if (!p || !scope) return 'Make your profile first'
  const { base, team } = docTeam(id)
  // Ours have one spelling, the plain id: never 'x@<our number>'.
  if (team === null && /@\d+$/.test(String(id))) return 'Our own documents are saved by their plain id'
  if (scope.team !== team) return team === null ? "Only our own team's members can change this" : "That is another team's document"
  if (tagsOf(p).includes('Team') || /@teams\.radical$/i.test(String(claims.email || ''))) return "A team login can't change this"
  if (p.authority_tier === 'guest' || tagsOf(p).includes('Guest')) return "Guests can't change this"
  if (base.startsWith(CONTRACT)) return base === CONTRACT + claims.sub ? null : 'You can only answer for yourself'
  const may = WRITERS[base]
  if (may && !may(p, scope)) return REFUSALS[base] || 'Only a lead, or someone in this role, can change this'
  return null
}

// role_trackers: someone who isn't a lead may add, change or remove only
// trackers of a role they hold, and the change can't move one out of it.
// The menu order is only places for menu items: nothing else rides along
// into what every screen reads.
function navOrderRefusal(doc) {
  const keys = Object.keys(doc)
  if (keys.some((k) => k !== 'positions')) return 'The menu order holds only positions'
  const pos = doc.positions ?? {}
  if (!isPlain(pos)) return 'The menu order holds only positions'
  const items = Object.entries(pos)
  if (items.length > 50) return 'Too many menu items'
  for (const [k, v] of items) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(k) || !Number.isInteger(v) || v < 0 || v > 999) return 'A menu position is a menu item and a whole number'
  }
  return null
}

function trackersRefusal(p, before, after) {
  if (isLead(p)) return null
  const mine = (t) => !!t && tagsOf(p).includes(t.role)
  const was = new Map((before?.trackers || []).map((t) => [String(t.id), t]))
  const now = new Map((after?.trackers || []).map((t) => [String(t.id), t]))
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const a = was.get(id), b = now.get(id)
    if (same(a, b)) continue
    if ((a && !mine(a)) || (b && !mine(b))) return "You can only change your own role's trackers"
  }
  return null
}

// idea_votes: { suggestionId: '+' | '-' } adds or takes away the caller's own
// vote. A whole list (the old code) counts only for the caller's own name in
// it. Nobody else's vote changes.
function votes(before, patch, name) {
  const out = isPlain(before) ? { ...before } : {}
  for (const [sid, v] of Object.entries(isPlain(patch) ? patch : {})) {
    const cur = Array.isArray(out[sid]) ? out[sid] : []
    const want = v === '+' || (Array.isArray(v) && v.includes(name)) ? true
      : v === '-' || Array.isArray(v) ? false : null
    if (want === null) continue
    const has = cur.includes(name)
    if (want && !has) out[sid] = [...cur, name]
    if (!want && has) out[sid] = cur.filter((n) => n !== name)
  }
  return out
}

// null to let rest.js go ahead, or the response to send.
export async function guardTeamDocs(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') return null
  const prefer = String(req.headers.prefer || '')
  const wantRows = prefer.includes('return=representation')

  let targets // [{ id, patch }]
  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : (isPlain(body) ? [body] : [])
    if (!incoming.length) return null
    // The row each write really lands on: an upsert matches on its on_conflict
    // columns (restWrite.js), not only on id, so `{ created_at: <a document's> }`
    // with on_conflict=created_at reaches that document. Guard that row.
    const pref = parsePrefer(req.headers.prefer)
    const all = pref.upsert ? await readTable(pool, TABLE) : []
    const cols = conflictColumns(query)
    targets = incoming.map((r) => {
      const at = pref.upsert ? all[upsertTarget(TABLE, all, r, cols)] : null
      return { id: String(at?.id ?? r?.id ?? ''), patch: r }
    })
    // A document is always saved by its id (the app never does otherwise).
    if (targets.some((t) => known(t.id)) && cols.some((c) => c !== 'id')) {
      return refuse(400, '22023', "Save the team's shared documents by id")
    }
  } else {
    const matched = filterRows(await readTable(pool, TABLE, query), query)
    if (!matched.length) return null
    targets = matched.map((r) => ({ id: String(r.id), patch: isPlain(body) ? body : {} }))
  }

  const p = await profileOf(claims)
  const scope = await callerScope(claims)
  for (const t of targets) {
    const why = refusal(p, claims, t.id, scope)
    if (why) return refuse(403, '42501', why)
  }
  const ours = targets.filter((t) => known(t.id))
  if (!ours.length) return null // other documents: written as before
  if (ours.length !== targets.length) return refuse(400, '22023', 'Save these documents on their own, not with other rows')
  if (method === 'DELETE') return refuse(403, '42501', "The team's shared documents can't be deleted")
  if (method !== 'POST' && method !== 'PATCH') return null
  if (ours.some((t) => t.patch.data !== undefined && t.patch.data !== null && !isPlain(t.patch.data))) {
    return refuse(400, '22023', 'A shared document is an object')
  }
  for (const t of ours) {
    const rule = CHECKS[docTeam(t.id).base]
    const why = rule && isPlain(t.patch.data) ? rule.check(t.patch.data) : null
    if (why) return refuse(400, '22023', why)
  }

  const name = p?.display_name || claims.email || ''
  const result = await merge(ours, (id, before, change) => {
    const { base } = docTeam(id)
    const after = base === 'idea_votes' ? votes(before, change, name) : mergePatch(before, change)
    if (base === 'role_trackers') {
      const why = trackersRefusal(p, before, after)
      if (why) { const e = new Error(why); e.refuse = refuse(403, '42501', why); throw e }
    }
    const rule = CHECKS[base]
    if (rule?.maxBytes && JSON.stringify(after).length > rule.maxBytes) {
      const e = new Error('too big'); e.refuse = refuse(413, '54000', 'That change is too big'); throw e
    }
    const wrong = rule?.checkWhole?.(after)
    if (wrong) { const e = new Error(wrong); e.refuse = refuse(400, '22023', wrong); throw e }
    // Every team's copy ('nav_order@1234' too, team-isolation-all).
    if (String(id).split('@')[0] === 'nav_order') {
      const why = navOrderRefusal(after)
      if (why) { const e = new Error(why); e.refuse = refuse(400, '22023', why); throw e }
    }
    return after
  }).catch((e) => { if (e.refuse) return e; throw e })
  if (result instanceof Error) return result.refuse
  publish(result.changes)
  if (method === 'POST') return wantRows ? json(201, result.written) : json(201, undefined)
  return wantRows ? json(200, result.written) : json(204, undefined)
}

// Each { id, patch }: data is changed by `apply`; any other column it names is
// set, except id and team_number.
async function merge(items, apply) {
  const now = new Date().toISOString()
  const changes = []
  const written = await transaction(async (db) => {
    await lockTable(db, TABLE)
    const rows = await readTable(db, TABLE)
    const out = []
    for (const { id, patch } of items) {
      const old = rows.find((r) => String(r.id) === id)
      const { data, id: _id, team_number: _team, ...cols } = patch
      const before = isPlain(old?.data) ? old.data : {}
      const next = { ...(old || { created_at: now }), ...cols, id, data: apply(id, before, data ?? {}), updated_at: now }
      // A visiting team's copy carries its team, as every team-owned row does.
      const { team } = docTeam(id)
      if (team) next.team_number = team; else delete next.team_number
      await putRow(db, TABLE, next)
      changes.push(old ? { table: TABLE, type: 'UPDATE', record: next, old_record: old } : { table: TABLE, type: 'INSERT', record: next })
      if (old) rows[rows.indexOf(old)] = next; else rows.push(next)
      out.push(next)
    }
    return out
  })
  return { written, changes }
}
