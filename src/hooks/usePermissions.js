import { useUser } from '../contexts/UserContext'
import { isHomeTeamNumber } from '../data/team'
import { LEAD_TAGS } from '../lib/leadTags'
import { hasPermission } from '../lib/permissionRules'
import { useSavedPermissions } from '../lib/positionPermissions'

// A new "can..." flag below needs an entry in lib/permissionRules.js too, the
// list Admins see in Settings › Position permissions (orgRoles.test.mjs checks).

// Account administration: resetting a password, creating someone's login,
// deleting a member. These go through the admin-* edge functions, which check
// the same list server-side (ADMIN_TAGS in supabase/functions/_shared/
// adminAuth.ts). The two MUST match: when they drifted, a Programming Lead
// was shown the buttons and every click came back "Only leads can reset
// passwords". The server also keeps a student lead's hands off a mentor's,
// co-founder's or team's login; those clicks come back with a reason.
export const ACCOUNT_ADMIN_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Business Lead', 'Technical Lead',
  'Programming Lead', 'Co-Project Manager', 'Co-Business Lead', 'Co-Technical Lead', 'Co-Programming Lead', 'Presentation Lead']

// Same rule as canAddEvents below, but computed from a raw function_tags array
// so callers can re-check against a freshly-fetched profile (not cached state).
// Team accounts / permanent co-founders are handled by the caller. `saved` is
// what the Admins changed (lib/positionPermissions.js).
export function canAddEventsFromTags(functionTags, saved) {
  return hasPermission(functionTags, 'calendarEvents', saved)
}

// Roles only a senior lead (one of these) may give or take away, from anyone
// including themselves. Must match SENIOR_TAGS in server/functions.js.
// Team Lead is the student team captain, senior like the adults.
export const SENIOR_TAGS = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead']

