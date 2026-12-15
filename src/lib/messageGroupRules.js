// The groups a new message can go to, worked out from the people and an
// Admin's saved changes. Plain functions, no browser or Supabase imports, so
// the server tests run them too (server/teamdocs.test.mjs).
//
// Every position is a group by itself, even if nobody holds it yet: id
// 'role:<stored tag>', named as the app shows the role, holding that one
// position. Those defaults are never stored, so whoever takes a position is in
// its group without anyone doing anything. Only changes are saved
// (messageGroups.js), laid over them:
//   { 'role:CAD': { name, roles: [tags], people: [profile ids] },   edited
//     'role:Media': { deleted: true },                              deleted
//     'group:<uuid>': { name, roles, people } }                     an Admin's own
// A group's members are everyone holding one of its positions, plus its people.

import { PICKER_ROLES, roleLabel } from '../data/orgRoles.js'

// Tags that are account kinds, not jobs: nobody is messaged "as a Guest".
const NOT_POSITIONS = ['Guest', 'Team']
const ROLE = 'role:'
const CUSTOM = 'group:'

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
// A list as it should be, whatever was saved: a bad entry can't break the screen.
const strings = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x !== ''))] : [])
const positionsIn = (v) => strings(v).filter((t) => !NOT_POSITIONS.includes(t))
const nameIn = (v) => (typeof v === 'string' ? v.trim() : '')

// Every position, as stored tags, each once: the role picker's, held or not,
// and any other these people hold.
export const allPositions = (people) => positionsIn([...PICKER_ROLES, ...people.flatMap((p) => strings(p.function_tags))])

// Who is in a group, each person once, out of `people` (those who can receive
// messages). Ids of anyone else, such as people who have left, count for nothing.
export function groupMembers({ roles, people: ids }, people) {
  const picked = new Set(ids)
  return people.filter((p) => picked.has(String(p.id)) || positionsIn(p.function_tags).some((t) => roles.includes(t)))
}

// The groups, biggest first and empty ones last: { id, name, roles, people, custom, changed,
// deleted, members }. Deleted positions' groups only with includeDeleted, as
// their defaults, for Settings to offer them back.
export function buildGroups(saved, people, { includeDeleted = false } = {}) {
  const changes = isPlain(saved) ? Object.entries(saved).filter(([, g]) => isPlain(g)) : []
  const groups = new Map(allPositions(people).map((tag) => [ROLE + tag, defaultGroup(tag)]))
  for (const [id, g] of changes) {
    const custom = id.startsWith(CUSTOM)
    const tag = id.startsWith(ROLE) ? id.slice(ROLE.length) : ''
    if (!custom && (!tag || NOT_POSITIONS.includes(tag))) continue
    if (g.deleted === true) {
      if (!custom && includeDeleted) groups.set(id, { ...defaultGroup(tag), changed: true, deleted: true })
      else groups.delete(id)
      continue
    }
    groups.set(id, {
      id, name: nameIn(g.name) || (custom ? 'Unnamed group' : roleLabel(tag)),
      roles: positionsIn(g.roles), people: strings(g.people), custom, changed: true, deleted: false,
    })
  }
  return [...groups.values()]
    .map((g) => ({ ...g, members: groupMembers(g, people) }))
    .sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name))
}

function defaultGroup(tag) {
  return { id: ROLE + tag, name: roleLabel(tag), roles: [tag], people: [], custom: false, changed: false, deleted: false }
}

// Does another group already go by this name? Capitals don't count.
export function nameTaken(groups, name, id) {
  const want = nameIn(name).toLowerCase()
  return groups.some((g) => g.id !== id && !g.deleted && g.name.toLowerCase() === want)
}

// What is sent to save each change (only the change: mergePatch.js, where null
// removes).
export const savePatch = (id, { name, roles, people }) => ({ [id]: { name: name.trim(), roles, people, deleted: null } })
// A position's group has to be remembered as deleted, or its default would
// come straight back; an Admin's own group just goes.
export const removePatch = (id) => ({ [id]: id.startsWith(ROLE) ? { deleted: true, name: null, roles: null, people: null } : null })
export const resetPatch = (id) => ({ [id]: null })
