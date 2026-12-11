// Sign-off: a task at 100% (the Done column) only moves to Completed when the
// lead or co-lead of every department it involves has marked it done.
//
// - A task's departments are those of its sides (business; hardware, also
//   stored as its board id technical; software, also programming). A side on
//   any other board (taskTeams.js: sides are boards) has no department. With
//   none from its sides, a task belongs to its board's department (business,
//   technical, programming boards). Otherwise it has none: any lead signs.
// - Only that department's Lead or Co-Lead (orgRoles DEPARTMENTS leadTag /
//   coLeadTag) signs for it. Senior leads (Co-Founder, Mentor, Coach, Team
//   Lead) do not stand in. One person holding both departments' tags signs both.
// - A task with no department can be marked done by any lead.
//
// Shared by the app (what to show) and the server (what to allow:
// server/taskSignoff.js), so the two can't disagree. No imports but the role
// catalog, so Node can load it as it is.

import { DEPARTMENTS } from '../data/orgRoles.js'

// The board each department works out of (taskTeams.js BOARD_OF).
const BOARD_OF = { business: 'business', hardware: 'technical', software: 'programming' }
const DEPT_OF_BOARD = Object.fromEntries(Object.entries(BOARD_OF).map(([k, b]) => [b, k]))
// What tasks call each side (taskTeams.js TASK_LABEL).
const LABEL = { business: 'Business', hardware: 'Technical', software: 'Software' }

// The key for "no department: any lead".
export const ANY_LEAD = 'lead'

// Must match LEAD_TAGS in src/hooks/usePermissions.js.
export const LEAD_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead',
  'Programming Lead', 'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead']

const SIGNERS = Object.fromEntries(DEPARTMENTS.filter(d => BOARD_OF[d.key]).map(d => [d.key, [d.leadTag, d.coLeadTag].filter(Boolean)]))

// The department keys a task (a database row, or the app's mapped task) needs
// signed. [ANY_LEAD] when it has none.
// A side's department: its key, or the department whose board it names.
const deptOfSide = (s) => (SIGNERS[s] ? s : SIGNERS[DEPT_OF_BOARD[s]] ? DEPT_OF_BOARD[s] : null)

export function departmentsOf(task) {
  const sides = (task?.sides || []).map(deptOfSide).filter(Boolean)
  if (sides.length) return [...new Set(sides)]
  const board = task?.board_id ?? task?.boardId
  const d = DEPT_OF_BOARD[board]
  return d ? [d] : [ANY_LEAD]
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
