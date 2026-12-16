// Who is on a task: the one answer behind a task's work document, used by the
// server to decide who can open it (server/officeRules.js) and by the app to
// decide who sees it on the task (TaskDetailModal.jsx), so the two agree.
//
// On it: its assignees, its lead, its mentor and whoever assigned it, by name;
// everyone on a side it is given to, by their roles; the Presentation team if
// it is assigned to them; and everyone if it is given to Everyone. Up for
// Grabs adds nobody until someone claims it, and a custom board has no member
// list, so it adds nobody either.
//
// Names only mean something within one team: the caller makes sure the person
// and the task are on the same one.
//
// Node loads this as it is, so nothing here may import taskTeams.js (its own
// imports have no file extensions). What it needs of it is repeated below.

import { DEPARTMENTS } from '../data/orgRoles.js'
import { normalSide } from './taskSignoff.js'

const EVERYONE = '__everyone__'
// Everyone, Up for Grabs and the teams are stored where a name would be.
const isSpecial = (v) => /^__.+__$/.test(v)

const tagsOf = (d) => [d.leadTag, d.coLeadTag, ...d.roles.map((r) => r.tag)].filter(Boolean)
// The sides a task can be given to, by department key or by board id, as older
// tasks may store either (taskTeams.js BOARD_OF).
const BOARD_OF = { business: 'business', hardware: 'technical', software: 'programming' }
const SIDE_TAGS = new Map(DEPARTMENTS.filter((d) => BOARD_OF[d.key])
  .flatMap((d) => [[d.key, tagsOf(d)], [BOARD_OF[d.key], tagsOf(d)]]))
// A whole team as the assignee, Presentation included (taskTeams.js TEAM_ASSIGNEES).
const TEAM_TAGS = new Map(DEPARTMENTS.map((d) => [`__team_${d.key}__`, tagsOf(d)]))

const trimmed = (v) => String(v ?? '').trim()
const list = (v) => (Array.isArray(v) ? v : [])

// task: a database row, or the app's mapped task (assignedBy for assigned_by).
// person: { name, tags }, their display name and their stored roles.
export function isOnTask(task, person) {
  if (!task || !person) return false
  // Both fields: claiming a task changes only assignee.
  const assigned = [task.assignee, ...list(task.assignees)].map(trimmed)
  if (assigned.includes(EVERYONE)) return true

  const name = trimmed(person.name).toLowerCase()
  const names = [...assigned, ...[task.lead, task.mentor, task.assigned_by ?? task.assignedBy].map(trimmed)]
    .filter((n) => n && !isSpecial(n))
  if (name && names.some((n) => n.toLowerCase() === name)) return true

  const tags = list(person.tags)
  const wanted = [
    ...assigned.flatMap((v) => TEAM_TAGS.get(v) || []),
    ...list(task.sides).flatMap((s) => SIDE_TAGS.get(normalSide(s)) || []),
  ]
  return wanted.some((t) => tags.includes(t))
}
