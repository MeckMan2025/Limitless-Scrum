// The Office tab: shared photos and documents, in the office_items table,
// answered here instead of by rest.js's generic code, because each item is
// seen only by those it is shared with.
//
//   office_items { id, kind: 'photo'|'doc', team_number, title,
//                  owner_id, owner_name, created_at, updated_at, updated_by, updated_by_id, rev,
//                  share: { everyone, people: [profile ids], groups: [message group ids], edit },
//                  photo: { path, thumb_path, width, height }, caption      (photos)
//                  html, guide_board: board id or null                      (documents),
//                  task_id: the task it is the work document of             (those only) }
//
// A document with a task_id is that task's work document. It is seen, and its
// title and text changed, by everyone on the task (src/lib/taskPeople.js),
// worked out from the task each time and never from a saved list, so people
// added to the task get in and people taken off it lose access. The task is
// named when the document is made, by someone on the task or a lead, and never
// changes; there is one per task. Its sharing can't be changed, nor can it be
// a guide, which is shared with the whole team. Its owner keeps access whatever
// happens to the task, and only they can delete it.
//
// A document with a guide_board is a how-to guide for that board. It holds the
// board's id, so renaming the board keeps its guides. While it is set the
// document is always shared with everyone on the team, whatever is sent: only
// share.edit is still the owner's choice. The board is checked when the value
// changes, so a guide whose board was deleted stays readable and editable
// until its owner picks another. Taking it off leaves the sharing as it is.
//
// Who sees an item: its owner, always; and, on the owner's team only, everyone
// (share.everyone), the people it names, and whoever is in one of the groups
// it names right now. The groups are the message groups (Settings › Message
// groups, src/lib/messageGroupRules.js), so someone who takes a position later
// sees what was shared with that position's group, and someone who leaves it
// stops seeing it. Everyone else gets nothing: not read, not sent over
// realtime, no error, as if the row weren't there.
//
// Guests and team (shared) logins have no Office: they read nothing here and
// write nothing (the same people the Messages tab leaves out, dm.js canReceive).
//
// Writing:
//   POST    a new item, owned by the caller (stamped from the sign-in) on their
//           team. A photo names its file in the 'office' bucket, which must be
//           one the caller uploaded (<their id>/...). So must every photo in a
//           new document's html (<img data-office>, src/lib/officeHtml.js);
//           any other is dropped. No upserts.
//   PATCH   the owner changes anything they wrote: title, caption, html, share,
//           guide_board. A photo in the html stays if the caller uploaded it
//           or it was already in that document, so an editor can keep or move
//           photos others added, but can't name someone else's private photo
//           to have it shown to the document's readers.
//           A document shared with share.edit lets those it is shared with
//           change its title and text, nothing else; a work document lets
//           everyone on its task. A PATCH may send the
//           rev it was based on; if someone saved since, it is refused (409)
//           so nobody's work is overwritten unseen. The server counts rev.
//   DELETE  the owner only. A photo's files go with it.
//
// The photo files themselves (storage.js): the 'office' bucket is never public.
// A file is read with a sign-in, and only by someone who can see an item that
// uses it: a photo item, or a document with it in its html (for a work
// document, someone on its task). Or by the person who uploaded it, who alone
// can still read a photo taken out of a document or left in a deleted one.

import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { deleteCapRefusal } from './writeLimits.js'
import { filterRows, orderRows, project, RESERVED } from '../src/lib/restQuery.js'
import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { parsePrefer } from './restWrite.js'
import { callerScope, keyOf } from './teamScope.js'
import { canReceive } from './dm.js'
import { buildGroups } from '../src/lib/messageGroupRules.js'
import { cleanDocHtml, MAX_DOC_CHARS } from '../src/lib/officeHtml.js'
import { isOnTask } from '../src/lib/taskPeople.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

export const OFFICE_TABLE = 'office_items'
export const OFFICE_BUCKET = 'office'
export const MAX_TITLE = 200
export const MAX_CAPTION = 2000
const MAX_PEOPLE = 300
const MAX_GROUPS = 100
const KINDS = ['photo', 'doc']
// The home team always has these boards on screen, with or without a row yet (App.jsx DEFAULT_BOARDS).
const DEFAULT_BOARD_IDS = ['business', 'technical', 'programming']

