// Task sign-off, enforced (the rule itself: src/lib/taskSignoff.js).
//
// Marking a task done is how the app has always asked for it: a write that
// sets status 'completed'. Here that write becomes a sign-off:
//
// - it's only taken from a PATCH of one task by id (?id=eq.X); any other shape
//   that would complete a task is refused;
// - the task must be at 100% (status 'done');
// - only the task's own team signs: a lead of another team (owner_team; null
//   is the home team) is refused;
// - the caller signs every department still waiting that they may sign for,
//   stamped { by: their profile name, by_id: their account id, at: now } into
//   done_signoffs; if they may sign none, it's refused;
// - a Project Manager also signs for the departments whose leads are missing,
//   stamped as: 'Project Manager' too, but only when someone else's sign-off
//   was already saved before this press: never one person alone;
// - when every department has signed, the task becomes 'completed' with
//   completed_at now; until then it stays at 100%, waiting.
//
// And for every write to tasks:
// - done_signoffs and completed_at can't be written by hand: completed_at is
//   stamped here, when a task reaches 100% (as completionFields does) or is
//   completed, kept while it stays, and cleared when it's open again;
// - leaving 100% (back to 75%, To Do, ...) clears the sign-offs, and so does
//   an edit that changes which departments the task involves;
// - a new task can't start out completed (it lands at 100%, waiting);
// - tasks already completed stay as they are, and only a lead takes one back
//   out of completed, or moves a task with sign-offs off 100% (which clears
//   them);
//
// Sides and board (they decide who signs):
// - each side is stored normalised (normalSide) and a changed side must be a
//   department's side or one of the task's own team's boards, and so must a
//   changed board_id: another team's board, or a made-up one, is refused;
// - while a task waits at 100%, only a lead may change its sides or board, so
//   a member can't move a Business task onto a custom board for any lead to sign.
//
// When a task reaches 100% the leads and co-leads who must sign are told; when
// it's completed, its assignees and lead are (in-app notifications).

import { writeNotifications } from './notify.js'
import { pool, readTable } from './db.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { departmentsOf, departmentLabel, signerTags, signoffState, STAND_IN_TAG, sameDepartments, normalSide, isDepartmentSide } from '../src/lib/taskSignoff.js'
import { LEAD_TAGS } from '../src/lib/leadTags.js'

const COMPLETED = 'completed', DONE = 'done'
const teamKey = (t) => { const s = String(t ?? '').trim(); return s === '' || s === HOME_TEAM_NUMBER ? null : s }

const refusal = (status, message) => {
  const e = new Error(message)
  e.pgrst = { status, body: { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null }, headers: {} }
  return e
}

// Who is writing, for every task write. signable: whether this request's shape
// may complete a task (a PATCH of one task by id).
export async function signoffCaller(claims, method, query) {
  const p = (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${claims.sub}` })))
    .find((r) => String(r.id) === String(claims.sub))
  // deleted_at=is.null is the Trash's own filter (taskTrash.js), added to every edit.
  const keys = [...query.keys()].filter((k) => !['select', 'columns'].includes(k) && !(k === 'deleted_at' && query.get(k) === 'is.null'))
  const byOneId = method === 'PATCH' && keys.length === 1 && keys[0] === 'id' && /^eq\./.test(query.get('id') || '')
  // Their team, as the Trash reads it (taskTrash.js caller): the profile's, or a team login's address.
  const loginTeam = /^team(\d+)@teams\.radical$/i.exec(claims.email || '')?.[1]
  return {
    id: String(claims.sub),
    name: p?.display_name || claims.email || 'Someone',
    tags: Array.isArray(p?.function_tags) ? p.function_tags : [],
    team: teamKey(p?.team_number ?? loginTeam),
    signable: byOneId,
    // Every team's boards, to check a task's sides against its own team's.
    boards: await readTable(pool, 'boards'),
    events: [],
  }
}

// One task row as it will be written (`row` already has the request's fields
// merged over `old`). Returns the row to write, or throws a refusal.
const isLead = (who) => (who.tags || []).some((t) => LEAD_TAGS.includes(t))
const sideSet = (sides) => [...new Set((Array.isArray(sides) ? sides : []).map(normalSide))].sort().join('\n')

function checkSides(out, old, who) {
  const team = teamKey(out.owner_team !== undefined ? out.owner_team : (old?.owner_team ?? who.team))
  const real = (id) => isDepartmentSide(id) ||
    (who.boards || []).some((b) => String(b.id) === id && teamKey(b.owner_team) === team)
  const sidesChanged = Array.isArray(out.sides) && (!old || sideSet(out.sides) !== sideSet(old.sides))
  const boardChanged = out.board_id != null && (!old || normalSide(out.board_id) !== old.board_id)
  if (Array.isArray(out.sides)) out.sides = [...new Set(out.sides.map(normalSide))]
  if (sidesChanged) {
    const bad = out.sides.find((s) => !real(s))
    if (bad !== undefined) throw refusal(400, `Not one of this team's boards: ${JSON.stringify(bad).slice(0, 60)}`)
  }
  if (out.board_id != null) out.board_id = normalSide(out.board_id)
  if (boardChanged && !real(out.board_id)) throw refusal(400, "That board isn't one of this team's")
  if (old && old.status === DONE && (sidesChanged || boardChanged) && !isLead(who)) {
    throw refusal(403, "Only a lead can change a task's sides while it waits for sign-off")
  }
}

