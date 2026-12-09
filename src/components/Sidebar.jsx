import { useState, useEffect } from 'react'
import { restHeaders } from '../lib/restHeaders'
import { ScrollText, Plus, FolderKanban, Trash2, Menu, X, ClipboardList, ChevronRight, LineChart, MoreVertical, Settings, User, LogOut, Bell, GitBranch, HelpCircle, ClipboardEdit, Play, Pause, Calendar, Shield, Home, Gamepad2, MessageCircle, GraduationCap, Lightbulb, Megaphone, Briefcase, Wallet, TrendingUp, History, Receipt, PenTool, Globe, Sparkles, Ruler, Hammer, Wrench, Zap, FlaskConical, Code, Cable, Bug as BugIcon, UserCog, LayoutGrid, Scale, Construction } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'
import { useFeatures } from '../lib/features'
import { useMessages } from '../contexts/MessagesContext'
import { notifyRequestReviewers } from '../utils/requestRouting'

function Sidebar({ tabs, activeTab, onTabChange, onAddTab, isOpen, onToggle, onlineUsers, isTeamAccount }) {
  const { logout, username, user } = useUser()
  const { canManageOwnTeam, teamFullAccess, isGuest, canEditContent, canRequestContent, hasLeadTag, isCofounder, canViewSpecialControls, canViewOutreachTabs, canViewFinanceTabs, canViewCommsTabs, canViewHardwareTabs, canViewSoftwareTabs } = usePermissions()
  const { addToast } = useToast()
  // Optional features switched off in Settings have no link here.
  const feat = useFeatures()
  const { unreadTotal } = useMessages()
  const extraNav = ['home', 'data', 'attendance', 'frcScouting', 'calendar', 'logs', 'specialControls'].some(k => feat[k])
  const [newTabName, setNewTabName] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  // Boards used to open by default for a visiting team, from when boards were
  // all they had. They have a dashboard now, and a sidebar that opens onto a
  // board list argues with it.
  const [boardsOpen, setBoardsOpen] = useState(false)
  const [dataOpen, setDataOpen] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [navFilter, setNavFilter] = useState(() => localStorage.getItem('scrum-nav-filter') || 'general')
  // Nav mode: 'role' = just your role/division tabs, 'general' = the general app, 'all' = everything.
  const [navModeRaw, setNavMode] = useState(() => localStorage.getItem('scrum-nav-mode') || 'all')
  // Live site always behaves as 'all'; the switcher is local-only for now.
  const navMode = import.meta.env.DEV ? navModeRaw : 'all'

  // Reset all dropdowns when sidebar closes
  useEffect(() => {
    if (!isOpen) {
      setMenuOpen(false)
      setBoardsOpen(false)
      setDataOpen(false)
      setCalendarOpen(false)
      setChatOpen(false)
      setIsAdding(false)
      setNewTabName('')
    }
  }, [isOpen])

  const handleAddTab = (e) => {
    e.preventDefault()
    if (!newTabName.trim()) return
    onAddTab(newTabName.trim())
    setNewTabName('')
    setIsAdding(false)
  }

  const handleRequestBoard = async (e) => {
    e.preventDefault()
    if (!newTabName.trim()) return
    const request = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      type: 'board',
      data: { name: newTabName.trim() },
      requested_by: username,
      requested_by_user_id: user?.id,
      status: 'pending',
    }
    setNewTabName('')
    setIsAdding(false)
    addToast('Board request submitted for approval', 'success')
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
    const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY
    fetch(`${supabaseUrl}/rest/v1/requests`, {
      method: 'POST',
      headers: {
        ...restHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    }).catch(err => console.error('Failed to request board:', err))
    notifyRequestReviewers(request)
  }

  // Comp Day screen lock — determine which tabs are allowed per role

  const systemTabs = tabs.filter(t => t.type === 'scouting' || t.type === 'boards')
  const boardTabs = tabs.filter(t => t.type !== 'home' && t.type !== 'scouting' && t.type !== 'boards' && t.type !== 'data' && t.type !== 'ai-manual' && t.type !== 'frc-scouting' && t.type !== 'messages' && t.type !== 'tasks' && t.type !== 'notebook' && t.type !== 'org-chart' && t.type !== 'suggestions' && t.type !== 'calendar' && t.type !== 'attendance' && t.type !== 'logs' && t.type !== 'user-management' && t.type !== 'schedule' && t.type !== 'workshops' && t.type !== 'special-controls' && t.type !== 'team-scouting-data')
  const isBoardActive = activeTab !== 'home' && activeTab !== 'scouting' && activeTab !== 'boards' && activeTab !== 'data' && activeTab !== 'ai-manual' && activeTab !== 'frc-scouting' && activeTab !== 'messages' && activeTab !== 'tasks' && activeTab !== 'notebook' && activeTab !== 'org-chart' && activeTab !== 'suggestions' && activeTab !== 'calendar' && activeTab !== 'timeline' && activeTab !== 'attendance' && activeTab !== 'team-growth' && !activeTab.startsWith('logs') && activeTab !== 'user-management' && activeTab !== 'profile' && activeTab !== 'requests' && activeTab !== 'schedule' && activeTab !== 'workshops' && activeTab !== 'special-controls' && activeTab !== 'chat-all' && activeTab !== 'chat-alliances' && activeTab !== 'chat-leagues' && activeTab !== 'team-scouting-data' && activeTab !== 'role-spec' && activeTab !== 'log-reach' && activeTab !== 'portfolio' && activeTab !== 'budget-tracker' && activeTab !== 'fundraising' && activeTab !== 'financial-history' && activeTab !== 'expense-requests' && activeTab !== 'comms-announcements' && activeTab !== 'content-studio' && activeTab !== 'website-manager' && activeTab !== 'marketing' && activeTab !== 'hw-design' && activeTab !== 'hw-fabrication' && activeTab !== 'hw-assembly' && activeTab !== 'hw-electrical' && activeTab !== 'testing' && activeTab !== 'design-matrix' && activeTab !== 'sw-design' && activeTab !== 'sw-programming' && activeTab !== 'sw-io' && activeTab !== 'bug-tracker'

  return (
    <>
      {/* Toggle button - visible when sidebar is closed */}
      {!isOpen && (
        <button
          onClick={onToggle}
          className="fixed top-4 left-4 z-50 p-2 bg-white rounded-lg shadow-md"
        >
          <Menu size={20} />
        </button>
      )}

      {/* Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/30 z-30"
          onClick={onToggle}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed top-0 left-0 h-full w-64 bg-white shadow-lg z-40 transform transition-transform duration-300 flex flex-col ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-4 border-b">
          <h2 className="text-lg font-semibold text-gray-700 flex items-center justify-between">
            <span className="flex items-center gap-2">
              <button onClick={onToggle} className="p-1 rounded hover:bg-gray-100 transition-colors">
                <X size={18} className="text-gray-600" />
              </button>
              <FolderKanban className="text-brand-yellow-dark" size={20} />
              Navigation
            </span>
            <button onClick={() => setMenuOpen(true)} className="p-1 rounded hover:bg-gray-100 transition-colors">
              <MoreVertical size={18} className="text-gray-600" />
            </button>
          </h2>
        </div>

        {/* Menu Modal */}
        {menuOpen && (
          <>
            <div className="fixed inset-0 bg-black/30 z-50" />
            <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
              <div className="bg-white rounded-xl shadow-xl p-6 w-64 pointer-events-auto relative">
                <button onClick={() => setMenuOpen(false)} className="absolute top-3 right-3 p-1 rounded hover:bg-gray-100 transition-colors">
                  <X size={16} className="text-gray-600" />
                </button>
                <h3 className="text-sm font-semibold text-gray-500 mb-4 uppercase tracking-wide">Menu</h3>
                <div className="space-y-1">
                  {[
                    { icon: User, label: 'Profile', color: 'text-brand-blue-ink', tab: 'profile' },
                    { icon: Settings, label: 'Settings', color: 'text-brand-silver-dark', tab: 'settings' },
                    ...(feat.orgChart && !isGuest && (!isTeamAccount || teamFullAccess) ? [{ icon: GitBranch, label: 'Org Chart', color: 'text-brand-blue-ink', tab: 'org-chart' }] : []),
                    // A visiting team's controller gets it too, scoped to
                    // their own roster — that is what the account is for.
                    ...(!isGuest && ((!isTeamAccount || teamFullAccess) || canManageOwnTeam) ? [{ icon: Shield, label: 'User Management', color: 'text-brand-gold-ink', tab: 'user-management' }] : []),
                    ...(feat.suggestions ? [{ icon: Lightbulb, label: 'Suggestions', color: 'text-brand-silver-dark', tab: 'suggestions' }] : []),
                    // Local-only, like RoleSpec and Team Pulse — half-built pages
                    // shouldn't be one tap away on the deployed site.
                    ...(feat.specialControls && isCofounder && import.meta.env.DEV ? [{ icon: Construction, label: 'Unfinished Tabs', color: 'text-gray-600', tab: 'unfinished-tabs' }] : []),
                    { icon: LogOut, label: 'Logout', color: 'text-red-600' },
                  ].map(({ icon: Icon, label, color, tab, action }) => (
                    <button
                      key={label}
                      onClick={() => {
                        if (label === 'Logout') {
                          logout()
                          return
                        }
                        setMenuOpen(false)
                        if (tab) {
                          onTabChange(tab)
                          onToggle()
                        }
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-brand-blue/20 transition-colors text-gray-700 text-sm"
                    >
                      <Icon size={18} className={color} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}

        <nav className="px-2 pt-1 pb-2 flex-1 overflow-y-auto">
          <>
          {/* ─── Normal Nav ─── */}
          {/* No rule here — the sidebar header already has a border-b, and the two
              together read as a double line above Home. */}
          {/* Role / Gen / All — filters which nav sections show below.
              Local-only while the role experiences are unfinished. */}
          {import.meta.env.DEV && extraNav && (!isTeamAccount || teamFullAccess) && (
            <div className="flex gap-1 mb-2 bg-gray-100 rounded-xl p-1">
              {[
                { id: 'role', label: 'Role', Icon: UserCog },
                { id: 'general', label: 'Gen', Icon: Home },
                { id: 'all', label: 'All', Icon: LayoutGrid },
              ].map(({ id, label, Icon }) => (
                <button
                  key={id}
                  onClick={() => { setNavMode(id); localStorage.setItem('scrum-nav-mode', id) }}
                  className={`flex-1 flex flex-col items-center gap-0.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors ${
                    navModeRaw === id ? 'bg-white text-gray-700 shadow-sm' : 'text-gray-600 hover:text-gray-800'
                  }`}
                >
                  <Icon size={14} />
                  {label}
                </button>
              ))}
            </div>
          )}
          {import.meta.env.DEV && extraNav && (!isTeamAccount || teamFullAccess) && <hr className="mb-1.5 border-gray-200" />}

          {/* Home Tab */}
          {feat.home && (
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
              activeTab === 'home'
                ? 'bg-brand-yellow text-gray-800'
                : 'hover:bg-brand-blue/30 text-gray-600'
            }`}
            onClick={() => {
              onTabChange('home')
              onToggle()
            }}
          >
            <Home size={16} className="text-brand-yellow-dark" />
            <span className="truncate">Home</span>
          </div>
          )}

          {navMode !== 'role' && (<>
          {/* Chat has no nav tab. */}

          {feat.home && <hr className="my-2 border-gray-200" />}

          {!isGuest && (!isTeamAccount || teamFullAccess) && feat.attendance && <>
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
              activeTab === 'attendance' || activeTab === 'role-spec'
                ? 'bg-brand-yellow text-gray-800'
                : 'hover:bg-brand-blue/30 text-gray-600'
            }`}
            onClick={() => setDataOpen(prev => !prev)}
          >
            <LineChart size={16} className="text-brand-blue-ink" />
            <span className="truncate flex-1">Data</span>
            <ChevronRight
              size={14}
              className={`transition-transform ${dataOpen || activeTab === 'attendance' || activeTab === 'role-spec' ? 'rotate-90' : ''}`}
            />
          </div>

          {(dataOpen || activeTab === 'attendance' || activeTab === 'role-spec') && (
            <div className="ml-4 mt-1 space-y-1">
              {feat.attendance && (
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                  activeTab === 'attendance' ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
                }`}
                onClick={() => {
                  onTabChange('attendance')
                  onToggle()
                }}
              >
                <ChevronRight size={14} className={activeTab === 'attendance' ? 'rotate-90' : ''} />
                <span className="truncate">Attendance</span>
              </div>
              )}
              {/* RoleSpec is local-only for now — import.meta.env.DEV is false
                  in a production build, so it isn't on the deployed site. */}
              {import.meta.env.DEV && (
                <div
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                    activeTab === 'role-spec' ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
                  }`}
                  onClick={() => { onTabChange('role-spec'); onToggle() }}
                >
                  <ChevronRight size={14} className={activeTab === 'role-spec' ? 'rotate-90' : ''} />
                  <span className="truncate">RoleSpec</span>
                </div>
              )}
            </div>
          )}

          </>}

          {/* Only show separator if non-team Data section was rendered (team Data has its own hr) */}
          {!isGuest && (!isTeamAccount || teamFullAccess) && feat.attendance && <hr className="my-2 border-gray-200" />}

          {/* Messages: direct messages, with how many are unread. */}
          {feat.messages && !isGuest && (!isTeamAccount || teamFullAccess) && (
            <>
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  activeTab === 'messages'
                    ? 'bg-brand-yellow text-gray-800'
                    : 'hover:bg-brand-blue/30 text-gray-600'
                }`}
                onClick={() => { onTabChange('messages'); onToggle() }}
              >
                <MessageCircle size={16} className="text-brand-blue-ink" />
                <span className="truncate flex-1">Messages</span>
                {unreadTotal > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center" title={`${unreadTotal} unread`}>
                    {unreadTotal > 99 ? '99+' : unreadTotal}
                  </span>
                )}
              </div>

              <hr className="my-2 border-gray-200" />
            </>
          )}

          {/* Scouting: the FRC Scouting app. Ours only — a visiting team's
              scouts have their own, and the access rule refuses it anyway. */}
          {feat.frcScouting && !isGuest && (!isTeamAccount || teamFullAccess) && (
            <>
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  activeTab === 'frc-scouting'
                    ? 'bg-brand-yellow text-gray-800'
                    : 'hover:bg-brand-blue/30 text-gray-600'
                }`}
                onClick={() => { onTabChange('frc-scouting'); onToggle() }}
              >
                <ClipboardList size={16} className="text-brand-blue-ink" />
                <span className="truncate flex-1">Scouting</span>
              </div>

              <hr className="my-2 border-gray-200" />
            </>
          )}

          {/* Just the Calendar now — a section that holds one page is a
              folder with one file in it. Open to visiting teams too. */}
          {feat.calendar && (
            <>
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  activeTab === 'calendar'
                    ? 'bg-brand-yellow text-gray-800'
                    : 'hover:bg-brand-blue/30 text-gray-600'
                }`}
                onClick={() => { onTabChange('calendar'); onToggle() }}
              >
                <Calendar size={16} className="text-brand-yellow-dark" />
                <span className="truncate flex-1">Calendar</span>
              </div>

              <hr className="my-2 border-gray-200" />
            </>
          )}

          {/* Logs is ours — a visiting team has no outreach, expenses or
              mentor log here, and the access rule already refuses it, so the
              link was one that could only ever bounce. */}
          {feat.logs && !isGuest && (!isTeamAccount || teamFullAccess) && (
            <>
              {/* Logs holds three, so it opens rather than being one page —
                  the same as Data. Open it by the arrow; it also opens itself
                  when you're already on one of its pages. */}
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  activeTab === 'logs-outreach' || activeTab === 'logs-expenses' || activeTab === 'logs-mentor'
                    ? 'bg-brand-yellow text-gray-800'
                    : 'hover:bg-brand-blue/30 text-gray-600'
                }`}
                onClick={() => setLogsOpen(prev => !prev)}
              >
                <ScrollText size={16} className="text-brand-blue-ink" />
                <span className="truncate flex-1">Logs</span>
                <ChevronRight
                  size={14}
                  className={`transition-transform ${logsOpen || activeTab === 'logs-outreach' || activeTab === 'logs-expenses' || activeTab === 'logs-mentor' ? 'rotate-90' : ''}`}
                />
              </div>

              {(logsOpen || activeTab === 'logs-outreach' || activeTab === 'logs-expenses' || activeTab === 'logs-mentor') && (
                <div className="ml-4 mt-1 space-y-1">
                  <div
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                      activeTab === 'logs-outreach' ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
                    }`}
                    onClick={() => { onTabChange('logs-outreach'); onToggle() }}
                  >
                    <ChevronRight size={14} className={activeTab === 'logs-outreach' ? 'rotate-90' : ''} />
                    <span className="truncate">Outreach</span>
                  </div>
                  <div
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                      activeTab === 'logs-expenses' ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
                    }`}
                    onClick={() => { onTabChange('logs-expenses'); onToggle() }}
                  >
                    <ChevronRight size={14} className={activeTab === 'logs-expenses' ? 'rotate-90' : ''} />
                    <span className="truncate">Expenses</span>
                  </div>
                  <div
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                      activeTab === 'logs-mentor' ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
                    }`}
                    onClick={() => { onTabChange('logs-mentor'); onToggle() }}
                  >
                    <ChevronRight size={14} className={activeTab === 'logs-mentor' ? 'rotate-90' : ''} />
                    <span className="truncate">Mentor</span>
                  </div>
                </div>
              )}

              <hr className="my-2 border-gray-200" />
            </>
          )}

          {/* Boards Tab */}
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
              isBoardActive
                ? 'bg-brand-yellow text-gray-800'
                : 'hover:bg-brand-blue/30 text-gray-600'
            }`}
            onClick={() => {
              setBoardsOpen(prev => !prev)
            }}
          >
            <FolderKanban size={16} className="text-brand-blue-ink" />
            <span className="truncate flex-1">Boards</span>
            <ChevronRight
              size={14}
              className={`transition-transform ${boardsOpen || isBoardActive ? 'rotate-90' : ''}`}
            />
          </div>

          {/* Sub-boards */}
          {(boardsOpen || isBoardActive) && <div className="ml-4 mt-1 space-y-1">
            {boardTabs.map((tab) => (
              <div
                key={tab.id}
                className={`group flex items-center justify-between px-3 py-1.5 rounded-lg cursor-pointer transition-colors text-sm ${
                  activeTab === tab.id
                    ? 'bg-brand-blue/40 text-gray-800'
                    : 'hover:bg-brand-blue/20 text-gray-500'
                }`}
                onClick={() => {
                  onTabChange(tab.id)
                  onToggle()
                }}
              >
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <ChevronRight
                    size={14}
                    className={`transition-transform ${activeTab === tab.id ? 'rotate-90' : ''}`}
                  />
                  <span className="truncate">{tab.name}</span>
                </div>
              </div>
            ))}

            {/* Add/Request Board button — hidden for guests */}
            {(canEditContent || canRequestContent) && <div className="pt-1">
              {isAdding ? (
                <form onSubmit={canEditContent ? handleAddTab : handleRequestBoard} className="space-y-2 px-2">
                  <input
                    type="text"
                    value={newTabName}
                    onChange={(e) => setNewTabName(e.target.value)}
                    placeholder="Board name"
                    className="w-full px-3 py-1.5 border rounded-lg text-sm focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
                    autoFocus
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAdding(false)
                        setNewTabName('')
                      }}
                      className="flex-1 px-3 py-1 text-xs border rounded-lg hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-3 py-1 text-xs bg-brand-yellow hover:bg-brand-yellow-dark rounded-lg"
                    >
                      {canEditContent ? 'Create' : 'Request'}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  onClick={() => setIsAdding(true)}
                  className="w-full flex items-center justify-center gap-1 px-3 py-1.5 bg-brand-blue/30 hover:bg-brand-blue/50 rounded-lg transition-colors text-gray-800 font-medium text-sm"
                >
                  <Plus size={14} />
                  {canEditContent ? 'Add Board' : 'Request Board'}
                </button>
              )}
            </div>}
          </div>}

          </>)}

          {(!isTeamAccount || teamFullAccess) && navMode !== 'role' && <>

          {/* Requests is not a nav item — it's the row under the notification
              bell, so there's one way in for everyone. */}

          {canViewSpecialControls && feat.specialControls && (
            <>
              <hr className="my-2 border-gray-200" />

              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  activeTab === 'special-controls'
                    ? 'bg-brand-yellow text-gray-800'
                    : 'hover:bg-brand-blue/30 text-gray-600'
                }`}
                onClick={() => {
                  onTabChange('special-controls')
                  onToggle()
                }}
              >
                <Gamepad2 size={16} className="text-brand-yellow-dark" />
                <span className="truncate">Special Controls</span>
              </div>

              <hr className="my-2 border-gray-200" />
            </>
          )}
          </>}

          {/* In-the-works role tabs always sit at the BOTTOM of the nav. */}
          {(!isTeamAccount || teamFullAccess) && (<>
          {navMode !== 'general' && (<>
          {/* Unfinished role tabs live under Special Controls until they're ready. */}
          </>)}
          </>)}
          </>
        </nav>

        {/* Online Now */}
        {feat.onlineNow && onlineUsers && onlineUsers.length > 0 && (
          <div className="px-4 py-3 border-t">
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Online Now</h3>
            <div className="space-y-1.5">
              {onlineUsers.map((user) => (
                <div key={user.username} className="flex items-center gap-2 text-sm text-gray-600">
                  <span className="w-2 h-2 rounded-full bg-green-400 shrink-0" />
                  <span className="truncate">{user.username}</span>
                </div>
              ))}
            </div>
          </div>
        )}

      </aside>
    </>
  )
}

export default Sidebar