const json = (status, body, headers = {}) => ({ status, body, headers })
const refuse = (status, message, code) => json(status, {
  code: code || (status === 403 ? '42501' : status === 409 ? '40001' : 'PGRST100'), message, details: null, hint: null,
})
const fail = (status, message) => Object.assign(new Error(message), { answer: refuse(status, message) })

// ---- who is who ---------------------------------------------------------------

// Everyone who can use Office on this team, and the groups as they stand now.
// { team, people: [profile], groups: Map(group id -> Set(member ids)),
//   tasks: Map(task id -> task), filled by addTasks for work documents }
export async function teamCircle(db, team) {
  const profiles = (await readTable(db, 'profiles'))
    .filter((p) => p?.id && keyOf(p.team_number) === team && canReceive(p))
    .map((p) => ({ ...p, function_tags: Array.isArray(p.function_tags) ? p.function_tags : [] }))
  const docId = team === null ? 'message_groups' : `message_groups@${team}`
  const doc = (await readTable(db, 'scouting_schedule', new URLSearchParams({ id: `eq.${docId}` }))).find((r) => r.id === docId)
  const groups = new Map(buildGroups(doc?.data || {}, profiles).map((g) => [g.id, new Set(g.members.map((m) => String(m.id)))]))
  return { team, people: profiles, groups, tasks: new Map() }
}

// The tasks these items are work documents of, as they are now, added to the
// circle: sees() needs them. Nothing is read when none of them is one. A task
// in the Trash still counts, so its document is there when it is restored.
async function addTasks(db, circle, items) {
  const ids = [...new Set(items.map((r) => r.task_id).filter((id) => id != null).map(String))]
  if (!ids.length) return
  const { rows } = await db.query(`select data from rows where tbl = 'tasks' and id = any($1::text[])`, [ids])
  for (const { data } of rows) if (keyOf(data.owner_team) === circle.team) circle.tasks.set(String(data.id), data)
}

// May this person (an id on the item's team) see this item? For a work
// document, its task must be in the circle first (addTasks).
export function sees(row, id, circle) {
  if (!row || !id) return false
  if (String(row.owner_id) === id) return true
  if (row.task_id != null) {
    const p = circle.people.find((x) => String(x.id) === id)
    return !!p && isOnTask(circle.tasks.get(String(row.task_id)), { name: p.display_name, tags: p.function_tags })
  }
  const share = row.share || {}
  if (share.everyone === true) return circle.people.some((p) => String(p.id) === id)
  if (Array.isArray(share.people) && share.people.map(String).includes(id)) return true
  return Array.isArray(share.groups) && share.groups.some((g) => circle.groups.get(String(g))?.has(id))
}

// Everyone on the team who sees it: who hears about it over realtime.
const audienceOf = (row, circle) => new Set([
  String(row.owner_id),
  ...circle.people.map((p) => String(p.id)).filter((id) => sees(row, id, circle)),
])

// The caller's standing, or null when Office isn't theirs (no profile, a guest, a team login).
async function officeCaller(claims, db = pool) {
  const scope = await callerScope(claims, db)
  if (!scope || scope.guest || scope.teamLogin) return null
  const p = (await readTable(db, 'profiles', new URLSearchParams({ id: `eq.${scope.id}` }))).find((r) => String(r.id) === scope.id)
  if (p && !canReceive(p)) return null
  return scope
}

const sameTeam = (row, scope) => keyOf(row?.team_number) === scope.team

// The items a query asks for that the caller can see.
async function visible(db, table, query, scope, circle) {
  const asked = filterRows((await readTable(db, table, query)).filter((r) => sameTeam(r, scope)), query)
  await addTasks(db, circle, asked)
  return asked.filter((r) => sees(r, scope.id, circle))
}

// ---- what may be stored -------------------------------------------------------

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const ownFile = (path, owner) => typeof path === 'string' && path.startsWith(`${owner}/`) && /^[\w-]+\/[\w.-]+$/.test(path)

// The sharing as asked for, checked against the team. Returns the share or throws.
function cleanShare(input, kind, circle, owner) {
  const s = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const everyone = s.everyone === true
  const uniq = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean))] : [])
  const people = everyone ? [] : uniq(s.people).filter((id) => id !== owner)
  const groups = everyone ? [] : uniq(s.groups)
  if (people.length > MAX_PEOPLE) throw fail(400, `Share with at most ${MAX_PEOPLE} people by name; use a group or Everyone`)
  if (groups.length > MAX_GROUPS) throw fail(400, `Share with at most ${MAX_GROUPS} groups`)
  const known = new Set(circle.people.map((p) => String(p.id)))
  if (people.some((id) => !known.has(id))) throw fail(400, 'One of those people is not on your team')
  if (groups.some((g) => !circle.groups.has(g))) throw fail(400, 'One of those groups does not exist')
  return { everyone, people, groups, edit: kind === 'doc' && s.edit === true }
}

