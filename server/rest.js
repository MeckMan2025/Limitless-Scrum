// The app's tables: the part of PostgREST the app uses, at /rest/v1.
//
// The same reads and writes src/lib/localDb.js answered in the browser,
// answered here from PostgreSQL for everyone: filters, order, limit/offset,
// counts, single-object reads, inserts, upserts, updates and deletes. The
// query language itself is shared (src/lib/restQuery.js).
//
// Only signed-in people may read or write. The one exception is the question
// the sign-up screen asks before an account exists: is this email invited?
//
// Every table is open to everyone signed in, except direct_messages: who may
// read and write those is decided in dm.js, and nowhere else. And
// suggestion_plans, which is read-only here (planRules.js). And app_visits and
// app_sessions, which nobody reads or writes here (appVisits.js,
// appSessions.js). And office_items, the
// Office tab's photos and documents, each only for those it is shared with
// (officeRules.js).

import { notifyStoredChanges } from './notify.js'
import { randomUUID } from 'node:crypto'
import { looseEq, filterRows, orderRows, project } from '../src/lib/restQuery.js'
import { unfilteredRefusal, deleteCapRefusal } from './writeLimits.js'
import { pool, validTable, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { approvedRole } from './auth.js'
import { publish } from './realtime.js'
import { UNIQUE, parsePrefer, conflictColumns, conflictAllowed, upsertTarget, insertClash, normalizeBody } from './restWrite.js'
import { guardTeamAccounts } from './teamAccountsRule.js'
import { cascadeRename } from './renameCascade.js'
import { guardProfiles } from './profiles-rule.js'
import { guardInvites } from './invites-rule.js'
import { attendanceWriteRefusal } from './attendanceRules.js'
import * as dm from './dm.js'
import { guardTeamDocs } from './teamDocs.js'
import { POLL_TABLES, handlePolls } from './pollRules.js'
import { ANNOUNCEMENT_TABLE, handleAnnouncements } from './announcementRules.js'
import { OFFICE_TABLE, handleOffice } from './officeRules.js'
import { guardTasks } from './taskTrash.js'
import { signoffCaller, stampTask, notifySignoff } from './taskSignoff.js'
import { NOTIFICATIONS, guardNotifications } from './notificationsRule.js'
import { teamScoped, callerScope, mayReach, shapeRow, matchRows, teamWriteRefusal, prepareInsert, movesTeam, rowChangeRefusal, mayAddEvents } from './teamScope.js'
import { guardSuggestionReview } from './suggestionReview.js'
import { guardSuggestions } from './suggestionRules.js'
import { NOTICE_TABLES, guardNotices } from './noticeRules.js'
import { PLAN_TABLE, RELEASE_TABLE, guardPlans } from './planRules.js'
import { SCHEDULED, guardScheduled } from './scheduledRule.js'
import { VISITS_TABLE, noteHeartbeat } from './appVisits.js'
import { SESSIONS_TABLE } from './appSessions.js'

const json = (status, body, headers = {}) => ({ status, body, headers })

// Prefer, upsert targets, clashes and UNIQUE columns: restWrite.js, shared
// with every rule that checks a write, so they all mean the same row.
const pgError = (status, code, message) => json(status, { code, message, details: null, hint: null })

// A reviewer's reply to a suggestion (one per suggestion; saving it empty
// removes it). Who replied and when are stamped here from the sign-in, so the
// name on a reply can't be typed in by hand. Same rule as ETS's
// stamp_suggestion_reply trigger.
async function callerName(claims) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub))
  return p?.display_name || claims.email || 'A reviewer'
}
// Who made a row, stamped from the sign-in on a new one and kept as stored on
// every change after: a suggestion's author, a request's requester, a
// calendar event's maker. A suggestion's decision is stamped likewise.
const OWNER_FIELDS = {
  suggestions: (name, sub) => ({ author: name, author_id: sub, user_id: sub }),
  requests: (name, sub) => ({ requested_by: name, requested_by_user_id: sub }),
  calendar_events: (name, sub) => ({ added_by: name, added_by_user_id: sub }),
}
function stampOwner(table, row, old, name, claims, now) {
  const fields = OWNER_FIELDS[table]
  if (!fields) return row
  const mine = fields(name, String(claims.sub))
  if (!old) return { ...row, ...mine }
  // As stored: a column the old row never had stays absent (older rows).
  const out = { ...row }
  const keep = (k) => { if (old[k] === undefined) delete out[k]; else out[k] = old[k] }
  Object.keys(mine).forEach(keep)
  if (table === 'suggestions') {
    if (out.status !== old.status) Object.assign(out, { decided_by: name, decided_at: now })
    else ['decided_by', 'decided_at'].forEach(keep)
  }
  return out
}
function stampReply(table, row, old, name, now) {
  if (table !== 'suggestions') return row
  if (!old) return { ...row, reply: null, replied_by: null, replied_at: null }
  const reply = String(row.reply ?? '').trim().slice(0, 2000) || null
  if (reply === (old.reply ?? null)) return { ...row, reply, replied_by: old.replied_by ?? null, replied_at: old.replied_at ?? null }
  return { ...row, reply, replied_by: reply ? name : null, replied_at: reply ? now : null }
}

