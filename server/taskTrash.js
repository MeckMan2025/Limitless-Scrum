// The task Trash. Deleting a task in the app moves it to the Trash: a PATCH
// that sets deleted_at. It stays there, restorable, for 30 days, then the
// purge here removes it for good.
//
// Enforced here, for every caller, so no screen can get it wrong:
//
// - Reads never see a trashed task unless they ask for one by naming
//   deleted_at in the query (the Trash asks deleted_at=not.is.null). Boards,
//   Main, My Tasks, profiles, counts, links: all of them are plain reads, so
//   all of them leave trashed tasks out. Edits (PATCH) don't reach trashed
//   tasks either, the same way.
// - Trashing: anyone who may delete tasks in the app today (a lead, or a team
//   login). deleted_at, deleted_by (a name) and deleted_by_id are stamped
//   from the sign-in; whatever the request says is ignored, as stampReply
//   does for suggestion replies.
// - Restoring (deleted_at back to null): the person who trashed it, or a lead.
//   The task comes back exactly as it was; nothing else in it was touched.
// - Deleting for good (REST DELETE): leads only.
// - Realtime: a trashed task is sent as a DELETE and a restored one as an
//   INSERT, so every board that listens for those already does the right thing.

import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { filterRows, looseEq } from '../src/lib/restQuery.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { publish } from './realtime.js'

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

// Must match LEAD_TAGS in src/hooks/usePermissions.js.
const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead']
const STAMPS = ['deleted_at', 'deleted_by', 'deleted_by_id']

const json = (status, body, headers = {}) => ({ status, body, headers })
const refuse = (status, message) => json(status, { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null })

async function caller(claims) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub))
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  const loginTeam = /^team(\d+)@teams\.radical$/i.exec(claims.email || '')?.[1]
  const teamLogin = tags.includes('Team') || !!loginTeam
  // A team login (a visiting team's controller included) trashes but is not a lead.
  const lead = !teamLogin && (p?.role === 'lead' || tags.some((t) => LEAD_TAGS.includes(t)))
  // Whose tasks these are: owner_team null is the home team (App.jsx sessionTeam).
  const t = String(p?.team_number ?? loginTeam ?? '').trim()
  const team = t === '' || t === HOME_TEAM_NUMBER ? null : t
  return { id: String(claims.sub), name: p?.display_name || claims.email || 'Someone', lead, canTrash: lead || teamLogin, team }
}

// Only your own team's tasks can be trashed, restored or deleted for good.
const ownTeam = (query, me) => query.append('owner_team', me.team == null ? 'is.null' : `eq.${me.team}`)

// Does a read ask about the Trash? A filter on the column itself, or one
// inside or=(…) written as deleted_at.<op> (not just the word somewhere).
const names = (query, col) => [...query.keys()].includes(col) || new RegExp(`(^|[(,])${col}\\.`).test(query.get('or') || '')

// Runs before rest.js's own handling of the tasks table. Returns a response
// when it answers the request itself (or refuses it); otherwise null, having
// narrowed the query or cleaned the body for rest.js to carry on with.
export async function guardTasks(method, query, body, req, claims) {
  if (method === 'GET' || method === 'HEAD') {
    if (!names(query, 'deleted_at')) query.append('deleted_at', 'is.null')
    return null
  }

  if (method === 'POST') {
    // New tasks (and upserts onto old ones) can't arrive trashed or name a deleter.
    const rows = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : []
    for (const row of rows) {
      for (const k of STAMPS) delete row[k]
    }
    // An upsert can't land on a task in the Trash: that would edit it there and
    // send it to every board as a live task. Same matching as rest.js.
    const prefer = String(req.headers.prefer || '')
    if (prefer.includes('resolution=merge-duplicates') || prefer.includes('resolution=ignore-duplicates')) {
      const cols = (query.get('on_conflict') || 'id').split(',').map((c) => c.trim())
      const trashed = (await readTable(pool, 'tasks')).filter((t) => t.deleted_at)
      if (rows.some((row) => trashed.some((t) => cols.every((c) => row[c] !== undefined && looseEq(t[c], row[c]))))) {
        return refuse(409, 'That task is in the Trash. Restore it first.')
      }
    }
    return null
  }

  if (method === 'PATCH') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    if (!('deleted_at' in patch)) {
      for (const k of STAMPS) delete patch[k]
      // Always, whatever else the query says: an edit never reaches the Trash.
      query.append('deleted_at', 'is.null')
      return null
    }
    return trashOrRestore(query, patch.deleted_at != null, req, claims)
  }

  if (method === 'DELETE') {
    const me = await caller(claims)
    if (!me.lead) return refuse(403, 'Only a lead can delete a task for good. Move it to the Trash instead.')
    ownTeam(query, me)
    return null
  }
  return null
}

async function trashOrRestore(query, trash, req, claims) {
  const me = await caller(claims)
  if (trash && !me.canTrash) return refuse(403, 'Only a lead can delete tasks')
  const now = new Date().toISOString()
  // Trashing reaches live tasks, restoring reaches trashed ones.
  const q = new URLSearchParams(query)
  // Exactly the side of the Trash this acts on, and only this team's tasks.
  q.delete('deleted_at')
  q.append('deleted_at', trash ? 'is.null' : 'not.is.null')
  ownTeam(q, me)
  let refused = null
  const changes = []
  const out = await transaction(async (db) => {
    await lockTable(db, 'tasks')
    const matched = filterRows(await readTable(db, 'tasks', q), q)
    const res = []
    for (const r of matched) {
      if (trash ? r.deleted_at : !r.deleted_at) continue
      if (!trash && !me.lead && String(r.deleted_by_id) !== me.id) { refused = 'Only the person who deleted it, or a lead, can restore this task'; continue }
      const u = trash
        ? { ...r, deleted_at: now, deleted_by: me.name, deleted_by_id: me.id }
        : { ...r, deleted_at: null, deleted_by: null, deleted_by_id: null }
      await putRow(db, 'tasks', u)
      changes.push(trash ? { table: 'tasks', type: 'DELETE', old_record: r } : { table: 'tasks', type: 'INSERT', record: u })
      res.push(u)
    }
    return res
  })
  publish(changes)
  if (refused && !out.length) return refuse(403, refused)
  const prefer = String(req.headers.prefer || '')
  return prefer.includes('return=representation') ? json(200, out) : json(204, undefined)
}

// Remove tasks that have been in the Trash for more than 30 days. Run at
// start-up and every few hours (index.js). Returns how many went.
export async function purgeTrash(now = Date.now()) {
  const cutoff = now - TRASH_DAYS * DAY
  const changes = []
  await transaction(async (db) => {
    await lockTable(db, 'tasks')
    const old = (await readTable(db, 'tasks')).filter((t) => t.deleted_at && Date.parse(t.deleted_at) < cutoff)
    for (const t of old) {
      await deleteRow(db, 'tasks', t.id)
      changes.push({ table: 'tasks', type: 'DELETE', old_record: t })
    }
  })
  publish(changes)
  return changes.length
}
