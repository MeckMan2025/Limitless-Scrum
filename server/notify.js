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

// ---- stage 2: suggestions, requests, announcements ----------------------------

const clip = (t, n) => { const s = String(t ?? '').trim(); return s.length > n ? `${s.slice(0, n)}…` : s }
const hasTag = (p, tags) => tagsOf(p).some((t) => tags.includes(t))
const onTeam = (all, team) => all.filter((p) => teamKey(p.team_number) === team)
const byId = (all, id) => all.find((p) => String(p.id) === String(id))

// Suggestions go to every team's Co-Founders (src/lib/cofounders.js).
const REVIEWER_TAG = 'Co-Founder'
async function suggestionFor(ref) {
  const s = (await readTable(pool, 'suggestions')).find((x) => String(x.id) === String(ref))
  return s ? { s } : { refuse: fail(404, 'No such suggestion') }
}
// Whoever wrote it: by account id when it has one, else by name on its team.
const authorOf = (all, s) => byId(all, s.author_id || s.user_id) || byNames(all, teamKey(s.team_number), [s.author])[0]

// Requests: who reviews which kind (src/utils/requestRouting.js).
const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead']
const FULL_LEADS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager']
const reviews = (type, p) => (type === 'expense'
  ? hasTag(p, ['Finance', 'Business Lead', ...FULL_LEADS])
  : hasTag(p, LEAD_TAGS))
const WHAT = { expense: 'an expense', calendar_event: 'a calendar event', board: 'a new board', task: 'a task', leave_task: 'to leave a task', role_request: 'a role' }
const KIND_WORD = { role_request: 'role', leave_task: 'leave task', task: 'task', board: 'board', expense: 'expense' }
const named = (r) => r.data?.title || r.data?.name || r.data?.role || ''
async function requestFor(ref, who) {
  const r = (await readTable(pool, 'requests')).find((x) => String(x.id) === String(ref))
  if (!r) return { refuse: fail(404, 'No such request') }
  if (teamKey(r.team_number) !== who.team) return { refuse: fail(403, "That request isn't your team's") }
  return { r }
}

