// Notifications are made here, by the server, never written by a browser.
//
// Two ways in:
//   - a stored change (rest.js calls notifyStoredChanges after a write): task
//     assignments and leads, role changes, a co-lead's changes. Made from the
//     change itself, by whoever wrote it (see the end of this file);
//   - POST /functions/v1/notify { kind, ref }: the browser says WHAT happened
//     and the id of the row; the server reads that row and decides who hears,
//     what it says (built from stored rows, never text from the request) and
//     stamps who sent it. The caller must be the one the row says acted (its
//     author, whoever asked, whoever decided), on its team; not a guest or a
//     team's shared login. At most RATE_MAX calls a minute each.
//
// The same notification to the same person for the same thing is made once
// within WINDOW_MS (or the kind's own window), so a replay adds nothing.
//
// Push: rows are handed to pushRows() as they are written. Push isn't wired
// on this server (send-push is a stub in functions.js); that is the one
// place to wire it.

import { randomUUID } from 'node:crypto'
import { LEAD_TAGS } from '../src/lib/leadTags.js'
import { hasPermission } from '../src/lib/permissionRules.js'
import { pool, readTable, lockTable, putRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { authorizeAdmin, teamKey, isTeamLogin } from './functions.js'
import { taskLabel } from '../src/lib/taskProject.js'
import { roleLabel } from '../src/data/orgRoles.js'
import { getSession } from '../src/lib/matrixSession.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

export const WINDOW_MS = 10 * 60 * 1000
// At most PER_PAIR_MAX notifications from one person to another per PER_PAIR_MS.
export const PER_PAIR_MAX = 20
const PER_PAIR_MS = 10 * 60 * 1000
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
  if (isTeamLogin(tagsOf(me), claims.email)) return { refuse: fail(403, "A team's shared login can't send notifications") }
  return { me, team: teamKey(me.team_number) }
}

// People on `team` with one of these names (display names are unique per team).
const byNames = (all, team, names) => {
  const want = new Set(names.map(lower).filter(Boolean))
  return all.filter((p) => teamKey(p.team_number) === team && want.has(lower(p.display_name)))
}

// ---- stage 2: suggestions, requests, announcements ----------------------------

const clip = (t, n) => { const s = String(t ?? '').trim(); return s.length > n ? `${s.slice(0, n)}…` : s }
// An announcement without its **bold** and _italic_ markers, bullets as "• ",
// so the bell doesn't show raw asterisks. The same rule as plainAnnouncement
// in src/lib/announcementText.js (an "_" only counts at a word's edge).
const plainAnnouncement = (t) => String(t ?? '')
  .replace(/\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*/g, '$1')
  .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1')
  .replace(/^- /gm, '• ')
const hasTag = (p, tags) => tagsOf(p).some((t) => tags.includes(t))
const onTeam = (all, team) => all.filter((p) => teamKey(p.team_number) === team)
const byId = (all, id) => all.find((p) => String(p.id) === String(id))

// Suggestions go to every team's Co-Founders (src/lib/cofounders.js).
const REVIEWER_TAG = 'Co-Founder'
async function suggestionFor(ref) {
  const s = (await readTable(pool, 'suggestions')).find((x) => String(x.id) === String(ref))
  return s ? { s } : { refuse: fail(404, 'No such suggestion') }
}
// The Co-Founders who can see a suggestion: ours, and its own team's.
const reviewersFor = (all, s) => all.filter((p) => hasTag(p, [REVIEWER_TAG])
  && (teamKey(p.team_number) === null || teamKey(p.team_number) === teamKey(s.team_number)))
// Whoever wrote it: by account id when it has one, else by name on its team.
const authorOf = (all, s) => byId(all, s.author_id || s.user_id)

// Requests: who reviews which kind. Any lead: the app's own list (leadTags.js).
// Who may put events on the calendar (usePermissions canAddEventsFromTags).
// saved: what our Admins changed (teamScope.js callerScope's permissions).
export const canAddEvents = (p, saved) => hasPermission(tagsOf(p), 'calendarEvents', saved)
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
      notes: reviewersFor(all, s).map((p) => ({
        to: p, type: 'suggestion', title: '💡 New suggestion', body: `${who.me.display_name}${team}: "${clip(s.text, 90)}"`, key: `suggestion_new:${s.id}`,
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
    if (lower(s.decided_by) !== lower(who.me.display_name)) return { refuse: fail(403, 'Only whoever decided it tells its author') }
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
        to: p, type: 'calendar_event', title: `Calendar: ${clip(r.data.name, 80)}`, body, key: `request_calendar:${r.id}`,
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
        to: p, type: 'announcement', title: `Announcement from ${a.created_by || 'a lead'}`, body: clip(plainAnnouncement(a.body), 140), key: `announcement:${a.id}`,
      })),
      who,
    }
  },
}

