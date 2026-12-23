// What each position can do: one list, shown in Settings › Position
// permissions, and the rule the app and the server both ask (hasPermission).
// Plain data and functions, no browser or Supabase imports, so the server and
// the tests use them too.
//
// ADDING AN ABILITY TO THE APP? Add it here as well. A "can..." flag in
// src/hooks/usePermissions.js that is missing from this list fails a test
// (src/data/orgRoles.test.mjs). The test can't see an ability that is checked
// anywhere else (a tag looked up in a screen, or only on the server): add
// those by hand, or Admins won't know they exist.
//
// Each entry:
//   key        how it is saved. Never change one that is editable.
//   group      which of PERMISSION_GROUPS it is shown under
//   name, desc for the team, not for programmers
//   positions  who has it unless an Admin changed it: a list of stored tags,
//              or EVERYONE (then `except` names those who don't)
//   editable   an Admin can change it. Only for an ability the server checks
//              with hasPermission: a box for one that only the screen checks
//              would look like a lock without being one.
//   fixed      will stay as it is; the rest may be unlocked in a later release
//   flags      the usePermissions flags it covers
//
// What Admins changed is in the team's document 'position_permissions'
// (positionPermissions.js), only the differences:
//   { <position>: { <key>: true or false } }

import { PICKER_ROLES } from '../data/orgRoles.js'
import { LEAD_TAGS } from './leadTags.js'
import { RECORDING_TAGS } from './attendanceRoles.js'
import { canProtect } from './orgChartRules.js'

export const EVERYONE = 'everyone'
const ADMIN = ['Co-Founder']
const WHOLE_TEAM_LEADS = ['Co-Founder', 'Team Lead', 'Project Manager', 'Mentor', 'Coach']
// Not used by any screen today, but the app has a flag for it.
const UNUSED = 'Not used by any screen at the moment.'

export const PERMISSION_GROUPS = [
  'Boards and tasks', 'Calendar', 'Attendance', 'Home page', 'Messages',
  'Requests and logs', 'Role pages', 'People and accounts', 'Settings', 'Suggestions',
]

