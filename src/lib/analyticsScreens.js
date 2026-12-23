// The screens Analytics counts time on (server/appSessions.js): the items of
// the left menu, and "other" for any page that isn't one. What's New is a
// popup, not a page, so it isn't here.
//
// Shared by the app, which says which screen is open on each heartbeat
// (App.jsx), and the server, which refuses anything not on this list. So it
// imports nothing from the app.

export const SCREENS = [
  'home', 'attendance', 'messages', 'office', 'scouting', 'calendar', 'logs', 'boards',
  'special-controls', 'org-chart', 'user-management', 'suggestions', 'profile', 'settings', 'analytics', 'other',
]

export const SCREEN_LABELS = {
  home: 'Home', attendance: 'Attendance', messages: 'Messages', office: 'Office', scouting: 'Scouting',
  calendar: 'Calendar', logs: 'Logs', boards: 'Boards', 'special-controls': 'Special Controls',
  'org-chart': 'Org Chart', 'user-management': 'User Management', suggestions: 'Suggestions',
  profile: 'Profile', settings: 'Settings', analytics: 'Analytics', other: 'Other',
}

// Tabs that are a menu screen of the same name.
const SAME = ['home', 'attendance', 'messages', 'office', 'calendar', 'org-chart', 'user-management', 'suggestions', 'profile', 'settings', 'analytics']

// The pages reached through Special Controls (features.js specialControls).
const SPECIAL_PAGES = ['special-controls', 'unfinished-tabs', 'log-reach', 'portfolio', 'budget-tracker', 'fundraising',
  'financial-history', 'expense-requests', 'comms-announcements', 'content-studio', 'website-manager', 'marketing',
  'hw-design', 'hw-fabrication', 'hw-assembly', 'hw-electrical', 'testing', 'design-matrix', 'sw-design',
  'sw-programming', 'sw-io', 'bug-tracker']

// Pages of the app that aren't in the menu. Any other tab is a board: board
// ids are made when a board is, so they are known by not being one of these.
const OTHER_PAGES = ['ai-manual', 'tasks', 'timeline', 'requests', 'chat-all', 'chat-alliances', 'chat-leagues', 'role-spec']

// The screen an open tab (App.jsx activeTab) counts as.
export function screenOf(tab) {
  const t = String(tab ?? '')
  if (!t || OTHER_PAGES.includes(t)) return 'other'
  if (SAME.includes(t)) return t
  if (t === 'frc-scouting') return 'scouting'
  if (t === 'logs' || t.startsWith('logs-')) return 'logs'
  if (SPECIAL_PAGES.includes(t)) return 'special-controls'
  // Main, the Boards tab itself and every board.
  return 'boards'
}
