import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react'
import { taskLabel, activeProjects, boardProjects, inProject } from './lib/taskProject'
import { completionFields, daysLate, latenessLabel, prettyDone } from './lib/taskDone'
import { signoffSummary } from './lib/taskSignoff'
import { onlyMyTeam, scopeQuery, stampStored, storedTeamScope, teamScope } from './lib/teamScope'
import { lazyHeadersWith, lazyRestHeaders, restHeaders, jsonHeaders } from './lib/restHeaders'
import { screenOf } from './lib/analyticsScreens'
import { deviceKind } from './lib/deviceKind'
import { isTeamAssignee, teamLabel, boardsForSides, boardForSide, sideKeyForBoard, assigneeLabel, SIDES, sidesForTags, EVERYONE, UP_FOR_GRABS } from './lib/taskTeams'
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd'
import { Plus, ChevronRight, CheckCircle, User, Calendar, Trash2, ArrowLeft, BookOpen } from 'lucide-react'
import { TEAM_TAB_IDS } from './data/teamTabs'
import { todayKey } from './lib/teamTime'
import { HOME_TEAM_NUMBER } from './data/team'
import TaskModal from './components/TaskModal'
import TaskCard from './components/TaskCard'
import TaskDetailModal from './components/TaskDetailModal'
import PersonTasksView from './components/PersonTasksView'
import Sidebar from './components/Sidebar'
import LoadingScreen from './components/LoadingScreen'
import ForcePasswordChange from './components/ForcePasswordChange'
import LoginScreen from './components/LoginScreen'
import LandingScreen from './components/LandingScreen'
import TeamInfoPage from './components/TeamInfoPage'
import TasksView from './components/TasksView'

import OrgChart from './components/OrgChart'
import SuggestionsView from './components/SuggestionsView'
import CalendarView from './components/CalendarView'
import UserManagement from './components/UserManagement'
import RequestsView from './components/RequestsView'
import RequestsBadge from './components/RequestsBadge'
import ProfileView from './components/ProfileView'
import RoleSpec from './components/RoleSpec'
import TeamHomeView from './components/TeamHomeView'
import HomeView from './components/HomeView'
import QuickChat from './components/QuickChat'
import AllianceHubs from './components/AllianceHubs'
import QuotesManager from './components/QuotesManager'
import AttendanceManager from './components/AttendanceManager'
import AttendanceView from './components/AttendanceView'
import InterestedTeams from './components/InterestedTeams'
import TeamSurveyResponses from './components/TeamSurveyResponses'
import DesignMatrix from './components/DesignMatrix'
import ChangelogPopup from './components/ChangelogPopup'
import MatrixRatingRequired from './components/MatrixRatingRequired'
import DailyPulsePopup from './components/DailyPulsePopup'
import TeamPulseDashboard from './components/TeamPulseDashboard'
import { useAppSettings } from './hooks/useAppSettings'
import SettingsView from './components/SettingsView'
import AnalyticsView from './components/AnalyticsView'
import TestingDashboard from './components/TestingDashboard'
import MeetingRecapPopup from './components/MeetingRecapPopup'
import { MeetingStatsView } from './components/MeetingRecorder'

import { useUser } from './contexts/UserContext'
import { usePermissions } from './hooks/usePermissions'
import { usePresenceContext } from './contexts/PresenceContext'
import { useBackButton } from './hooks/useBackButton'
import ScreenBoundary from './components/ScreenBoundary'
import NotificationNudge from './components/NotificationNudge'
import RestrictedAccess from './components/RestrictedAccess'
import WorkingOnIt from './components/WorkingOnIt'
import LogsView from './components/LogsView'
import AbsenceNotice from './components/AbsenceNotice'
import AIManual from './components/AIManual'
import { roleLabel } from './data/orgRoles'
import ScoutingTab from './components/ScoutingTab'
import MessagesView from './components/MessagesView'
import OfficeView from './components/OfficeView'
import { BoardGuides } from './components/Guides'
import ExpenseRequests from './components/ExpenseRequests'
import { useFeatures, getFeatures, tabToOpen } from './lib/features'
import { useBoardDrag } from './lib/boardDrag'
import { likeLiteral } from './lib/pgrstValue'
import NotificationBell from './components/NotificationBell'
import TaskTrash from './components/TaskTrash'
import TextChangeMode from './components/TextChangeMode'
import { useTextChangeMode, stopTextChanges } from './lib/textChanges'
import { useToast } from './components/ToastProvider'
import { useNativePush } from './hooks/useNativePush'
import { LEAD_TAGS } from './lib/leadTags'
import { supabase, authLinkError } from './supabase'
import { channelName } from './lib/realtimeChannel'

// REST API helpers (avoids Supabase JS client auth token issues)
const REST_URL = import.meta.env.VITE_SUPABASE_URL
const REST_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
const REST_HEADERS = lazyRestHeaders
const REST_JSON = lazyHeadersWith({ 'Content-Type': 'application/json', 'Prefer': 'return=minimal' })
async function restGet(table, query = '') {
  const res = await fetch(`${REST_URL}/rest/v1/${table}?${query}`, { headers: REST_HEADERS })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}