export function usePermissions() {
  const { username, isLead, user, role, secondaryRoles, authorityTier, isAuthorityAdmin, functionTags, isTeam, isTeamController, teamFullAccess, teamNumber } = useUser()
  const teamSaved = useSavedPermissions()

  // Tier is auto-derived from roles (set by UserManagement on role change).
  const tier = authorityTier || 'guest'

  const isGuest = tier === 'guest' && !isTeam

  // Co-Founder comes only from the tag, never from a name or an address.
  const isCofounder = !!(functionTags && functionTags.includes('Co-Founder'))

  // Outreach is excluded from Special Controls; a lead who also holds Outreach
  // keeps it.
  const hasOutreachRole = !!(functionTags && functionTags.includes('Outreach'))
  const hasFinanceRole = !!(functionTags && functionTags.includes('Finance'))
  const hasCommsRole = !!(functionTags && functionTags.includes('Communications'))
  // Technical department: Building/Assembly ('Assembly/Building'), Electrical
  // ('Wiring'), CAD and Pit Crew. The tags are the stored ones (orgRoles.js).
  const hasHardwareRole = !!(functionTags && ['CAD', 'Assembly/Building', 'Wiring', 'Pit Crew'].some(r => functionTags.includes(r)))
  const hasProgrammingRole = !!(functionTags && functionTags.includes('Programming'))
  const hasScoutingRole = !!(functionTags && functionTags.includes('Scouting'))

  // Lead: any lead-level role tag (Co-Founder, Mentor, Coach, Project Manager, etc.)
  // A sister team's coach is a lead ON THEIR OWN TEAM. Their account is the
  // team account, so they hold no Radical role tag and every lead check said
  // no — which is why Jason could sign in and do almost nothing.
  //
  // This grants the ability, never the reach: the data every one of these
  // flags acts on is already filtered to their own team, so "lead" here means
  // lead of thirteen people, not lead of ours. Deliberately requires
  // full_access, so an ordinary visiting team's coach gains nothing.
  const isSisterCoach = !!(isTeamController && teamFullAccess)

  const hasLeadTag = isCofounder
    || isSisterCoach
    || (functionTags && functionTags.some(t => LEAD_TAGS.includes(t)))

  // Division oversight: a Business Lead gets everything the business roles get,
  // a Technical Lead everything the technical roles get, and the whole-team
  // leads (Co-Founder / Project Manager / Mentor / Coach) get both sides.
  const isBusinessLead = !!(functionTags && functionTags.includes('Business Lead'))
  const isTechnicalLead = !!(functionTags && functionTags.includes('Technical Lead'))
  const isProgrammingLead = !!(functionTags && functionTags.includes('Programming Lead'))
  // A sister coach creates their own team's accounts — otherwise they can see
  // a roster they cannot add anyone to. The edge function still checks the
  // caller's own tags server-side, so this only opens the button.
  const canAdminAccounts = isCofounder || isSisterCoach
    || !!(functionTags && functionTags.some(t => ACCOUNT_ADMIN_TAGS.includes(t)))

  // A visiting team's controller runs their own roster and nothing else. They
  // are not a Radical lead and must never be treated as one: this is a
  // separate permission, deliberately not folded into canAdminAccounts, so no
  // existing check accidentally starts letting them through.
  // A Project Manager (or Team Lead) on a visiting team runs that team's
  // roster the same as its controller account does: adds people to their
  // own team, and only their own. On Radical this changes nothing — Radical
  // leads already have the whole of User Management.
  const isTeamLead = !!(functionTags && ['Project Manager', 'Team Lead'].some(t => functionTags.includes(t)))
  const onVisitingTeam = !!(teamNumber && !isHomeTeamNumber(teamNumber))
  const canManageOwnTeam = !!isTeamController || (onVisitingTeam && isTeamLead && !isTeam)

  // May one of their positions do this: the usual rule, with what our Admins
  // changed over it (lib/permissionRules.js). Visiting teams, team logins and
  // guests keep the usual rule, as on the server (server/teamScope.js).
  const usualOnly = onVisitingTeam || isTeam || isGuest || !!(functionTags && functionTags.includes('Guest'))
  const may = (key) => hasPermission(functionTags, key, usualOnly ? {} : teamSaved)

  const isFullLead = isCofounder || !!(functionTags && ['Team Lead', 'Project Manager', 'Mentor', 'Coach'].some(t => functionTags.includes(t)))
  // Timeline: leads, mentors and coaches pin the notes; anyone holding a
  // role can comment. Guest and Team aren't roles — they're account kinds.
  const roleTags = (functionTags || []).filter(t => t !== 'Guest' && t !== 'Team')
  const hasAnyRole = roleTags.length > 0

  const businessAccess = isBusinessLead || isFullLead
  // Technical Lead oversees HARDWARE only — software/programming is its own
  // thing and stays with the Programming role and the whole-team leads.
  const hardwareAccess = isTechnicalLead || isFullLead
  const softwareAccess = isProgrammingLead || isFullLead

  return {
    tier,
    isGuest,
    isCofounder,
    // Gives and takes Co-Founder, Mentor and Coach (server/profiles-rule.js).
    isSeniorLead: !isTeam && (role === 'lead' || !!(functionTags && functionTags.some(t => SENIOR_TAGS.includes(t)))),
    hasLeadTag,
    // The team's own settings (feature switches, the home screen, the menu
    // order): a lead of the team, ours or a visiting team's for its own copy
    // ('feature_switches@1234', teamDoc.js); never a team login or a guest.
    // Same rule as server/teamDocs.js. Our Admins can change which positions.
    canEditTeamSettings: !isTeam && !isGuest && (role === 'lead' || may('teamSettings')),
    // The team's wording for its roles: each team keeps its own copy, so a
    // visiting team's leads edit theirs (server/teamDocs.js role_descriptions).
    canEditRoleDescriptions: !isTeam && (isSisterCoach || may('roleDescriptions')),
    // The groups a new message can go to: Admins (the Co-Founder tag), not
    // every lead, unless an Admin ticked others. Same rule as
    // server/teamDocs.js message_groups.
    canEditMessageGroups: !isGuest && !isTeam && may('messageGroups'),
    // What each position can do: Admins on our own team only, and never
    // anything an Admin can untick. Same rule as server/teamDocs.js
    // position_permissions.
    canEditPermissions: isCofounder && !isGuest && !functionTags.includes('Guest') && !isTeam && !functionTags.includes('Team') && !onVisitingTeam,
    // Announcements, and anyone's polls, on the home page. Same rule as
    // server/announcementRules.js and server/pollRules.js.
    canManageAnnouncements: !isTeam && (isSisterCoach || may('announcements')),
    canManagePolls: !isTeam && (isSisterCoach || may('polls')),
    // The Org Chart's own positions, groups and order: Admins too. Same rule
    // as server/teamDocs.js org_chart.
    canEditOrgChart: isCofounder && !isGuest && !isTeam,
    // How often each person opens the app: Admins on our own team only. Same
    // rule as server/appVisits.js reportRefusal.
    canViewAppVisits: isCofounder && !isGuest && !functionTags.includes('Guest') && !isTeam && !functionTags.includes('Team') && !onVisitingTeam,
    // Who voted for what on an anonymous poll that says they can look: Admins
    // and Team Leads, not the other leads. Same rule as server/pollRules.js
    // pollVoters, which decides; this only shows the button.
    canSeePollVoters: !!(functionTags && ['Co-Founder', 'Team Lead'].some(t => functionTags.includes(t))) && !isGuest && !functionTags.includes('Guest') && !isTeam && !functionTags.includes('Team'),

    // View permissions (all tiers including guest)
    canViewBoards: true,
    canViewOrgChart: !isGuest,
    canViewAIManual: true,

    // Teammate (non-guest, non-lead) — request-based workflow
    canRequestContent: !isGuest && !hasLeadTag && !isTeam,
    canRequestRoles: !isGuest && !hasLeadTag && !isTeam,

    // Teammate + Lead tags (non-guest)
    // Chat is closed to everyone but co-founders for now.
    canUseChat: isCofounder,
    canDeleteOwnMessages: !isGuest,
    canViewOwnAttendance: !isGuest,
    canSubmitSuggestions: true,
    canDragOwnTask: !isGuest,
    canImport: !isGuest,

    // Lead tags (Co-Founder, Mentor, Coach, Project Manager, Business Lead, Technical Lead)
    // Team accounts can also edit their own boards directly
    canEditContent: hasLeadTag || isTeam,
    canAddTimelineNotes: hasLeadTag,
    canCommentTimeline: !isTeam && (hasAnyRole || hasLeadTag),
    canReviewRequests: hasLeadTag,
    canPauseMuteChat: hasLeadTag,
    // Leads see and tidy everyone's outreach and expense log rows.
    canManageLogs: hasLeadTag,
    canApproveQuotes: hasLeadTag,
    canManageUsers: hasLeadTag,
    canAdminAccounts,
    canManageOwnTeam,
    // A sister team runs the whole app. Exposed here because the sidebar and
    // the tab rules both ask, and reading it from two different hooks is how
    // they end up disagreeing.
    teamFullAccess: !!teamFullAccess,
    isSisterCoach,
    isTeamLead,
    myTeamNumber: teamNumber,
    canDragAnyTask: hasLeadTag || isTeam,
    canDeleteAnyMessage: hasLeadTag,
    canChangeRoles: hasLeadTag,
    canViewAllAttendance: hasLeadTag,
    // Taking and changing attendance is narrower than seeing it: the Project
    // Manager and Business Lead and their co-leads (lib/attendanceRoles.js),
    // unless an Admin changed it.
    canRecordAttendance: may('attendance'),
    canOverrideAttendance: may('attendance'),

    // The team's Co-Founders (see lib/cofounders.js). What they approve goes
    // to the suggestion agent.
    canReviewSuggestions: isCofounder,

    // Functional roles (Outreach, Finance) don't get Special Controls; a lead
    // who also holds one of those roles keeps it.
    canViewSpecialControls: !isGuest && (hasLeadTag || (!hasOutreachRole && !hasFinanceRole && !hasCommsRole && !hasHardwareRole && !hasProgrammingRole && !hasScoutingRole)),

    // Outreach can put events on the calendar directly instead of filing a
    // request. Adding events is the ONLY thing the role unlocks — editing and
    // deleting events, and every other kind of content, stay with leads. The
    // same goes for any position an Admin ticks for it.
    canAddEvents: isSisterCoach || isTeam || may('calendarEvents'),

    // Finance-only tabs, and who reviews expense requests.
    canViewFinanceTabs: hasFinanceRole || businessAccess,
    canViewCommsTabs: hasCommsRole || businessAccess,

    // Meeting recorder lives on the PM dashboard.
    canRunMeetings: (functionTags && functionTags.includes('Project Manager')) || isCofounder,
    canViewHardwareTabs: hasHardwareRole || hardwareAccess,
    canViewSoftwareTabs: hasProgrammingRole || softwareAccess,
    // Programming Lead reviews software-side requests.
    isProgrammingLead,
    businessDivisionAccess: businessAccess,
    hardwareDivisionAccess: hardwareAccess,
    softwareDivisionAccess: softwareAccess,
    // The season budget is the Business Lead's number to enter (co-founders can too).
    canSetBudget: (functionTags && functionTags.includes('Business Lead')) || isCofounder,
    canReviewExpenseRequests: hasFinanceRole || hasLeadTag,

    // Log Reach and Portfolio belong to Outreach and nobody else.
    canViewOutreachTabs: hasOutreachRole || businessAccess,

    // An Outreach member's Requests tab carries event requests and nothing else.
    outreachEventRequestsOnly: hasOutreachRole && !hasLeadTag,

    // Legacy compat
    role,
    secondaryRoles,
    isElevated: hasLeadTag,
  }
}
