// Sign-off: a task at 100% (the Done column) only moves to Completed when the
// lead or co-lead of every department it involves has marked it done.
//
// - A task's departments are its sides (business, hardware, software). A task
//   with no sides belongs to its board's department (business, technical,
//   programming boards). Otherwise it has none.
// - Presentation is part of Business and has no board. A task given to the
//   Presentation team (assignee or assignees __team_presentation__) involves
//   Business as well, whatever else it involves.
// - Only that department's Lead or Co-Lead (orgRoles DEPARTMENTS leadTag /
//   coLeadTag) signs for it; for Business, the Presentation Lead too (they
//   act as a Business co-lead). A Co-Presentation Lead is a title only. Senior leads (Co-Founder, Mentor, Coach, Team
//   Lead) do not stand in. One person holding both departments' tags signs both.
// - A task with no department can be marked done by any lead.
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
// Who signs as a department's co-lead besides its own co-lead.
const ALSO_SIGNS = { business: ['Presentation Lead'] }

// The key for "no department: any lead".
export const ANY_LEAD = 'lead'

// The lead list is shared (leadTags.js); still exported here for older importers.
export { LEAD_TAGS }

const SIGNERS = Object.fromEntries(DEPARTMENTS.filter(d => BOARD_OF[d.key]).map(d => [d.key, [d.leadTag, d.coLeadTag, ...(ALSO_SIGNS[d.key] || [])].filter(Boolean)]))

// The department keys a task (a database row, or the app's mapped task) needs
// signed. [ANY_LEAD] when it has none.
export function departmentsOf(task) {
  const assigned = [task?.assignee, ...(Array.isArray(task?.assignees) ? task.assignees : [])]
  const teams = Object.entries(BOARDLESS).filter(([k, d]) => SIGNERS[d] && assigned.includes(`__team_${k}__`)).map(([, d]) => d)
  const sides = (task?.sides || []).filter(s => SIGNERS[s])
  if (sides.length) return [...new Set([...sides, ...teams])]
  const board = task?.board_id ?? task?.boardId
  const d = DEPT_OF_BOARD[board]
  if (d) return [...new Set([d, ...teams])]
  return teams.length ? teams : [ANY_LEAD]
}

export const departmentLabel = (key) => (key === ANY_LEAD ? 'A lead' : LABEL[key] || key)

// Who signs for a department, as role tags.
export const signerTags = (key) => (key === ANY_LEAD ? LEAD_TAGS : SIGNERS[key] || [])

export const canSign = (tags, key) => (tags || []).some(t => signerTags(key).includes(t))

// The departments still waiting, and the ones this person can sign now.
export function signoffState(task, tags) {
  const done = task?.done_signoffs ?? task?.doneSignoffs ?? {}
  const depts = departmentsOf(task)
  const waiting = depts.filter(d => !done[d])
  return { depts, done, waiting, mine: waiting.filter(d => canSign(tags, d)) }
}

// "Business ✓ Lee · Technical ⏳"
export function signoffSummary(task) {
  const { depts, done } = signoffState(task, [])
  return depts.map(d => `${departmentLabel(d)} ${done[d] ? `✓ ${String(done[d].by || '').split(' ')[0]}` : '⏳'}`).join(' · ')
}

// Did an edit change which departments the task involves?
export const sameDepartments = (a, b) => departmentsOf(a).slice().sort().join() === departmentsOf(b).slice().sort().join()
