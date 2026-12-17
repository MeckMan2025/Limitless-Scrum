// The shape of the Org Chart: the built-in groups and positions
// (src/data/orgRoles.js) with an Admin's saved changes laid over them
// (Settings › Org chart). Plain functions, no browser or Supabase imports, so
// the server and the tests use them too.
//
// Only changes are saved, in the team's document 'org_chart' (orgChart.js):
//   { positions: { <name>: { desc } },               positions an Admin added
//     groups: { 'group:<uuid>': { name, color, parent } },    and groups
//     placed: { <position>: <group id> },            positions not in their usual group
//     order: { <group id or position>: <whole number> },
//     protected: { <position>: true } }              positions only some may give
// Whatever was saved, a bad or missing reference falls back to the built-in
// place: it can't lose anyone's position or break the screen.
//
// A position here is only a title. Task sign-off and attendance groups read the
// built-in departments, never this; what a position lets people do is in
// permissionRules.js. What `protected` limits is who may
// give a position or take it away (protectedPositions.js).

import { DEPARTMENTS, DRIVE_TEAM_ROLES, SAFETY_ROLES, CATALOG_ROLES, LEADERSHIP_TAGS, PICKER_ROLES, roleLabel } from '../data/orgRoles.js'
import { arrange } from './navArrange.js'

export const GROUP_COLORS = ['orange', 'blue', 'green', 'teal', 'purple', 'red']

// The built-in groups, in their usual order. The ids are what is stored.
export const BUILT_IN_GROUPS = [
  ...DEPARTMENTS.map((d) => ({
    id: d.key, name: d.label, color: d.color, parent: d.parent || null,
    leadTag: d.leadTag, coLeadTag: d.coLeadTag, roles: d.roles, own: false,
  })),
  { id: 'drive', name: 'Drive Team', color: 'purple', parent: null, roles: DRIVE_TEAM_ROLES, own: false },
  { id: 'safety', name: 'Safety', color: 'red', parent: null, roles: SAFETY_ROLES, own: false },
]
const BUILT_IN_IDS = new Set(BUILT_IN_GROUPS.map((g) => g.id))
// The built-in groups another group may be part of.
export const BUILT_IN_PARENTS = ['business', 'hardware', 'software']
// Where a position shows when nothing says otherwise, as unknown ones always have.
const FALLBACK = 'software'

const OWN_GROUP_ID = /^group:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const isOwnGroupId = (id) => OWN_GROUP_ID.test(id)
export const isGroupId = (id) => BUILT_IN_IDS.has(id) || isOwnGroupId(id)

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const part = (saved, key) => (isPlain(saved) && isPlain(saved[key]) ? saved[key] : {})
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---- position names ----------------------------------------------------------

