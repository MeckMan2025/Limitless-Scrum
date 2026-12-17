// Protected positions: an Admin can mark a position so that only Admins, the
// people who hold it and the people above it can give it or take it away
// (Settings › Role descriptions and Settings › Org chart). The marks are in
// the Org Chart's document (orgChartRules.js protectedTags).
//
// This only limits people who can already change roles: it gives nobody new
// powers. The fixed rule for Admin, Mentor, Coach and Team Lead (SENIOR_TAGS)
// is separate and still applies as well.
//
// Shared by the app, which greys choices out, and the server, which decides
// (server/orgPositions.js protectedRefusal).

import { DEPARTMENTS, roleLabel } from '../data/orgRoles.js'

// The leads of the whole team, highest first; those on one line are equal, so
// neither is above the other. All of them are above everything not listed
// here: the departments, the Drive Team, Safety and a team's own positions.
const WHOLE_TEAM = [['Co-Founder'], ['Mentor', 'Coach'], ['Team Lead'], ['Project Manager'], ['Co-Project Manager']]

// Who in its own department is above each position. It follows the built-in
// departments: moving a position on the Org Chart changes nothing here.
const IN_DEPARTMENT = new Map()
for (const d of DEPARTMENTS) {
  const tags = d.roles.map((r) => r.tag)
  const parent = DEPARTMENTS.find((p) => p.key === d.parent)
  if (parent) {
    // Presentation, part of Business. Its co-lead is a title with no lead
    // powers, so it is above nobody.
    IN_DEPARTMENT.set(d.leadTag, [parent.leadTag])
    for (const tag of [d.coLeadTag, ...tags]) IN_DEPARTMENT.set(tag, [parent.leadTag, parent.coLeadTag, d.leadTag])
  } else {
    // The lead of a part (the Presentation Lead) counts as a co-lead here.
    const partLeads = DEPARTMENTS.filter((p) => p.parent === d.key).map((p) => p.leadTag)
    IN_DEPARTMENT.set(d.coLeadTag, [d.leadTag])
    for (const tag of tags) IN_DEPARTMENT.set(tag, [d.leadTag, d.coLeadTag, ...partLeads])
  }
}

// Every position above this one.
export function positionsAbove(tag) {
  const at = WHOLE_TEAM.findIndex((line) => line.includes(tag))
  if (at >= 0) return WHOLE_TEAM.slice(0, at).flat()
  return [...WHOLE_TEAM.flat(), ...(IN_DEPARTMENT.get(tag) || [])]
}

// May this person give or remove this position, if it is protected?
// who: { tags: the positions they hold, fullLead: the old full-lead account
// flag (profiles.role 'lead'), which counts as a Mentor }.
export function mayChangeProtected(who, tag) {
  const held = [...(who.tags || []), ...(who.fullLead ? ['Mentor'] : [])]
  return held.includes('Co-Founder') || held.includes(tag) || positionsAbove(tag).some((t) => held.includes(t))
}

// Which of the protected positions are in one list of positions and not in
// the other: the ones this change gives or takes away.
export const protectedChanges = (protectedList, before, after) =>
  protectedList.filter((t) => before.includes(t) !== after.includes(t))

// Why these can't be given or removed by someone who isn't allowed to.
export const protectedMessage = (tags) => (tags.length === 1
  ? `${roleLabel(tags[0])} is a protected position. Only Admins, people who hold it and people above it can give it or take it away`
  : `${tags.map(roleLabel).join(', ')} are protected positions. Only Admins, people who hold them and people above them can give them or take them away`)

// Under the checkbox, where an Admin sets it.
export const PROTECT_HELP = 'Only Admins, people who hold this position and people above it can give it or take it away. Protect the leads above it too, or someone could be given one of those first.'