export function stampTask(row, old, who, now) {
  const out = { ...row }
  if (!(old && old.status === COMPLETED && out.status === COMPLETED)) checkSides(out, old, who)
  out.done_signoffs = old?.done_signoffs && typeof old.done_signoffs === 'object' ? { ...old.done_signoffs } : {}
  const wasStatus = old?.status
  // Never the client's: each branch below says what it is.
  out.completed_at = old?.completed_at ?? null

  // Already completed and staying that way: an ordinary edit.
  if (old && wasStatus === COMPLETED && out.status === COMPLETED) return out

  // Undoing a sign-off is a lead's call: reopening a completed task, or
  // moving one that has sign-offs off 100%.
  const signed = Object.keys(out.done_signoffs).length > 0
  if (old && !isLead(who) && ((wasStatus === COMPLETED && out.status !== COMPLETED) ||
      (wasStatus === DONE && signed && out.status !== DONE && out.status !== COMPLETED))) {
    throw refusal(403, wasStatus === COMPLETED ? 'Only a lead can reopen a completed task' : "Only a lead can undo a task's sign-offs")
  }

  // Asking to complete it: a sign-off.
  if (out.status === COMPLETED) {
    if (!old) { out.status = DONE; out.done_signoffs = {}; out.completed_at = now; return out } // a new task waits at 100%
    if (teamKey(old.owner_team) !== who.team) throw refusal(403, "Only this team's leads can sign it off")
    if (!who.signable) throw refusal(400, 'Mark one task done at a time, with Mark Done')
    if (wasStatus !== DONE) throw refusal(409, 'Move the task to 100% before marking it done')
    if (!sameDepartments(out, old)) throw refusal(409, 'Save the change to its sides first, then mark it done')
    // Worked out before anything is stamped below, so this press's own
    // sign-off can't be the one that lets a Project Manager stand in.
    const { depts, waiting, mine, standIn } = signoffState(out, who.tags, who)
    if (!mine.length && !standIn.length) {
      if (waiting.length && depts.length > 1 && who.tags.includes(STAND_IN_TAG)) {
        throw refusal(403, 'Another lead must sign this task off first; then the Project Manager can sign for the rest')
      }
      const names = waiting.map((d) => (d === 'lead' ? 'a lead' : `the ${departmentLabel(d)} lead or co-lead`)).join(' and ')
      throw refusal(403, waiting.length ? `Only ${names} can mark this task done` : 'Already signed off')
    }
    for (const d of mine) out.done_signoffs[d] = { by: who.name, by_id: who.id, at: now }
    for (const d of standIn) out.done_signoffs[d] = { by: who.name, by_id: who.id, at: now, as: STAND_IN_TAG }
    if (depts.every((d) => out.done_signoffs[d])) {
      out.status = COMPLETED
      out.completed_at = now
      who.events.push({ type: 'completed', task: out })
    } else {
      out.status = DONE
      who.events.push({ type: 'signed', task: out, depts: mine })
    }
    return out
  }

  // Anything else. Reopening, or leaving 100%, starts the sign-off again.
  if (out.status !== DONE) {
    out.done_signoffs = {}
    out.completed_at = null
    return out
  }
  // Reaching 100%, or changing which departments are involved while there:
  // every department signs from scratch.
  if (!old || wasStatus !== DONE) out.completed_at = now
  if (!old || wasStatus !== DONE || !sameDepartments(out, old)) {
    out.done_signoffs = {}
    who.events.push({ type: 'needs', task: out })
  }
  return out
}

// After the write: tell the right people, through the one writer of
// notifications (notify.js: deduplicated, capped per sender, published).
export async function notifySignoff(who) {
  if (!who?.events?.length) return
  const profiles = await readTable(pool, 'profiles')
  for (const ev of who.events) {
    const t = ev.task
    const team = profiles.filter((p) => teamKey(p.team_number) === teamKey(t.owner_team))
    const title = t.project ? `[${t.project}] ${t.title}` : t.title
    const round = t.completed_at || ''
    const notes = []
    if (ev.type === 'needs') {
      for (const d of departmentsOf(t)) {
        if (t.done_signoffs?.[d]) continue
        // "Any lead" would be everyone in charge; the department leads are the ones to ask.
        if (d === 'lead') continue
        const tags = signerTags(d)
        for (const p of team.filter((x) => (x.function_tags || []).some((g) => tags.includes(g)))) {
          notes.push({ to: p, self: true, type: 'task_signoff', title: 'Task needs your sign-off', body: `"${title}" is at 100%. Mark it done for ${departmentLabel(d)} to complete it.`, key: `task_signoff:${t.id}:${round}`, task_id: t.id })
        }
      }
    }
    if (ev.type === 'completed') {
      const people = new Set([...(Array.isArray(t.assignees) ? t.assignees : []), t.assignee, t.lead].filter(Boolean))
      for (const p of team.filter((x) => people.has(x.display_name))) {
        notes.push({ to: p, type: 'task_completed', title: 'Task completed', body: `"${title}" was signed off and is complete.`, key: `task_completed:${t.id}:${round}`, task_id: t.id })
      }
    }
    if (notes.length) {
      await writeNotifications(notes, { sender: who.id ?? null, team: teamKey(t.owner_team), kind: notes[0].type, ref: String(t.id), windowMs: 24 * 60 * 60 * 1000 })
    }
  }
}