// The board a document is a guide for: one of the caller's team's boards, or
// null for not a guide. Main is a view of the other boards, so never Main.
async function cleanGuideBoard(input, scope, db) {
  if (input == null || input === '') return null
  const id = String(input)
  if (id === 'main') throw fail(400, 'Main shows every board\'s guides. Pick one of the other boards')
  const ours = (scope.team === null && DEFAULT_BOARD_IDS.includes(id))
    || (await readTable(db, 'boards')).some((b) => String(b.id) === id && keyOf(b.owner_team) === scope.team)
  if (!ours) throw fail(400, 'A guide needs one of your team\'s boards')
  return id
}

// A guide's sharing: everyone, keeping only whether they can edit it.
const guideShare = (share) => ({ everyone: true, people: [], groups: [], edit: share?.edit === true })

// The task a new document is the work document of, or null for an ordinary one.
// Called with the table locked, so two people starting one at once get one.
async function cleanTask(input, scope, circle, db) {
  if (input.task_id == null || input.task_id === '') return null
  const id = String(input.task_id)
  if (input.kind !== 'doc') throw fail(400, 'Only a document can belong to a task')
  await addTasks(db, circle, [{ task_id: id }])
  const task = circle.tasks.get(id)
  if (!task || task.deleted_at) throw fail(400, 'That task is not on your team\'s boards any more')
  if (!scope.lead && !isOnTask(task, { name: scope.name, tags: scope.tags })) throw fail(403, 'Only people on the task, or a lead, can start its work document')
  if (input.share != null) throw fail(400, 'A work document is shared with everyone on its task')
  if (input.guide_board) throw fail(400, 'A work document can\'t be a guide')
  const { rowCount } = await db.query(`select 1 from rows where tbl = $1 and data->>'task_id' = $2 limit 1`, [OFFICE_TABLE, id])
  if (rowCount) throw fail(409, 'This task already has a work document. Only people on the task can open it.')
  return id
}

async function cleanPhoto(input, owner, db) {
  const ph = input && typeof input === 'object' ? input : {}
  if (!ownFile(ph.path, owner)) throw fail(400, 'A photo needs a file you uploaded')
  const thumb = ph.thumb_path == null || ph.thumb_path === '' ? null : ph.thumb_path
  if (thumb !== null && !ownFile(thumb, owner)) throw fail(400, 'A photo needs a file you uploaded')
  const paths = thumb ? [ph.path, thumb] : [ph.path]
  const { rows } = await db.query('select path from storage_objects where bucket = $1 and path = any($2::text[])', [OFFICE_BUCKET, paths])
  if (!rows.some((r) => r.path === ph.path)) throw fail(400, 'That photo has not been uploaded')
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null)
  return { path: ph.path, thumb_path: rows.some((r) => r.path === thumb) ? thumb : null, width: num(ph.width), height: num(ph.height) }
}

// keepImage(path): may this photo be in the document? (See the header: own
// uploads, or ones already in it.)
function cleanHtml(v, keepImage) {
  if (v != null && typeof v !== 'string') throw fail(400, 'A document is text')
  if (String(v ?? '').length > MAX_DOC_CHARS) throw fail(400, 'That document is too long to save')
  return cleanDocHtml(v ?? '', { keepImage })
}