// ---- stage 3: co-leads, late notices, decisions, ideas --------------

// Each co-lead tag, and the lead whose job it shares (src/lib/coLeadNotice.js).
const CO_LEAD_PAIRS = {
  'Co-Project Manager': 'Project Manager', 'Co-Business Lead': 'Business Lead',
  'Co-Technical Lead': 'Technical Lead', 'Co-Programming Lead': 'Programming Lead',
  // Presentation is under Business: its lead acts as a Business co-lead. The
  // Co-Presentation Lead is a title only, so in no pair (Andrew, 2026-12-10).
  'Presentation Lead': 'Business Lead',
}
// What a co-lead made, by the table it was stored in, and what to call it.
const CO_LEAD_MADE = {
  tasks: { did: 'created a task', name: (t) => taskLabel(t) },
  boards: { did: 'made a new board', name: (b) => b.name },
  calendar_events: { did: 'added a calendar event', name: (e) => e.name },
}
const rowTeam = (row) => teamKey(row?.owner_team ?? row?.team_number)
// Leads to tell about a late absence notice.
const LATE_TAGS = ['Co-Founder', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead', 'Programming Lead',
  'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead',
  'Presentation Lead']
const prettyDay = (d) => {
  const t = new Date(`${d}T00:00:00Z`)
  return Number.isNaN(t.getTime()) ? String(d) : t.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

const STAGE3 = {
  // A late absence notice (under 24 hours), as filed: ref is the meeting date.
  async late_notice({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    // Their latest notice for that day: filing again corrects the first.
    const at = (x) => Date.parse(x.updated_at || x.created_at) || 0
    const n = (await readTable(pool, 'absence_notices')).filter((x) => x.meeting_date === String(ref)
      && lower(x.username) === lower(who.me.display_name) && teamKey(x.team_number) === who.team)
      .sort((a, b) => at(b) - at(a))[0]
    if (!n) return { refuse: fail(404, 'No notice of yours for that day') }
    if (n.on_time !== false) return { refuse: fail(409, "That notice isn't late") }
    const hrs = Math.max(0, Math.round((Number(n.hours_before) || 0) * 10) / 10)
    const when = n.kind === 'out' ? 'out for the whole meeting' : `in ${n.arrive_at || '?'}–${n.leave_at || '?'}`
    return {
      notes: onTeam(all, who.team).filter((p) => hasTag(p, LATE_TAGS)).map((p) => ({
        to: p, type: 'late_absence_notice', title: '⏰ Late absence notice',
        body: `${who.me.display_name} filed ${hrs}h before ${prettyDay(n.meeting_date)} — under 24, so it counts absent. ${when}. Reason: "${clip(n.reason, 200)}"`,
        key: `late_notice:${who.me.id}:${n.meeting_date}`,
      })),
      who, windowMs: 24 * 60 * 60 * 1000, // once a day per meeting, however often it's re-filed
    }
  },

  // A decision matrix just opened for rating, by its host, to the people picked.
  async decision_matrix({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const m = (await readTable(pool, 'design_matrices')).find((x) => String(x.id) === String(ref))
    if (!m) return { refuse: fail(404, 'No such decision') }
    if (rowTeam(m) !== who.team) return { refuse: fail(403, "That decision isn't your team's") }
    const session = getSession(m)
    if (session?.status !== 'open') return { refuse: fail(409, "That decision isn't open for rating") }
    if (lower(session.hostedBy) !== lower(who.me.display_name)) return { refuse: fail(403, 'Only its host asks for ratings') }
    return {
      notes: byNames(all, who.team, session.participants || []).map((p) => ({
        to: p, type: 'decision_matrix', title: '🗳️ Rate a decision',
        body: `${who.me.display_name} needs your ratings on "${clip(m.title, 80)}"`, key: `decision_matrix:${m.id}:${session.hostedAt || ''}`,
      })),
      who,
    }
  },

  // An idea from a "not built yet" box: stored as a suggestion "[Feature] text".
  async idea({ ref }, claims, all) {
    const who = await actor(claims, all); if (who.refuse) return who
    const f = await suggestionFor(ref); if (f.refuse) return f
    const { s } = f
    if (authorOf(all, s)?.id !== who.me.id) return { refuse: fail(403, 'Only its author tells the reviewers') }
    const m = /^\[([^\]]{1,60})\]\s*([\s\S]*)$/.exec(String(s.text || ''))
    if (!m) return { refuse: fail(409, "That isn't an idea") }
    return {
      notes: reviewersFor(all, s).map((p) => ({
        to: p, type: 'idea', title: `💡 Idea for ${m[1]}`, body: `${who.me.display_name}: ${clip(m[2], 200)}`, key: `idea:${s.id}`,
      })),
      who,
    }
  },
}

// Each kind: (input, claims, people) -> { notes: [{ to, type, title, body, data?, key }] } or { refuse }.
const KINDS = {}
Object.assign(KINDS, STAGE2, STAGE3)
export const NOTIFY_KINDS = Object.keys(KINDS)

// At most RATE_MAX calls a minute from one person: what the app sends is a
// handful; more than that is someone hammering the endpoint.
const RATE_MAX = 30
const calls = new Map()
function allowed(sender, now = Date.now()) {
  const recent = (calls.get(sender) || []).filter((t) => now - t < 60_000)
  if (recent.length >= RATE_MAX) { calls.set(sender, recent); return false }
  recent.push(now)
  calls.set(sender, recent)
  if (calls.size > 5000) for (const [k, v] of calls) if (!v.some((t) => now - t < 60_000)) calls.delete(k)
  return true
}

export async function handleNotify(body, claims) {
  const kind = String(body?.kind ?? '')
  const make = KINDS[kind]
  if (!make) return fail(400, `Unknown kind: ${kind}`)
  if (body?.ref == null || String(body.ref).length > 200) return fail(400, 'Which one? (ref)')
  if (!allowed(String(claims.sub))) return fail(429, 'Too many notifications at once — try again in a minute')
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
export async function writeNotifications(notes, opts = {}) {
  let changes = []
  const written = await transaction(async (db) => {
    const out = await writeNotificationsIn(db, notes, opts)
    changes = out.changes
    return out.rows
  })
  publish(changes)
  pushRows(written)
  return written
}

// The same, inside the caller's transaction (db): nothing is published until
// the caller has committed and calls publish(changes) and pushRows(rows).
export async function writeNotificationsIn(db, notes, { sender = null, team = null, kind = null, ref = null, windowMs = WINDOW_MS } = {}) {
  const keep = notes.filter((n) => n?.to && (n.always || reachable(n.to)) && (n.self || String(n.to.id) !== String(sender)))
  if (!keep.length) return { rows: [], changes: [] }
  const now = new Date()
  const changes = []
  await lockTable(db, TABLE)
  const since = now.getTime() - windowMs
  const { rows: found } = await db.query(
    "select data from rows where tbl = $1 and data->>'dedupe' = any($2::text[])",
    [TABLE, [...new Set(keep.map((n) => n.key))]],
  )
  const recent = found.map((x) => x.data).filter((r) => Date.parse(r.created_at) >= since)
  // How many each recipient already has from this sender lately: past
  // PER_PAIR_MAX, no more (a bulk write, many reminders, …), whatever the path.
  const sent = new Map()
  if (sender != null) {
    const { rows: counts } = await db.query(
      "select data->>'user_id' as u, count(*)::int as n from rows where tbl = $1 and data->>'sender_id' = $2 and data->>'created_at' >= $3 group by 1",
      [TABLE, String(sender), new Date(now.getTime() - PER_PAIR_MS).toISOString()],
    )
    for (const c of counts) sent.set(String(c.u), c.n)
  }
  const rows = []
  const seen = new Set()
  for (const n of keep) {
    const once = `${n.key}|${n.to.id}`
    if (seen.has(once) || recent.some((r) => r.dedupe === n.key && String(r.user_id) === String(n.to.id))) continue
    seen.add(once)
    const had = sent.get(String(n.to.id)) || 0
    if (had >= PER_PAIR_MAX) continue
    sent.set(String(n.to.id), had + 1)
    const row = {
      id: randomUUID(), user_id: n.to.id, type: n.type, title: n.title, body: n.body,
      ...(n.data ? { data: n.data } : {}), ...(n.force ? { force: true } : {}), ...(n.task_id != null ? { task_id: n.task_id } : {}),
      read: false, created_at: now.toISOString(),
      sender_id: sender, team_number: team, kind, ref, dedupe: n.key,
    }
    await putRow(db, TABLE, row)
    changes.push({ table: TABLE, type: 'INSERT', record: row })
    rows.push(row)
  }
  return { rows, changes }
}
export { pushRows, reachable, onTeam }

// ---- made from a stored change ---------------------------------------------------
//
// Some notifications are about a change to a row, and are made right where the
// change is stored (rest.js calls this after a write), by whoever wrote it:
//   - tasks: the people just put on a task, and its new lead;
//   - profiles: a role given or taken away, to that person (their open tabs
//     re-read their profile when it arrives: UserContext);
//   - a co-lead making a task, board or calendar event, or changing someone's
//     roles: the lead they share the job with.
// Nobody can claim a change they didn't make, or one that didn't happen.
const asList = (t) => (t?.assignees?.length ? t.assignees : [t?.assignee]).filter(Boolean)
const SYSTEM_TAGS = new Set(['Guest', 'Team'])

export async function notifyStoredChanges(changes, claims) {
  const relevant = changes.filter((c) => c.record && (
    (c.table === 'tasks') || (c.table === 'profiles' && c.type === 'UPDATE') || (c.type === 'INSERT' && CO_LEAD_MADE[c.table])))
  if (!relevant.length || !claims?.sub) return
  const all = await profiles()
  const me = byId(all, claims.sub)
  if (!me || isGuest(me) || isTeamLogin(tagsOf(me), claims.email)) return
  const sender = String(me.id)
  const coLeads = tagsOf(me).filter((t) => CO_LEAD_PAIRS[t]).map((t) => CO_LEAD_PAIRS[t])
  const toLeads = (team, did, detail, key) => onTeam(all, team).filter((p) => hasTag(p, coLeads)).map((p) => ({
    to: p, type: 'co_lead_action', title: '👀 Your co-lead made a change',
    body: `${me.display_name} ${did}${detail ? `: "${clip(detail, 100)}"` : ''}`, key,
  }))
  for (const c of relevant) {
    const row = c.record
    const old = c.type === 'UPDATE' ? c.old_record : null
    const notes = []
    let team
    if (c.table === 'tasks') {
      team = teamKey(row.owner_team)
      const label = taskLabel(row)
      const before = new Set(asList(old).map(lower))
      const added = asList(row).filter((n) => !before.has(lower(n)) && lower(n) !== lower(row.lead))
      for (const p of byNames(all, team, added)) {
        notes.push({ to: p, type: 'task_assigned', title: 'Task Assigned', body: `${me.display_name} assigned you to "${label}"`, key: `task_assigned:${row.id}` })
      }
      if (row.lead && lower(row.lead) !== lower(old?.lead)) {
        for (const p of byNames(all, team, [row.lead])) {
          notes.push({ to: p, type: 'task_assigned', title: 'Task Lead', body: `${me.display_name} made you the lead of "${label}"`, key: `task_lead:${row.id}` })
        }
      }
    }
    if (c.table === 'profiles') {
      team = teamKey(row.team_number)
      const was = new Set(tagsOf(old)); const now = new Set(tagsOf(row))
      const moved = [...[...now].filter((t) => !was.has(t)).map((t) => [t, 'added']), ...[...was].filter((t) => !now.has(t)).map((t) => [t, 'removed'])]
        .filter(([t]) => !SYSTEM_TAGS.has(t) && String(t).length <= 60)
      for (const [tag, action] of moved) {
        const added = action === 'added'
        notes.push({
          to: row, type: 'role_change', title: added ? 'New Role Assigned!' : 'Role Removed',
          body: added ? `You're now a ${roleLabel(tag)}!` : `You're no longer a ${roleLabel(tag)}.`,
          data: JSON.stringify({ role: tag, action }), key: `role_change:${row.id}:${tag}:${action}`,
          always: true, // about their own account: reaches them even as a guest
        })
        if (coLeads.length && String(row.id) !== sender) {
          notes.push(...toLeads(team, 'changed a role', `${added ? 'gave' : 'removed'} ${roleLabel(tag)} — ${row.display_name}`, `co_lead_action:role:${row.id}:${tag}:${action}`))
        }
      }
    }
    if (c.type === 'INSERT' && CO_LEAD_MADE[c.table] && coLeads.length) {
      team = teamKey(row.owner_team ?? row.team_number)
      if (team === teamKey(me.team_number)) {
        const m = CO_LEAD_MADE[c.table]
        notes.push(...toLeads(team, m.did, m.name(row), `co_lead_action:${c.table}:${row.id}`))
      }
    }
    if (notes.length) await writeNotifications(notes, { sender, team: team ?? null, kind: notes[0].type, ref: String(row.id) })
  }
}
