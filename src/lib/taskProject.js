import { isDone } from './taskDone.js'

// A task's project: optional, any name the team likes, shown in square
// brackets before the title ("[Drivetrain] Mount the gearbox").
//
// It is its own field (tasks.project), not part of the title, so renaming a
// task never loses its project and the list of projects can be worked out
// from the tasks themselves. There is no projects table: a project exists
// while it has a task, and is "active" while one of those is unfinished.

export const PROJECT_MAX = 40

// Trim, squeeze runs of spaces, and drop brackets so a name can't break the
// "[...]" it is shown in.
export function cleanProject(name) {
  return String(name || '')
    .replace(/[[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROJECT_MAX)
}

// The title as people see it: "[Project] Title", or just the title.
export function taskLabel(task) {
  const title = task?.title || ''
  const project = cleanProject(task?.project)
  return project ? `[${project}] ${title}` : title
}

// Projects with at least one unfinished task, A–Z, for the picker. Spelled
// the way it was first seen, so "drivetrain" and "Drivetrain" are one entry.
export function activeProjects(tasks) {
  return projectNames((tasks || []).filter(t => !isDone(t?.status)))
}

// Projects on a board's columns, A–Z, for the board's Project menu. Unlike
// activeProjects this counts the Done column: those tasks are waiting for
// sign-off and still on the board. Only "completed" ones have left it.
export function boardProjects(tasks) {
  return projectNames((tasks || []).filter(t => t?.status !== 'completed'))
}

// Whether a task belongs to the chosen project. No project chosen: they all do.
export function inProject(task, project) {
  const wanted = cleanProject(project).toLowerCase()
  return !wanted || cleanProject(task?.project).toLowerCase() === wanted
}

function projectNames(tasks) {
  const seen = new Map()
  for (const t of tasks) {
    const name = cleanProject(t?.project)
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}
