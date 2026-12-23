import { useMemo } from 'react'
import { teamDoc } from './teamDoc'

// What the app is made of, and which parts are switched on.
//
// The Scrum boards are the app. Everything else is an optional feature with a
// switch in Settings, and nearly every feature starts switched off. A page whose
// feature is off has no link in the sidebar, and opening it any other way
// (a saved tab, a notification) lands on the boards instead.
//
// The switches are the team's, not the device's (teamDoc.js): every account
// on every computer sees the same app, and a switch flipped on one computer
// flips on the others as it happens.
export const FEATURES = [
  { key: 'boards', label: 'Scrum boards', desc: 'Boards, tasks and the Main view. Always on.', locked: true, tabs: ['tasks'] },
  { key: 'home', label: 'Home dashboard', desc: 'The home page with goals, quick links and your tasks.', tabs: ['home'] },
  { key: 'announcements', label: 'Announcements', desc: 'Announcements on the home page. Leads post them for everyone or for chosen positions.', on: true },
  { key: 'polls', label: 'Polls', desc: 'Polls on the home page. Leads ask; everyone sees who voted for what.', on: true },
  { key: 'calendar', label: 'Calendar', desc: 'Team calendar and events.', tabs: ['calendar'] },
  { key: 'attendance', label: 'Attendance', desc: 'Check-ins and attendance records.', tabs: ['attendance'] },
  // Off from the start: it changes how new sessions are counted
  // (attendanceSession.js), so a lead chooses it.
  { key: 'badgeCheckIn', label: 'Badge check-in', desc: 'Scan badges to check in. New sessions start with everyone absent until they scan. Needs Attendance on.' },
  { key: 'logs', label: 'Logs', desc: 'Outreach and expense logs.', tabs: ['logs', 'logs-outreach', 'logs-expenses', 'log-reach'] },
  { key: 'specialControls', label: 'Special Controls & role pages', desc: 'Lead controls and the business, comms, hardware and software pages.',
    tabs: ['special-controls', 'unfinished-tabs', 'portfolio', 'budget-tracker', 'fundraising', 'financial-history', 'expense-requests',
      'comms-announcements', 'content-studio', 'website-manager', 'marketing', 'hw-design', 'hw-fabrication', 'hw-assembly',
      'hw-electrical', 'testing', 'design-matrix', 'sw-design', 'sw-programming', 'sw-io', 'bug-tracker'] },
  // Its own key, not the old 'scouting' (removed in 1.3.0), so a team that
  // had that on does not get this on without a lead choosing it.
  { key: 'frcScouting', label: 'Scouting', desc: 'The FRC Scouting app: match, pit and pre-event scouting, synced between phones by QR code.', tabs: ['frc-scouting'] },
  { key: 'aiManual', label: 'AI manual', desc: 'Ask questions about the game manual.', tabs: ['ai-manual'] },
  // On from the start, unlike most: messages are no use if nobody has them.
  { key: 'messages', label: 'Messages', desc: 'Direct messages between teammates, live, with an unread count in the sidebar.', tabs: ['messages'], on: true },
  // On from the start, like Messages: the team's shared photos and documents.
  { key: 'office', label: 'Office', desc: 'Shared photos and documents. Share each with everyone, certain people or a message group.', tabs: ['office'], on: true },
  { key: 'chat', label: 'Chat', desc: 'Team and alliance chat.', tabs: ['chat-all', 'chat-alliances'] },
  { key: 'orgChart', label: 'Org chart', desc: 'Who does what on the team.', tabs: ['org-chart'] },
  { key: 'suggestions', label: 'Suggestions', desc: 'Ideas for the app.', tabs: ['suggestions'] },
  { key: 'notifications', label: 'Notifications', desc: 'The bell, requests and notification reminders.', tabs: ['requests'] },
  { key: 'whatsNew', label: "What's New", desc: 'A popup with what changed, once after each new version.', on: true },
  { key: 'popups', label: 'Pop-ups', desc: 'Meeting recaps, the Daily Pulse and rating reminders.' },
  { key: 'onlineNow', label: 'Online now', desc: 'Who else has the app open, at the bottom of the sidebar.' },
  { key: 'intro', label: 'Intro screen', desc: 'The "Tap to enter" screen when the app opens.' },
  // homeOnly: our own team's. Nobody is counted on a visiting team
  // (server/appVisits.js, server/appSessions.js), so Settings doesn't offer
  // them the switch. On from the start; the server too counts it on unless it
  // is saved as off.
  { key: 'appVisits', label: 'App check counts', desc: "Keeps app usage data for 30 days for Admins' Analytics page. Only Admins see it, unless the App check leaderboard is on.", homeOnly: true, tabs: ['analytics'], on: true },
  // Off from the start: it shows the team numbers only Admins saw before, so a
  // lead chooses it.
  { key: 'checkLeaderboard', label: 'App check leaderboard', desc: 'Shows the team who checked the app most in the last 7 days, with names and counts, on the home page. Needs Home dashboard and App check counts on.', homeOnly: true },
]

// Pages every account keeps whatever is switched off: where the switches are,
// and the account itself.
const ALWAYS_TABS = ['settings', 'profile', 'user-management']

// Off unless a feature says otherwise: the boards, What's New, Announcements, Polls, Messages, Office and App check counts start on.
const DEFAULTS = Object.fromEntries(FEATURES.map(f => [f.key, !!(f.locked || f.on)]))
const TAB_TO_FEATURE = Object.fromEntries(FEATURES.flatMap(f => (f.tabs || []).map(t => [t, f.key])))

const doc = teamDoc('feature_switches', 'scrum-features')
const withDefaults = (saved) => ({ ...DEFAULTS, ...saved, boards: true })

export const getFeatures = () => withDefaults(doc.get())

// False on a fresh browser until the team's switches first arrive. Until then
// every switch reads as its default, so nothing should be judged off yet.
export const featuresKnown = () => doc.known()

// For the whole team. Settings only offers the switches to leads.
// Sends only this one switch; the server merges it into its copy
// (server/teamDocs.js), so a browser that hasn't loaded the switches yet can't
// switch the others off.
export function setFeature(key, on) {
  if (key === 'boards') return
  return doc.set({ [key]: !!on })
}

// { loaded, error, retry }: Settings waits for the server before offering the switches.
export const useFeaturesStatus = () => doc.useStatus()

export function useFeatures() {
  const saved = doc.use()
  return useMemo(() => withDefaults(saved), [saved])
}

// Is this tab open with these switches? Any tab no feature claims is a board.
// Where to go instead of this tab, or null to stay: a tab whose feature is
// off goes to Home, or the Main board without Home. Read at the moment of
// asking, not from a render's copy: the team's answer can land while a
// render still holds the defaults (Home off), and a fresh browser would be
// sent to Main. Nothing moves before the team's switches are known.
export function tabToOpen(tabId) {
  if (!featuresKnown()) return null
  const features = getFeatures()
  if (tabOn(features, tabId)) return null
  return features.home ? 'home' : 'main'
}

export function tabOn(features, tabId) {
  if (!tabId || ALWAYS_TABS.includes(tabId)) return true
  const key = TAB_TO_FEATURE[tabId]
  return !key || !!features[key]
}
