import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ScrollText,FolderKanban, ClipboardList, ChevronRight, ChevronsRight, ChevronsLeft, LineChart, CalendarCheck, Settings, User, LogOut, GitBranch, Calendar, Shield, Home, Gamepad2, MessageCircle, Lightbulb, UserCog, LayoutGrid, Construction, Sparkles, Briefcase, Activity } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useFeatures } from '../lib/features'
import { ChangelogModal } from './ChangelogPopup'
import { LATEST_VERSION } from '../data/changelog'
import { NAV_ITEMS, NAV_FOOT_ITEMS, useNavPositions, hasPlaces, arrange } from '../lib/navOrder'
import { useMessages } from '../contexts/MessagesContext'

// The navigation: a rail of icons down the left edge that is always there.
//
// Pointing at it with a mouse widens it over the page to show each icon's
// name; moving away narrows it again. On a touch screen, where there is no
// pointing, the arrows at the top do the same. There is no menu button: every
// page keeps a 56px column free for the rail (the spacer below), so nothing on
// a page sits under it.
//
// Pressing Boards opens the Main board. Widening the rail also lists the
// boards, if all of them fit without scrolling. If not, the list starts closed
// and the arrow beside Boards opens it.
//
// On a short screen Online Now is hidden unless there is room to spare, then all
// the icons move closer together, only as far as needed for every one to show.
// If they can't all fit even so, the rail scrolls, with Boards kept in view.
//
// What's New, Profile, Settings, the Org Chart, User Management, Suggestions and Log out
// used to be behind a three-dot menu. They are icons at the foot of the rail,
// with Analytics for Admins.

const SYSTEM_TYPES = ['home', 'boards', 'ai-manual', 'frc-scouting', 'messages', 'office', 'tasks', 'org-chart', 'suggestions', 'calendar', 'attendance', 'logs', 'user-management', 'special-controls']
// Every page that is not a board, so the Boards icon lights up only on boards.
const NOT_BOARDS = ['home', 'boards', 'ai-manual', 'frc-scouting', 'messages', 'office', 'tasks', 'org-chart', 'suggestions', 'analytics', 'calendar', 'timeline', 'attendance', 'user-management', 'profile', 'settings', 'requests', 'special-controls', 'chat-all', 'chat-alliances', 'chat-leagues', 'role-spec', 'unfinished-tabs', 'log-reach', 'portfolio', 'budget-tracker', 'fundraising', 'financial-history', 'expense-requests', 'comms-announcements', 'content-studio', 'website-manager', 'marketing', 'hw-design', 'hw-fabrication', 'hw-assembly', 'hw-electrical', 'testing', 'design-matrix', 'sw-design', 'sw-programming', 'sw-io', 'bug-tracker']

// How tall a row of the rail can be, largest first. The smallest can still be
// tapped. The classes are written out in full so Tailwind finds them.
const ROW_SIZES = [
  { rem: 2.5, className: 'h-10' },
  { rem: 2.25, className: 'h-9' },
  { rem: 2, className: 'h-8' },
  { rem: 1.75, className: 'h-7' },
]

