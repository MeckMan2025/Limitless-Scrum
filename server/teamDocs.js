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

import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { filterRows } from '../src/lib/restQuery.js'
import { mergePatch } from '../src/lib/mergePatch.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

export const TEAM_DOCS = ['feature_switches', 'home_screen']
const TABLE = 'scouting_schedule'

// Must match LEAD_TAGS in src/hooks/usePermissions.js.
const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead', 'Presentation Lead', 'Co-Presentation Lead']

const json = (status, body) => ({ status, body, headers: {} })
const refuse = (status, code, message) => json(status, { code, message, details: null, hint: null })
const isTeamDoc = (id) => TEAM_DOCS.includes(String(id ?? ''))
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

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
    if (!(await isHomeLead(claims))) return refuse(403, '42501', NOT_LEAD)
    if (ours.some((r) => r.data !== undefined && !isPlain(r.data))) return refuse(400, '22023', "The team's settings are an object")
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
  if (!(await isHomeLead(claims))) return refuse(403, '42501', NOT_LEAD)
  const patch = isPlain(body) ? body : {}
  if (patch.data !== undefined && !isPlain(patch.data)) return refuse(400, '22023', "The team's settings are an object")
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
