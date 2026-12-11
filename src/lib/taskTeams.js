import { quoted, likeLiteral } from './pgrstValue'
// Assigning a task to a whole side of the team.
//
// Derived from the org chart's departments rather than listed again here, so
// Business / Hardware / Software mean the same thing on a task as they do on
// the chart, and a role moving between departments moves with it.

import { DEPARTMENTS } from '../data/orgRoles'

export const UP_FOR_GRABS = '__up_for_grabs__'
export const EVERYONE = '__everyone__'

const EMOJI = { business: '💼', hardware: '🔧', software: '💻', presentation: '🎤' }

// The board each side of the team works out of. The board ids are older than
// the department keys and were named differently, so the two are mapped here
// instead of renamed — the boards are permanent and already carry every task.
const BOARD_OF = { business: 'business', hardware: 'technical', software: 'programming' }

// What a side is called on a task. The hardware side works out of the
// Technical board, so tasks call it the Technical team, whatever the org
// chart names the department.
const TASK_LABEL = { hardware: 'Technical' }

export const TEAM_ASSIGNEES = DEPARTMENTS.map(d => ({
  value: `__team_${d.key}__`,
  key: d.key,
  label: `${TASK_LABEL[d.key] || d.label} team`,
  emoji: EMOJI[d.key] || '👥',
  board: BOARD_OF[d.key] || null,
  // Anyone holding one of these tags is on that side.
  tags: [d.leadTag, d.coLeadTag, ...d.roles.map(r => r.tag)].filter(Boolean),
}))

// The sides that have a board of their own — the ones a task can be split
// across. A task can name several, and then it is one row on several boards.
export const SIDES = TEAM_ASSIGNEES.filter(t => t.board)

const byBoard = Object.fromEntries(SIDES.map(t => [t.board, t]))

// ── Sides are boards ────────────────────────────────────────────────────────
// A task's sides column lists the boards it shows on. The three first boards
// are stored by their department key ('business', 'hardware', 'software'), as
// they always were, so every older task keeps its sides; their board ids
// ('technical', 'programming') are read the same way. Any other board is
// stored by its own id. What a side is called is its board's name now, so a
// renamed board renames the side, and a deleted board's side drops away.
const SIDE_OF_BOARD = Object.fromEntries(SIDES.map(t => [t.board, t.key]))
const BOARD_OF_SIDE = Object.fromEntries(SIDES.map(t => [t.key, t.board]))
export const boardForSide = (key) => BOARD_OF_SIDE[key] || key
export const sideKeyForBoard = (boardId) => SIDE_OF_BOARD[boardId] || boardId

// The sides a task can be given: one per real board of this team (`boards`:
// the app's board tabs, { id, name }), in board order.
export const boardSides = (boards) => (boards || []).map(b => ({
  key: sideKeyForBoard(b.id),
  board: b.id,
  label: b.name,
  emoji: EMOJI[SIDE_OF_BOARD[b.id]] || '📋',
}))

// The boards a task's sides put it on. With `boards`, only boards that still
// exist (a deleted board's side is dropped).
export const boardsForSides = (keys, boards) => {
  const ids = [...new Set((keys || []).map(boardForSide))]
  return boards ? ids.filter(id => boards.some(b => b.id === id)) : ids
}
export const sidesForBoards = (boardIds) => (boardIds || []).map(sideKeyForBoard)
export const sideForBoard = (boardId) => byBoard[boardId] || null

const byValue = Object.fromEntries(TEAM_ASSIGNEES.map(t => [t.value, t]))

export const isTeamAssignee = (v) => !!byValue[v]
export const teamOf = (v) => byValue[v] || null
export const teamLabel = (v) => {
  const t = byValue[v]
  return t ? `${t.emoji} ${t.label}` : null
}

// Which team assignees a person's tasks should include, from their role tags.
export const teamsForTags = (tags) =>
  TEAM_ASSIGNEES.filter(t => (tags || []).some(tag => t.tags.includes(tag))).map(t => t.value)

// Every assignee value that counts as "mine", for the task queries.
export const myAssigneeValues = (username, tags) =>
  [username, EVERYONE, ...teamsForTags(tags)].filter(Boolean)

// The department keys of the sides a person is on, matching what a task stores.
export const sidesForTags = (tags) =>
  SIDES.filter(t => (tags || []).some(tag => t.tags.includes(tag))).map(t => t.key)
// The same, with each side's board id too, as older tasks may store either.
const sideValuesForTags = (tags) =>
  SIDES.filter(t => (tags || []).some(tag => t.tags.includes(tag))).flatMap(t => [t.key, t.board])

// The `or=(…)` fragment behind every "my tasks" query: assigned to me by name,
// to everyone, to a side I'm on the old single-assignee way, or listed in the
// sides a task was given to. Being on a board is deliberately NOT enough —
// a task simply filed on the Business board is not everyone in Business's job.
export const myTasksFilter = (name, tags, includeNew = true) => {
  const groups = [EVERYONE, ...teamsForTags(tags)].join(',')
  const mine = [...new Set(sideValuesForTags(tags))]
  // The name is free text: quoted, and as a literal pattern for ilike, so a
  // comma or a % in it can't change what the query asks (pgrstValue.js).
  const asName = encodeURIComponent(quoted(name))
  const asLikeName = encodeURIComponent(quoted(likeLiteral(name)))
  const parts = [
    `assignee.ilike.${asLikeName}`,
    `assignee.in.(${groups})`,
  ]
  if (includeNew) {
    // On the task alongside other people, leading it, or given to a side I'm on.
    parts.push(`assignees.cs.{${asName}}`)
    parts.push(`lead.ilike.${asLikeName}`)
    if (mine.length) parts.push(`sides.ov.{${mine.join(',')}}`)
  }
  return parts.join(',')
}

// Asking for the sides or assignees columns before supabase/tasks_sides.sql has
// been run makes PostgREST reject the whole query, which would empty everyone's
// task list. So drop those clauses and ask again rather than show nothing.
export const fetchMyTasks = (supabaseUrl, headers, name, tags, extra = '&select=*') => {
  const ask = (includeNew) => fetch(
    `${supabaseUrl}/rest/v1/tasks?or=(${myTasksFilter(name, tags, includeNew)})${extra}`,
    { headers },
  )
  return ask(true).then(res => res.status === 400 ? ask(false) : res)
}

// One label for any assignee value, so every screen says the same thing.
export const assigneeLabel = (v) => {
  if (v === UP_FOR_GRABS) return '🙋 Up for Grabs'
  if (v === EVERYONE) return '👥 Everyone'
  return teamLabel(v) || v || 'Unassigned'
}
