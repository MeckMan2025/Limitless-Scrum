// The team's settings documents: rows in scouting_schedule whose data is one
// JSON object shared by everyone (src/lib/teamDoc.js). Today the feature
// switches and the home screen.
//
// A write to one of them is a change, not the whole document: its data is
// merged into what the server holds (src/lib/mergePatch.js), under the table
// lock, so
//   - a browser that hasn't loaded the switches yet, and sends only the one it
//     flipped, can't switch the others off;
//   - two leads saving at the same moment both keep their change.
// This holds for a POST (insert or upsert) and a PATCH alike, so no way of
// writing replaces the document wholesale.
//
// Only a lead on our own team may change them: the same people Settings and
// the home screen's Edit offer it to (hasLeadTag in usePermissions.js), but
// not a visiting team's login, since these settings are ours, not theirs.
// They are never deleted. Reading stays open: every screen needs them.
//
// Some documents are kept per team, one copy each: their id ends in the team
// number, 'role_descriptions:<team>'. Each kind names who may change it
// (PER_TEAM below): a lead or admin of THAT team (its account admins'
// tags, or its team login's controller), never another team's. Its data is
// checked before it is merged.

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { filterRows } from '../src/lib/restQuery.js'
import { mergePatch } from '../src/lib/mergePatch.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { ADMIN_TAGS, authorizeAdmin, teamKey } from './functions.js'

export const TEAM_DOCS = ['feature_switches', 'home_screen']
const TABLE = 'scouting_schedule'

// Must match LEAD_TAGS in src/hooks/usePermissions.js.
const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead']

const json = (status, body) => ({ status, body, headers: {} })
const refuse = (status, code, message) => json(status, { code, message, details: null, hint: null })
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// Role descriptions (Settings › Role descriptions): { [role]: null (back to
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

// Per-team documents: '<kind>:<team number>'.
const PER_TEAM = {
  role_descriptions: { tags: ADMIN_TAGS, check: checkRoleDescriptions },
}
const perTeam = (id) => {
  const m = /^([a-z_]+):(\d{1,6})$/.exec(String(id ?? ''))
  return m && PER_TEAM[m[1]] ? { kind: m[1], team: teamKey(m[2]), rule: PER_TEAM[m[1]] } : null
}
const isTeamDoc = (id) => TEAM_DOCS.includes(String(id ?? '')) || !!perTeam(id)

// May this caller change this per-team document? A lead or admin of its team.
async function canEditPerTeam(claims, doc) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub))
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  if (p && !tags.includes('Team') && teamKey(p.team_number) === doc.team
    && (p.role === 'lead' || tags.some((t) => doc.rule.tags.includes(t)))) return true
  // A visiting team's controlling login runs their own team's settings.
  const who = await authorizeAdmin(claims)
  return !!who && (who.team ? who.team === doc.team : doc.team === null)
}

// May this caller write these documents? A refusal, or null.
async function refuseWriter(claims, ids, dataOf) {
  for (const id of ids) {
    const doc = perTeam(id)
    if (!doc) { if (!(await isHomeLead(claims))) return refuse(403, '42501', NOT_LEAD); continue }
    if (!(await canEditPerTeam(claims, doc))) return refuse(403, '42501', "Only this team's leads can change its settings")
    const data = dataOf(id)
    if (data !== undefined) {
      const why = doc.rule.check(data)
      if (why) return refuse(400, '22023', why)
      if (JSON.stringify(data).length > MAX_BYTES) return refuse(413, '54000', 'That change is too big')
    }
  }
  return null
}

async function isHomeLead(claims) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub))
  if (!p) return false
  const team = String(p.team_number ?? '').trim()
  const tags = Array.isArray(p.function_tags) ? p.function_tags : []
  if ((team && team !== HOME_TEAM_NUMBER) || tags.includes('Team')) return false
  return p.role === 'lead' || tags.some((t) => LEAD_TAGS.includes(t))
}

const NOT_LEAD = "Only a lead can change the team's settings"

// null to let rest.js go ahead, or the response to send.
export async function guardTeamDocs(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') return null
  const prefer = String(req.headers.prefer || '')
  const wantRows = prefer.includes('return=representation')

  if (method === 'POST') {
    const incoming = Array.isArray(body) ? body : (isPlain(body) ? [body] : [])
    const ours = incoming.filter((r) => isTeamDoc(r?.id))
    if (!ours.length) return null
    if (ours.length !== incoming.length) return refuse(400, '22023', "Save the team's settings on their own, not with other rows")
    if (ours.some((r) => r.data !== undefined && !isPlain(r.data))) return refuse(400, '22023', "The team's settings are an object")
    const no = await refuseWriter(claims, ours.map((r) => String(r.id)), (id) => ours.find((r) => String(r.id) === id).data)
    if (no) return no
    const { written, changes } = await merge(ours.map((r) => ({ id: String(r.id), patch: r })))
    publish(changes)
    return wantRows ? json(201, written) : json(201, undefined)
  }

  const matched = filterRows(await readTable(pool, TABLE, query), query)
  const ours = matched.filter((r) => isTeamDoc(r.id))
  if (!ours.length) return null
  if (method === 'DELETE') return refuse(403, '42501', "The team's settings can't be deleted")
  if (method !== 'PATCH') return null
  if (ours.length !== matched.length) return refuse(400, '22023', "Change the team's settings on their own, not with other rows")
  const patch = isPlain(body) ? body : {}
  if (patch.data !== undefined && !isPlain(patch.data)) return refuse(400, '22023', "The team's settings are an object")
  const no = await refuseWriter(claims, ours.map((r) => String(r.id)), () => patch.data)
  if (no) return no
  const { written, changes } = await merge(ours.map((r) => ({ id: String(r.id), patch })))
  publish(changes)
  return wantRows ? json(200, written) : json(204, undefined)
}

// Each { id, patch }: the patch's data is merged into the stored data; any other
// column it names is set; the id stays.
async function merge(items) {
  const now = new Date().toISOString()
  const changes = []
  const written = await transaction(async (db) => {
    await lockTable(db, TABLE)
    const rows = await readTable(db, TABLE)
    const out = []
    for (const { id, patch } of items) {
      const old = rows.find((r) => String(r.id) === id)
      const { data, ...cols } = patch
      const next = {
        ...(old || { created_at: now }), ...cols, id,
        data: mergePatch(isPlain(old?.data) ? old.data : {}, data ?? {}),
        updated_at: now,
      }
      await putRow(db, TABLE, next)
      changes.push(old ? { table: TABLE, type: 'UPDATE', record: next, old_record: old } : { table: TABLE, type: 'INSERT', record: next })
      if (old) rows[rows.indexOf(old)] = next; else rows.push(next)
      out.push(next)
    }
    return out
  })
  return { written, changes }
}
