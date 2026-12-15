import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { restHeaders } from '../lib/restHeaders'
import { ScrollText, Plus, FolderKanban, ClipboardList, ChevronRight, ChevronsRight, ChevronsLeft, LineChart, CalendarCheck, Settings, User, LogOut, GitBranch, Calendar, Shield, Home, Gamepad2, MessageCircle, Lightbulb, UserCog, LayoutGrid, Construction, Sparkles } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'
import { useFeatures } from '../lib/features'
import { ChangelogModal } from './ChangelogPopup'
import { LATEST_VERSION } from '../data/changelog'
import { NAV_ITEMS, NAV_FOOT_ITEMS, useNavPositions, hasPlaces, arrange } from '../lib/navOrder'
import { useMessages } from '../contexts/MessagesContext'
import { notifyRequestReviewers } from '../utils/requestRouting'

// The navigation: a rail of icons down the left edge that is always there.
//
// Pointing at it with a mouse widens it over the page to show each icon's
// name; moving away narrows it again. On a touch screen, where there is no
// pointing, the arrows at the top do the same. There is no menu button: every
// page keeps a 56px column free for the rail (the spacer below), so nothing on
// a page sits under it.
//
// Widening it also lists the boards, if all of them fit without scrolling. If
// not, the list starts closed and pressing Boards opens it.
//
// What's New, Profile, Settings, the Org Chart, User Management, Suggestions and Log out
// used to be behind a three-dot menu. They are icons at the foot of the rail.

const SYSTEM_TYPES = ['home', 'boards', 'ai-manual', 'frc-scouting', 'messages', 'tasks', 'org-chart', 'suggestions', 'calendar', 'attendance', 'logs', 'user-management', 'special-controls']
// Every page that is not a board, so the Boards icon lights up only on boards.
const NOT_BOARDS = ['home', 'boards', 'ai-manual', 'frc-scouting', 'messages', 'tasks', 'org-chart', 'suggestions', 'calendar', 'timeline', 'attendance', 'user-management', 'profile', 'settings', 'requests', 'special-controls', 'chat-all', 'chat-alliances', 'chat-leagues', 'role-spec', 'unfinished-tabs', 'log-reach', 'portfolio', 'budget-tracker', 'fundraising', 'financial-history', 'expense-requests', 'comms-announcements', 'content-studio', 'website-manager', 'marketing', 'hw-design', 'hw-fabrication', 'hw-assembly', 'hw-electrical', 'testing', 'design-matrix', 'sw-design', 'sw-programming', 'sw-io', 'bug-tracker']

