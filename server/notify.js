// Notifications are made here, by the server, never written by a browser.
//
//   POST /functions/v1/notify  { kind, ref, to?, role? }
//
// The browser says WHAT happened (a kind, and the id of the row it happened
// to); the server reads that row and decides the rest:
//   - who hears about it: from the row itself (a task's assignees and lead,
//     its team). `to` can only narrow that list, e.g. to the assignees just
//     added; a name not on the row is refused;
//   - what it says: built here from stored rows (the caller's name, the
//     task's title), never text from the request;
//   - who sent it, when, and for which team: stamped here.
// The caller must be on the row's team and able to have made the change
// (not a guest, a team login or another team's member); a role change needs
// an admin over that person.
//
// The same notification to the same person for the same thing is made once
// within WINDOW_MS, so a replayed request adds nothing, while a real repeat
// later (unassigned and assigned again, completed again) still tells them.
//
// Push: rows are handed to pushRows() as they are written. Push isn't wired
// on this server (send-push is a stub in functions.js); that is the one
// place to wire it.

import { randomUUID } from 'node:crypto'
import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { authorizeAdmin, teamKey, isTeamLogin } from './functions.js'
import { taskLabel } from '../src/lib/taskProject.js'
import { roleLabel } from '../src/data/orgRoles.js'

export const WINDOW_MS = 10 * 60 * 1000
const TABLE = 'notifications'

const ok = (body) => ({ status: 200, body })
const fail = (status, message) => ({ status, body: { error: message, message } })
const lower = (s) => String(s ?? '').trim().toLowerCase()
const tagsOf = (p) => (Array.isArray(p?.function_tags) ? p.function_tags : [])
const isGuest = (p) => p?.authority_tier === 'guest' || tagsOf(p).includes('Guest')
// Someone a notification can go to: a person, not a guest or a team's shared login.
const reachable = (p) => !!p && !isGuest(p) && !tagsOf(p).includes('Team')

// Where push would be sent from. Not wired on this server (see above).
function pushRows() {}

async function profiles() { return readTable(pool, 'profiles') }

// The signed-in caller, as someone who can act on their team's rows.
async function actor(claims, all) {
  const me = all.find((p) => String(p.id) === String(claims.sub))
  if (!me) return { refuse: fail(403, 'Make your profile first') }
  if (isGuest(me)) return { refuse: fail(403, "Guests can't send notifications") }
  return { me, team: teamKey(me.team_number), teamLogin: isTeamLogin(tagsOf(me), claims.email) }
}

// People on `team` with one of these names (display names are unique per team).
const byNames = (all, team, names) => {
  const want = new Set(names.map(lower).filter(Boolean))
  return all.filter((p) => teamKey(p.team_number) === team && want.has(lower(p.display_name)))
}

// Narrow the row's own recipients to `to`, if given; a name not among them is refused.
function narrow(names, to) {
  if (to == null) return { names }
  const asked = (Array.isArray(to) ? to : [to]).map(String)
  const mine = new Set(names.map(lower))
  if (asked.some((n) => !mine.has(lower(n)))) return { refuse: fail(403, "That person isn't on it") }
  return { names: asked }
}

async function taskFor(ref, who) {
  const task = (await readTable(pool, 'tasks')).find((t) => String(t.id) === String(ref))
  if (!task) return { refuse: fail(404, 'No such task') }
  if (teamKey(task.owner_team) !== who.team) return { refuse: fail(403, "That task isn't your team's") }
  return { task }
}