export const PERMISSIONS = [
  // ---- Boards and tasks
  { key: 'viewBoards', group: 'Boards and tasks', name: 'See boards and tasks', desc: 'Open every board and read its tasks.',
    positions: EVERYONE, flags: ['canViewBoards'] },
  { key: 'moveOwnTasks', group: 'Boards and tasks', name: 'Move their own tasks', desc: 'Drag a task they are on to another column.',
    positions: EVERYONE, flags: ['canDragOwnTask'] },
  { key: 'moveAnyTask', group: 'Boards and tasks', name: "Move anyone's tasks", desc: 'Drag any task to another column.',
    positions: LEAD_TAGS, flags: ['canDragAnyTask'] },
  { key: 'editContent', group: 'Boards and tasks', name: 'Add and edit boards and tasks', desc: 'Add and change them without asking first. Also edit and delete calendar events.',
    positions: LEAD_TAGS, flags: ['canEditContent'] },
  { key: 'taskTrash', group: 'Boards and tasks', name: 'Delete tasks', desc: "Move tasks to the Trash, bring back anyone's, and delete them for good.",
    positions: LEAD_TAGS },
  { key: 'requestContent', group: 'Boards and tasks', name: 'Ask for boards and tasks', desc: 'Send a request that a lead approves or denies.',
    positions: EVERYONE, except: LEAD_TAGS, flags: ['canRequestContent'] },
  { key: 'importContent', group: 'Boards and tasks', name: 'Import', desc: UNUSED,
    positions: EVERYONE, flags: ['canImport'] },
  { key: 'taskSignoff', group: 'Boards and tasks', name: 'Sign off finished tasks', desc: "Each department's own leads sign for its tasks. Any lead signs for a task with no department.",
    positions: LEAD_TAGS, fixed: true },

  // ---- Calendar
  { key: 'calendarEvents', group: 'Calendar', name: 'Add calendar events', desc: 'Put events on the calendar without asking first. Approving an event request adds the event, so that needs this too.',
    positions: [...LEAD_TAGS, 'Outreach', 'Finance'], editable: true, flags: ['canAddEvents'] },

  // ---- Attendance
  { key: 'attendance', group: 'Attendance', name: 'Take and correct attendance', desc: "Start meetings, mark people, fix it later, and change or remove other people's absence notices. Giving out badges also needs a lead position.",
    positions: RECORDING_TAGS, editable: true, flags: ['canRecordAttendance', 'canOverrideAttendance'] },
  { key: 'viewAllAttendance', group: 'Attendance', name: "See the whole team's attendance sheet", desc: 'The sheet with everyone on it, not only their own row.',
    positions: LEAD_TAGS, flags: ['canViewAllAttendance'] },
  { key: 'viewOwnAttendance', group: 'Attendance', name: 'See their own attendance', desc: 'Their own meetings and percentage.',
    positions: EVERYONE, flags: ['canViewOwnAttendance'] },

  // ---- Home page
  { key: 'announcements', group: 'Home page', name: 'Manage announcements', desc: 'Post, edit and delete announcements on the home page.',
    positions: LEAD_TAGS, editable: true, flags: ['canManageAnnouncements'] },
  { key: 'polls', group: 'Home page', name: 'Manage polls', desc: "Add polls, and edit, close or delete anyone's. Whoever posted a poll can always change their own.",
    positions: LEAD_TAGS, editable: true, flags: ['canManagePolls'] },
  { key: 'pollVoters', group: 'Home page', name: 'See who voted on anonymous polls', desc: 'The poll tells voters who can look, so this stays the same.',
    positions: ['Co-Founder', 'Team Lead'], fixed: true, flags: ['canSeePollVoters'] },
  { key: 'approveQuotes', group: 'Home page', name: 'Approve quotes', desc: 'Decide which quotes people sent in are shown.',
    positions: LEAD_TAGS, flags: ['canApproveQuotes'] },
  { key: 'timelineNotes', group: 'Home page', name: 'Add timeline notes', desc: UNUSED,
    positions: LEAD_TAGS, flags: ['canAddTimelineNotes'] },
  { key: 'timelineComments', group: 'Home page', name: 'Comment on the timeline', desc: UNUSED,
    positions: EVERYONE, flags: ['canCommentTimeline'] },

  // ---- Messages
  { key: 'messageGroups', group: 'Messages', name: 'Edit message groups', desc: 'Rename, change, add and delete the groups people can pick for a new message.',
    positions: ADMIN, editable: true, flags: ['canEditMessageGroups'] },
  { key: 'useChat', group: 'Messages', name: 'Use Chat', desc: 'Open the team and alliance chat. Messages are for everyone and not part of this.',
    positions: ADMIN, flags: ['canUseChat'] },
  { key: 'deleteOwnMessages', group: 'Messages', name: 'Delete their own chat messages', desc: 'Only what they wrote themselves in Chat.',
    positions: EVERYONE, flags: ['canDeleteOwnMessages'] },
  { key: 'moderateChat', group: 'Messages', name: 'Look after Chat', desc: "Delete anyone's chat messages, and pause or mute Chat.",
    positions: LEAD_TAGS, flags: ['canDeleteAnyMessage', 'canPauseMuteChat'] },

  // ---- Requests and logs
  { key: 'reviewRequests', group: 'Requests and logs', name: 'Review requests', desc: 'Approve or deny requests for tasks, boards, events and positions.',
    positions: LEAD_TAGS, flags: ['canReviewRequests'] },
  { key: 'reviewExpenses', group: 'Requests and logs', name: 'Review expense requests', desc: 'Approve, deny or discuss what people ask to buy.',
    positions: [...LEAD_TAGS, 'Finance'], flags: ['canReviewExpenseRequests'] },
  { key: 'manageLogs', group: 'Requests and logs', name: "Manage everyone's logs", desc: "See and tidy everyone's outreach and expense logs.",
    positions: LEAD_TAGS, flags: ['canManageLogs'] },

  // ---- Role pages
  { key: 'specialControls', group: 'Role pages', name: 'Open Special Controls', desc: 'Someone who also holds a position without this only has it if they are a lead.',
    positions: EVERYONE, except: ['Outreach', 'Finance', 'Communications', 'CAD', 'Assembly/Building', 'Wiring', 'Pit Crew', 'Programming', 'Scouting'],
    flags: ['canViewSpecialControls'] },
  { key: 'outreachPages', group: 'Role pages', name: 'Outreach pages', desc: 'Open the pages for Outreach.',
    positions: [...WHOLE_TEAM_LEADS, 'Business Lead', 'Outreach'], flags: ['canViewOutreachTabs'] },
  { key: 'financePages', group: 'Role pages', name: 'Finance pages', desc: 'Open the pages for Finance.',
    positions: [...WHOLE_TEAM_LEADS, 'Business Lead', 'Finance'], flags: ['canViewFinanceTabs'] },
  { key: 'commsPages', group: 'Role pages', name: 'Communications pages', desc: 'Open the pages for Communications.',
    positions: [...WHOLE_TEAM_LEADS, 'Business Lead', 'Communications'], flags: ['canViewCommsTabs'] },
  { key: 'hardwarePages', group: 'Role pages', name: 'Technical pages', desc: 'Open the pages for the Technical department.',
    positions: [...WHOLE_TEAM_LEADS, 'Technical Lead', 'CAD', 'Assembly/Building', 'Wiring', 'Pit Crew'], flags: ['canViewHardwareTabs'] },
  { key: 'softwarePages', group: 'Role pages', name: 'Software pages', desc: 'Open the pages for the Software department.',
    positions: [...WHOLE_TEAM_LEADS, 'Programming Lead', 'Programming'], flags: ['canViewSoftwareTabs'] },
  { key: 'setBudget', group: 'Role pages', name: 'Set the season budget', desc: 'Enter the budget on the finance page.',
    positions: ['Co-Founder', 'Business Lead'], flags: ['canSetBudget'] },
  { key: 'runMeetings', group: 'Role pages', name: 'Record meetings', desc: UNUSED,
    positions: ['Co-Founder', 'Project Manager'], flags: ['canRunMeetings'] },
  { key: 'financeLedger', group: 'Role pages', name: 'Change the finance ledger', desc: 'Income, spending and the other numbers on the finance page.',
    positions: [...LEAD_TAGS, 'Finance'] },
  { key: 'commsBoard', group: 'Role pages', name: 'Change the communications board', desc: 'What is planned and drafted on the communications page.',
    positions: [...LEAD_TAGS, 'Communications'] },
  { key: 'robotStatus', group: 'Role pages', name: 'Change the robot status', desc: "How far along the robot's parts are.",
    positions: [...LEAD_TAGS, 'CAD', 'Manufacturing', 'Assembly/Building', 'Wiring'] },
  { key: 'softwareStatus', group: 'Role pages', name: 'Change the software status', desc: "How far along the robot's code is.",
    positions: [...LEAD_TAGS, 'Programming'] },
  { key: 'aiManual', group: 'Role pages', name: 'Open the AI manual', desc: 'Ask questions about the game manual.',
    positions: EVERYONE, flags: ['canViewAIManual'] },

  // ---- People and accounts
  { key: 'viewOrgChart', group: 'People and accounts', name: 'See the Org Chart', desc: 'Who does what on the team.',
    positions: EVERYONE, flags: ['canViewOrgChart'] },
  { key: 'requestRoles', group: 'People and accounts', name: 'Ask for a position', desc: 'Send a request that a lead approves or denies.',
    positions: EVERYONE, except: LEAD_TAGS, flags: ['canRequestRoles'] },
  { key: 'accounts', group: 'People and accounts', name: 'Manage accounts', desc: 'Add and remove people, and reset passwords.',
    positions: LEAD_TAGS, fixed: true, flags: ['canAdminAccounts'] },
  { key: 'givePositions', group: 'People and accounts', name: 'Give people positions', desc: 'Give and take away positions in User Management. Protected positions have their own limits.',
    positions: LEAD_TAGS, fixed: true, flags: ['canManageUsers', 'canChangeRoles'] },
  { key: 'giveSeniorPositions', group: 'People and accounts', name: 'Give senior positions', desc: 'Give and take away Admin, Mentor, Coach and Team Lead.',
    positions: ['Co-Founder', 'Mentor', 'Coach', 'Team Lead'], fixed: true },
  { key: 'manageVisitingTeam', group: 'People and accounts', name: "Manage a visiting team's people", desc: 'Only for the leads of a visiting team, and only their own team.',
    positions: [], fixed: true, flags: ['canManageOwnTeam'] },

  // ---- Settings
  { key: 'teamSettings', group: 'Settings', name: 'Change team settings', desc: 'Switch features on and off, and change the home screen and the menu order, for everyone.',
    positions: LEAD_TAGS, editable: true, flags: ['canEditTeamSettings'] },
  { key: 'roleDescriptions', group: 'Settings', name: 'Edit role descriptions', desc: "Change the team's own wording for each position.",
    positions: LEAD_TAGS, editable: true, flags: ['canEditRoleDescriptions'] },
  { key: 'positionPermissions', group: 'Settings', name: 'Edit these permissions', desc: 'Always Admins, so they can never lock themselves out.',
    positions: ADMIN, fixed: true, flags: ['canEditPermissions'] },
  { key: 'orgChart', group: 'Settings', name: 'Edit the Org Chart', desc: 'Add positions and groups, change the order and protect positions.',
    positions: ADMIN, fixed: true, flags: ['canEditOrgChart'] },
  { key: 'appVisits', group: 'Settings', name: 'See Analytics', desc: 'The Analytics page: how the team uses the app.',
    positions: ADMIN, fixed: true, flags: ['canViewAppVisits'] },

  // ---- Suggestions
  { key: 'submitSuggestions', group: 'Suggestions', name: 'Make suggestions', desc: 'Send in ideas for the app.',
    positions: EVERYONE, flags: ['canSubmitSuggestions'] },
  { key: 'reviewSuggestions', group: 'Suggestions', name: 'Review suggestions', desc: 'Approve, deny and answer them.',
    positions: ADMIN, fixed: true, flags: ['canReviewSuggestions'] },
]