// The photo files a saved document shows.
const docImages = (html) => new Set([...String(html ?? '').matchAll(/<img data-office="([^"]+)"/g)].map((m) => m[1]))

// ---- the table ----------------------------------------------------------------

export async function handleOffice(method, table, query, body, req, claims) {
  const { wantRows, upsert } = parsePrefer(req.headers.prefer)
  const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
  const select = query.get('select')
  const reply = (rows, status = 200) => {
    if (single) {
      if (rows.length !== 1) return refuse(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116')
      return json(status, project(rows[0], select))
    }
    return json(status, rows.map((r) => project(r, select)), { 'Content-Range': rows.length ? `0-${rows.length - 1}/*` : '*/*' })
  }
  const done = (rows, status) => (wantRows || single ? reply(rows, status) : json(status === 200 ? 204 : status, undefined))
  const answer = (e) => { if (e.answer) return e; throw e }

  const scope = await officeCaller(claims)
  if (method === 'GET' || method === 'HEAD') {
    if (!scope) return reply([])
    const circle = await teamCircle(pool, scope.team)
    const rows = orderRows(await visible(pool, table, query, scope, circle), query.get('order'))
    const offset = Number(query.get('offset') || 0)
    const limit = query.get('limit') ? Number(query.get('limit')) : undefined
    const r = reply(rows.slice(offset, limit != null ? offset + limit : undefined))
    return method === 'HEAD' ? { ...r, body: undefined } : r
  }
  if (!scope) return refuse(403, 'Office is for teammates: guests and team logins cannot add or change anything here')
  const now = new Date().toISOString()

  if (method === 'POST') {
    if (upsert) return refuse(403, 'Office items cannot be upserted')
    const incoming = Array.isArray(body) ? body : [body || {}]
    if (incoming.length > 50) return refuse(400, 'Add at most 50 at once')
    const changes = []
    const out = await transaction(async (db) => {
      await lockTable(db, table)
      const circle = await teamCircle(db, scope.team)
      const rows = []
      for (const input of incoming) {
        const kind = input?.kind
        if (!KINDS.includes(kind)) throw fail(400, "An Office item is a 'photo' or a 'doc'")
        if ('guide_board' in input && kind !== 'doc') throw fail(400, 'Only a document can be a guide')
        const taskId = await cleanTask(input, scope, circle, db)
        const guide = await cleanGuideBoard(input.guide_board, scope, db)
        const row = {
          id: randomUUID(), kind, team_number: scope.team ?? HOME_TEAM_NUMBER,
          title: text(input.title, MAX_TITLE) || (kind === 'doc' ? 'Untitled document' : ''),
          owner_id: scope.id, owner_name: scope.name || claims.email || 'Someone',
          created_at: now, updated_at: now, updated_by: scope.name || claims.email || 'Someone', updated_by_id: scope.id, rev: 1,
          share: guide ? guideShare(input.share) : cleanShare(input.share, kind, circle, scope.id),
        }
        if (kind === 'photo') Object.assign(row, { photo: await cleanPhoto(input.photo, scope.id, db), caption: String(input.caption ?? '').trim().slice(0, MAX_CAPTION) })
        else Object.assign(row, { html: cleanHtml(input.html, (p) => ownFile(p, scope.id)), guide_board: guide }, taskId ? { task_id: taskId } : {})
        await putRow(db, table, row)
        changes.push({ table, type: 'INSERT', record: row, only: audienceOf(row, circle) })
        rows.push(row)
      }
      return rows
    }).catch(answer)
    if (out instanceof Error) return out.answer
    publish(changes)
    return done(out, 201)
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
      const circle = await teamCircle(db, scope.team)
      const matched = await visible(db, table, query, scope, circle)
      const res = []
      for (const r of matched) {
        const owner = String(r.owner_id) === scope.id
        const keys = Object.keys(input).filter((k) => !['rev', 'updated_at', 'id'].includes(k))
        const editorKeys = ['title', 'html']
        // A work document's task and sharing are fixed, for its owner too.
        if ('task_id' in input && String(input.task_id ?? '') !== String(r.task_id ?? '')) throw fail(400, 'The task a document belongs to can\'t be changed')
        if (r.task_id != null && 'share' in input) throw fail(400, 'A work document is shared with everyone on its task')
        if (r.task_id != null && input.guide_board) throw fail(400, 'A work document can\'t be a guide')
        const mayEdit = r.kind === 'doc' && (r.task_id != null || r.share?.edit === true)
        if (!owner && !(mayEdit && keys.every((k) => editorKeys.includes(k)))) {
          throw fail(403, r.kind === 'doc' && r.share?.edit ? 'Only its owner can change who it is shared with' : 'Only its owner can change this')
        }
        if (input.rev != null && Number(input.rev) !== Number(r.rev || 1)) {
          throw fail(409, `${r.updated_by || 'Someone'} saved a newer version. Load it before saving again.`)
        }
        const u = { ...r }
        if ('title' in input) u.title = text(input.title, MAX_TITLE) || (r.kind === 'doc' ? 'Untitled document' : '')
        if ('caption' in input && r.kind === 'photo') u.caption = String(input.caption ?? '').trim().slice(0, MAX_CAPTION)
        if ('html' in input && r.kind === 'doc') {
          const had = docImages(r.html)
          u.html = cleanHtml(input.html, (p) => ownFile(p, scope.id) || had.has(p))
        }
        if ('guide_board' in input) {
          if (r.kind !== 'doc') throw fail(400, 'Only a document can be a guide')
          // Only a new value is checked: the board of an old one may be gone.
          if (String(input.guide_board ?? '') !== String(r.guide_board ?? '')) u.guide_board = await cleanGuideBoard(input.guide_board, scope, db)
        }
        if (u.guide_board) u.share = guideShare('share' in input ? input.share : r.share)
        else if ('share' in input) u.share = cleanShare(input.share, r.kind, circle, String(r.owner_id))
        Object.assign(u, { updated_at: now, updated_by: scope.name || claims.email || 'Someone', updated_by_id: scope.id, rev: Number(r.rev || 1) + 1 })
        await putRow(db, table, u)
        const before = audienceOf(r, circle)
        const after = audienceOf(u, circle)
        changes.push({ table, type: 'UPDATE', record: u, old_record: r, only: after })
        // No longer shared with them: it goes from their screens.
        const dropped = new Set([...before].filter((id) => !after.has(id)))
        if (dropped.size) changes.push({ table, type: 'DELETE', old_record: { id: r.id }, only: dropped })
        res.push(u)
      }
      return res
    }).catch(answer)
    if (out instanceof Error) return out.answer
    publish(changes)
    return done(out, 200)
  }

  if (method === 'DELETE') {
    const changes = []
    const out = await transaction(async (db) => {
      await lockTable(db, table)
      const circle = await teamCircle(db, scope.team)
      const matched = await visible(db, table, query, scope, circle)
      const tooMany = deleteCapRefusal(table, query, matched.length)
      if (tooMany) throw fail(400, tooMany)
      if (matched.some((r) => String(r.owner_id) !== scope.id)) throw fail(403, 'Only its owner can delete this')
      for (const r of matched) {
        await deleteRow(db, table, r.id)
        changes.push({ table, type: 'DELETE', old_record: { id: r.id }, only: audienceOf(r, circle) })
      }
      return matched
    }).catch(answer)
    if (out instanceof Error) return out.answer
    publish(changes)
    for (const r of out) if (r.kind === 'photo') await removeFiles([r.photo?.path, r.photo?.thumb_path]).catch((e) => console.error('office: could not remove files:', e.message))
    return done(out, 200)
  }

  return refuse(405, 'Method not allowed')
}