export const MAX_POSITION_NAME = 40
// No commas: invitations separate roles with them. Plain letters only, so a
// look-alike from another alphabet can't pass for a built-in role.
const NAME = /^[A-Z0-9][A-Za-z0-9 &/\-'().]*$/

// Names that mean something already, whatever their capitals. FullAccess
// matters most: that tag opens the whole app (UserContext.jsx).
const RESERVED = new Set([
  ...PICKER_ROLES, ...CATALOG_ROLES.map((r) => r.tag), ...LEADERSHIP_TAGS,
  'Admin', 'FullAccess', 'Team', 'Guest', 'Lead', 'Member', 'Teammate',
].flatMap((t) => [t, roleLabel(t)]).map((t) => t.toLowerCase()))

// As it is stored: no spaces around it, and single ones inside, since the
// screen would show "Team  Lead" just like "Team Lead".
export const tidyName = (s) => String(s ?? '').trim().replace(/ +/g, ' ')

// Why this can't be the name of a team's own position, or null if it can.
// Checked when it is saved and again whenever it is read (ownPositions).
export function positionNameRefusal(name) {
  if (typeof name !== 'string' || !name || name.length > MAX_POSITION_NAME) return `A position's name is 1 to ${MAX_POSITION_NAME} characters`
  if (!NAME.test(name)) return "A position's name starts with a capital letter or a number, and has only letters, numbers, spaces and & / - ' ( ) ."
  if (name !== tidyName(name)) return "A position's name has single spaces, and none at the end"
  if (RESERVED.has(name.toLowerCase())) return `"${name}" is already used by the app. Pick another name`
  return null
}

// ---- reading the document ----------------------------------------------------

const CATALOG_TAGS = new Set(CATALOG_ROLES.map((r) => r.tag))
// Can this be moved and ordered? A built-in position that isn't a leadership
// role, or a name an Admin could have added.
export const isPositionKey = (tag) => CATALOG_TAGS.has(tag) || positionNameRefusal(tag) === null

// The positions this team's Admins added: [{ tag, desc, own: true }], by name
// (the database doesn't keep the order they were added in).
export function ownPositions(saved) {
  return Object.entries(part(saved, 'positions'))
    .filter(([name, p]) => isPlain(p) && positionNameRefusal(name) === null)
    .map(([tag, p]) => ({ tag, desc: typeof p.desc === 'string' ? p.desc : '', own: true }))
    .sort((a, b) => byName(a.tag, b.tag))
}

// The same, as a group for the role pickers; none when there are none.
export function ownPickerGroups(saved) {
  const roles = ownPositions(saved).map((p) => p.tag)
  return roles.length ? [{ label: 'Added by your team', roles }] : []
}

// Can this be protected? Every built-in position, the leadership ones too, but
// not Guest, which is an access level; or a name an Admin could have added.
const BUILT_IN_POSITIONS = new Set(PICKER_ROLES.filter((t) => t !== 'Guest'))
export const isBuiltInPosition = (tag) => BUILT_IN_POSITIONS.has(tag)
export const canProtect = (tag) => isBuiltInPosition(tag) || positionNameRefusal(tag) === null

// The positions this team's Admins protected. A mark left on a position that
// is gone counts for nothing.
export function protectedTags(saved) {
  const own = new Set(ownPositions(saved).map((p) => p.tag))
  return Object.entries(part(saved, 'protected'))
    .filter(([tag, on]) => on === true && (isBuiltInPosition(tag) || own.has(tag)))
    .map(([tag]) => tag)
}

// The groups Admins added. A parent that isn't there, or is itself inside
// another group, counts as none.
function ownGroups(saved) {
  const all = Object.entries(part(saved, 'groups')).filter(([id, g]) => isOwnGroupId(id) && isPlain(g))
  const topLevel = new Set(all.filter(([, g]) => !g.parent).map(([id]) => id))
  return all
    .map(([id, g]) => ({
      id,
      name: (typeof g.name === 'string' && g.name.trim()) || 'Unnamed group',
      color: GROUP_COLORS.includes(g.color) ? g.color : 'blue',
      parent: BUILT_IN_PARENTS.includes(g.parent) || topLevel.has(g.parent) ? g.parent : null,
      roles: [],
      own: true,
    }))
    .sort((a, b) => byName(a.name, b.name) || byName(a.id, b.id))
}

// The whole chart, in the order it is drawn: the top-level groups, each
//   { id, name, color, parent, own, leadTag, coLeadTag, roles: [{ tag, desc }], subs: [group] }
// With nothing saved it is the built-in one.
export function buildChart(saved) {
  const placed = part(saved, 'placed')
  const order = part(saved, 'order')
  const groups = [...BUILT_IN_GROUPS, ...ownGroups(saved)]
  const ids = new Set(groups.map((g) => g.id))

  const positions = [
    ...BUILT_IN_GROUPS.flatMap((g) => g.roles.map((role) => ({ role, home: g.id }))),
    ...ownPositions(saved).map((role) => ({ role, home: FALLBACK })),
  ].map((p) => ({ ...p, group: ids.has(placed[p.role.tag]) ? placed[p.role.tag] : p.home }))

  const sorted = (list, idOf) => {
    const byId = new Map(list.map((x) => [idOf(x), x]))
    return arrange([...byId.keys()], order).map((id) => byId.get(id))
  }
  const full = groups.map((g) => {
    const here = positions.filter((p) => p.group === g.id)
    // A group's usual positions first, then the ones put there.
    const usual = (p) => p.home === g.id && !p.role.own
    return { ...g, roles: sorted([...here.filter(usual), ...here.filter((p) => !usual(p))].map((p) => p.role), (r) => r.tag) }
  })
  const inside = (parent) => sorted(full.filter((g) => g.parent === parent), (g) => g.id)
  return inside(null).map((g) => ({ ...g, subs: inside(g.id).map((s) => ({ ...s, subs: [] })) }))
}

// Every group of a chart in one list, each department followed by its parts.
export const flatGroups = (chart) => chart.flatMap((g) => [g, ...g.subs])

// Has an Admin set any order?
export const hasOrder = (saved) => Object.keys(part(saved, 'order')).length > 0

// ---- what is sent to save each change ----------------------------------------
// Only the change: mergePatch.js, where null removes.

export const protectPatch = (tag, on) => ({ protected: { [tag]: on ? true : null } })

// protect: true or false to set it with the position, or left out to leave it.
const withProtection = (name, protect) => (protect === undefined ? {} : protectPatch(name, protect))
export const addPositionPatch = (name, { desc, group, protect }) => ({
  positions: { [name]: { desc: desc.trim() } }, placed: { [name]: group }, ...withProtection(name, protect),
})
export const describePatch = (name, desc, protect) => ({ positions: { [name]: { desc: desc.trim() } }, ...withProtection(name, protect) })
export const removePositionPatch = (name) => ({ positions: { [name]: null }, placed: { [name]: null }, order: { [name]: null }, ...protectPatch(name, false) })

// Its old place was among other positions, so it starts at the end of the new
// group. Back in its usual group is the same as never moved.
export function movePatch(tag, group) {
  const home = BUILT_IN_GROUPS.find((g) => g.roles.some((r) => r.tag === tag))?.id
  return { placed: { [tag]: group === home ? null : group }, order: { [tag]: null } }
}

export const groupPatch = (id, { name, color, parent }, before) => ({
  groups: { [id]: { name: name.trim(), color, parent: parent || null } },
  ...(before && (before.parent || null) !== (parent || null) ? { order: { [id]: null } } : {}),
})
export const removeGroupPatch = (id) => ({ groups: { [id]: null }, order: { [id]: null } })

// One list's order, every item of it numbered from 0; other lists keep theirs.
export const orderPatch = (ids) => ({ order: Object.fromEntries(ids.map((id, i) => [id, i])) })
export const resetOrderPatch = () => ({ order: null })