const STAGE2 = {
  // A new suggestion, by its author, to the reviewers.
  async suggestion_new({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await suggestionFor(ref); if (f.refuse) return f
    const { s } = f
    if (authorOf(all, s)?.id !== who.me.id) return { refuse: fail(403, 'Only its author tells the reviewers') }
    const team = s.team_number ? ` (team ${s.team_number})` : ''
    return {
      notes: all.filter((p) => hasTag(p, [REVIEWER_TAG])).map((p) => ({
        to: p, type: 'suggestion', title: '💡 New suggestion', body: `${s.author}${team}: "${clip(s.text, 90)}"`, key: `suggestion_new:${s.id}`,
      })),
      who,
    }
  },

  // Approved or denied, by a reviewer, to its author: the status as stored.
  async suggestion_decided({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    if (!hasTag(who.me, [REVIEWER_TAG])) return { refuse: fail(403, 'Only reviewers decide suggestions') }
    const f = await suggestionFor(ref); if (f.refuse) return f
    const { s } = f
    if (s.status !== 'approved' && s.status !== 'denied') return { refuse: fail(409, "That suggestion isn't decided") }
    const to = authorOf(all, s)
    return {
      notes: to ? [{
        to, type: s.status === 'approved' ? 'suggestion_approved' : 'suggestion_denied',
        title: s.status === 'approved' ? 'Suggestion Approved' : 'Suggestion Denied',
        body: `Your suggestion "${clip(s.text, 50)}" was ${s.status} by ${who.me.display_name}.`,
        key: `suggestion_decided:${s.id}:${s.status}`, always: true,
      }] : [],
      who,
    }
  },

  // A reviewer's reply, as stored (rest.js stamps who replied and when).
  async suggestion_reply({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await suggestionFor(ref); if (f.refuse) return f
    const { s } = f
    if (!s.reply) return { refuse: fail(409, 'That suggestion has no reply') }
    if (lower(s.replied_by) !== lower(who.me.display_name)) return { refuse: fail(403, 'Only whoever replied tells its author') }
    const to = authorOf(all, s)
    return {
      notes: to ? [{
        to, type: 'suggestion_reply', title: 'Reply to your suggestion',
        body: `${who.me.display_name} replied to "${clip(s.text, 50)}": ${clip(s.reply, 120)}`,
        key: `suggestion_reply:${s.id}:${s.replied_at || ''}`, always: true,
      }] : [],
      who,
    }
  },

  // A new request, by whoever asked, to the people who review that kind.
  async request_submitted({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await requestFor(ref, who); if (f.refuse) return f
    const { r } = f
    if (String(r.requested_by_user_id) !== String(who.me.id)) return { refuse: fail(403, 'Only whoever asked sends it for review') }
    if ((r.status || 'pending') !== 'pending') return { refuse: fail(409, "That request isn't waiting") }
    const what = named(r)
    return {
      notes: onTeam(all, who.team).filter((p) => reviews(r.type, p)).map((p) => ({
        to: p, type: 'request_submitted', title: '📥 New request to review',
        body: `${who.me.display_name} requested ${WHAT[r.type] || 'something'}${what ? `: "${clip(what, 80)}"` : ''}`,
        key: `request_submitted:${r.id}`,
      })),
      who,
    }
  },

  // Approved, denied or parked for discussion, by a reviewer of that kind, to
  // whoever asked: the decision and reason as stored on the request.
  async request_decided({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await requestFor(ref, who); if (f.refuse) return f
    const { r } = f
    if (!reviews(r.type, who.me)) return { refuse: fail(403, "You don't review these requests") }
    if (lower(r.reviewed_by) !== lower(who.me.display_name)) return { refuse: fail(403, 'Only whoever decided it tells them') }
    const to = byId(all, r.requested_by_user_id)
    const word = KIND_WORD[r.type] || 'event'
    const what = clip(named(r), 80)
    const note = {
      approved: { type: 'request_approved', title: 'Request Approved', body: `Your ${word} request "${what}" was approved by ${who.me.display_name}.` },
      denied: { type: 'request_denied', title: 'Request Denied', body: `Your ${word} request "${what}" was denied by ${who.me.display_name}.${r.decision_reason ? ` Reason: ${clip(r.decision_reason, 200)}` : ''}` },
      discussion: { type: 'request_discussion', title: 'Expense Needs Discussion', body: `Your expense request "${what}" needs discussion — find ${who.me.display_name} to talk it through.` },
    }[r.status]
    if (!note) return { refuse: fail(409, "That request isn't decided") }
    return { notes: to ? [{ to, ...note, key: `request_decided:${r.id}:${r.status}`, always: true }] : [], who }
  },

  // An approved calendar event that asked to tell everyone: its own message.
  async request_calendar({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await requestFor(ref, who); if (f.refuse) return f
    const { r } = f
    if (r.type !== 'calendar_event' || r.status !== 'approved' || !r.data?.notify) return { refuse: fail(409, "That isn't an approved event to announce") }
    if (!reviews(r.type, who.me) || lower(r.reviewed_by) !== lower(who.me.display_name)) return { refuse: fail(403, 'Only whoever approved it announces it') }
    const body = clip(r.data.notify_message, 300) || `New event: ${clip(r.data.name, 80)} on ${clip(r.data.date_key, 20)}`
    return {
      notes: onTeam(all, who.team).filter((p) => String(p.id) !== String(r.requested_by_user_id)).map((p) => ({
        to: p, type: 'calendar_event', title: `Calendar: ${clip(r.data.name, 80)}`, body, force: !!r.data.force_notify, key: `request_calendar:${r.id}`,
      })),
      who,
    }
  },

  // A nudge about a waiting request, by whoever asked, to the top-tier
  // approvers; at most once an hour.
  async request_reminder({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await requestFor(ref, who); if (f.refuse) return f
    const { r } = f
    if (String(r.requested_by_user_id) !== String(who.me.id)) return { refuse: fail(403, 'Only whoever asked can remind') }
    if ((r.status || 'pending') !== 'pending') return { refuse: fail(409, "That request isn't waiting") }
    return {
      notes: onTeam(all, who.team).filter((p) => p.authority_tier === 'top').map((p) => ({
        to: p, type: 'request_reminder', title: 'Request Reminder',
        body: `${who.me.display_name} is reminding you about a pending ${KIND_WORD[r.type] || 'event'} request: "${clip(named(r), 80)}"`,
        key: `request_reminder:${r.id}`,
      })),
      who, windowMs: 60 * 60 * 1000,
    }
  },

  // A home page announcement (announcementRules.js), by whoever posted it, to
  // the people it is for.
  async announcement({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const a = (await readTable(pool, 'home_announcements')).find((x) => String(x.id) === String(ref))
    if (!a) return { refuse: fail(404, 'No such announcement') }
    if (String(a.created_by_id) !== String(who.me.id)) return { refuse: fail(403, 'Only whoever posted it sends it') }
    if (teamKey(a.team_number) !== who.team) return { refuse: fail(403, "That announcement isn't your team's") }
    const roles = Array.isArray(a.audience?.roles) ? a.audience.roles : []
    const everyone = a.audience?.everyone || !roles.length
    return {
      notes: onTeam(all, who.team).filter((p) => everyone || hasTag(p, roles)).map((p) => ({
        to: p, type: 'announcement', title: `Announcement from ${a.created_by || 'a lead'}`, body: clip(a.body, 140), key: `announcement:${a.id}`,
      })),
      who,
    }
  },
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

Object.assign(KINDS, STAGE2)
export const NOTIFY_KINDS = Object.keys(KINDS)

export async function handleNotify(body, claims) {
  const kind = String(body?.kind ?? '')
  const make = KINDS[kind]
  if (!make) return fail(400, `Unknown kind: ${kind}`)
  if (body?.ref == null || String(body.ref).length > 200) return fail(400, 'Which one? (ref)')
  const all = await profiles()
  const out = await make(body, claims, all)
  if (out.refuse) return out.refuse
  const written = await writeNotifications(out.notes, {
    sender: String(claims.sub), team: out.who?.team ?? null, kind, ref: String(body.ref), windowMs: out.windowMs,
  })
  return ok({ ok: true, sent: written.length })
}

// The one way notifications are written: by this module's kinds, and by
// server code that makes its own (e.g. task sign-off). Each note:
// { to: profile, type, title, body, data?, force?, key, always? }. Skips the
// sender, guests and team logins (unless `always`), and anyone who already has
// this key within the window. Publishes over realtime and hands the rows to
// push. Returns the rows written.
export async function writeNotifications(notes, { sender = null, team = null, kind = null, ref = null, windowMs = WINDOW_MS } = {}) {
  const keep = notes.filter((n) => n?.to && (n.always || reachable(n.to)) && String(n.to.id) !== String(sender))
  if (!keep.length) return []
  const now = new Date()
  const changes = []
  const written = await transaction(async (db) => {
    await lockTable(db, TABLE)
    const since = now.getTime() - windowMs
    const recent = (await readTable(db, TABLE)).filter((r) => r.dedupe && Date.parse(r.created_at) >= since)
    const rows = []
    const seen = new Set()
    for (const n of keep) {
      const once = `${n.key}|${n.to.id}`
      if (seen.has(once) || recent.some((r) => r.dedupe === n.key && String(r.user_id) === String(n.to.id))) continue
      seen.add(once)
      const row = {
        id: randomUUID(), user_id: n.to.id, type: n.type, title: n.title, body: n.body,
        ...(n.data ? { data: n.data } : {}), ...(n.force ? { force: true } : {}),
        read: false, created_at: now.toISOString(),
        sender_id: sender, team_number: team, kind, ref, dedupe: n.key,
      }
      await putRow(db, TABLE, row)
      changes.push({ table: TABLE, type: 'INSERT', record: row })
      rows.push(row)
    }
    return rows
  })
  publish(changes)
  pushRows(written)
  return written
}
