// Sign-off: a task at 100% (the Done column) only moves to Completed when the
// lead or co-lead of every department it involves has marked it done.
//
// - A task's departments are those of its sides (business; hardware, also
//   stored as its board id technical; software, also programming). A side on
//   any other board (taskTeams.js: sides are boards) has no department. With
//   none from its sides, a task belongs to its board's department (business,
//   technical, programming boards). Otherwise it has none: any lead signs.
// - Presentation is part of Business and has no board. A task given to the
//   Presentation team (assignee or assignees __team_presentation__) involves
//   Business as well, whatever else it involves.
// - Only that department's Lead or Co-Lead (orgRoles DEPARTMENTS leadTag /
//   coLeadTag) signs for it; for Business, the Presentation Lead too (they
//   act as a Business co-lead). A Co-Presentation Lead is a title only. Senior
//   leads (Co-Founder, Mentor, Coach, Team Lead) do not stand in. One person
//   holding both departments' tags signs both.
// - A task with no department can be marked done by any lead.
// - Once someone else has signed for one of the task's departments, a Project
//   Manager (not the Co-Project Manager) may stand in for the leads still
//   missing, all at once. Their own sign-off never counts as the someone else,
//   so two people always check a task completed this way.
//
// Shared by the app (what to show) and the server (what to allow:
// server/taskSignoff.js), so the two can't disagree. No imports but the role
// catalog and the lead list, so Node can load it as it is.

import { DEPARTMENTS } from '../data/orgRoles.js'
import { LEAD_TAGS } from './leadTags.js'

// The board each department works out of (taskTeams.js BOARD_OF).
const BOARD_OF = { business: 'business', hardware: 'technical', software: 'programming' }
const DEPT_OF_BOARD = Object.fromEntries(Object.entries(BOARD_OF).map(([k, b]) => [b, k]))
// What tasks call each side (taskTeams.js TASK_LABEL).
const LABEL = { business: 'Business', hardware: 'Technical', software: 'Software' }
// Teams with no board, and the department that signs when a task is given to
// them (taskTeams.js TEAM_ASSIGNEES value __team_<key>__).
const BOARDLESS = { presentation: 'business' }

// The key for "no department: any lead".
export const ANY_LEAD = 'lead'

// The lead list is shared (leadTags.js); still exported here for older importers.
export { LEAD_TAGS }

// Presentation is part of Business: its Lead signs Business tasks as a
// Business co-lead does. The Co-Presentation Lead signs nothing.
const ALSO_SIGNS = { business: ['Presentation Lead'] }
const SIGNERS = Object.fromEntries(DEPARTMENTS.filter(d => BOARD_OF[d.key])
  .map(d => [d.key, [...new Set([d.leadTag, d.coLeadTag, ...(ALSO_SIGNS[d.key] || [])].filter(Boolean))]]))

// The department keys a task (a database row, or the app's mapped task) needs
// signed. [ANY_LEAD] when it has none.
// A side's department: its key, or the department whose board it names.
// Own keys only: a side named 'constructor' or '__proto__' is no department.
const own = (o, k) => typeof k === 'string' && Object.hasOwn(o, k)
const deptOfSide = (s) => (own(SIGNERS, s) ? s : own(DEPT_OF_BOARD, s) && own(SIGNERS, DEPT_OF_BOARD[s]) ? DEPT_OF_BOARD[s] : null)

// How a side is stored: trimmed, and a department's key or board id in lower
// case (' Business' is 'business'). Any other board keeps its id as it is.
const DEPT_NAMES = new Set([...Object.keys(BOARD_OF), ...Object.values(BOARD_OF)])
export const normalSide = (s) => {
  const t = String(s ?? '').trim()
  return DEPT_NAMES.has(t.toLowerCase()) ? t.toLowerCase() : t
}
// A department's side or board, which every team has.
export const isDepartmentSide = (s) => DEPT_NAMES.has(s)

export function departmentsOf(task) {
  const assigned = [task?.assignee, ...(Array.isArray(task?.assignees) ? task.assignees : [])]
  const teams = Object.entries(BOARDLESS).filter(([k, d]) => SIGNERS[d] && assigned.includes(`__team_${k}__`)).map(([, d]) => d)
  const sides = (task?.sides || []).map(deptOfSide).filter(Boolean)
  if (sides.length) return [...new Set([...sides, ...teams])]
  const board = task?.board_id ?? task?.boardId
  const d = own(DEPT_OF_BOARD, board) ? DEPT_OF_BOARD[board] : null
  if (d) return [...new Set([d, ...teams])]
  return teams.length ? teams : [ANY_LEAD]
}

export const departmentLabel = (key) => (key === ANY_LEAD ? 'A lead' : LABEL[key] || key)

// Who signs for a department, as role tags.
export const signerTags = (key) => (key === ANY_LEAD ? LEAD_TAGS : SIGNERS[key] || [])

export const canSign = (tags, key) => (tags || []).some(t => signerTags(key).includes(t))

// The role that may stand in for a missing lead, and what such a sign-off is
// marked with (done_signoffs[dept].as).
export const STAND_IN_TAG = 'Project Manager'

// Did someone other than this person ({ id, name }) make this sign-off? By
// account id; by name for sign-offs saved before 1.8.8, which have no by_id.
// When it can't be told, no: a stand-in needs a second person for certain.
const sameName = (s) => String(s ?? '').trim().toLowerCase()
function signedByAnother(signoff, me) {
  if (!signoff) return false
  if (signoff.by_id && me?.id) return String(signoff.by_id) !== String(me.id)
  const by = sameName(signoff.by), name = sameName(me?.name)
  return !!by && !!name && by !== name
}

// The departments this person can stand in for now: every one still waiting
// that they can't sign as its own lead, once another person has signed one.
export function standInDepartments(task, tags, me) {
  if (!(tags || []).includes(STAND_IN_TAG)) return []
  const done = task?.done_signoffs ?? task?.doneSignoffs ?? {}
  const depts = departmentsOf(task)
  if (!depts.some(d => signedByAnother(done[d], me))) return []
  return depts.filter(d => !done[d] && !canSign(tags, d))
}

// The departments still waiting, the ones this person can sign now, and the
// ones they can stand in for (me: { id, name }; without it, none).
export function signoffState(task, tags, me) {
  const done = task?.done_signoffs ?? task?.doneSignoffs ?? {}
  const depts = departmentsOf(task)
  const waiting = depts.filter(d => !done[d])
  return { depts, done, waiting, mine: waiting.filter(d => canSign(tags, d)), standIn: standInDepartments(task, tags, me) }
}

// "Business ✓ Lee · Technical ⏳", or "Technical ✓ Pam (Project Manager)" for a stand-in
export function signoffSummary(task) {
  const { depts, done } = signoffState(task, [])
  return depts.map(d => `${departmentLabel(d)} ${done[d] ? `✓ ${String(done[d].by || '').split(' ')[0]}${done[d].as ? ` (${done[d].as})` : ''}` : '⏳'}`).join(' · ')
}

// Did an edit change which departments the task involves?
export const sameDepartments = (a, b) => departmentsOf(a).slice().sort().join() === departmentsOf(b).slice().sort().join()
