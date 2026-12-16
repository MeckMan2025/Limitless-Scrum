// Home page announcements: the home_announcements table, answered here instead
// of by rest.js's generic code, because only leads may post them.
//
//   home_announcements  { id, team_number, body, audience: { everyone, roles[] },
//                         created_by, created_by_id, created_at, expires_at?,
//                         edited_at?, edited_by? }
//
// - On our team, the positions with the 'announcements' permission (every
//   lead, unless our Admins changed it: src/lib/permissionRules.js) post, edit
//   or delete announcements; on a visiting team, its full-access controller
//   (functions.js authorizeAdmin). Only ever on their own team. Who posted it,
//   and who last edited it and when, are stamped from the profile.
// - An announcement is for everyone, or for the people holding any of the
//   roles it names (the stored role tags, as in profiles.function_tags). That
//   is who it is shown to, not a secret: everyone on the team can read every
//   announcement of their team, and the app shows each person theirs.
// - Other teams' announcements are invisible: not read, not written, and not
//   sent over realtime (publish's `only`).
// - An edit changes the text, who it's for and the last day, checked as a new
//   one is. Who posted it and when stay as they were.

import { randomUUID } from 'node:crypto'
import { deleteCapRefusal } from './writeLimits.js'
import { filterRows, orderRows, project, RESERVED } from '../src/lib/restQuery.js'
import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { authorizeAdmin, teamKey } from './functions.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { parsePrefer } from './restWrite.js'
import { callerScope, leadMay } from './teamScope.js'

export const ANNOUNCEMENT_TABLE = 'home_announcements'
export const MAX_ANNOUNCEMENT = 1000
const MAX_ROLES = 40
const json = (status, body, headers = {}) => ({ status, body, headers })
const refuse = (status, message) => json(status, { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null })

// An announcement as a lead typed it, cleaned. Returns an error message or the fields.
function clean(input) {
  const body = String(input?.body ?? '').trim()
  if (!body) return 'An announcement needs some text'
  if (body.length > MAX_ANNOUNCEMENT) return `An announcement can be at most ${MAX_ANNOUNCEMENT} characters`
  const roles = Array.isArray(input?.audience?.roles)
    ? [...new Set(input.audience.roles.map((r) => String(r ?? '').trim().slice(0, 60)).filter(Boolean))].slice(0, MAX_ROLES)
    : []
  const everyone = input?.audience?.everyone === true || !roles.length
  let expires_at = null
  if (input?.expires_at != null && input.expires_at !== '') {
    if (Number.isNaN(Date.parse(input.expires_at))) return 'The last day to show it is not a date'
    expires_at = new Date(input.expires_at).toISOString()
  }
  return { body, audience: everyone ? { everyone: true, roles: [] } : { everyone: false, roles }, expires_at }
}

export async function handleAnnouncements(method, table, query, body, req, claims) {
  const { wantRows } = parsePrefer(req.headers.prefer)
  const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
  const select = query.get('select')
  const profiles = await readTable(pool, 'profiles')
  const mine = profiles.find((p) => String(p.id) === String(claims.sub)) || null
  // One definition of "your team" (teamScope.js): a team login's address, else
  // the profile's. No profile: undefined, which matches no announcement.
  const scope = await callerScope(claims)
  const team = scope?.team
  const now = new Date().toISOString()

  const reply = (rows, status = 200) => {
    if (single) {
      if (rows.length !== 1) return refuse(406, 'JSON object requested, multiple (or no) rows returned')
      return json(status, project(rows[0], select))
    }
    return json(status, rows.map((r) => project(r, select)), { 'Content-Range': rows.length ? `0-${rows.length - 1}/*` : '*/*' })
  }
  const done = (rows, status) => (wantRows || single ? reply(rows, status) : json(status === 200 ? 204 : status, undefined))
  // Only ever this team's rows.
  const ours = (rows) => rows.filter((r) => teamKey(r.team_number) === team)

  if (method === 'GET' || method === 'HEAD') {
    const rows = orderRows(filterRows(ours(await readTable(pool, table, query)), query), query.get('order'))
    const offset = Number(query.get('offset') || 0)
    const limit = query.get('limit') ? Number(query.get('limit')) : undefined
    const r = reply(rows.slice(offset, limit != null ? offset + limit : undefined))
    return method === 'HEAD' ? { ...r, body: undefined } : r
  }

  // Ours: by position. A visiting team's: its controller.
  const who = team === null ? null : await authorizeAdmin(claims)
  const may = team === null ? leadMay(scope, 'announcements') : !!who && who.team === team
  if (!may) return refuse(403, "Your positions don't let you post, edit or delete announcements")
  // Everyone on this team, for realtime.
  const audience = new Set(profiles.filter((p) => teamKey(p.team_number) === team).map((p) => String(p.id)))

  if (method === 'POST') {
    if (parsePrefer(req.headers.prefer).upsert) return refuse(403, 'Announcements cannot be upserted')
    const incoming = Array.isArray(body) ? body : [body || {}]
    const rows = []
    for (const input of incoming) {
      const fields = clean(input || {})
      if (typeof fields === 'string') return refuse(400, fields)
      rows.push({
        ...fields, id: randomUUID(), team_number: team ?? HOME_TEAM_NUMBER,
        created_by: mine?.display_name || claims.email || 'A lead', created_by_id: String(claims.sub), created_at: now,
      })
    }
    await transaction(async (db) => { await lockTable(db, table); for (const r of rows) await putRow(db, table, r) })
    publish(rows.map((record) => ({ table, type: 'INSERT', record, only: audience })))
    return done(rows, 201)
  }

  // A change or removal must say which rows: one with no filter would reach them all.
  if ((method === 'PATCH' || method === 'DELETE') && ![...query.keys()].some((k) => !RESERVED.has(k))) {
    return refuse(400, 'Say which rows: a filter such as id=eq.<id> is needed')
  }

  if (method === 'PATCH') {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const changes = []
    const out = await transaction(async (db) => {
      await lockTable(db, table)
      const matched = filterRows(ours(await readTable(db, table, query)), query)
      const res = []
      for (const r of matched) {
        // What the edit names, over what it was; checked as a new one is.
        const fields = clean({
          body: 'body' in input ? input.body : r.body,
          audience: 'audience' in input ? input.audience : r.audience,
          expires_at: 'expires_at' in input ? input.expires_at : r.expires_at,
        })
        if (typeof fields === 'string') throw Object.assign(new Error(fields), { answer: refuse(400, fields) })
        const u = { ...r, ...fields, edited_at: now, edited_by: mine?.display_name || claims.email || 'A lead' }
        await putRow(db, table, u)
        changes.push({ table, type: 'UPDATE', record: u, old_record: r, only: audience })
        res.push(u)
      }
      return res
    }).catch((e) => { if (e.answer) return e; throw e })
    if (out instanceof Error) return out.answer
    publish(changes)
    return done(out, 200)
  }

  if (method === 'DELETE') {
    const changes = []
    const out = await transaction(async (db) => {
      await lockTable(db, table)
      const matched = filterRows(ours(await readTable(db, table, query)), query)
      const tooMany = deleteCapRefusal(table, query, matched.length)
      if (tooMany) throw Object.assign(new Error(tooMany), { answer: refuse(400, tooMany) })
      for (const r of matched) {
        await deleteRow(db, table, r.id)
        changes.push({ table, type: 'DELETE', old_record: r, only: audience })
      }
      return matched
    }).catch((e) => { if (e.answer) return e; throw e })
    if (out instanceof Error) return out.answer
    publish(changes)
    return done(out, 200)
  }

  return refuse(405, 'Method not allowed')
}