// One row of the rail: the icon is always in the same place, in the 56px
// that shows when narrow; the name and anything after it show when wide.
// `rowSize` is one of ROW_SIZES, the same for every row. measure finds the rows
// by data-rail-row.
function Item({ rowSize, wide, icon: Icon, label, active, onClick, badge, iconClass = 'text-brand-blue-ink', trailing, danger }) {
  return (
    <button
      type="button"
      data-rail-row
      onClick={onClick}
      title={wide ? undefined : label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`relative w-full ${rowSize.className} flex items-center rounded-lg transition-colors text-left ${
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

// One rem in pixels: larger browser text makes it more than 16.
const remPixels = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

// How tall the foot of the rail is with this many rows, each rowRem tall,
// 0.125rem apart (space-y-0.5), inside py-2 and a 1px border. Worked out, not
// measured, so the answer is the same whichever size is showing now.
function footHeight(rows, rowRem) {
  return Math.ceil((rows * rowRem + (rows - 1) * 0.125 + 1) * remPixels() + 1)
}

// The height added by something that shows only when wide, with the gap above
// it (or below it, when it is first).
function wideOnlyHeight(el) {
  const box = el.getBoundingClientRect()
  // A list with nothing in it adds no gap either.
  if (!box.height) return 0
  if (el.previousElementSibling) return box.bottom - el.previousElementSibling.getBoundingClientRect().bottom
  if (el.nextElementSibling) return el.nextElementSibling.getBoundingClientRect().top - box.top
  return box.height
}

function Sidebar({ tabs, activeTab, onTabChange, onlineUsers, isTeamAccount }) {
  const { logout } = useUser()
  const { canManageOwnTeam, teamFullAccess, isGuest, isCofounder, canViewSpecialControls, canViewAppVisits } = usePermissions()
  // Optional features switched off in Settings have no icon here.
  const feat = useFeatures()
  const navPositions = useNavPositions()
  const { unreadTotal } = useMessages()
  const extraNav = ['home', 'attendance', 'frcScouting', 'calendar', 'logs', 'specialControls'].some(k => feat[k])
  const [showChangelog, setShowChangelog] = useState(false)
  // Wide when the mouse is over it, or when the arrows opened it (touch).
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const wide = hovered || pinned
  const [boardsOpen, setBoardsOpen] = useState(false)
  // True while the list of boards is open only to see whether it fits.
  const [checkingFit, setCheckingFit] = useState(false)
  const asideRef = useRef(null)
  const navRef = useRef(null)
  // Around the Boards button only, not the list under it.
  const boardsRef = useRef(null)
  const onlineRef = useRef(null)
  const footRef = useRef(null)
  // What fits (measure, below): whether Online Now shows, how tall every row is,
  // and the foot's height when it has to scroll.
  const [onlineFits, setOnlineFits] = useState(false)
  const [rowSize, setRowSize] = useState(ROW_SIZES[0])
  const [footLimit, setFootLimit] = useState(null)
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
    }
  }, [wide])

  // Go to a page. The rail narrows so the page is not left covered: on a
  // touch screen nothing else would close it.
  const go = (tab) => {
    onTabChange(tab)
    setPinned(false)
    setHovered(false)
  }

  const boardTabs = tabs.filter(t => !SYSTEM_TYPES.includes(t.type))
  const isBoardActive = !NOT_BOARDS.includes(activeTab) && !activeTab.startsWith('logs')
  const isLogsActive = activeTab === 'logs-outreach' || activeTab === 'logs-expenses'
  const member = !isGuest && (!isTeamAccount || teamFullAccess)

  // Just widened: open the boards to measure them. Only `wide` is watched, so a
  // list opened or closed with its arrow stays that way until next time.
  useLayoutEffect(() => {
    if (wide && !boardsOpen && boardTabs.length > 0) {
      setBoardsOpen(true)
      setCheckingFit(true)
    }
  }, [wide])

  // How the height is shared out. Nothing here depends on what was decided last
  // time (shorter rows, a hidden Online Now), so the rail can't flicker between
  // two answers. It reads only refs, so the ResizeObserver can keep using it.
  const measure = () => {
    const aside = asideRef.current
    const nav = navRef.current
    const foot = footRef.current
    if (!aside || !nav || !foot) return null
    const top = nav.getBoundingClientRect().top
    // From the top of the main part to the bottom of the foot. The foot ends
    // where the rail does; the rail's own edge is used because a foot too tall
    // for the screen would run past it.
    const space = Math.round(
      aside.getBoundingClientRect().bottom - parseFloat(getComputedStyle(aside).paddingBottom) - top
    )
    // Where something in the main part ends, however far it is scrolled.
    const endOf = (el) => (el ? el.getBoundingClientRect().bottom - top + nav.scrollTop : 0)
    const rem = remPixels()
    const rows = [...nav.querySelectorAll('[data-rail-row]')]
    // What a height covering the first `count` rows would be at another size:
    // the rows' height now is taken off, and their height at that size put back.
    const atSize = (height, count, size) => {
      const now = rows.slice(0, count).reduce((sum, row) => sum + row.getBoundingClientRect().height, 0)
      return Math.round(height - now + count * size.rem * rem)
    }
    // Not scrollHeight, which is never less than the height showing.
    const contentNow = endOf(nav.lastElementChild) + parseFloat(getComputedStyle(nav).paddingBottom)
    // Without what shows only when wide, so that widening the rail or opening a
    // list never changes the size of the rows.
    const wideOnly = [...nav.querySelectorAll('[data-wide-only]')].reduce((sum, el) => sum + wideOnlyHeight(el), 0)

    const footRows = foot.children.length
    const fitting = ROW_SIZES.find(
      (s) => atSize(contentNow - wideOnly, rows.length, s) + footHeight(footRows, s.rem) <= space
    )
    const size = fitting || ROW_SIZES[ROW_SIZES.length - 1]
    let footH = footHeight(footRows, size.rem)
    let limit = null
    if (!fitting) {
      const boards = boardsRef.current
      // The rows down to Boards, itself included; none when it isn't there.
      const boardsCount = rows.findIndex((row) => boards?.contains(row)) + 1
      const boardsEnd = atSize(endOf(boards), boardsCount, size)
      if (boardsEnd + footH > space) {
        // Only what is left below Boards, but always two rows.
        footH = Math.max(footHeight(2, size.rem), space - boardsEnd)
        limit = footH
      }
    }
    // The open lists do count here: this decides whether they fit.
    return { content: atSize(contentNow, rows.length, size), aboveFoot: space - footH, size, limit }
  }

  // Close them again if the menu would have to scroll. Online Now is not
  // counted: the boards come first, and it gives up its place. Both are layout
  // effects, which run before the screen is painted, so a list that is too long
  // never flashes.
  useLayoutEffect(() => {
    if (!checkingFit) return
    const room = measure()
    if (room && room.content > room.aboveFoot) setBoardsOpen(false)
    setCheckingFit(false)
  }, [checkingFit])

  // Fit the rows, the foot and Online Now to the height there is. After every render,
  // because nearly anything can change it: a list opened, someone coming
  // online, an icon switched off. Setting the same values again does nothing.
  const fit = () => {
    const room = measure()
    if (!room) return
    setRowSize(room.size)
    setFootLimit(room.limit)
    const online = onlineRef.current
    setOnlineFits(!!online && room.content + online.offsetHeight <= room.aboveFoot)
  }
  useLayoutEffect(fit)

  // And when the window is resized or the screen turned, which renders nothing.
  useEffect(() => {
    const observer = new ResizeObserver(() => fit())
    observer.observe(asideRef.current)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      {/* The column every page leaves free for the rail. */}
      <div className="w-14 shrink-0" aria-hidden="true" />

      {/* Touch: tapping the page closes the widened rail. */}
      {pinned && <div className="fixed inset-0 bg-black/30 z-30" onClick={() => setPinned(false)} />}

      <aside
        ref={asideRef}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHovered(true) }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHovered(false) }}
        className={`fixed top-0 left-0 h-full z-40 flex flex-col bg-white border-r border-gray-200 transition-[width] duration-200 overflow-hidden ${
          wide ? 'w-64 shadow-xl' : 'w-14'
        }`}
        style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Navigation"
      >
        <div className="shrink-0 px-2 pt-2 pb-1">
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
              Local-only while the role experiences are unfinished.
              data-wide-only, here and on the lists below: measure leaves it
              out when it chooses the size of the rows. */}
          {import.meta.env.DEV && wide && extraNav && (!isTeamAccount || teamFullAccess) && (
            <div data-wide-only className="flex gap-1 mb-2 bg-gray-100 rounded-xl p-1">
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
                <Item rowSize={rowSize} wide={wide} icon={Home} label="Home" iconClass="text-brand-yellow-dark" active={activeTab === 'home'} onClick={() => go('home')} />
              ),
              // Attendance: members, or a team running the full app.
              attendance: !inRole && member && feat.attendance && (
                <Item rowSize={rowSize} wide={wide} icon={CalendarCheck} label="Attendance" active={activeTab === 'attendance'} onClick={() => go('attendance')} />
              ),
              // RoleSpec is local-only for now: import.meta.env.DEV is false
              // in a production build, so it isn't on the deployed site.
              'role-spec': !inRole && member && feat.attendance && import.meta.env.DEV && (
                <Item rowSize={rowSize} wide={wide} icon={LineChart} label="RoleSpec" active={activeTab === 'role-spec'} onClick={() => go('role-spec')} />
              ),
              // Messages: direct messages, with how many are unread. Not for
              // guests or team logins: they can't send or receive (server/dm.js).
              messages: !inRole && feat.messages && !isGuest && !isTeamAccount && (
                <Item rowSize={rowSize} wide={wide} icon={MessageCircle} label="Messages" active={activeTab === 'messages'} onClick={() => go('messages')} badge={unreadTotal} />
              ),
              // Office: shared photos and documents (server/officeRules.js).
              // Not for guests or team logins, as Messages.
              office: !inRole && feat.office && !isGuest && !isTeamAccount && (
                <Item rowSize={rowSize} wide={wide} icon={Briefcase} label="Office" active={activeTab === 'office'} onClick={() => go('office')} />
              ),
              // Scouting: the FRC Scouting app. Ours only: a visiting team's
              // scouts have their own, and the access rule refuses it anyway.
              scouting: !inRole && feat.frcScouting && member && (
                <Item rowSize={rowSize} wide={wide} icon={ClipboardList} label="Scouting" active={activeTab === 'frc-scouting'} onClick={() => go('frc-scouting')} />
              ),
              // Open to visiting teams too.
              calendar: !inRole && feat.calendar && (
                <Item rowSize={rowSize} wide={wide} icon={Calendar} label="Calendar" iconClass="text-brand-yellow-dark" active={activeTab === 'calendar'} onClick={() => go('calendar')} />
              ),
              // Logs holds two pages, so it opens rather than being one. Ours
              // only: a visiting team has no outreach or expenses here.
              logs: !inRole && feat.logs && member && (
              <>
                <Item
                  rowSize={rowSize} wide={wide}
                  icon={ScrollText}
                  label="Logs"
                  active={isLogsActive}
                  onClick={() => { if (wide) setLogsOpen(o => !o); else { setPinned(true); setLogsOpen(true) } }}
                  trailing={<ChevronRight size={14} className={`mr-2 shrink-0 transition-transform ${logsOpen ? 'rotate-90' : ''}`} />}
                />
                {wide && logsOpen && (
                  <div data-wide-only className="ml-4 space-y-1">
                    <SubItem label="Outreach" active={activeTab === 'logs-outreach'} onClick={() => go('logs-outreach')} />
                    <SubItem label="Expenses" active={activeTab === 'logs-expenses'} onClick={() => go('logs-expenses')} />
                  </div>
                )}
              </>
              ),
              // Boards: pressing it opens the Main board. The list is under the
              // icon when the rail is wide, open from the start if it all fits
              // (the layout effects above); only the arrow opens or closes it.
              // Its text must not wrap: it is measured while the rail is still
              // widening.
              //
              // The arrow lies over the row, not in it: a button can't hold
              // another. So it isn't inside the yellow highlight, and needs its
              // own dark colour there. It sits at the right edge, but never over
              // the icon (the max), or a quick click while the rail is still
              // widening would hit the arrow instead of Boards.
              boards: !inRole && (
                <>
            <div ref={boardsRef} className="relative">
              <Item rowSize={rowSize} wide={wide} icon={FolderKanban} label="Boards" active={isBoardActive} onClick={() => go('main')} />
              {wide && (
                <button
                  type="button"
                  onClick={() => setBoardsOpen(o => !o)}
                  aria-label={boardsOpen ? 'Hide boards' : 'Show boards'}
                  aria-expanded={boardsOpen}
                  className={`absolute top-0 left-[max(2.5rem,100%_-_2.5rem)] w-10 h-full flex items-center justify-center rounded-lg transition-colors ${
                    isBoardActive ? 'text-brand-black hover:bg-black/10' : 'text-gray-600 hover:bg-brand-blue/30'
                  }`}
                >
                  <ChevronRight size={14} className={`shrink-0 transition-transform ${boardsOpen ? 'rotate-90' : ''}`} />
                </button>
              )}
            </div>
            {wide && boardsOpen && (
              <div data-wide-only className="ml-4 space-y-1">
                {boardTabs.map((tab) => (
                  <SubItem key={tab.id} label={tab.name} active={activeTab === tab.id} onClick={() => go(tab.id)} />
                ))}
              </div>
            )}
                </>
              ),
              // Requests is not a nav item: it's the row under the notification
              // bell, so there's one way in for everyone.
              'special-controls': (!isTeamAccount || teamFullAccess) && !inRole && canViewSpecialControls && feat.specialControls && (
                <Item rowSize={rowSize} wide={wide} icon={Gamepad2} label="Special Controls" iconClass="text-brand-yellow-dark" active={activeTab === 'special-controls'} onClick={() => go('special-controls')} />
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

        {/* Online Now: names need the room, so only when wide, and only if
            everything above fits without scrolling. When it doesn't, it is
            still here to be measured, but out of the layout and unseen. The
            heading neither wraps nor overflows (which would add a sideways
            scrollbar) while the rail widens: either would change its height
            just as it is measured. */}
        {wide && feat.onlineNow && onlineUsers && onlineUsers.length > 0 && (
          <div
            ref={onlineRef}
            aria-hidden={onlineFits ? undefined : true}
            className={`shrink-0 px-4 py-3 border-t border-gray-200 max-h-40 overflow-y-auto ${
              onlineFits ? '' : 'absolute inset-x-0 top-0 invisible pointer-events-none'
            }`}
          >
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
            out is always last, so it is always in the same place. Its rows are
            the same size as the ones above, and it scrolls when Boards would
            not fit even with the smallest; the same narrow or wide, so the
            icons don't jump. One child per row: measure counts them, and
            footHeight knows this spacing. */}
        <div
          ref={footRef}
          className={`shrink-0 px-2 py-2 border-t border-gray-200 space-y-0.5 ${
            footLimit === null ? '' : 'nav-rail-scroll overflow-y-auto overflow-x-hidden'
          }`}
          style={footLimit === null ? undefined : { height: footLimit }}
        >
          {(() => {
            const entries = {
              'org-chart': feat.orgChart && member && (
                <Item rowSize={rowSize} wide={wide} icon={GitBranch} label="Org Chart" active={activeTab === 'org-chart'} onClick={() => go('org-chart')} />
              ),
              // A visiting team's controller gets it too, scoped to their own
              // roster — that is what the account is for.
              'user-management': !isGuest && ((!isTeamAccount || teamFullAccess) || canManageOwnTeam) && (
                <Item rowSize={rowSize} wide={wide} icon={Shield} label="User Management" iconClass="text-brand-gold-ink" active={activeTab === 'user-management'} onClick={() => go('user-management')} />
              ),
              suggestions: feat.suggestions && (
                <Item rowSize={rowSize} wide={wide} icon={Lightbulb} label="Suggestions" iconClass="text-brand-silver-dark" active={activeTab === 'suggestions'} onClick={() => go('suggestions')} />
              ),
              // Analytics: our Admins only, while App check counts is on
              // (server/appVisits.js reportRefusal).
              analytics: feat.appVisits && canViewAppVisits && (
                <Item rowSize={rowSize} wide={wide} icon={Activity} label="Analytics" active={activeTab === 'analytics'} onClick={() => go('analytics')} />
              ),
              // Local-only, like RoleSpec and Team Pulse — half-built pages
              // shouldn't be one tap away on the deployed site.
              'unfinished-tabs': feat.specialControls && isCofounder && import.meta.env.DEV && (
                <Item rowSize={rowSize} wide={wide} icon={Construction} label="Unfinished Tabs" iconClass="text-gray-600" active={activeTab === 'unfinished-tabs'} onClick={() => go('unfinished-tabs')} />
              ),
              // Every What's New entry; the popup shows each version only once.
              'whats-new': (
                <Item
                  rowSize={rowSize} wide={wide} icon={Sparkles} label="What's New" iconClass="text-brand-silver-dark"
                  trailing={<span className="text-[10px] text-gray-400 pr-2">v{LATEST_VERSION}</span>}
                  onClick={() => { setShowChangelog(true); setPinned(false); setHovered(false) }}
                />
              ),
              profile: (
                <Item rowSize={rowSize} wide={wide} icon={User}label="Profile" active={activeTab === 'profile'} onClick={() => go('profile')} />
              ),
              settings: (
                <Item rowSize={rowSize} wide={wide} icon={Settings} label="Settings" iconClass="text-brand-silver-dark" active={activeTab === 'settings'} onClick={() => go('settings')} />
              ),
            }
            return arrange(NAV_FOOT_ITEMS.map((i) => i.id), navPositions)
              .filter((id) => entries[id])
              .map((id) => <div key={id}>{entries[id]}</div>)
          })()}
          <Item rowSize={rowSize} wide={wide} icon={LogOut} label="Log out" danger onClick={() => logout()} />
        </div>
      </aside>
      {showChangelog && <ChangelogModal onClose={() => setShowChangelog(false)} />}
    </>
  )
}

export default Sidebar