async function restInsert(table, data) {
  const res = await fetch(`${REST_URL}/rest/v1/${table}`, {
    method: 'POST', headers: REST_JSON, body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error(await res.text())
}
async function restUpdate(table, filter, data) {
  const res = await fetch(`${REST_URL}/rest/v1/${table}?${filter}`, {
    method: 'PATCH', headers: REST_JSON, body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error(await res.text())
}
// The same, but says how many rows it changed: an edit that matches nothing
// hit a task someone moved to the Trash meanwhile.
async function restUpdateCount(table, filter, data) {
  const res = await fetch(`${REST_URL}/rest/v1/${table}?${filter}&select=id`, {
    method: 'PATCH', headers: lazyHeadersWith({ 'Content-Type': 'application/json', 'Prefer': 'return=representation' }), body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error(await res.text())
  const rows = await res.json().catch(() => [])
  return Array.isArray(rows) ? rows.length : 0
}
// Postgres rejects the whole write when a column is missing, so a task saved
// with several people on it just silently reverts. Say which file to run
// instead of the generic failure — otherwise it looks like the feature is broken.
const MISSING_COLUMN = /(assignees|sides).*(column|schema cache)|column .*(assignees|sides)/i
const saveError = (err, fallback) =>
  MISSING_COLUMN.test(err?.message || '')
    ? 'Run supabase/tasks_sides.sql in Supabase first — the database is missing the columns for multiple people and sides.'
    : fallback

// Tab access requirements: which minimum tier is needed
const TAB_ACCESS = {
  // All tiers (including guest)
  'home': 'guest', 'boards': 'guest', 'tasks': 'guest', 'calendar': 'guest',
  'profile': 'guest', 'ai-manual': 'guest', 'suggestions': 'teammate',
  // Teammate+ (restricted from guests)
  'org-chart': 'teammate', 'frc-scouting': 'teammate', 'messages': 'teammate', 'office': 'teammate',
  'log-reach': 'teammate', 'portfolio': 'teammate',
  'budget-tracker': 'teammate', 'fundraising': 'teammate', 'financial-history': 'teammate', 'expense-requests': 'teammate',
  'comms-announcements': 'teammate', 'content-studio': 'teammate', 'website-manager': 'teammate', 'marketing': 'teammate',
  'hw-design': 'teammate', 'hw-fabrication': 'teammate', 'hw-assembly': 'teammate', 'hw-electrical': 'teammate', 'testing': 'teammate', 'design-matrix': 'teammate', 'unfinished-tabs': 'teammate',
  'sw-design': 'teammate', 'sw-programming': 'teammate', 'sw-io': 'teammate', 'bug-tracker': 'teammate',
  'special-controls': 'teammate',
  'attendance': 'teammate', 'user-management': 'teammate', 'requests': 'teammate',
  'logs-outreach': 'teammate', 'logs-expenses': 'teammate',
}

const TIER_RANK = { guest: 0, teammate: 1, top: 2 }

// Everything a visiting team can reach. They are guests in our app, not
// members of our team, so this is a list of what is open rather than a list of
// what is shut — a page added later is closed to them until someone decides
// otherwise, which is the safe direction for that mistake to go.
//
// Their own boards are allowed too: those carry owner_team and are already
// filtered to theirs. Board ids are made at runtime, so they are recognised by
// not being one of ours rather than by being on a list.
// What a visiting team can reach. The list lives in data/teamTabs.js, shared
// with the welcome screen that explains it — they were written out separately
// once and drifted, leaving teams being told about tabs they did not have.
const TEAM_ALLOWED_TABS = TEAM_TAB_IDS


// fullAccess is a sister team: a second team running the whole app, with its
// own copy of every feature and its own rows behind each one. It is granted
// per team in the database, so an ordinary visiting team is unaffected.
function hasAccess(tab, tier, isTeam, blockedTabs, fullAccess = false) {
  // Checked before the team-account rule, which would otherwise let a blocked
  // tab through.
  if (blockedTabs && blockedTabs.includes(tab)) return false
  if (isTeam && fullAccess) {
    // A sister team is treated as a member team for access. What keeps them
    // apart is the scope on every query behind these tabs, not a shorter menu
    // — a shorter menu was right for a guest, and is wrong for a team running
    // the same season we are.
    const required = TAB_ACCESS[tab]
    if (!required) return true
    return (TIER_RANK[tier] || 0) >= (TIER_RANK[required] || 0)
  }
  if (isTeam) {
    // One of ours, and not on their list — closed.
    if (TAB_ACCESS[tab] && !TEAM_ALLOWED_TABS.includes(tab)) return false
    if (TEAM_ALLOWED_TABS.includes(tab)) return true
    // No TAB_ACCESS entry means a board, and their boards are already filtered
    // to their own by owner_team.
    return !TAB_ACCESS[tab]
  }
  const required = TAB_ACCESS[tab]
  if (!required) return true // board tabs (dynamic) — accessible to all
  return (TIER_RANK[tier] || 0) >= (TIER_RANK[required] || 0)
}

const COLUMNS = [
  { id: 'todo', title: 'To Do', color: 'bg-brand-blue' },
  { id: '25', title: '25%', color: 'bg-brand-yellow' },
  { id: '50', title: '50%', color: 'bg-brand-silver' },
  { id: '75', title: '75%', color: 'bg-brand-yellow' },
  { id: 'done', title: 'Done', color: 'bg-brand-blue' },
]

const HOME_TAB = { id: 'home', name: 'Home', type: 'home' }
const BOARDS_TAB = { id: 'boards', name: 'Boards', type: 'boards' }
const AI_TAB = { id: 'ai-manual', name: 'AI Manual', type: 'ai-manual' }
// Not 'scouting': that was the old scouting, removed in 1.3.0.
const SCOUTING_TAB = { id: 'frc-scouting', name: 'Scouting', type: 'frc-scouting' }
const MESSAGES_TAB = { id: 'messages', name: 'Messages', type: 'messages' }
const OFFICE_TAB = { id: 'office', name: 'Office', type: 'office' }
const TASKS_TAB = { id: 'tasks', name: 'Tasks', type: 'tasks' }
const ORG_TAB = { id: 'org-chart', name: 'Org Chart', type: 'org-chart' }
const SUGGESTIONS_TAB = { id: 'suggestions', name: 'Suggestions', type: 'suggestions' }
const CALENDAR_TAB = { id: 'calendar', name: 'Calendar', type: 'calendar' }
const ATTENDANCE_TAB = { id: 'attendance', name: 'Attendance', type: 'attendance' }
const LOG_TABS = [
  { id: 'logs-outreach', name: 'Outreach', type: 'logs' },
  { id: 'logs-expenses', name: 'Expenses', type: 'logs' },
]
const USER_MGMT_TAB = { id: 'user-management', name: 'User Management', type: 'user-management' }
const SPECIAL_TAB = { id: 'special-controls', name: 'Special Controls', type: 'special-controls' }

// Main is every board's tasks at once, so nobody has to go round three boards
// to see what's outstanding. It's a view rather than a real board — nothing is
// ever filed on it, so it has no row in `boards` and can't be removed.
const MAIN_BOARD = { id: 'main', name: 'Main', permanent: true, readOnly: true }

const DEFAULT_BOARDS = [
  MAIN_BOARD,
  { id: 'business', name: 'Business', permanent: true },
  { id: 'technical', name: 'Technical', permanent: true },
  { id: 'programming', name: 'Programming', permanent: true },
]

// Special Controls is a lead page, but a few things reached through it are for
// everybody. canViewSpecialControls is false for anyone holding a role — CAD,
// Programming, Outreach — so routing these through the tab locked them out of
// their own features. The tab check is skipped when one of these is open.
const OPEN_SPECIAL_VIEWS = ['quotes', 'absence']

const SYSTEM_TABS = [HOME_TAB, BOARDS_TAB, AI_TAB, SCOUTING_TAB, MESSAGES_TAB, OFFICE_TAB, TASKS_TAB, ORG_TAB, SUGGESTIONS_TAB, CALENDAR_TAB, ATTENDANCE_TAB, ...LOG_TABS, USER_MGMT_TAB, SPECIAL_TAB]

// Screens with no tab of their own, by the name people know them by, and the
// screens whose words are private (TextChangeMode.jsx).
const SCREEN_NAMES = { profile: 'Profile', settings: 'Settings', requests: 'Requests' }
const PRIVATE_SCREENS = ['messages', 'office']

const mapTask = (t) => ({
  id: t.id,
  // The board it was made on, the sides it was given to, and the boards those
  // work out of. No sides (including every row written before the column
  // existed) means one board, and the task behaves exactly as it used to.
  boardId: t.board_id,
  sides: t.sides || [],
  boardIds: (t.sides?.length ? boardsForSides(t.sides) : [t.board_id]).filter(Boolean),
  title: t.title,
  // Optional; shown as "[Project] Title" (lib/taskProject.js).
  project: t.project || '',
  description: t.description,
  assignee: t.assignee,
  // Everyone on the task. Rows written before the column existed (and rows
  // given to Everyone / Up for Grabs) just have the one value.
  assignees: t.assignees?.length ? t.assignees : [t.assignee].filter(Boolean),
  dueDate: t.due_date,
  mentor: t.mentor || '',
  // Optional: the one person responsible, by name. Older tasks have none.
  lead: t.lead || '',
  assignedBy: t.assigned_by || '',
  status: t.status,
  skills: t.skills || [],
  // Office documents that explain it, by id (lib/guides.js).
  guides: t.guides || [],
  // Smaller steps inside the task: [{ id, name, description, done }]. Older
  // rows have none.
  subtasks: t.subtasks || [],
  priority: t.priority || 'medium',
  createdAt: t.created_at,
  completedAt: t.completed_at,
  // { business: { by, by_id, at, as? }, ... }: who has signed it off at 100% (lib/taskSignoff.js).
  doneSignoffs: t.done_signoffs || {},
})

// A task can sit on several boards at once, so a local change has to reach
// every copy of it — otherwise the board you are not looking at stays stale
// until the next reload. The row is shared, so the REST write is still one call.
const patchEveryBoard = (byTab, taskId, patch) => {
  const updated = {}
  for (const boardId in byTab) {
    updated[boardId] = byTab[boardId].map(t => t.id === taskId ? { ...t, ...patch } : t)
  }
  return updated
}

// Put a task on exactly the boards it names and take it off the rest, which is
// what an edit that adds or drops a side has to do.
const placeTask = (byTab, task) => {
  const boards = task.boardIds?.length ? task.boardIds : [task.boardId]
  const updated = {}
  for (const boardId in byTab) {
    const list = byTab[boardId]
    if (boards.includes(boardId)) {
      updated[boardId] = list.some(t => t.id === task.id)
        ? list.map(t => t.id === task.id ? task : t)
        : [...list, task]
    } else {
      updated[boardId] = list.filter(t => t.id !== task.id)
    }
  }
  return updated
}

// Restore cached data from localStorage for instant load (only for Radical members)
function getCachedData() {
  try {
    // Team accounts should not use Radical's cached boards/tasks
    if (localStorage.getItem('scrum-is-team') === 'true') return null
    const cached = localStorage.getItem('scrum-cache')
    if (cached) {
      const { tabs: cachedTabs, tasksByTab: cachedTasks } = JSON.parse(cached)
      if (cachedTabs && cachedTasks) {
        return { tabs: [...SYSTEM_TABS, ...cachedTabs], tasksByTab: cachedTasks }
      }
    }
  } catch (e) { /* ignore corrupt cache */ }
  return null
}

// The role-change popup: an emoji for each role. Its words are the role's
// label (data/orgRoles.js), so 'Wiring' announces itself as Electrical.
const ROLE_EMOJI = {
  'Communications': '📣', 'Finance': '💰', 'Outreach': '🌍', 'Media': '📸',
  'CAD': '📐', 'Assembly/Building': '🔧', 'Wiring': '🔌', 'Manufacturing': '🏭', 'Pit Crew': '🧰',
  'Programming': '⌨️', 'Scouting': '🔍',
  'Driver': '🎮', 'Operator': '🕹️', 'Drive Coach': '📋', 'Human Player': '🙌', 'Technician': '🛠️',
  'Safety Captain': '🦺',
  'Co-Founder': '👑', 'Mentor': '🎓', 'Coach': '🏆', 'Team Lead': '🧭', 'Project Manager': '🚀',
  'Business Lead': '💼', 'Technical Lead': '⚙️', 'Programming Lead': '💻',
  'Co-Project Manager': '🚀', 'Co-Business Lead': '💼', 'Co-Technical Lead': '⚙️', 'Co-Programming Lead': '💻',
  'Presentation Lead': '🎤', 'Co-Presentation Lead': '🎤', 'Presentation Member': '🎙️',
}
const ROLE_EMOJIS = Object.fromEntries(Object.entries(ROLE_EMOJI).map(([tag, emoji]) => [tag, { emoji, label: roleLabel(tag) }]))

function RoleChangeModal({ alert, onDismiss }) {
  if (!alert) return null

  let emoji = '🎉'
  let title = ''
  let subtitle = ''

  if (alert.type === 'added') {
    const role = alert.roles[0]
    const info = ROLE_EMOJIS[role] || { emoji: '🎉', label: roleLabel(role) }
    emoji = info.emoji
    title = `You're now: ${role}!`
    subtitle = alert.roles.length > 1
      ? `Also added: ${alert.roles.slice(1).map(roleLabel).join(', ')}`
      : 'Your permissions have been updated.'
  } else if (alert.type === 'removed') {
    emoji = '📋'
    title = `Role removed: ${alert.roles.map(roleLabel).join(', ')}`
    subtitle = 'Your permissions have been updated.'
  } else if (alert.type === 'tier') {
    const tierLabels = { top: 'Admin', teammate: 'Teammate', guest: 'Guest' }
    emoji = alert.tier === 'guest' ? '👁️' : alert.tier === 'top' ? '⭐' : '🤝'
    title = `Access level: ${tierLabels[alert.tier] || alert.tier}`
    subtitle = 'Your permissions have been updated.'
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/50 z-[100]" onClick={onDismiss} />
      <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none">
        <div className="bg-white rounded-2xl shadow-2xl p-8 w-80 pointer-events-auto text-center animate-bounce-in">
          <div className="text-7xl mb-4">{emoji}</div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">{title}</h2>
          <p className="text-sm text-gray-500 mb-6">{subtitle}</p>
          <button
            onClick={onDismiss}
            className="px-6 py-2.5 bg-brand-yellow hover:bg-brand-yellow-dark rounded-xl font-semibold text-gray-700 transition-colors"
          >
            Got it!
          </button>
        </div>
      </div>
    </>
  )
}

function App() {
  const { username, isLead, user, loading, passwordRecovery, mustChangePassword, updatePassword, sessionExpired, sessionLost, logout, roleChangeAlert, dismissRoleChangeAlert, isTeam, teamNumber, teamFullAccess, reportTeamFullAccess, functionTags } = useUser()
  // The team this session works in when it isn't Radical: a team login, or a
  // member of another team. Boards and tasks are read by it, so they must be
  // stamped with it too; stamping only team logins filed every other member's
  // boards and tasks under Radical. Null means Radical (owner_team NULL).
  const sessionTeam = teamNumber && String(teamNumber) !== HOME_TEAM_NUMBER ? String(teamNumber) : null
  // Derive team status directly from user email OR function_tags — never depends on async context timing
  const effectiveIsTeam = isTeam || !!(user?.email && /^team\d+@teams\.radical$/.test(user.email.toLowerCase())) || (functionTags && functionTags.includes('Team'))
  const { canEditContent, canRequestContent, canReviewRequests, canDragAnyTask, canDragOwnTask, canManageUsers, tier, isGuest, hasLeadTag, isCofounder, canViewSpecialControls, canViewOutreachTabs, canViewFinanceTabs, canViewCommsTabs, canViewHardwareTabs, canViewSoftwareTabs, canReviewSuggestions, canViewAppVisits, myTeamNumber} = usePermissions()
  // Dragging cards is off unless switched on in Settings (lib/boardDrag.js);
  // "Move to" in the task window works either way.
  const dragOn = useBoardDrag()

  const SCOPE = teamScope(myTeamNumber)
  // Optional features, switched on and off in Settings. Only the Scrum boards
  // are always there.
  const features = useFeatures()
  // Guides are Office documents: hidden with Office off, and from those Office isn't for.
  const guidesOn = features.office && !isGuest && !effectiveIsTeam
  // So is a task's work document, which the server also keeps from anyone with the Guest role.
  const workDocsOn = guidesOn && !(functionTags || []).includes('Guest')
  // Admins pointing at text to suggest new wording, started on the Suggestions
  // page. Switched off, not just hidden, once it isn't theirs to use: otherwise
  // it would come back for whoever signs in next.
  const textMode = useTextChangeMode()
  const textModeAllowed = !!user && canReviewSuggestions && features.suggestions
  useEffect(() => {
    if (textMode.on && !textModeAllowed) stopTextChanges()
  }, [textMode.on, textModeAllowed])
  // The task-load popup renders in several places, so it asks for navigation
  // by event instead of a threaded callback.
  useEffect(() => {
    const go = (e) => { if (e.detail) { setCameFromPerson(''); setViewPersonTasks(e.detail) } }
    const assign = (e) => {
      if (!e.detail) return
      setPrefillAssignee(e.detail)
      setCameFromPerson('')
      setIsModalOpen(true)
    }
    window.addEventListener('view-person-tasks', go)
    window.addEventListener('assign-task-to', assign)
    return () => {
      window.removeEventListener('view-person-tasks', go)
      window.removeEventListener('assign-task-to', assign)
    }
  }, [])

  // Tabs this user can't reach, whatever their tier.
  // What the load actually found out about this team.
  //
  // teamFullAccess comes from a lookup in UserContext that this component does
  // not wait for, so it can still be false while the load already knows
  // better. The tabs were fixed by asking during the load; the dashboard was
  // not, and went on choosing the cut-down TeamHomeView from the stale value —
  // which is the "version without many features" that kept coming back.
  //
  // Everything in App now reads the same answer: whichever of the two is true.
  const [loadedFullAccess, setLoadedFullAccess] = useState(false)
  const effectiveFullAccess = teamFullAccess || loadedFullAccess

  const blockedTabs = []
  if (!isCofounder) blockedTabs.push('chat-all', 'chat-alliances')
  if (!canViewSpecialControls) blockedTabs.push('special-controls')
  // Unfinished role pages are lead-only while they're parked in Special
  // Controls — role holders shouldn't stumble into half-built screens.
  if (!isCofounder) {
    blockedTabs.push(
      'unfinished-tabs',
      'log-reach', 'portfolio',
      'budget-tracker', 'fundraising', 'financial-history',
      'comms-announcements', 'content-studio', 'website-manager', 'marketing',
      'hw-design', 'hw-fabrication', 'hw-assembly', 'hw-electrical',
      'sw-design', 'sw-programming', 'sw-io', 'bug-tracker',
      'testing', 'design-matrix', 'expense-requests',
    )
  }
  const { addToast } = useToast()
  useNativePush() // iOS Capacitor only — registers for APNs and saves token
  const { onlineUsers, presenceState } = usePresenceContext()
  useBackButton()
  const [isLoading, setIsLoading] = useState(() => !effectiveIsTeam && getFeatures().intro)
  const [radicalMsg] = useState(() => {
    const msgs = ['Going limitless...', 'Revving the robots...', 'Charging up the SCRUM...', 'Limitless Scrum incoming...', 'Deploying limitless vibes...', 'Scrumming it up...', 'Activating turbo mode...', 'Warming up the gears...']
    return msgs[Math.floor(Math.random() * msgs.length)]
  })
  const cachedData = useRef(getCachedData())
  const [tabs, setTabs] = useState(() => {
    if (cachedData.current?.tabs) return cachedData.current.tabs
    // Team accounts get only the system tabs open to them, and no default
    // boards — theirs load from the database by owner_team. Offering a tab
    // hasAccess will refuse is a door that doesn't open.
    if (effectiveIsTeam) return effectiveFullAccess
      ? [...SYSTEM_TABS]
      : SYSTEM_TABS.filter(t => TEAM_ALLOWED_TABS.includes(t.id))
    return [...SYSTEM_TABS, ...DEFAULT_BOARDS]
  })
  // This team's boards, by their current names: the sides a task can be given (taskTeams.js).
  const teamBoards = useMemo(() => tabs.filter(t => !t.type && !t.readOnly && t.id !== MAIN_BOARD.id).map(t => ({ id: t.id, name: t.name })), [tabs])
  const [activeTab, setActiveTab] = useState(() => {
    // Opening the app lands on Home. The tab is remembered only for this
    // browser tab (sessionStorage), so a refresh stays where you were but a
    // fresh open does not reopen last week's page. Without the Home feature
    // the effect below sends 'home' on to the Main board.
    localStorage.removeItem('scrum-active-tab')
    const saved = sessionStorage.getItem('scrum-active-tab')
    // Clear removed tabs so users don't land on a dead page
    const removed = ['announcements', 'quick-chat',
      // Removed in 1.3.0 and 1.3.2; unknown tabs would otherwise open as an empty board.
      'notebook', 'scouting', 'pit-scouting', 'team-scouting-data', 'schedule', 'comp-day',
      'data', 'team-growth', 'workshops', 'logs-mentor',
      // FRC has no leagues: the Leagues chat went with them. Its messages stay stored.
      'chat-leagues']
    if (saved && removed.includes(saved)) {
      sessionStorage.removeItem('scrum-active-tab')
      return 'home'
    }
    return saved || 'home'
  })

  // A page whose feature is switched off can't be opened: a saved tab, a
  // notification or a link to it lands on Home, or the Main board without Home.
  // Not before the team's switches have arrived: on a fresh browser every
  // switch reads as its default until then, Home included, and the first
  // sign-in would land on the Main board.
  // tabToOpen reads the switches as they are now (features.js); `features`
  // here only makes this run again when they change.
  useEffect(() => {
    const go = tabToOpen(activeTab)
    if (go) setActiveTab(go)
  }, [activeTab, features]) // eslint-disable-line react-hooks/exhaustive-deps

  // A visiting team opens on their own dashboard, not on a board. Anything
  // they can no longer reach sends them there too, which covers a tab saved
  // from before their access changed.
  useEffect(() => {
    if (!effectiveIsTeam) return
    if (!hasAccess(activeTab, tier, true, blockedTabs, effectiveFullAccess)) setActiveTab('home')
  }, [effectiveIsTeam, activeTab]) // eslint-disable-line

  // When a team logs in, skip the loading screen — they land on their boards.
  useEffect(() => {
    if (effectiveIsTeam) {
      setIsLoading(false)
    }
  }, [effectiveIsTeam])
  const [tasksByTab, setTasksByTab] = useState(() => cachedData.current?.tasksByTab || {})
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const [guidesOpen, setGuidesOpen] = useState(false)
  const [showCompleted, setShowCompleted] = useState(false)
  // The project a board is filtered to; '' is all of them. Never saved, so
  // nobody comes back later and thinks tasks are missing.
  const [projectFilter, setProjectFilter] = useState('')
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false)
  const [editingTask, setEditingTask] = useState(null)


  const [specialView, setSpecialView] = useState(null)
  // Where the current special view was opened from. Home's shortcut buttons set
  // this to 'home' so Back returns to Home instead of dropping you in the
  // Special Controls menu you never went through.
  const [specialFrom, setSpecialFrom] = useState(null)
  // The session screen renders inside the Attendance tab rather than through
  // Special Controls — that tab is blocked for most people, so routing members
  // through it would just bounce them off the access check.
  const [showSessions, setShowSessions] = useState(false)
  const [viewTask, setViewTask] = useState(null)
  // The document Office should open at: a task's work document, until Office has it.
  const [officeDocId, setOfficeDocId] = useState(null)
  const [viewPersonTasks, setViewPersonTasks] = useState(null) // display_name
  const [prefillAssignee, setPrefillAssignee] = useState('')
  // Set when a board was opened from someone's task page, so we can offer
  // "Back to <name>'s tasks" instead of stranding the lead on the board.
  const [cameFromPerson, setCameFromPerson] = useState('')
  const { settings: appSettings, updateSettings: updateAppSettings } = useAppSettings()
  const [loadError, setLoadError] = useState(null)
  // A rejected email link goes straight to Sign In, where the reason is shown.
  const [landingChoice, setLandingChoice] = useState(authLinkError ? 'login' : null)
  const [viewingProfileId, setViewingProfileId] = useState(null)
  const [profileReturnTab, setProfileReturnTab] = useState(null)
  const [showPulse, setShowPulse] = useState(false)

  // Default sounds off for team accounts on first login
  useEffect(() => {
    if (effectiveIsTeam && !localStorage.getItem('scrum-team-defaults-set')) {
      localStorage.setItem('scrum-team-defaults-set', 'true')
    }
  }, [effectiveIsTeam])

  // Daily Pulse trigger — once per day per user, skippable, disable-able in settings.
  // Local-only for now: import.meta.env.DEV is false in a production build, so
  // nobody on the deployed site gets the popup and it never queries for one.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    if (!user?.id || effectiveIsTeam || isLoading) return
    if (appSettings.teamPulseEnabled === false) return // team-wide off switch (Special Controls)
    const d = new Date()
    const todayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (localStorage.getItem(`pulse_skipped_${todayKey}`)) return
    const url = import.meta.env.VITE_SUPABASE_URL
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY
    const headers = restHeaders()
    let cancelled = false
    ;(async () => {
      try {
        const [prefRes, pulseRes] = await Promise.all([
          fetch(`${url}/rest/v1/profiles?id=eq.${user.id}&select=notification_prefs`, { headers }),
          fetch(`${url}/rest/v1/daily_pulse?${SCOPE}&user_id=eq.${user.id}&pulse_date=eq.${todayKey}&select=id&limit=1`, { headers }),
        ])
        if (cancelled) return
        const prefs = (await prefRes.json())[0]?.notification_prefs || {}
        if (prefs.pulse === false) return
        const existing = await pulseRes.json()
        if (Array.isArray(existing) && existing.length > 0) return
        setTimeout(() => { if (!cancelled) setShowPulse(true) }, 1500)
      } catch {}
    })()
    return () => { cancelled = true }
  }, [user?.id, effectiveIsTeam, isLoading, appSettings.teamPulseEnabled])

  // Heartbeat: update last_seen_at every 30s while the app is on screen, so
  // presence dots and attendance know who's online (both allow a few missed
  // beats). Every write also fans out over realtime to everyone listening on
  // profiles, so it stays slow and stops while the tab is hidden; coming back
  // pings straight away.
  // By account id, not name: two people can share a display name.
  //
  // Each beat also tells the server which screen is open and what kind of
  // device this is, for Admins' Analytics (server/appSessions.js), while the
  // App check counts switch is on. Not on the profile, which everyone receives.
  // The tab and the switch are read at each beat, so changing either doesn't
  // restart the beats. When the app is hidden, one last beat (leaving) stops
  // the clock there. It leaves last_seen_at alone, so presence is unaffected.
  const activeTabRef = useRef(activeTab)
  useEffect(() => { activeTabRef.current = activeTab }, [activeTab])
  useEffect(() => {
    if (!username || !user?.id) return
    const filter = `id=eq.${encodeURIComponent(user.id)}`
    const ping = () => {
      if (document.visibilityState !== 'visible') return
      restUpdate('profiles', filter, { last_seen_at: new Date().toISOString() }).catch(() => {})
      if (getFeatures().appVisits) {
        fetch(`${REST_URL}/functions/v1/app-activity`, {
          method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ screen: screenOf(activeTabRef.current), device: deviceKind() }),
        }).catch(() => {})
      }
    }
    const leave = () => {
      if (document.visibilityState !== 'hidden' || !getFeatures().appVisits) return
      // keepalive: it still goes out when the tab is being closed.
      fetch(`${REST_URL}/functions/v1/app-activity`, {
        method: 'POST', keepalive: true, headers: jsonHeaders(),
        body: JSON.stringify({ screen: screenOf(activeTabRef.current), device: deviceKind(), leaving: true }),
      }).catch(() => {})
    }
    ping() // immediate on login
    const interval = setInterval(ping, 30000)
    document.addEventListener('visibilitychange', ping)
    document.addEventListener('visibilitychange', leave)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', ping)
      document.removeEventListener('visibilitychange', leave)
    }
  }, [username, user?.id])

  // Calendar reminders are fired by the server every minute (server/scheduled.js).

  // Keep localStorage cache in sync so refresh always has latest data
  const syncCache = useCallback((updatedTasks) => {
    try {
      const boardTabs = tabs.filter(t => !t.type)
      if (boardTabs.length > 0) {
        localStorage.setItem('scrum-cache', JSON.stringify({ tabs: boardTabs, tasksByTab: updatedTasks }))
      }
    } catch (e) { /* ignore quota errors */ }
  }, [tabs])

  // Load boards and tasks from Supabase once user is authenticated
  const loadData = useCallback(async () => {
    if (!user) return
    setLoadError(null)

    try {
      // Boards first, because which boards you can see decides which tasks
      // you are allowed to be sent.
      //
      // A team account with no number loads nothing. That used to be
      // impossible to reach; now that the fallback no longer hands them ours,
      // it is, and loading nothing is the right answer — better a team sees an
      // empty app than somebody else's.
      if (isTeam && !teamNumber) {
        console.warn('Team account with no team number — loading nothing.')
        setTabs(fullAccessNow ? [...SYSTEM_TABS] : SYSTEM_TABS.filter(t => TEAM_ALLOWED_TABS.includes(t.id)))
        setTasksByTab({})
        setIsLoading(false)
        return
      }

      // Which team's data to load is a question about the TEAM, not about the
      // kind of login. isTeam only means "a shared team account" — so a
      // student whose profile sits on 38350 fell down the Radical branch and
      // was served Radical's boards and tasks. That is both a leak and why
      // their own team looked like it had nothing in it.
      const scopedToTeam = !!(teamNumber && String(teamNumber) !== HOME_TEAM_NUMBER)

      // Whether this team runs the whole app, asked here rather than trusted
      // from state.
      //
      // teamFullAccess resolves from its own lookup, and this load does not
      // wait for it. Whichever finished first decided which tabs got built,
      // so Prime Suspects kept coming up with the cut-down screen — and no
      // amount of adding dependencies fixed it reliably, because the race was
      // the design. Asking for the answer in the same breath as the boards
      // removes the race instead of narrowing it.
      //
      // Falls back to the state value, so a failed lookup is no worse than
      // before rather than a downgrade.
      let fullAccessNow = teamFullAccess
      if (scopedToTeam) {
        try {
          const rows = await restGet('team_accounts',
            `select=full_access&team_number=eq.${encodeURIComponent(teamNumber)}`)
          if (Array.isArray(rows) && rows.length) {
            fullAccessNow = !!rows[0].full_access
            setLoadedFullAccess(fullAccessNow)
            // Tell the context too. The Sidebar renders the whole feature
            // menu and reads teamFullAccess through usePermissions — eleven
            // gates on it — so fixing only App's own copy left the menu
            // hidden. One answer, shared, rather than a fix per component.
            reportTeamFullAccess?.(fullAccessNow)
          }
        } catch { /* keep whatever state had */ }
      }
      const boardQuery = scopedToTeam
        ? `select=*&order=created_at&owner_team=eq.${encodeURIComponent(teamNumber)}`
        : 'select=*&order=created_at&owner_team=is.null'

      const boards = await restGet('boards', boardQuery)

      // Tasks were fetched as select=* — EVERY task of EVERY team, pulled into
      // the browser. The screen only drew the ones whose board was on screen,
      // so it looked contained, but the rest were sitting in memory for anyone
      // who opened the network tab. Ask only for the boards we can see.
      //
      // Radical also owns every task written before boards had an owner, which
      // is why the default side keeps board_id is.null in scope.
      // Owner, not board list: it is the same rule boards use, and unlike a
      // board list the server can apply it to the live subscription as well.
      // Falls back to the board list if the column is not there yet, so this
      // keeps working either way.
      let tasks = []
      try {
        tasks = await restGet('tasks', scopedToTeam
          ? `select=*&owner_team=eq.${encodeURIComponent(teamNumber)}`
          : 'select=*&owner_team=is.null')
      } catch (err) {
        console.warn('tasks.owner_team not present yet — scoping by board instead.')
        const ids = boards.map(b => `"${String(b.id).replace(/"/g, '')}"`).join(',')
        tasks = scopedToTeam
          ? (boards.length ? await restGet('tasks', `select=*&board_id=in.(${ids})`) : [])
          : await restGet('tasks', 'select=*')
      }

      if (!scopedToTeam) {
        // Seed default boards if missing (only for Radical members). Only
        // someone who may create boards (a lead or a team login; the database
        // refuses anyone else) tries: before a sister team's profile has
        // loaded, their session looks like Radical's for a moment.
        const existingIds = boards.map(b => b.id)
        // Main is a view over the others, so it never gets a row of its own.
        const missing = DEFAULT_BOARDS.filter(b => !b.readOnly && !existingIds.includes(b.id))
        if (missing.length > 0 && canEditContent) {
          try {
            for (const b of missing) {
              await restInsert('boards', { id: b.id, name: b.name, permanent: true })
            }
          } catch (e) {
            console.error('Failed to seed default boards:', e.message)
          }
        }

        const allBoards = missing.length > 0
          ? [...boards, ...missing.map(b => ({ id: b.id, name: b.name, permanent: true }))]
          : boards

        const defaultIds = DEFAULT_BOARDS.map(b => b.id)
        const extra = allBoards
          .filter(b => !defaultIds.includes(b.id))
          .map(b => ({ id: b.id, name: b.name, permanent: b.permanent }))
        const boardTabs = [...DEFAULT_BOARDS, ...extra]
        setTabs([...SYSTEM_TABS, ...boardTabs])

        const grouped = {}
        allBoards.forEach(b => { grouped[b.id] = [] })
        tasks.forEach(t => {
          const mapped = mapTask(t)
          // One row, filed under each of its boards — so the same task object
          // shows on every side it was given to.
          let placed = false
          mapped.boardIds.forEach(b => {
            if (grouped[b] !== undefined) { grouped[b].push(mapped); placed = true }
          })
          // A task whose board no longer exists used to be dropped here, and
          // then showed nowhere: not on any board, but still on the dashboard,
          // which asks by assignee and does not care about boards. Decide
          // Awards sat on a deleted board for weeks exactly like that.
          //
          // Keep it instead, under its own missing board id. No tab renders
          // that id, but Main gathers every bucket, so the task surfaces there
          // where somebody can see it and move it.
          if (!placed) {
            const key = mapped.boardIds[0] || mapped.boardId || 'unfiled'
            if (!grouped[key]) grouped[key] = []
            grouped[key].push(mapped)
          }
        })
        setTasksByTab(grouped)

        try {
          localStorage.setItem('scrum-cache', JSON.stringify({ tabs: boardTabs, tasksByTab: grouped }))
        } catch (e) { /* ignore quota errors */ }
      } else {
        // Team view: their boards, and only the system tabs open to them.
        // This put every system tab back, quietly undoing the filter the
        // initial list applies.
        // Main, then their own boards. Every team gets Main: it is the one
        // place that shows everything outstanding at once, and a team with
        // three boards needs that as much as we do. It is a view, not a board
        // — no row in `boards`, nothing filed on it, cannot be removed — so
        // the tasks come from the other tabs further down rather than from a
        // query of its own.
        const boardTabs = [MAIN_BOARD, ...boards.map(b => ({ id: b.id, name: b.name, permanent: false }))]
        // The cut-down tab list is for a visiting team's shared login. A
        // person on another team is still a person, and a sister team's
        // account runs the whole app, so both get everything.
        const systemTabs = (!isTeam || fullAccessNow)
          ? SYSTEM_TABS
          : SYSTEM_TABS.filter(t => TEAM_ALLOWED_TABS.includes(t.id))
        setTabs([...systemTabs, ...boardTabs])

        const grouped = {}
        boards.forEach(b => { grouped[b.id] = [] })
        tasks.forEach(t => {
          const mapped = mapTask(t)
          // One row, filed under each of its boards — so the same task object
          // shows on every side it was given to.
          mapped.boardIds.forEach(b => {
            if (grouped[b] !== undefined) grouped[b].push(mapped)
          })
        })
        setTasksByTab(grouped)
      }
    } catch (err) {
      console.error('Unexpected error loading data:', err)
      setLoadError('Failed to load data. Please try again.')
    }
    // teamFullAccess decides which tabs a sister team gets, and it resolves
    // from a lookup that can land after this has already run. Without it in
    // here, whichever finished first decided — so the team's features appeared
    // or vanished at random, and on every refresh.
  }, [user?.id, isTeam, teamNumber, teamFullAccess])  // loadedFullAccess is set BY this; adding it would loop

  useEffect(() => {
    loadData()
  }, [loadData])

  // Real-time: listen for board changes (use payload, no re-query)
  useEffect(() => {
    const channel = supabase
      .channel(channelName('boards-changes'))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'boards' }, onlyMyTeam((payload) => {
        const b = payload.new
        // Only add board if it belongs to our view
        if (sessionTeam) {
          if (b.owner_team !== sessionTeam) return
        } else {
          if (b.owner_team) return
        }
        setTabs(prev => {
          if (prev.some(t => t.id === b.id)) return prev
          return [...prev, { id: b.id, name: b.name, permanent: b.permanent }]
        })
        setTasksByTab(prev => ({ ...prev, [b.id]: prev[b.id] || [] }))
      }))
      // A renamed board: its tab, and every task side named after it, follow.
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'boards' }, onlyMyTeam((payload) => {
        const b = payload.new
        if (!b?.id || !b.name) return
        setTabs(prev => prev.map(t => (t.id === b.id && !t.type ? { ...t, name: b.name } : t)))
      }))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'boards' }, onlyMyTeam((payload) => {
        const id = payload.old.id
        setTabs(prev => prev.filter(t => t.id !== id))
        setTasksByTab(prev => {
          const updated = { ...prev }
          delete updated[id]
          return updated
        })
      }))
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [isTeam, teamNumber])

  // Real-time: listen for task changes (use payload, no re-query)
  useEffect(() => {
    const channel = supabase
      .channel(channelName('tasks-changes'))
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'tasks',
        // Server-side, so another team's rows never reach this browser. The UI
        // check below still stands as a second line, but it was the only line.
        ...(sessionTeam ? { filter: `owner_team=eq.${sessionTeam}` } : {}),
      }, (payload) => {
        const task = mapTask(payload.new)
        setTasksByTab(prev => {
          const updated = { ...prev }
          let changed = false
          task.boardIds.forEach(boardId => {
            if (updated[boardId] === undefined) return // Not our board
            if (updated[boardId].some(t => t.id === task.id)) return
            updated[boardId] = [...updated[boardId], task]
            changed = true
          })
          return changed ? updated : prev
        })
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks' }, onlyMyTeam((payload) => {
        const task = mapTask(payload.new)
        // The sides can change in an edit, so walk every board: the task joins
        // the ones it now names and leaves the ones it doesn't. Progress rides
        // along with it, which is what keeps the boards showing the same thing.
        setTasksByTab(prev => placeTask(prev, task))
      }))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tasks' }, (payload) => {
        const id = payload.old.id
        setTasksByTab(prev => {
          const updated = {}
          for (const boardId in prev) {
            updated[boardId] = prev[boardId].filter(t => t.id !== id)
          }
          return updated
        })
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [])

  // Remember the tab for a refresh of this browser tab only (see above).
  useEffect(() => {
    sessionStorage.setItem('scrum-active-tab', activeTab)
    if (activeTab !== 'special-controls') { setSpecialView(null); setSpecialFrom(null) }
  }, [activeTab])

  // Leaving the board (another screen, another board, a person's task page)
  // clears its project filter. A layout effect, so the next board is never
  // seen filtered for a moment first.
  useLayoutEffect(() => { setProjectFilter('') }, [activeTab, viewPersonTasks])

  const isMain = activeTab === MAIN_BOARD.id
  // Main gathers every board. A task on two sides is one row, not two, so it
  // is keyed by id — the multi-side tasks genuinely live on several boards.
  // That includes the 'main' bucket: tasks filed under board_id 'main' before
  // handleAddTask stopped doing that. Nothing else shows them, so Main does,
  // and editing one onto a side moves it to a real board.
  const tasks = isMain
    ? Object.values(tasksByTab)
        .flat()
        .filter((t, i, all) => all.findIndex(x => x.id === t.id) === i)
    : (tasksByTab[activeTab] || [])

  // Projects with unfinished tasks on any board this account can see, for the
  // task form's Project picker.
  const projectList = useMemo(() => activeProjects(Object.values(tasksByTab).flat()), [tasksByTab])

  // The board's Project menu. The chosen project goes in first, so it stays in
  // the menu, spelled as it was picked, even once its last task has left.
  const projectMenu = boardProjects([{ project: projectFilter }, ...tasks])

  // Home opens the read-only task details (everyone can read; editing stays
  // with leads inside that popup) rather than jumping to the board editor.
  const openTaskDetail = (boardId, taskId) => {
    const list = tasksByTab[boardId] || []
    const task = list.find(t => String(t.id) === String(taskId))
    if (task) setViewTask(task)
    else openTaskFromHome(boardId, taskId) // board not loaded yet — fall back
  }

  // Open a specific task on its Scrum board (used by lead flows)
  const openTaskFromHome = (boardId, taskId) => {
    if (boardId) setActiveTab(boardId)
    const list = tasksByTab[boardId] || []
    const task = list.find(t => String(t.id) === String(taskId))
    if (task) setEditingTask(task)
  }

  // A task's work document, in Office. A person's task page covers whatever tab
  // is open, so it closes too.
  const openWorkDoc = (docId) => {
    setViewTask(null)
    setViewPersonTasks(null)
    setCameFromPerson('')
    setOfficeDocId(docId)
    setActiveTab('office')
  }

  // Back out of a special view to wherever it was opened from.
  const closeSpecial = () => {
    if (specialFrom === 'home') { setSpecialView(null); setSpecialFrom(null); setActiveTab('home') }
    else setSpecialView(null)
  }

  // Renaming a board. The id never changes, so every task on it stays put.
  const handleRenameTab = async (tabId, name) => {
    const clean = (name || '').trim()
    if (!clean || !canEditContent) return
    if (tabId === 'main' || tabs.find(t => t.id === tabId)?.readOnly) return
    setTabs(prev => prev.map(t => t.id === tabId ? { ...t, name: clean } : t))
    try {
      const res = await fetch(`${REST_URL}/rest/v1/boards?id=eq.${tabId}`, {
        method: 'PATCH', headers: REST_JSON, body: JSON.stringify({ name: clean }),
      })
      if (!res.ok) throw new Error(await res.text())
    } catch (err) {
      console.error('Failed to rename the board:', err)
      addToast('Failed to rename the board.', 'error')
    }
  }

  const handleAddTab = async (name) => {
    const newId = String(Date.now()) + Math.random().toString(36).slice(2)
    // Update UI immediately (optimistic)
    setTabs(prev => [...prev, { id: newId, name, permanent: false }])
    setTasksByTab(prev => ({ ...prev, [newId]: [] }))
    setActiveTab(newId)
    // Persist via REST, tagged with the team this session works in
    const boardData = { id: newId, name, permanent: false }
    if (sessionTeam) boardData.owner_team = sessionTeam
    try {
      await restInsert('boards', boardData)
      // A co-lead's new board reaches their lead from the server (server/notify.js).
    } catch (err) {
      console.error('Failed to save board:', err.message)
      setTabs(prev => prev.filter(t => t.id !== newId))
      setTasksByTab(prev => {
        const updated = { ...prev }
        delete updated[newId]
        return updated
      })
      setActiveTab(effectiveIsTeam ? 'home' : 'business')
      addToast('Failed to create board. Please try again.', 'error')
    }
  }

  const handleDeleteTab = async (tabId) => {
    // Main is a view of the other boards, not a board — there is nothing on it
    // to delete, and removing it would only take away the one place that shows
    // everything at once.
    if (tabId === 'main' || tabs.find(t => t.id === tabId)?.readOnly) return
    if (tabId === 'home' || tabId === 'boards' || tabId === 'ai-manual' || tabId === 'frc-scouting' || tabId === 'messages' || tabId === 'office' || tabId === 'tasks' || tabId === 'org-chart' || tabId === 'calendar' || tabId === 'attendance' || tabId.startsWith('logs') || tabId === 'user-management' || tabId === 'profile' || tabId === 'settings' || tabId === 'analytics' || tabId === 'requests' || tabId === 'special-controls') return
    const board = tabs.find(t => t.id === tabId)
    const count = (tasksByTab[tabId] || []).length
    // Default boards come back empty on the next load — the app re-seeds them —
    // so deleting one really means clearing it. Say that, rather than letting
    // someone discover it.
    const warning = board?.permanent
      ? `"${board.name}" is one of the three default boards. Deleting it moves its ${count} `
        + `task${count === 1 ? '' : 's'} to Trash, and the board itself will come back empty. Continue?`
      : `Delete "${board?.name || 'this board'}"${count ? ` and move its ${count} task${count === 1 ? '' : 's'} to Trash` : ''}? `
        + `${count ? 'You can restore the tasks for 30 days.' : ''}`
    if (!window.confirm(warning)) return

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
    const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

    // Its tasks go to the Trash, restorable for 30 days (server/taskTrash.js).
    const tasksRes = await fetch(`${supabaseUrl}/rest/v1/tasks?board_id=eq.${tabId}`, {
      method: 'PATCH',
      headers: restHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({ deleted_at: new Date().toISOString() }),
    })
    if (!tasksRes.ok) {
      addToast('Failed to delete board tasks.', 'error')
      return
    }

    // Delete the board itself via REST
    const boardRes = await fetch(`${supabaseUrl}/rest/v1/boards?id=eq.${tabId}`, {
      method: 'DELETE',
      headers: restHeaders(),
    })
    if (!boardRes.ok) {
      addToast('Failed to delete board.', 'error')
      return
    }

    // Supabase confirmed — now update UI
    setTabs(prev => prev.filter(t => t.id !== tabId))
    setTasksByTab(prev => {
      const updated = { ...prev }
      delete updated[tabId]
      return updated
    })
    if (activeTab === tabId) {
      setActiveTab('business')
    }
  }

  const handleDragEnd = async (result) => {
    if (!result.destination) return
    const { source, destination, draggableId } = result
    if (source.droppableId === destination.droppableId) return

    // Update locally + sync cache
    setTasksByTab(prev => {
      const updated = patchEveryBoard(prev, draggableId, { status: destination.droppableId })
      syncCache(updated)
      return updated
    })

    // Update via REST
    try {
      await restUpdate('tasks', `id=eq.${draggableId}`, completionFields(destination.droppableId))
    } catch (err) {
      console.error('Failed to update task status:', err.message)
      addToast('Failed to move task.', 'error')
    }
  }

  // Mark Done at 100% is a sign-off (lib/taskSignoff.js, server/taskSignoff.js):
  // the server records it for every department this person leads, and only
  // completes the task once every department involved has signed. It also
  // tells the department leads and, on completion, the people on the task.
  const handleMarkDone = async (taskId) => {
    const allTasks = tasksByTab[activeTab] || []
    const doneTask = allTasks.find(t => t.id === taskId)
    const taskTitle = doneTask ? taskLabel(doneTask) : 'the task'
    try {
      const res = await fetch(`${REST_URL}/rest/v1/tasks?id=eq.${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        headers: restHeaders({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
        body: JSON.stringify(completionFields('completed')),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body) || !body[0]) throw new Error(body?.message || 'Failed to mark task done.')
      const task = mapTask(body[0])
      setTasksByTab(prev => {
        const updated = placeTask(prev, task)
        syncCache(updated)
        return updated
      })
      setViewTask(prev => (prev && prev.id === taskId ? task : prev))
      if (task.status === 'completed') addToast(`"${taskTitle}" is complete!`, 'success')
      else addToast(`Signed off. Still waiting: ${signoffSummary(task)}`, 'success')
    } catch (err) {
      console.error('Failed to mark task done:', err.message)
      addToast(err.message || 'Failed to mark task done.', 'error')
    }
  }

  const PRIORITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }
  const getTasksByStatus = (status) => {
    return tasks
      .filter(task => task.status === status && inProject(task, projectFilter))
      .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 2) - (PRIORITY_ORDER[b.priority] ?? 2))
  }

  const completedTasks = tasks
    .filter(task => task.status === 'completed' && inProject(task, projectFilter))
    .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 2) - (PRIORITY_ORDER[b.priority] ?? 2))

  const handleAddTask = async (newTask) => {
    // Tasks created outside a board (e.g. from a member's task page, where
    // activeTab is still 'home') would otherwise be filed under a non-board id
    // and never show up anywhere. Fall back to a real board.
    // Main holds nothing of its own, so a task made while looking at it has to
    // land on a real board.
    const boardIds = new Set(tabs.filter(t => !t.type && t.id !== MAIN_BOARD.id).map(t => t.id))
    // Main is the first untyped tab, so the fallback has to skip it too:
    // a task made on Main with no side picked was filed under 'main', which
    // shows nothing of its own, and the task was never seen again.
    const targetBoard = boardIds.has(activeTab)
      ? activeTab
      : (tabs.find(t => !t.type && t.id !== MAIN_BOARD.id)?.id || 'business')

    // The sides picked in the modal decide which boards the task lands on.
    // With none picked it just lives on the board it was made from, as before.
    const sides = newTask.sides || []
    const sideBoards = boardsForSides(sides, teamBoards)
    const boardList = sideBoards.length ? sideBoards : [targetBoard]
    // The home board is what requests and calendar links read, so keep it on
    // the board it was created from whenever that is one of the chosen sides.
    const homeBoard = boardList.includes(targetBoard) ? targetBoard : boardList[0]

    const task = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      board_id: homeBoard,
      sides,
      title: newTask.title,
      project: newTask.project || '',
      description: newTask.description || '',
      assignee: newTask.assignee || '',
      assignees: newTask.assignees || [],
      due_date: newTask.dueDate || '',
      mentor: newTask.mentor || '',
      lead: newTask.lead || '',
      status: newTask.status || 'todo',
      skills: newTask.skills || [],
      guides: newTask.guides || [],
      subtasks: newTask.subtasks || [],
      priority: newTask.priority || 'medium',
      assigned_by: username || '',
      created_at: todayKey(),
    }

    // Add to local state immediately (optimistic) + sync cache
    const localTask = mapTask(task)
    setTasksByTab(prev => {
      const updated = placeTask(prev, localTask)
      syncCache(updated)
      return updated
    })
    // A task someone just added is never hidden from them by the filter.
    if (!inProject(localTask, projectFilter)) setProjectFilter('')
    setIsModalOpen(false)
    setPrefillAssignee('')

    // Persist via REST
    try {
      // Whose task this is, so the server can keep it off everyone else's
      // screen. NULL means ours, matching how boards already read.
      if (sessionTeam) task.owner_team = sessionTeam
      await restInsert('tasks', task)
      // Its assignees, its lead and (for a co-lead's task) their lead are told
      // by the server, from the task as saved (server/notify.js).
    } catch (err) {
      console.error('Failed to save task:', err.message)
      const msg = saveError(err, 'Failed to save task.')
      setTasksByTab(prev => {
        const updated = {}
        for (const boardId in prev) {
          updated[boardId] = prev[boardId].filter(t => t.id !== task.id)
        }
        syncCache(updated)
        return updated
      })
      addToast(msg, 'error')
    }
  }

  const handleClaimTask = async (taskId) => {
    // Optimistic update: assign to current user
    const prevTasks = tasksByTab[activeTab] || []
    setTasksByTab(prev => {
      const updated = {
        ...prev,
        [activeTab]: (prev[activeTab] || []).map(task =>
          task.id === taskId ? { ...task, assignee: username } : task
        ),
      }
      syncCache(updated)
      return updated
    })

    // Race-condition guard: only claim if still up for grabs
    try {
      const res = await fetch(`${REST_URL}/rest/v1/tasks?id=eq.${taskId}&assignee=eq.__up_for_grabs__`, {
        method: 'PATCH',
        headers: { ...REST_JSON, 'Prefer': 'return=representation' },
        body: JSON.stringify({ assignee: username }),
      })
      const data = res.ok ? await res.json() : []
      if (!res.ok || !data || data.length === 0) {
        setTasksByTab(prev => {
          const updated = { ...prev, [activeTab]: prevTasks }
          syncCache(updated)
          return updated
        })
        addToast(!res.ok ? 'Failed to claim task.' : 'Someone else already claimed this task.', 'error')
      } else {
        addToast('Task claimed!', 'success')
      }
    } catch (err) {
      setTasksByTab(prev => {
        const updated = { ...prev, [activeTab]: prevTasks }
        syncCache(updated)
        return updated
      })
      addToast('Failed to claim task.', 'error')
    }
  }

  // Leaving a task you are on.
  //
  // A lead does not ask permission for this. The request exists so somebody
  // cannot quietly drop work nobody notices — but a lead is the person who
  // would be approving it, and Lily filing one as Business Lead and then
  // having it approved is a round trip that decided nothing.
  //
  // So a lead puts the task straight back up for grabs, which is where an
  // unassigned task belongs and exactly what approving the request did.
  const handleLeaveTaskDirect = async (task) => {
    const prevTasks = tasksByTab[activeTab] || []
    setTasksByTab(prev => {
      const updated = {
        ...prev,
        [activeTab]: (prev[activeTab] || []).map(t =>
          t.id === task.id ? { ...t, assignee: UP_FOR_GRABS } : t),
      }
      syncCache(updated)
      return updated
    })
    try {
      const res = await fetch(`${REST_URL}/rest/v1/tasks?id=eq.${task.id}`, {
        method: 'PATCH',
        headers: { ...restHeaders(), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ assignee: UP_FOR_GRABS }),
      })
      const data = res.ok ? await res.json() : null
      if (!res.ok || !data || data.length === 0) throw new Error('no rows')
      addToast('Left the task — it is up for grabs.', 'success')
    } catch {
      setTasksByTab(prev => {
        const updated = { ...prev, [activeTab]: prevTasks }
        syncCache(updated)
        return updated
      })
      addToast('Could not leave the task.', 'error')
    }
  }

  const handleLeaveTaskRequest = async (task) => {
    // A lead leaves; everyone else asks.
    if (hasLeadTag) return handleLeaveTaskDirect(task)

    // Check for duplicate pending leave_task request
    const { data: existing } = await scopeQuery(supabase
      .from('requests')
      .select('id'))
      .eq('type', 'leave_task')
      .eq('status', 'pending')
      .eq('requested_by_user_id', user.id)
      .eq('board_id', activeTab)

    if (existing && existing.length > 0) {
      // Check if any match this exact task
      // We store task_id in data, so also check via data filter client-side
      const hasDupe = existing.some(r => true) // any pending leave_task from this user on this board
      if (hasDupe) {
        addToast('You already have a pending leave request on this board.', 'error')
        return
      }
    }

    const request = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      type: 'leave_task',
      data: {
        task_id: task.id,
        title: taskLabel(task),
        assignee: task.assignee,
      },
      requested_by: username,
      requested_by_user_id: user.id,
      status: 'pending',
      board_id: activeTab,
    }

    addToast('Leave request sent! A lead will review it.', 'success')
    try {
      await supabase.from('requests').insert(stampStored(request))
    } catch (err) {
      console.error('Error submitting leave request:', err)
    }
  }

  const handleRequestTask = async (newTask) => {
    setIsRequestModalOpen(false)
    const request = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      type: 'task',
      data: {
        title: newTask.title,
        project: newTask.project || '',
        description: newTask.description || '',
        assignee: newTask.assignee || '',
        lead: newTask.lead || '',
        dueDate: newTask.dueDate || '',
        status: newTask.status || 'todo',
        skills: newTask.skills || [],
        guides: newTask.guides || [],
      },
      requested_by: username,
      requested_by_user_id: user.id,
      status: 'pending',
      board_id: activeTab,
    }
    addToast('Request sent! A lead will review it.', 'success')
    try {
      await supabase.from('requests').insert(stampStored(request))
    } catch (err) {
      console.error('Error submitting request:', err)
    }
  }

  const handleEditTask = async (updatedTask) => {
    // An edit can add or drop a side, so the whole map is the rollback unit.
    const prevByTab = tasksByTab
    const oldTask = Object.values(prevByTab).flat().find(t => t.id === updatedTask.id)

    // Update UI immediately + sync cache
    setTasksByTab(prev => {
      const updated = placeTask(prev, updatedTask)
      syncCache(updated)
      return updated
    })
    setEditingTask(null)

    try {
      const changed = await restUpdateCount('tasks', `id=eq.${updatedTask.id}`, {
        title: updatedTask.title,
        project: updatedTask.project || '',
        description: updatedTask.description || '',
        assignee: updatedTask.assignee || '',
        assignees: updatedTask.assignees || [],
        due_date: updatedTask.dueDate || '',
        mentor: updatedTask.mentor || '',
        lead: updatedTask.lead || '',
        status: updatedTask.status || 'todo',
        skills: updatedTask.skills || [],
        guides: updatedTask.guides || [],
        subtasks: updatedTask.subtasks || [],
        priority: updatedTask.priority || 'medium',
        sides: updatedTask.sides || [],
        // Keep the home board pointing somewhere the task actually is, so the
        // request and calendar links that read board_id still land on it.
        ...(updatedTask.boardIds?.length && !updatedTask.boardIds.includes(updatedTask.boardId)
          ? { board_id: updatedTask.boardIds[0] }
          : {}),
      })
      if (changed === 0) {
        const gone = new Error('This task was moved to the Trash while you were editing it, so the change wasn\'t saved. Restore it from Trash first.')
        gone.trashed = true
        throw gone
      }
      // Whoever was just put on it, and a new lead, are told by the server from
      // the change as saved (server/notify.js); other edits tell nobody.
    } catch (err) {
      console.error('Failed to update task:', err.message)
      const msg = err.trashed ? err.message : saveError(err, 'Failed to update task.')
      setTasksByTab(() => {
        syncCache(prevByTab)
        return prevByTab
      })
      addToast(msg, 'error')
    }
  }

  const handleDeleteTask = async (taskId) => {
    if (!window.confirm('Move this task to Trash? You can restore it for 30 days.')) return

    // Save for rollback
    const prevTasks = tasksByTab[activeTab] || []

    // Optimistic UI update — remove immediately
    setTasksByTab(prev => {
      const updated = {
        ...prev,
        [activeTab]: (prev[activeTab] || []).filter(task => task.id !== taskId),
      }
      syncCache(updated)
      return updated
    })

    try {
      // Into the Trash, not gone: the server stamps who and when, and hides it
      // from every board until someone restores it (server/taskTrash.js).
      await restUpdate('tasks', `id=eq.${taskId}`, { deleted_at: new Date().toISOString() })
      addToast('Moved to Trash. Restore it from Trash on the board for 30 days.', 'success')
    } catch (err) {
      console.error('Failed to delete task:', err.message)
      setTasksByTab(prev => {
        const updated = { ...prev, [activeTab]: prevTasks }
        syncCache(updated)
        return updated
      })
      addToast('Failed to delete task.', 'error')
    }
  }

  const currentTabName = tabs.find(t => t.id === activeTab)?.name || 'Board'
  // A real board, not one of the system pages — those have no type set.
  const isBoardTab = !tabs.find(t => t.id === activeTab)?.type

  const handleLoadingComplete = useCallback(() => {
    setIsLoading(false)
  }, [])

  // Move a task between columns without dragging (drag is rough on touch).
  const moveTask = async (taskId, newStatus) => {
    setTasksByTab(prev => {
      const updated = {
        ...prev,
        [activeTab]: (prev[activeTab] || []).map(t => t.id === taskId ? { ...t, status: newStatus } : t),
      }
      syncCache(updated)
      return updated
    })
    setViewTask(prev => prev && prev.id === taskId ? { ...prev, status: newStatus } : prev)
    try {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
      const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY
      await fetch(`${supabaseUrl}/rest/v1/tasks?id=eq.${taskId}`, {
        method: 'PATCH',
        headers: restHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
        body: JSON.stringify(completionFields(newStatus)),
      })
    } catch (err) { console.error('Failed to move task:', err) }
  }

  // You move the tasks you're responsible for. Leads move anything.
  //
  // "Yours" has to cover every way a task reaches you, or this repeats the old
  // bug where nobody could move a task given to Everyone or to a whole side:
  // your name among the assignees, the single assignee field, Everyone, Up for
  // Grabs, or a side your roles put you on.
  const mySides = sidesForTags(functionTags)
  const isMyTask = (task) => {
    if (!task || !username) return false
    const names = task.assignees?.length ? task.assignees : [task.assignee].filter(Boolean)
    if (names.some(n => n && n.toLowerCase() === username.toLowerCase())) return true
    if (names.includes(EVERYONE) || names.includes(UP_FOR_GRABS)) return true
    // An older task may store a side by its board id ('technical').
    return (task.sides || []).some(sd => mySides.includes(sideKeyForBoard(boardForSide(sd))))
  }
  // Undoing a sign-off (reopening a completed task, or moving a signed one off
  // 100%) is a lead's call; the server refuses anyone else (taskSignoff.js).
  const locksSignoff = (task) => task.status === 'completed' || (task.status === 'done' && Object.keys(task.doneSignoffs || {}).length > 0)
  const signsOff = (functionTags || []).some(t => LEAD_TAGS.includes(t))
  const canDragTask = (task) => (signsOff || !locksSignoff(task)) && (canDragAnyTask || (canDragOwnTask && isMyTask(task)))

  if (loading) {
    return (
      <div className="min-h-screen app-page-bg flex flex-col items-center justify-center gap-4">
        <img src={`${import.meta.env.BASE_URL}ScrumLogo-transparent.png`} alt="Loading" className="w-20 h-20 animate-spin-slow" />
        <p className="text-gray-500 text-lg animate-pulse font-semibold">{radicalMsg}</p>
      </div>
    )
  }

  // Following a reset link signs the user in, so this has to come before the
  // !user check or the Set New Password screen can never show.
  if (passwordRecovery) {
    return <LoginScreen sessionExpired={sessionExpired} />
  }

  if (!user) {
    if (landingChoice === 'login') {
      return <LoginScreen sessionExpired={sessionExpired} linkError={authLinkError} onBack={() => setLandingChoice(null)} />
    }
    if (landingChoice === 'team-login') {
      return <LoginScreen sessionExpired={sessionExpired} onBack={() => setLandingChoice(null)} />
    }
    if (landingChoice === 'team-info') {
      return <TeamInfoPage onBack={() => setLandingChoice(null)} />
    }
    return (
      <LandingScreen
        onGetRadical={() => setLandingChoice('login')}
        onTeamLogin={() => setLandingChoice('team-login')}
      />
    )
  }

  if (mustChangePassword) {
    return <ForcePasswordChange updatePassword={updatePassword} />
  }

  return (
    <>
      {isLoading && !effectiveIsTeam && <LoadingScreen onComplete={handleLoadingComplete} />}
      {/* The sign-in can't be renewed (lib/restHeaders.js). Without this the
          app keeps running on the public key and every screen comes back
          empty, which looks like lost data rather than a sign-in problem. */}
      {sessionLost && (
        <div className="fixed top-0 inset-x-0 z-[200] flex justify-center p-3" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
          <div className="flex items-center gap-3 bg-white border border-amber-300 shadow-lg rounded-xl px-4 py-3 text-sm text-gray-700 max-w-md">
            <span className="flex-1">Your sign-in expired, so nothing new can load. Sign in again to see your team's data.</span>
            <button onClick={() => logout()} className="shrink-0 px-3 py-1.5 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark font-semibold">
              Sign in again
            </button>
          </div>
        </div>
      )}
      {/* Guests and kiosk accounts aren't people we send notifications to. */}
      {features.whatsNew && !isLoading && !effectiveIsTeam && <ChangelogPopup />}
      {features.popups && !isLoading && !effectiveIsTeam && (<><MeetingRecapPopup />{!isGuest && features.notifications && <NotificationNudge />}</>)}
      {viewTask && (
        <TaskDetailModal
          task={viewTask}
          onClose={() => setViewTask(null)}
          onEdit={canEditContent ? () => { setEditingTask(viewTask); setViewTask(null) } : null}
          onMove={canDragTask(viewTask) ? (st) => moveTask(viewTask.id, st) : null}
          boards={teamBoards}
          showGuides={guidesOn}
          showWorkDoc={workDocsOn}
          viewer={{ name: username, tags: functionTags || [], lead: isLead || signsOff }}
          onOpenDoc={openWorkDoc}
        />
      )}
      {features.popups && import.meta.env.DEV && showPulse && user?.id && <DailyPulsePopup userId={user.id} onClose={() => setShowPulse(false)} onComplete={() => setShowPulse(false)} />}
      {/* Being picked to rate a decision matrix takes over the screen until
          it's done — same reason it gets a notification. */}
      {features.popups && !isLoading && !effectiveIsTeam && !isGuest && <MatrixRatingRequired />}
    <div className={`min-h-screen app-page-bg flex flex-col relative ${isLoading && !effectiveIsTeam ? 'hidden' : ''}`}>
      {loadError && (
        <div className="bg-red-100 border border-red-300 text-red-700 px-4 py-2 text-sm text-center flex items-center justify-center gap-3">
          <span>{loadError}</span>
          <button
            onClick={loadData}
            className="px-3 py-1 bg-red-200 hover:bg-red-300 rounded-lg text-red-800 font-semibold transition-colors"
          >
            Retry
          </button>
        </div>
      )}
      {/* Role change celebration modal */}
      <RoleChangeModal alert={roleChangeAlert} onDismiss={dismissRoleChangeAlert} />

      <div className="flex flex-1 min-h-0">
      {/* Sidebar */}
      <Sidebar
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onlineUsers={onlineUsers}
        isTeamAccount={effectiveIsTeam}
      />


      {/* Main Content — inside a boundary so one broken screen shows an
          error with a way out instead of blanking the whole app. */}
      <ScreenBoundary tab={activeTab} onHome={() => setActiveTab('home')}>
      {viewPersonTasks ? (
        <PersonTasksView
          name={viewPersonTasks}
          onBack={() => setViewPersonTasks(null)}
          onOpenTask={(t) => {
            // Same detail popup Home uses — one task view everywhere. The person
            // page stays mounted underneath, so closing lands back on it.
            setCameFromPerson(viewPersonTasks)
            setViewTask({
              id: t.id,
              board_id: t.board_id,
              title: t.title,
              project: t.project || '',
              description: t.description,
              assignee: t.assignee,
              assignees: t.assignees?.length ? t.assignees : [t.assignee].filter(Boolean),
              sides: t.sides || [],
              dueDate: t.due_date,
              mentor: t.mentor,
              lead: t.lead || '',
              assignedBy: t.assigned_by,
              status: t.status,
              skills: t.skills || [],
              guides: t.guides || [],
              subtasks: t.subtasks || [],
              priority: t.priority,
            })
          }}
          onAddTask={() => { setPrefillAssignee(viewPersonTasks); setCameFromPerson(viewPersonTasks); setIsModalOpen(true) }}
        />
      ) : !hasAccess(activeTab, tier, effectiveIsTeam, blockedTabs, effectiveFullAccess)
          && !(activeTab === 'special-controls' && OPEN_SPECIAL_VIEWS.includes(specialView)) ? (
        <RestrictedAccess feature={tabs.find(t => t.id === activeTab)?.name || activeTab} />
      ) : activeTab === 'home' ? (
        // A visiting team gets the cut-down dashboard. A sister team runs the
        // whole app, so it gets the real one — asking for a dashboard that
        // "looks the same" means this page, not a second copy of it kept in
        // step by hand. What that team should not see (Radical's own season
        // goals) HomeView decides for itself from the team number.
        (effectiveIsTeam && !effectiveFullAccess) ? <TeamHomeView onTabChange={setActiveTab} />
        : <HomeView onTabChange={setActiveTab} onOpenTask={openTaskDetail} onOpenSpecial={(v) => { setSpecialView(v); setSpecialFrom('home'); setActiveTab('special-controls') }} />
      ) : activeTab === 'sw-design' ? (
        <WorkingOnIt title="Software Design" />
      ) : activeTab === 'sw-programming' ? (
        <WorkingOnIt title="Programming" />
      ) : activeTab === 'sw-io' ? (
        <WorkingOnIt title="Robot I/O" />
      ) : activeTab === 'unfinished-tabs' && import.meta.env.DEV ? (
        <div className="flex-1 flex flex-col min-w-0">
          <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
            <div className="px-4 py-3 flex items-center justify-between text-gray-200">
              <div>
                <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
                  Unfinished Tabs
                </h1>
                <p className="text-sm text-gray-300">Hidden from the team until they're built</p>
              </div>
              <NotificationBell />
            </div>
          </header>
          <main className="flex-1 overflow-y-auto p-4">
            <div className="max-w-md mx-auto grid grid-cols-2 gap-2">
              {[
                ['log-reach', 'Log Reach'], ['portfolio', 'Portfolio'],
                ['budget-tracker', 'Budget Tracker'], ['fundraising', 'Fundraising'],
                ['financial-history', 'Financial History'], ['comms-announcements', 'Announcements'],
                ['content-studio', 'Content Studio'], ['website-manager', 'Website'],
                ['marketing', 'Marketing'], ['hw-design', 'Design'],
                ['hw-fabrication', 'Fabrication'], ['hw-assembly', 'Assembly'],
                ['hw-electrical', 'Electrical'], ['sw-design', 'Software Design'],
                ['sw-programming', 'Programming'], ['sw-io', 'Robot I/O'],
                ['bug-tracker', 'Bug Tracker'], ['testing', 'Testing'],
                ['design-matrix', 'Decision Matrix'], ['expense-requests', 'Expense Requests'],
              ].map(([tab, label]) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className="px-3 py-2.5 rounded-xl text-sm font-medium bg-white border border-gray-100 shadow-sm hover:bg-brand-blue/20 text-gray-600 transition-colors text-left"
                >
                  {label}
                </button>
              ))}
            </div>
          </main>
        </div>
      ) : activeTab === 'testing' ? (
        <TestingDashboard onBack={() => setActiveTab('home')} />
      ) : activeTab === 'design-matrix' ? (
        <DesignMatrix onBack={() => setActiveTab('home')} />
      ) : activeTab === 'bug-tracker' ? (
        <WorkingOnIt title="Bug Tracker" />
      ) : activeTab === 'hw-design' ? (
        <WorkingOnIt title="Design" />
      ) : activeTab === 'hw-fabrication' ? (
        <WorkingOnIt title="Fabrication" />
      ) : activeTab === 'hw-assembly' ? (
        <WorkingOnIt title="Assembly" />
      ) : activeTab === 'hw-electrical' ? (
        <WorkingOnIt title="Electrical" />

      ) : activeTab === 'comms-announcements' ? (
        <WorkingOnIt title="Announcements" />
      ) : activeTab === 'content-studio' ? (
        <WorkingOnIt title="Content Studio" />
      ) : activeTab === 'website-manager' ? (
        <WorkingOnIt title="Website" />
      ) : activeTab === 'marketing' ? (
        <WorkingOnIt title="Marketing" />
      ) : activeTab === 'budget-tracker' ? (
        <WorkingOnIt title="Budget Tracker" />
      ) : activeTab === 'fundraising' ? (
        <WorkingOnIt title="Fundraising Progress" />
      ) : activeTab === 'financial-history' ? (
        <WorkingOnIt title="Financial History" />
      ) : activeTab === 'expense-requests' ? (
        <ExpenseRequests />
      ) : activeTab === 'log-reach' ? (
        <WorkingOnIt title="Log Reach" />
      ) : activeTab === 'portfolio' ? (
        <WorkingOnIt title="Portfolio" />
      ) : activeTab === 'tasks' ? (
        <TasksView tasksByTab={tasksByTab} tabs={tabs} />
      ) : activeTab === 'ai-manual' ? (
        <AIManual />
      ) : activeTab === 'frc-scouting' ? (
        <ScoutingTab />
      ) : activeTab === 'messages' ? (
        <MessagesView />
      ) : activeTab === 'office' ? (
        <OfficeView boards={teamBoards} openDocId={officeDocId} onDocOpened={() => setOfficeDocId(null)} />
      ) : activeTab === 'org-chart' ? (
        <OrgChart onViewProfile={(profileId) => { setViewingProfileId(profileId); setActiveTab('profile') }} />
      ) : activeTab === 'suggestions' ? (
        <SuggestionsView />
      ) : activeTab === 'calendar' ? (
        <CalendarView
          tabs={tabs}
          tasksByTab={tasksByTab}
          onOpenTask={(task) => {
            if (task?.board_id) setActiveTab(task.board_id)
            setEditingTask(task)
          }}
        />
      ) : activeTab === 'user-management' ? (
        <UserManagement onViewProfile={(id) => { setViewingProfileId(id); setProfileReturnTab('user-management'); setActiveTab('profile') }} />
      ) : activeTab === 'requests' ? (
        <RequestsView tabs={tabs} />
      ) : activeTab === 'profile' ? (
        <ProfileView
          viewingProfileId={viewingProfileId}
          onClearViewing={() => { setViewingProfileId(null); if (profileReturnTab) { setActiveTab(profileReturnTab); setProfileReturnTab(null) } }}
        />
      ) : activeTab === 'settings' ? (
        <SettingsView onTabChange={setActiveTab} onAddBoard={handleAddTab} />
      ) : activeTab === 'analytics' ? (
        // Our Admins only (server/appVisits.js reportRefusal); the menu hides it from everyone else.
        canViewAppVisits
          ? <AnalyticsView />
          : <p className="max-w-2xl mx-auto p-4 text-sm text-gray-300">Only Admins can see Analytics</p>
      ) : activeTab === 'role-spec' && import.meta.env.DEV ? (
        <RoleSpec />
      ) : activeTab === 'logs' || activeTab.startsWith('logs-') ? (
        <LogsView log={activeTab} />
      ) : activeTab === 'attendance' ? (
        showSessions
          ? <AttendanceManager onBack={() => setShowSessions(false)} />
          : <AttendanceView onOpenSessions={() => setShowSessions(true)} />
      ) : activeTab === 'chat-all' ? (
        <QuickChat channel="all" />
      ) : activeTab === 'chat-alliances' ? (
        <AllianceHubs />
      ) : activeTab === 'special-controls' ? (
        <div className="flex-1 flex flex-col min-w-0">
          <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
            <div className="px-4 py-3 flex items-center justify-between text-gray-200">
              <div>
                <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
                  Special Controls
                </h1>
              </div>
              <NotificationBell />
            </div>
          </header>
          {specialView === 'absence' ? (
            <AbsenceNotice onBack={closeSpecial} />
          ) : specialView === 'quotes' ? (
            <QuotesManager onBack={closeSpecial} />
          ) : specialView === 'attendance' ? (
            <AttendanceManager onBack={closeSpecial} />
          ) : specialView === 'interested-teams' ? (
            <InterestedTeams onBack={() => setSpecialView(null)} canDelete={isCofounder} />

          ) : specialView === 'team-survey' ? (
            <TeamSurveyResponses onBack={() => setSpecialView(null)} />
          ) : specialView === 'design-matrix' ? (
            <DesignMatrix onBack={closeSpecial} />
          ) : specialView === 'meeting-stats' ? (
            <MeetingStatsView onBack={closeSpecial} />
          ) : specialView === 'team-pulse' && import.meta.env.DEV && hasLeadTag ? (
            <TeamPulseDashboard onBack={() => setSpecialView(null)} />
          ) : (
            <div className="flex-1 p-6">
              <div className="max-w-md mx-auto space-y-6">
                {/* Main */}
                <div>
                  <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 px-1">Main</h2>
                  <div className="grid gap-3">
                    {import.meta.env.DEV && hasLeadTag && (
                      <div className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm">
                        <button onClick={() => setSpecialView('team-pulse')} className="text-left w-full hover:opacity-80 transition-opacity">
                          <span className="text-lg font-semibold text-gray-700">Team Pulse</span>
                          <p className="text-sm text-gray-400 mt-1">Anonymous mood, focus, and frustration trends</p>
                        </button>
                        <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between">
                          <div>
                            <p className="text-sm font-medium text-gray-600">Daily Pulse check-in</p>
                            <p className="text-xs text-gray-400">{appSettings.teamPulseEnabled === false ? 'Off — no one gets the popup' : 'On — members get the daily popup'}</p>
                          </div>
                          <button
                            onClick={() => updateAppSettings({ teamPulseEnabled: appSettings.teamPulseEnabled === false })}
                            role="switch"
                            aria-checked={appSettings.teamPulseEnabled !== false}
                            className={`relative w-12 h-6 rounded-full transition-colors shrink-0 ${appSettings.teamPulseEnabled === false ? 'bg-gray-300' : 'bg-green-400'}`}
                          >
                            <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${appSettings.teamPulseEnabled === false ? '' : 'translate-x-6'}`} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Business */}
                <div>
                  <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 px-1">Business</h2>
                  <div className="grid gap-3">
                    {['Portfolio', 'Outreach'].map(label => (
                      <button
                        key={label}
                        className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm text-left opacity-60"
                        disabled
                      >
                        <span className="text-lg font-semibold text-gray-700">{label}</span>
                        <p className="text-sm text-gray-400 mt-1">Coming soon</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Technical */}
                {hasLeadTag && (
                  <div>
                    <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 px-1">Technical</h2>
                    <div className="grid gap-3">
                      <button
                        onClick={() => setSpecialView('design-matrix')}
                        className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:shadow-md hover:bg-white transition-all text-left"
                      >
                        <span className="text-lg font-semibold text-gray-700">Decision Matrix</span>
                        <p className="text-sm text-gray-400 mt-1">Compare designs, score options & pick a winner</p>
                      </button>
                    </div>
                  </div>
                )}

                {/* Modes */}
                {hasLeadTag && (
                  <div>
                    <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 px-1">Modes</h2>
                    <div className="grid gap-3">
                      {['SWOT Mode', 'Meeting Stats'].map(label => (
                        <button
                          key={label}
                          className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm text-left opacity-60"
                          disabled
                        >
                          <span className="text-lg font-semibold text-gray-700">{label}</span>
                          <p className="text-sm text-gray-400 mt-1">Coming soon</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Co-Founders */}
                {isCofounder && (
                  <div>
                    <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 px-1">Admins</h2>
                    <div className="grid gap-3">
                      <button
                        onClick={() => setSpecialView('interested-teams')}
                        className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:shadow-md hover:bg-white transition-all text-left"
                      >
                        <span className="text-lg font-semibold text-gray-700">Interested Teams</span>
                        <p className="text-sm text-gray-400 mt-1">Teams that want to use the app</p>
                      </button>
                      <button
                        onClick={() => setSpecialView('team-survey')}
                        className="w-full px-6 py-4 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm hover:shadow-md hover:bg-white transition-all text-left"
                      >
                        <span className="text-lg font-semibold text-gray-700">Team Survey Responses</span>
                        <p className="text-sm text-gray-400 mt-1">View feedback from team accounts</p>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
          <div className="px-4 py-4 flex items-center justify-between text-gray-200">
            <div className="flex items-center gap-4 text-gray-200">
              <div>
                <h1 className="text-xl md:text-2xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
                  Limitless Scrum
                </h1>
                <p className="text-sm text-gray-300">{currentTabName}</p>
                {/* Renaming and removing live with the board you're looking at,
                    rather than as a bin on every row of the sidebar where it's
                    easy to hit by accident. Leads and mentors only. */}
                {isBoardTab && canEditContent && (
                  // Narrow enough to wrap under the title on a phone, never wider.
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 max-w-[10rem] md:max-w-none text-gray-200">
                    {/* Deleted tasks, restorable for 30 days. On every board and Main. */}
                    <button
                      onClick={() => setTrashOpen(true)}
                      className="flex items-center gap-1 text-[11px] font-semibold text-gray-400 hover:text-gray-200"
                    >
                      <Trash2 size={11} /> Trash
                    </button>
                    {!tabs.find(t => t.id === activeTab)?.readOnly && (<>
                    <button
                      onClick={() => {
                        const name = window.prompt('Rename this board', currentTabName)
                        if (name && name.trim() && name.trim() !== currentTabName) handleRenameTab(activeTab, name)
                      }}
                      className="text-[11px] font-semibold text-gray-400 hover:text-gray-200"
                    >
                      Rename
                    </button>
                    <button
                      onClick={() => handleDeleteTab(activeTab)}
                      className="text-[11px] font-semibold text-gray-400 hover:text-red-500"
                    >
                      Remove board
                    </button>
                    </>)}
                  </div>
                )}
              </div>
            </div>
            <div className="flex gap-2 items-center text-gray-200">
              <NotificationBell />
              {canReviewRequests && <RequestsBadge type="task" boardId={activeTab} />}
              {/* For members as well as leads: reading how something is done is everyone's. */}
              {guidesOn && isBoardTab && (
                <button
                  onClick={() => setGuidesOpen(true)}
                  aria-label="Guides"
                  title="Guides"
                  className="flex items-center gap-2 px-3 md:px-4 py-2 border border-brand-black-line bg-brand-black-soft hover:bg-brand-black-line text-gray-100 font-semibold rounded-lg transition-colors"
                >
                  <BookOpen size={18} />
                  <span className="hidden sm:inline">Guides</span>
                </button>
              )}
              {canEditContent ? (
                <button
                  onClick={() => setIsModalOpen(true)}
                  className="flex items-center gap-2 px-3 md:px-4 py-2 bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black font-semibold rounded-lg transition-colors"
                >
                  <Plus size={18} />
                  <span className="hidden sm:inline">Add Task</span>
                </button>
              ) : canRequestContent ? (
                <button
                  onClick={() => setIsRequestModalOpen(true)}
                  className="flex items-center gap-2 px-3 md:px-4 py-2 bg-brand-blue hover:brightness-110 text-brand-black font-semibold rounded-lg transition"
                >
                  <Plus size={18} />
                  <span className="hidden sm:inline">Request Task</span>
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {/* Board */}
        <main className="flex-1 p-4 overflow-x-auto">

          {/* Show one project's tasks. Hidden when no task here has a project. */}
          {projectMenu.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4 text-sm text-gray-200">
              <label htmlFor="board-project" className="font-semibold">Project</label>
              <select
                id="board-project"
                value={projectFilter}
                onChange={e => setProjectFilter(e.target.value)}
                className="max-w-full px-3 py-2 rounded-lg border border-brand-black-line bg-brand-black-soft text-gray-100 focus:ring-2 focus:ring-brand-blue focus:border-transparent"
              >
                <option value="">All projects</option>
                {projectMenu.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
              {projectFilter && (<>
                <span role="status">Showing only this project</span>
                <button
                  onClick={() => setProjectFilter('')}
                  className="px-3 py-2 rounded-lg border border-brand-black-line bg-brand-black-soft hover:bg-brand-black-line font-semibold text-gray-100 transition-colors"
                >
                  Clear
                </button>
              </>)}
            </div>
          )}

          <DragDropContext onDragEnd={handleDragEnd}>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 min-w-[300px]">
              {COLUMNS.map(column => (
                <div key={column.id} className="flex flex-col">
                  <div className={`${column.color} rounded-t-lg px-4 py-2 font-semibold text-brand-black`}>
                    {column.title}
                    <span className="ml-2 text-sm font-normal text-gray-800">
                      ({getTasksByStatus(column.id).length})
                    </span>
                  </div>
                  <Droppable droppableId={column.id}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`flex-1 min-h-[200px] p-2 rounded-b-lg border border-t-0 border-brand-black-line transition-colors ${
                          snapshot.isDraggingOver
                            ? 'bg-brand-blue/20'
                            : 'bg-brand-black-soft'
                        }`}
                      >
                        {getTasksByStatus(column.id).map((task, index) => (
                          <Draggable
                            key={task.id}
                            draggableId={task.id}
                            index={index}
                            // Not while picking text either: the drag library hears a press before TextChangeMode can stop it.
                            isDragDisabled={!dragOn || textMode.picking || !canDragTask(task)}
                          >
                            {(provided, snapshot) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                              >
                                <TaskCard
                                  task={task}
                                  isDragging={snapshot.isDragging}
                                  onOpen={() => setViewTask(task)}
                                  onEdit={() => setEditingTask(task)}
                                  onDelete={() => handleDeleteTask(task.id)}
                                  canEdit={canEditContent}
                                  onClaim={handleClaimTask}
                                  onLeaveTask={handleLeaveTaskRequest}
                                  leaveIsImmediate={hasLeadTag}
                                  onMarkDone={handleMarkDone}
                                  currentUser={username}
                                  myId={user?.id}
                                  isGuest={isGuest}
                                  myTags={functionTags || []}
                                  boards={teamBoards}
                                />
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </div>
              ))}
            </div>
          </DragDropContext>

          {/* Completed tasks — archived out of the board via "Mark Done" */}
          <div className="mt-6">
            <button
              onClick={() => setShowCompleted(prev => !prev)}
              className="flex items-center gap-2 px-4 py-2 bg-brand-black-soft hover:bg-brand-black-line border border-brand-black-line rounded-lg font-semibold text-gray-100 transition-colors"
            >
              <ChevronRight size={16} className={`transition-transform ${showCompleted ? 'rotate-90' : ''}`} />
              <CheckCircle size={16} className="text-green-400" />
              Completed
              <span className="text-sm font-normal text-gray-300">({completedTasks.length})</span>
            </button>

            {showCompleted && (
              completedTasks.length === 0 ? (
                <p className="text-sm text-gray-400 mt-3 ml-2">{projectFilter ? 'No completed tasks in this project.' : 'No completed tasks yet.'}</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 mt-3">
                  {completedTasks.map(task => (
                    <div
                      key={task.id}
                      className="bg-white rounded-lg p-3 shadow-sm border-l-4 border-l-green-400"
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <h3 className="font-medium text-gray-800 text-sm">{taskLabel(task)}</h3>
                        {canEditContent && (
                          <button
                            onClick={() => handleDeleteTask(task.id)}
                            className="text-gray-500 hover:text-red-600 shrink-0"
                            title="Delete"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-gray-600">
                        {task.assignee === '__everyone__' ? (
                          <span className="flex items-center gap-1 text-brand-blue-ink font-medium">👥 Everyone</span>
                        ) : isTeamAssignee(task.assignee) ? (
                          <span className="flex items-center gap-1 text-brand-blue-ink font-medium">{teamLabel(task.assignee)}</span>
                        ) : task.assignee && task.assignee !== '__up_for_grabs__' ? (
                          <span className="flex items-center gap-1">
                            <User size={11} />
                            {task.assignee}
                          </span>
                        ) : null}
                        {/* When it was finished — not when it was due. The due
                            date is in the tooltip, and how it compared is the
                            note beside it. Tasks done before the stamp existed
                            have no date to show. */}
                        {task.completedAt && (
                          <span className="flex items-center gap-1" title={task.dueDate ? `Was due ${task.dueDate}` : undefined}>
                            <CheckCircle size={11} className="text-green-500" />
                            Done {prettyDone(task.completedAt)}
                            {daysLate(task.dueDate, task.completedAt) > 0 && (
                              <span className="text-red-600">· {latenessLabel(daysLate(task.dueDate, task.completedAt))}</span>
                            )}
                            {daysLate(task.dueDate, task.completedAt) < 0 && (
                              <span className="text-green-700">· {latenessLabel(daysLate(task.dueDate, task.completedAt))}</span>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </main>
      </div>
      )}
      </ScreenBoundary>

      {trashOpen && (
        <TaskTrash
          scope={sessionTeam ? `owner_team=eq.${encodeURIComponent(sessionTeam)}` : 'owner_team=is.null'}
          boards={tabs.filter(t => !t.type && !t.readOnly)}
          fallbackBoardId={tabs.find(t => !t.type && !t.readOnly)?.id}
          myId={user?.id}
          isLead={hasLeadTag || isLead}
          onClose={() => setTrashOpen(false)}
          onRestored={(row) => setTasksByTab(prev => placeTask(prev, mapTask(row)))}
          onToast={addToast}
        />
      )}

      {guidesOpen && guidesOn && isBoardTab && (
        <BoardGuides boardId={isMain ? null : activeTab} boards={teamBoards} onClose={() => setGuidesOpen(false)} />
      )}

      {/* Add/Edit Task Modal */}
      {(isModalOpen || editingTask) && (
        <TaskModal
          task={editingTask || (prefillAssignee ? { assignee: prefillAssignee } : null)}
          onSave={editingTask ? handleEditTask : handleAddTask}
          onClose={() => {
            setIsModalOpen(false)
            setEditingTask(null)
            setPrefillAssignee('')
          }}
          isLead={canEditContent}
          isTeam={effectiveIsTeam}
          projects={projectList}
          boards={teamBoards}
          showGuides={guidesOn}
          currentBoard={activeTab}
          backToPerson={cameFromPerson}
          onBackToPerson={() => {
            setIsModalOpen(false)
            setEditingTask(null)
            setPrefillAssignee('')
            setViewPersonTasks(cameFromPerson)
            setCameFromPerson('')
          }}
        />
      )}

      {/* Request Task Modal (non-leads) */}
      {isRequestModalOpen && (
        <TaskModal
          task={null}
          onSave={handleRequestTask}
          onClose={() => setIsRequestModalOpen(false)}
          projects={projectList}
          boards={teamBoards}
          showGuides={guidesOn}
          currentBoard={activeTab}
          requestMode
        />
      )}



      </div>
    </div>
      {/* A person's task page covers whatever tab is open. */}
      {textMode.on && textModeAllowed && (
        <TextChangeMode
          screen={viewPersonTasks ? "A person's tasks" : SCREEN_NAMES[activeTab] || tabs.find(t => t.id === activeTab)?.name || activeTab}
          blocked={!viewPersonTasks && PRIVATE_SCREENS.includes(activeTab)}
        />
      )}
    </>
  )
}

export default App