// One row of the rail: the icon is always in the same place, in the 56px
// that shows when narrow; the name and anything after it show when wide.
function Item({ wide, icon: Icon, label, active, onClick, badge, iconClass = 'text-brand-blue-ink', trailing, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={wide ? undefined : label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`relative w-full h-10 flex items-center rounded-lg transition-colors text-left ${
        active ? 'bg-brand-yellow text-gray-800' : danger ? 'text-gray-600 hover:bg-red-50' : 'text-gray-600 hover:bg-brand-blue/30'
      }`}
    >
      <span className="w-10 shrink-0 flex items-center justify-center">
        <Icon size={18} className={danger ? 'text-red-600' : iconClass} />
      </span>
      {wide && <span className="truncate flex-1 text-sm pr-2">{label}</span>}
      {wide && trailing}
      {badge > 0 && (
        <span
          className={`min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center ${wide ? 'mr-2' : 'absolute top-0.5 right-0.5'}`}
          title={`${badge} unread`}
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  )
}

function SubItem({ label, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors text-sm text-left ${
        active ? 'bg-brand-blue/40 text-gray-800' : 'hover:bg-brand-blue/20 text-gray-500'
      }`}
    >
      <ChevronRight size={14} className={`shrink-0 transition-transform ${active ? 'rotate-90' : ''}`} />
      <span className="truncate">{label}</span>
    </button>
  )
}

const Rule = () => <hr className="my-1.5 border-gray-200" />


function Sidebar({ tabs, activeTab, onTabChange, onAddTab, onlineUsers, isTeamAccount }) {
  const { logout, username, user } = useUser()
  const { canManageOwnTeam, teamFullAccess, isGuest, canEditContent, canRequestContent, isCofounder, canViewSpecialControls } = usePermissions()
  const { addToast } = useToast()
  // Optional features switched off in Settings have no icon here.
  const feat = useFeatures()
  const navPositions = useNavPositions()
  const { unreadTotal } = useMessages()
  const extraNav = ['home', 'attendance', 'frcScouting', 'calendar', 'logs', 'specialControls'].some(k => feat[k])
  const [newTabName, setNewTabName] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [showChangelog, setShowChangelog] = useState(false)
  // Wide when the mouse is over it, or when the arrows opened it (touch).
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const wide = hovered || pinned
  const [boardsOpen, setBoardsOpen] = useState(false)
  // True while the list of boards is open only to see whether it fits.
  const [checkingFit, setCheckingFit] = useState(false)
  const navRef = useRef(null)
  const [logsOpen, setLogsOpen] = useState(false)
  // Nav mode: 'role' = just your role/division tabs, 'general' = the general app, 'all' = everything.
  const [navModeRaw, setNavMode] = useState(() => localStorage.getItem('scrum-nav-mode') || 'all')
  // Live site always behaves as 'all'; the switcher is local-only for now.
  const navMode = import.meta.env.DEV ? navModeRaw : 'all'

  // Narrow again: close what only makes sense wide.
  useEffect(() => {
    if (!wide) {
      setBoardsOpen(false)
      setLogsOpen(false)
      setIsAdding(false)
      setNewTabName('')
    }
  }, [wide])

  // Go to a page. The rail narrows so the page is not left covered: on a
  // touch screen nothing else would close it.
  const go = (tab) => {
    onTabChange(tab)
    setPinned(false)
    setHovered(false)
  }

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

  const boardTabs = tabs.filter(t => !SYSTEM_TYPES.includes(t.type))
  const isBoardActive = !NOT_BOARDS.includes(activeTab) && !activeTab.startsWith('logs')
  const isLogsActive = activeTab === 'logs-outreach' || activeTab === 'logs-expenses'
  const member = !isGuest && (!isTeamAccount || teamFullAccess)

  // Just widened: open the boards to measure them. Already open means the
  // narrow Boards icon was pressed, and that opens the list, fit or not. Only
  // `wide` is watched, so a list closed by hand stays closed until next time.
  useLayoutEffect(() => {
    if (wide && !boardsOpen && boardTabs.length > 0) {
      setBoardsOpen(true)
      setCheckingFit(true)
    }
  }, [wide])

  // Close them again if the menu would have to scroll. Both are layout effects,
  // which run before the screen is painted, so a list that is too long never
  // flashes.
  useLayoutEffect(() => {
    if (!checkingFit) return
    const nav = navRef.current
    if (nav && nav.scrollHeight > nav.clientHeight) setBoardsOpen(false)
    setCheckingFit(false)
  }, [checkingFit])

  return (
    <>
      {/* The column every page leaves free for the rail. */}
      <div className="w-14 shrink-0" aria-hidden="true" />

      {/* Touch: tapping the page closes the widened rail. */}
      {pinned && <div className="fixed inset-0 bg-black/30 z-30" onClick={() => setPinned(false)} />}

      <aside
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHovered(true) }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHovered(false) }}
        className={`fixed top-0 left-0 h-full z-40 flex flex-col bg-white border-r border-gray-200 transition-[width] duration-200 overflow-hidden ${
          wide ? 'w-64 shadow-xl' : 'w-14'
        }`}
        style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Navigation"
      >
        <div className="px-2 pt-2 pb-1">
          <button
            type="button"
            onClick={() => setPinned(p => !p)}
            title={wide ? 'Narrow the menu' : 'Show the names'}
            aria-label={wide ? 'Narrow the menu' : 'Show the names'}
            aria-expanded={wide}
            className="w-full h-10 flex items-center rounded-lg text-gray-600 hover:bg-gray-100 transition-colors"
          >
            <span className="w-10 shrink-0 flex items-center justify-center">
              {pinned ? <ChevronsLeft size={18} /> : <ChevronsRight size={18} />}
            </span>
            {wide && <span className="truncate flex-1 text-left text-sm font-semibold text-gray-700">Limitless Scrum</span>}
          </button>
        </div>

        <nav ref={navRef} className="nav-rail-scroll px-2 pb-2 flex-1 overflow-y-auto overflow-x-hidden space-y-0.5">
          {/* Role / Gen / All — filters which nav sections show below.
              Local-only while the role experiences are unfinished. */}
          {import.meta.env.DEV && wide && extraNav && (!isTeamAccount || teamFullAccess) && (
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

          {/* The items, in the order the team's admins chose in Settings
              (navOrder.js); none chosen: the usual order, with its rules. */}
          {(() => {
            const inRole = navMode === 'role'
            const entries = {
              home: feat.home && (
                <Item wide={wide} icon={Home} label="Home" iconClass="text-brand-yellow-dark" active={activeTab === 'home'} onClick={() => go('home')} />
              ),
              // Attendance: members, or a team running the full app.
              attendance: !inRole && member && feat.attendance && (
                <Item wide={wide} icon={CalendarCheck} label="Attendance" active={activeTab === 'attendance'} onClick={() => go('attendance')} />
              ),
              // RoleSpec is local-only for now: import.meta.env.DEV is false
              // in a production build, so it isn't on the deployed site.
              'role-spec': !inRole && member && feat.attendance && import.meta.env.DEV && (
                <Item wide={wide} icon={LineChart} label="RoleSpec" active={activeTab === 'role-spec'} onClick={() => go('role-spec')} />
              ),
              // Messages: direct messages, with how many are unread. Not for
              // guests or team logins: they can't send or receive (server/dm.js).
              messages: !inRole && feat.messages && !isGuest && !isTeamAccount && (
                <Item wide={wide} icon={MessageCircle} label="Messages" active={activeTab === 'messages'} onClick={() => go('messages')} badge={unreadTotal} />
              ),
              // Scouting: the FRC Scouting app. Ours only: a visiting team's
              // scouts have their own, and the access rule refuses it anyway.
              scouting: !inRole && feat.frcScouting && member && (
                <Item wide={wide} icon={ClipboardList} label="Scouting" active={activeTab === 'frc-scouting'} onClick={() => go('frc-scouting')} />
              ),
              // Open to visiting teams too.
              calendar: !inRole && feat.calendar && (
                <Item wide={wide} icon={Calendar} label="Calendar" iconClass="text-brand-yellow-dark" active={activeTab === 'calendar'} onClick={() => go('calendar')} />
              ),
              // Logs holds two pages, so it opens rather than being one. Ours
              // only: a visiting team has no outreach or expenses here.
              logs: !inRole && feat.logs && member && (
              <>
                <Item
                  wide={wide}
                  icon={ScrollText}
                  label="Logs"
                  active={isLogsActive}
                  onClick={() => { if (wide) setLogsOpen(o => !o); else { setPinned(true); setLogsOpen(true) } }}
                  trailing={<ChevronRight size={14} className={`mr-2 shrink-0 transition-transform ${logsOpen ? 'rotate-90' : ''}`} />}
                />
                {wide && logsOpen && (
                  <div className="ml-4 space-y-1">
                    <SubItem label="Outreach" active={activeTab === 'logs-outreach'} onClick={() => go('logs-outreach')} />
                    <SubItem label="Expenses" active={activeTab === 'logs-expenses'} onClick={() => go('logs-expenses')} />
                  </div>
                )}
              </>
              ),
              // Boards: the list is under the icon when the rail is wide, open
              // from the start if it all fits (the layout effects above);
              // pressing Boards opens or closes it. Its text must not wrap: it
              // is measured while the rail is still widening.
              boards: !inRole && (
                <>
            <Item
                  wide={wide}
              icon={FolderKanban}
              label="Boards"
              active={isBoardActive}
              onClick={() => { if (wide) setBoardsOpen(o => !o); else { setPinned(true); setBoardsOpen(true) } }}
              trailing={<ChevronRight size={14} className={`mr-2 shrink-0 transition-transform ${boardsOpen ? 'rotate-90' : ''}`} />}
            />
            {wide && boardsOpen && (
              <div className="ml-4 space-y-1">
                {boardTabs.map((tab) => (
                  <SubItem key={tab.id} label={tab.name} active={activeTab === tab.id} onClick={() => go(tab.id)} />
                ))}

                {/* Add/Request Board — hidden for guests */}
                {(canEditContent || canRequestContent) && (
                  <div className="pt-1">
                    {isAdding ? (
                      <form onSubmit={canEditContent ? handleAddTab : handleRequestBoard} className="space-y-2 px-2">
                        <input
                          type="text"
                          value={newTabName}
                          onChange={(e) => setNewTabName(e.target.value)}
                          placeholder="Board name"
                          className="w-full px-3 py-1.5 border border-gray-300 bg-white text-gray-800 rounded-lg text-sm focus:ring-2 focus:ring-brand-blue-ink focus:border-transparent"
                          autoFocus
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => { setIsAdding(false); setNewTabName('') }}
                            className="flex-1 px-3 py-1 text-xs text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="flex-1 px-3 py-1 text-xs text-brand-black bg-brand-yellow hover:bg-brand-yellow-dark rounded-lg"
                          >
                            {canEditContent ? 'Create' : 'Request'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        onClick={() => { setIsAdding(true); setPinned(true) }}
                        className="w-full flex items-center justify-center gap-1 px-3 py-1.5 bg-brand-blue/30 hover:bg-brand-blue/50 rounded-lg transition-colors text-gray-800 font-medium text-sm whitespace-nowrap"
                      >
                        <Plus size={14} />
                        {canEditContent ? 'Add Board' : 'Request Board'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
                </>
              ),
              // Requests is not a nav item: it's the row under the notification
              // bell, so there's one way in for everyone.
              'special-controls': (!isTeamAccount || teamFullAccess) && !inRole && canViewSpecialControls && feat.specialControls && (
                <Item wide={wide} icon={Gamepad2} label="Special Controls" iconClass="text-brand-yellow-dark" active={activeTab === 'special-controls'} onClick={() => go('special-controls')} />
              ),
            }
            // The usual look's dividers: above Boards, and above Special Controls.
            const ruleBefore = { boards: feat.home || extraNav || feat.messages, 'special-controls': true }
            // Only this part's places count: reordering the lower part
            // leaves this one looking as usual.
            const custom = hasPlaces(navPositions, NAV_ITEMS)
            return arrange(NAV_ITEMS.map((i) => i.id), navPositions)
              .filter((id) => entries[id])
              .map((id) => (
                <div key={id} className="space-y-0.5">
                  {!custom && ruleBefore[id] && <Rule />}
                  {entries[id]}
                </div>
              ))
          })()}
        </nav>

        {/* Online Now: names need the room, so only when wide. The heading
            neither wraps nor overflows (which would add a sideways scrollbar)
            while the rail widens: either would take height from the boards
            just as they are measured. */}
        {wide && feat.onlineNow && onlineUsers && onlineUsers.length > 0 && (
          <div className="px-4 py-3 border-t border-gray-200 max-h-40 overflow-y-auto">
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 whitespace-nowrap overflow-hidden">Online Now</h3>
            <div className="space-y-1.5">
              {onlineUsers.map((u) => (
                <div key={u.username} className="flex items-center gap-2 text-sm text-gray-600">
                  <span className="w-2 h-2 rounded-full bg-green-400 shrink-0" />
                  <span className="truncate">{u.username}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* You and the app: what the three-dot menu used to hold. In the
            order the team's admins chose for this part (navOrder.js); Log
            out is always last, so it is always in the same place. */}
        <div className="px-2 py-2 border-t border-gray-200 space-y-0.5">
          {(() => {
            const entries = {
              'org-chart': feat.orgChart && member && (
                <Item wide={wide} icon={GitBranch} label="Org Chart" active={activeTab === 'org-chart'} onClick={() => go('org-chart')} />
              ),
              // A visiting team's controller gets it too, scoped to their own
              // roster — that is what the account is for.
              'user-management': !isGuest && ((!isTeamAccount || teamFullAccess) || canManageOwnTeam) && (
                <Item wide={wide} icon={Shield} label="User Management" iconClass="text-brand-gold-ink" active={activeTab === 'user-management'} onClick={() => go('user-management')} />
              ),
              suggestions: feat.suggestions && (
                <Item wide={wide} icon={Lightbulb} label="Suggestions" iconClass="text-brand-silver-dark" active={activeTab === 'suggestions'} onClick={() => go('suggestions')} />
              ),
              // Local-only, like RoleSpec and Team Pulse — half-built pages
              // shouldn't be one tap away on the deployed site.
              'unfinished-tabs': feat.specialControls && isCofounder && import.meta.env.DEV && (
                <Item wide={wide} icon={Construction} label="Unfinished Tabs" iconClass="text-gray-600" active={activeTab === 'unfinished-tabs'} onClick={() => go('unfinished-tabs')} />
              ),
              // Every What's New entry; the popup shows each version only once.
              'whats-new': (
                <Item
                  wide={wide} icon={Sparkles} label="What's New" iconClass="text-brand-silver-dark"
                  trailing={<span className="text-[10px] text-gray-400 pr-2">v{LATEST_VERSION}</span>}
                  onClick={() => { setShowChangelog(true); setPinned(false); setHovered(false) }}
                />
              ),
              profile: (
                <Item wide={wide} icon={User} label="Profile" active={activeTab === 'profile'} onClick={() => go('profile')} />
              ),
              settings: (
                <Item wide={wide} icon={Settings} label="Settings" iconClass="text-brand-silver-dark" active={activeTab === 'settings'} onClick={() => go('settings')} />
              ),
            }
            return arrange(NAV_FOOT_ITEMS.map((i) => i.id), navPositions)
              .filter((id) => entries[id])
              .map((id) => <div key={id}>{entries[id]}</div>)
          })()}
          <Item wide={wide} icon={LogOut} label="Log out" danger onClick={() => logout()} />
        </div>
      </aside>
      {showChangelog && <ChangelogModal onClose={() => setShowChangelog(false)} />}
    </>
  )
}

export default Sidebar