// path is what follows /rest/v1. claims: the signed-in person, or null.
export async function handleRest(method, path, query, body, req, claims) {
  if (path.startsWith('/rpc/')) {
    const fn = path.slice(5)
    if (fn === 'check_approved_email') return json(200, await approvedRole(body?.p_email ?? query.get('p_email')))
    if (!claims) return pgError(401, 'PGRST301', 'Sign in first')
    return pgError(404, 'PGRST202', `Could not find the function public.${fn}`)
  }

  if (!claims) return pgError(401, 'PGRST301', 'Sign in first')

  const table = decodeURIComponent(path.replace(/^\//, '').split('/')[0])
  if (!validTable(table)) return pgError(404, 'PGRST205', `Could not find the table 'public.${table}'`)
  // How often each person opens the app: not here, even for an Admin (functions.js app-visits).
  if (table === VISITS_TABLE) return pgError(403, '42501', "App checks can't be read or changed here")
  // Nor each person's sessions (functions.js app-sessions).
  if (table === SESSIONS_TABLE) return pgError(403, '42501', "Analytics can't be read or changed here")
  normalizeBody(table, body)
  const pref = parsePrefer(req.headers.prefer)
  if (pref.invalid) return pgError(400, 'PGRST102', 'Prefer: resolution must be merge-duplicates or ignore-duplicates, once')
  // Only the upsert keys the app uses (restWrite.js CONFLICT_KEYS), before any guard reads the request.
  // A change or removal says which rows (writeLimits.js), on every table.
  const unfiltered = unfilteredRefusal(method, query); if (unfiltered) return pgError(400, 'PGRST100', unfiltered)
  if (!conflictAllowed(table, query)) return pgError(400, 'PGRST100', `on_conflict=${query.get('on_conflict')} is not allowed on ${table}`)
  const refusedProfile = table === 'profiles' && await guardProfiles(method, query, body, req, claims); if (refusedProfile) return refusedProfile
  const refusedInvite = table === 'approved_emails' && await guardInvites(method, query, body, req, claims); if (refusedInvite) return refusedInvite
  const attendanceRefusal = await attendanceWriteRefusal(method, table, claims); if (attendanceRefusal) return attendanceRefusal
  const refusedTeamAccount = table === 'team_accounts' && await guardTeamAccounts(method, query, body, req, claims); if (refusedTeamAccount) return refusedTeamAccount
  const refusedNotification = table === NOTIFICATIONS && await guardNotifications(method, query, body, req, claims); if (refusedNotification) return refusedNotification
  const refusedReview = table === 'suggestions' && await guardSuggestionReview(method, query, body, req, claims); if (refusedReview) return refusedReview
  const refusedNotice = NOTICE_TABLES.includes(table) && await guardNotices(method, table, query, body, req, claims); if (refusedNotice) return refusedNotice
  // Plans: read here, written only through planRules.js (an approver's buttons, the agent's key).
  const refusedPlan = (table === PLAN_TABLE || table === RELEASE_TABLE) && guardPlans(method); if (refusedPlan) return refusedPlan
  const refusedScheduled = table === SCHEDULED && await guardScheduled(method, query, body, req, claims); if (refusedScheduled) return refusedScheduled
  const teamDocAnswer = table === 'scouting_schedule' && await guardTeamDocs(method, query, body, req, claims); if (teamDocAnswer) return teamDocAnswer
  if (POLL_TABLES.includes(table)) return handlePolls(method, table, query, body, req, claims)
  if (table === ANNOUNCEMENT_TABLE) return handleAnnouncements(method, table, query, body, req, claims)
  // The Office tab: each photo and document only for those it is shared with (officeRules.js).
  if (table === OFFICE_TABLE) return handleOffice(method, table, query, body, req, claims)
  const trashAnswer = table === 'tasks' && await guardTasks(method, query, body, req, claims); if (trashAnswer) return trashAnswer
  const refusedSuggestion = table === 'suggestions' && await guardSuggestions(method, query, body, req, claims); if (refusedSuggestion) return refusedSuggestion

  const prefer = String(req.headers.prefer || '')
  const accept = String(req.headers.accept || '')
  const single = accept.includes('vnd.pgrst.object')
  const { wantRows, wantCount } = pref
  const select = query.get('select')

  const finish = (result, status = 200) => {
    if (single) {
      if (result.length !== 1) {
        return pgError(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned')
      }
      return json(status, project(result[0], select))
    }
    const total = result.length
    const offset = Number(query.get('offset') || 0)
    const limit = query.get('limit') ? Number(query.get('limit')) : undefined
    const page = result.slice(offset, limit != null ? offset + limit : undefined).map((r) => project(r, select))
    const range = page.length ? `${offset}-${offset + page.length - 1}/${wantCount ? total : '*'}` : `*/${wantCount ? total : '*'}`
    return json(status, page, { 'Content-Range': range })
  }

  // direct_messages: only your own conversations, for reads and writes alike.
  const priv = dm.isPrivate(table)
  // Team-owned tables (teamScope.js): only your own team's rows.
  // Profiles: everyone's, but of another team's only PUBLIC_PROFILE.
  const scoped = teamScoped(table)
  const scope = scoped || table === 'profiles' ? await callerScope(claims) : null
  // The calendar: only those who may add events write new ones (a member requests one).
  if (table === 'calendar_events' && method === 'POST' && !mayAddEvents(scope)) {
    return pgError(403, '42501', 'Only a lead, Outreach or Finance can add events: send a request instead')
  }
  // mode: 'read', 'write' for the rows a PATCH may reach, 'delete' for a DELETE's.
  const tableRows = async (db, mode = 'read') => {
    if (priv) return dm.visibleRows(db, claims)
    const rows = await readTable(db, table, query)
    return scoped ? rows.filter((r) => mayReach(table, r, scope, mode)) : rows
  }
  const refused = (e) => { if (e.pgrst) return e; throw e }
  const otherTeam = (message) => Object.assign(new Error(message), { pgrst: pgError(403, '42501', message) })

  if (method === 'GET' || method === 'HEAD') {
    // Shaped before filtering, so no filter can test what isn't shown.
    const rows = (await tableRows(pool)).map((r) => shapeRow(table, r, scope))
    const r = finish(orderRows(filterRows(rows, query), query.get('order')))
    return method === 'HEAD' ? { ...r, body: undefined } : r
  }

  if (method === 'POST') {
    if (priv) { try { dm.checkWrite('POST', prefer) } catch (e) { return refused(e).pgrst } }
    const incoming = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : [])
    if (priv) { try { await dm.checkSend(incoming, claims) } catch (e) { return refused(e).pgrst } }
    const { ignore, upsert } = pref
    const conflictCols = conflictColumns(query)
    const now = new Date().toISOString()
    const changes = []
    // An upsert onto an existing suggestion is an edit like PATCH, so its reply
    // is stamped the same way (a forged replied_by is ignored).
    const name = OWNER_FIELDS[table] ? await callerName(claims) : null
    // Tasks: sign-offs and completion are the server's (taskSignoff.js).
    const tw = table === 'tasks' ? await signoffCaller(claims, method, query) : null
    const written = await transaction(async (db) => {
      await lockTable(db, table)
      const rows = upsert || UNIQUE[table] ? await readTable(db, table) : []
      const out = []
      for (const r of incoming) {
        const row = priv ? await dm.newMessage(db, r, claims, now) : { ...r }
        // Into your own team only; a visitor's blank team is stamped with theirs.
        if (scoped) {
          const no = teamWriteRefusal(table, row, scope) || await prepareInsert(table, row, scope, db)
          if (no) throw otherTeam(no)
        }
        const idx = upsert ? upsertTarget(table, rows, row, conflictCols) : -1
        if (scoped && idx >= 0 && (!mayReach(table, rows[idx], scope, 'write') || movesTeam(table, rows[idx], row))) throw otherTeam('That belongs to another team')
        const notYours = scoped && idx >= 0 && rowChangeRefusal(table, rows[idx], row, scope)
        if (notYours) throw otherTeam(notYours)
        if (idx >= 0) {
          if (ignore) { out.push(rows[idx]); continue }
          // The row keeps its own id whatever the conflict was matched on.
          let merged = stampOwner(table, stampReply(table, { ...rows[idx], ...row, id: rows[idx].id, updated_at: now }, rows[idx], name, now), rows[idx], name, claims, now)
          if (tw) merged = stampTask(merged, rows[idx], tw, now)
          await putRow(db, table, merged)
          changes.push({ table, type: 'UPDATE', record: merged, old_record: rows[idx] })
          if (table === 'profiles') await cascadeRename(db, rows[idx], merged, changes)
          rows[idx] = merged
          out.push(merged)
          continue
        }
        if (row.id == null) row.id = randomUUID()  // direct_messages too: newMessage leaves it null unless the sender chose one
        if (!('created_at' in row)) row.created_at = now
        if (table === 'suggestions') Object.assign(row, stampReply(table, row, null))
        if (tw) Object.assign(row, stampTask(row, null, tw, now))
        Object.assign(row, stampOwner(table, row, null, name, claims, now))
        // A new row, upsert or not: it may not take another row's id (that
        // would replace it whole) or a UNIQUE value another row holds.
        {
          const clash = await db.query('select 1 from rows where tbl = $1 and id = $2', [table, String(row.id)])
          if (clash.rowCount || insertClash(table, rows, { ...row, id: null })) {
            const e = new Error(`duplicate key value violates unique constraint "${table}_pkey"`)
            e.pgrst = pgError(409, '23505', e.message)
            throw e
          }
        }
        // A group message can arrive hidden from those who left (dm.js): stored with it.
        await putRow(db, table, priv ? dm.toStore(row) : row)
        changes.push({ table, type: 'INSERT', record: row })
        if (upsert || UNIQUE[table]) rows.push(row)
        out.push(row)
      }
      return out
    }).catch(refused)
    if (written instanceof Error) return written.pgrst
    if (priv) dm.noteSent(claims, written.length)
    publish(changes)
    if (tw) await notifySignoff(tw).catch((e) => console.error('sign-off notifications:', e.message))
    await notifyStoredChanges(changes, claims).catch((e) => console.error('notify:', e))
    if (!wantRows && !single) return json(201, undefined)
    return finish(written, 201)
  }

  if (method === 'PATCH') {
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const now = new Date().toISOString()
    const changes = []
    const name = OWNER_FIELDS[table] ? await callerName(claims) : null
    const tw = table === 'tasks' ? await signoffCaller(claims, method, query) : null
    const updated = await transaction(async (db) => {
      await lockTable(db, table)
      const visible = await tableRows(db, 'write')
      // Matched on what the caller may see (matchRows); leaving a group leaves all of it, whichever of its messages were named.
      const picked = matchRows(table, visible, query, scope)
      const matched = priv ? dm.widenLeave(visible, picked, patch) : picked
      if (scoped && matched.some((r) => movesTeam(table, r, patch))) throw otherTeam("A row can't be moved to another team")
      const notYours = scoped && matched.map((r) => rowChangeRefusal(table, r, patch, scope)).find(Boolean)
      if (notYours) throw otherTeam(notYours)
      const out = []
      for (const r of matched) {
        if (priv) {
          const u = dm.updatedMessage(r, patch, claims, now)
          if (u !== r && !dm.canSee(claims, u)) {
            // The caller hid it (dm.js): gone for them, and only they are
            // told. Deleted for good once the other person has hidden it too.
            if (dm.hiddenForAll(u)) await deleteRow(db, table, r.id)
            else await putRow(db, table, dm.toStore(u))
            changes.push({ table, type: 'DELETE', old_record: r, only: new Set([String(claims.sub)]) })
          } else if (u !== r) {
            await putRow(db, table, dm.toStore(u))
            changes.push({ table, type: 'UPDATE', record: u, old_record: r })
          }
          out.push(u)
          continue
        }
        // A message's updated_at is the server's: a read receipt can't backdate it.
        let u = stampOwner(table, stampReply(table, { ...r, ...patch, id: r.id, updated_at: table === 'messages' ? now : (patch.updated_at ?? now) }, r, name, now), r, name, claims, now)
        if (tw) u = stampTask(u, r, tw, now)
        await putRow(db, table, u)
        changes.push({ table, type: 'UPDATE', record: u, old_record: r })
        // A new display name: their rows recorded by name move with it.
        if (table === 'profiles') await cascadeRename(db, r, u, changes)
        out.push(u)
      }
      return out
    }).catch(refused)
    if (updated instanceof Error) return updated.pgrst
    publish(changes)
    // The app's heartbeat, on your own profile: maybe a check (appVisits.js).
    // Counting never fails the heartbeat.
    if (table === 'profiles' && patch.last_seen_at) {
      const own = changes.find((c) => c.table === 'profiles' && String(c.old_record?.id) === String(claims.sub))
      if (own) await noteHeartbeat(own.old_record, claims).catch((e) => console.error('app checks: could not count:', e.message))
    }
    if (tw) await notifySignoff(tw).catch((e) => console.error('sign-off notifications:', e.message))
    await notifyStoredChanges(changes, claims).catch((e) => console.error('notify:', e))
    if (!wantRows && !single) return json(204, undefined)
    return finish(updated)
  }

  if (method === 'DELETE') {
    const changes = []
    const removed = await transaction(async (db) => {
      await lockTable(db, table)
      const matched = matchRows(table, await tableRows(db, 'delete'), query, scope)
      // Not too many at once (writeLimits.js): refused whole, nothing removed.
      const tooMany = deleteCapRefusal(table, query, matched.length)
      if (tooMany) throw Object.assign(new Error(tooMany), { pgrst: pgError(400, 'PGRST100', tooMany) })
      if (priv) for (const r of matched) dm.checkDelete(r, claims)
      for (const r of matched) {
        await deleteRow(db, table, r.id)
        changes.push({ table, type: 'DELETE', old_record: r })
      }
      return matched
    }).catch(refused)
    if (removed instanceof Error) return removed.pgrst
    publish(changes)
    if (!wantRows && !single) return json(204, undefined)
    return finish(removed)
  }

  return pgError(405, 'PGRST000', 'Method not allowed')
}