// ---- the files ----------------------------------------------------------------

let storageRoot = null
const root = async () => (storageRoot ??= (await import('./storage.js')).storageRoot())

async function removeFiles(paths) {
  const { resolve, sep } = await import('node:path')
  const base = resolve(await root(), OFFICE_BUCKET)
  for (const p of paths.filter(Boolean)) {
    const file = resolve(base, p)
    if (!file.startsWith(base + sep)) continue
    await rm(file, { force: true })
    await pool.query('delete from storage_objects where bucket = $1 and path = $2', [OFFICE_BUCKET, p])
  }
}

// May the caller read this file of the 'office' bucket? Their own uploads, or
// a file of an item they can see: a photo item's, or a photo in a document.
export async function mayReadOfficeFile(claims, path) {
  const scope = await officeCaller(claims)
  if (!scope) return false
  if (String(path).startsWith(`${scope.id}/`)) return true
  const { rows } = await pool.query(
    `select data from rows where tbl = $1 and (data->'photo'->>'path' = $2 or data->'photo'->>'thumb_path' = $2
       or (data->>'kind' = 'doc' and strpos(data->>'html', $3) > 0))`,
    [OFFICE_TABLE, String(path), `data-office="${String(path)}"`])
  const ours = rows.map((r) => r.data).filter((d) => sameTeam(d, scope))
  if (!ours.length) return false
  const circle = await teamCircle(pool, scope.team)
  // A work document is seen by its task's people, so its task is needed.
  await addTasks(pool, circle, ours)
  return ours.some((d) => sees(d, scope.id, circle))
}

// May the caller write (upload or remove) this file? Only under their own id,
// and only someone Office is for.
export async function mayWriteOfficeFile(claims, path) {
  return !!(await officeCaller(claims)) && ownFile(String(path), String(claims?.sub ?? ''))
}