// Each kind: (input, claims, people) -> { notes: [{ to, type, title, body, data?, key }] } or { refuse }.
const KINDS = {
  async task_assigned({ ref, to }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const t = await taskFor(ref, who); if (t.refuse) return t
    const { task } = t
    const on = (task.assignees?.length ? task.assignees : [task.assignee]).filter((n) => n && n !== task.lead)
    const n = narrow(on, to); if (n.refuse) return n
    const label = taskLabel(task)
    return {
      notes: byNames(all, who.team, n.names).map((p) => ({
        to: p, type: 'task_assigned', title: 'Task Assigned', body: `${who.me.display_name} assigned you to "${label}"`, key: `task_assigned:${task.id}`,
      })),
      who,
    }
  },

  async task_lead({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const t = await taskFor(ref, who); if (t.refuse) return t
    const { task } = t
    if (!task.lead) return { notes: [], who }
    return {
      notes: byNames(all, who.team, [task.lead]).map((p) => ({
        to: p, type: 'task_assigned', title: 'Task Lead', body: `${who.me.display_name} made you the lead of "${taskLabel(task)}"`, key: `task_lead:${task.id}`,
      })),
      who,
    }
  },

  // Everyone on the team, once the task really is completed. A team's shared
  // login completing one tells nobody, as before.
  async task_completed({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const t = await taskFor(ref, who); if (t.refuse) return t
    const { task } = t
    if (task.status !== 'completed') return { refuse: fail(409, "That task isn't completed") }
    if (who.teamLogin) return { notes: [], who }
    return {
      notes: all.filter((p) => teamKey(p.team_number) === who.team).map((p) => ({
        to: p, type: 'task_completed', title: 'Task Completed', body: `${who.me.display_name} completed "${taskLabel(task)}"`,
        key: `task_completed:${task.id}:${task.completed_at || task.completedAt || ''}`,
      })),
      who,
    }
  },

  // A role given or taken away. Whether it was given or taken comes from the
  // person's roles as they are now, not from the request; the person's open
  // tabs re-read their profile when it arrives (UserContext).
  async role_change({ ref, role }, claims, all) {
    const admin = await authorizeAdmin(claims)
    if (!admin) return { refuse: fail(403, 'Only leads can change roles') }
    const target = all.find((p) => String(p.id) === String(ref))
    if (!target) return { refuse: fail(404, 'No such person') }
    if (admin.team && teamKey(target.team_number) !== admin.team) return { refuse: fail(403, "That person isn't on your team") }
    if (!admin.team && teamKey(target.team_number) !== null) return { refuse: fail(403, "That person isn't on your team") }
    const tag = String(role ?? '').trim()
    if (!tag || tag.length > 60) return { refuse: fail(400, 'Which role?') }
    const me = all.find((p) => String(p.id) === String(claims.sub))
    const added = tagsOf(target).includes(tag)
    return {
      notes: [{
        to: target, type: 'role_change',
        title: added ? 'New Role Assigned!' : 'Role Removed',
        body: added ? `You're now a ${roleLabel(tag)}!` : `You're no longer a ${roleLabel(tag)}.`,
        data: JSON.stringify({ role: tag, action: added ? 'added' : 'removed' }),
        key: `role_change:${target.id}:${tag}:${added ? 'added' : 'removed'}`,
        always: true, // a role change reaches anyone, guests included: it is about their own account
      }],
      who: { me, team: teamKey(target.team_number) },
    }
  },
}

export const NOTIFY_KINDS = Object.keys(KINDS)

export async function handleNotify(body, claims) {
  const kind = String(body?.kind ?? '')
  const make = KINDS[kind]
  if (!make) return fail(400, `Unknown kind: ${kind}`)
  if (body?.ref == null || String(body.ref).length > 200) return fail(400, 'Which one? (ref)')
  const all = await profiles()
  const out = await make(body, claims, all)
  if (out.refuse) return out.refuse

  const sender = String(claims.sub)
  const notes = out.notes.filter((n) => (n.always || reachable(n.to)) && String(n.to.id) !== sender)
  const now = new Date()
  const changes = []
  const written = await transaction(async (db) => {
    await lockTable(db, TABLE)
    const since = now.getTime() - WINDOW_MS
    const recent = (await readTable(db, TABLE)).filter((r) => r.dedupe && Date.parse(r.created_at) >= since)
    const rows = []
    for (const n of notes) {
      if (recent.some((r) => r.dedupe === n.key && String(r.user_id) === String(n.to.id))) continue
      const row = {
        id: randomUUID(), user_id: n.to.id, type: n.type, title: n.title, body: n.body,
        ...(n.data ? { data: n.data } : {}),
        read: false, created_at: now.toISOString(),
        sender_id: sender, team_number: out.who?.team ?? null, kind, ref: String(body.ref), dedupe: n.key,
      }
      await putRow(db, TABLE, row)
      changes.push({ table: TABLE, type: 'INSERT', record: row })
      rows.push(row)
    }
    return rows
  })
  publish(changes)
  pushRows(written)
  return ok({ ok: true, sent: written.length })
}