const BY_KEY = new Map(PERMISSIONS.map((p) => [p.key, p]))
export const isEditablePermission = (key) => BY_KEY.get(key)?.editable === true

// Every built-in position that has permissions. Guest is an access level.
export const BUILT_IN_POSITIONS = PICKER_ROLES.filter((t) => t !== 'Guest')
// Tags that are a kind of account, not a position: never in EVERYONE.
const NOT_POSITIONS = new Set(['Guest', 'Team'])

// ---- the rule -----------------------------------------------------------------

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// Does this position have it when no Admin has changed anything?
export function isDefault(position, key) {
  const p = BY_KEY.get(key)
  if (!p) return false
  if (p.positions !== EVERYONE) return p.positions.includes(position)
  return !NOT_POSITIONS.has(position) && !(p.except || []).includes(position)
}

// Does it have it now? Whatever was saved, only true or false for a permission
// that can be changed counts; anything else is the default.
export function positionHas(position, key, saved) {
  if (isEditablePermission(key) && isPlain(saved) && Object.hasOwn(saved, position)) {
    const mine = saved[position]
    if (isPlain(mine) && Object.hasOwn(mine, key) && typeof mine[key] === 'boolean') return mine[key]
  }
  return isDefault(position, key)
}

// Can someone holding these positions (function_tags) do this? Yes if any one
// of them can. `saved` is the team's document, or nothing for the defaults:
// visiting teams, team logins and guests are always asked with nothing.
export const hasPermission = (tags, key, saved) => Array.isArray(tags) && tags.some((t) => positionHas(t, key, saved))

// Every position that has it now: the built-in ones in the pickers' order, then
// any the team added.
export function positionsWith(key, saved) {
  const added = isPlain(saved) ? Object.keys(saved).filter((t) => !BUILT_IN_POSITIONS.includes(t) && canProtect(t)) : []
  return [...BUILT_IN_POSITIONS, ...added].filter((t) => positionHas(t, key, saved))
}

// Has an Admin changed anything for this position?
export const isCustomized = (position, saved) =>
  PERMISSIONS.some((p) => p.editable && positionHas(position, p.key, saved) !== isDefault(position, p.key))

// ---- what is sent to save each change ------------------------------------------
// Only the change: mergePatch.js, where null removes.

// changes: { <key>: true or false }. One that is the same as the default is
// saved as null, so it follows the default if that ever changes.
export const permissionsPatch = (position, changes) => ({
  [position]: Object.fromEntries(Object.entries(changes).map(([key, on]) => [key, on === isDefault(position, key) ? null : on])),
})
export const resetPermissionsPatch = (position) => ({ [position]: null })
