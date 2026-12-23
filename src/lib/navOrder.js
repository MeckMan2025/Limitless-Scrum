import { teamDoc } from './teamDoc'
import { arrange } from './navArrange.js'

export { arrange }

// The order of the left menu (the icon rail), for the whole team. An admin
// (a lead) sets it in Settings; it is the team's document (teamDoc.js,
// server/teamDocs.js 'nav_order'), so every account sees the same menu.
//
// Stored as { positions: { home: 0, calendar: 1, ... } }: a map, not a list,
// so a change merges cleanly with anyone else's (mergePatch.js). An item with
// no position (new in a later version, or never placed) goes at the end, in
// its usual order.

// The menu's items, in their usual order. `id` is what is stored.
export const NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'role-spec', label: 'RoleSpec' },
  { id: 'messages', label: 'Messages' },
  { id: 'office', label: 'Office' },
  { id: 'scouting', label: 'Scouting' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'logs', label: 'Logs' },
  { id: 'boards', label: 'Boards' },
  { id: 'special-controls', label: 'Special Controls' },
]

// The lower part of the menu, at its foot, in its usual order. It is ordered
// on its own: an item moves within its part, never into the other. Log out
// isn't here: it always stays last, so it is always in the same place.
export const NAV_FOOT_ITEMS = [
  { id: 'org-chart', label: 'Org Chart' },
  { id: 'user-management', label: 'User Management' },
  { id: 'suggestions', label: 'Suggestions' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'unfinished-tabs', label: 'Unfinished Tabs' },
  { id: 'whats-new', label: "What's New" },
  { id: 'profile', label: 'Profile' },
  { id: 'settings', label: 'Settings' },
]

const doc = teamDoc('nav_order', 'scrum-nav-order')

// The team's positions ({} when it has never been reordered).
export function useNavPositions() {
  const v = doc.use()
  return v && typeof v.positions === 'object' && v.positions ? v.positions : {}
}

// Is there an order at all? (Otherwise the menu keeps its usual look.)
export const isCustomOrder = (positions) => Object.keys(positions || {}).length > 0

// Has any item of this part (NAV_ITEMS or NAV_FOOT_ITEMS) a place? One part
// can be reordered while the other keeps its usual look.
export const hasPlaces = (positions, items) => items.some(({ id }) => Number.isInteger(positions?.[id]))

// Save one part's order (every item of it, numbered from 0). Only these ids
// are written: the team document merges changes, so the other part's places
// are kept. Rejects if it couldn't be saved.
export function saveNavOrder(ids) {
  const positions = {}
  ids.forEach((id, i) => { positions[id] = i })
  return doc.set({ positions })
}

// Back to the usual order: every place removed, in both parts.
export function resetNavOrder() {
  const positions = {}
  for (const { id } of [...NAV_ITEMS, ...NAV_FOOT_ITEMS]) positions[id] = null
  return doc.set({ positions })
}
