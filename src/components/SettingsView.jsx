import { useState, useEffect, useRef } from 'react'
import { restHeaders, jsonHeaders } from '../lib/restHeaders'
import { Settings, Bell, Lock, LayoutGrid, SunMoon, Sun, Moon, Monitor, Move, Pencil, ListOrdered, ArrowUp, ArrowDown } from 'lucide-react'
import { supabase } from '../supabase'
import { useUser } from '../contexts/UserContext'
import { usePushNotifications } from '../hooks/usePushNotifications'
import PasswordInput from './PasswordInput'
import SettingsGroup from './SettingsGroup'
import SettingsSection from './SettingsSection'
import { FEATURES, useFeatures, setFeature, useFeaturesStatus } from '../lib/features'
import { usePermissions } from '../hooks/usePermissions'
import { THEME_CHOICES, useTheme, setThemeChoice } from '../lib/theme'
import { useBoardDrag, setBoardDrag } from '../lib/boardDrag'
import { requestHomeEdit, useHomeScreen, LEADERBOARD_SIZES, leaderboardSize, setLeaderboardSize } from '../lib/homeScreen'
import BoardsSettings from './BoardsSettings'
import RoleDescriptionsEditor from './RoleDescriptionsEditor'
import MessageGroupsEditor from './MessageGroupsEditor'
import OrgChartEditor from './OrgChartEditor'
import PositionPermissionsEditor from './PositionPermissionsEditor'
import AppVisits from './AppVisits'
import { isHomeTeamNumber } from '../data/team'
import { NAV_ITEMS, NAV_FOOT_ITEMS, useNavPositions, hasPlaces, arrange, saveNavOrder, resetNavOrder } from '../lib/navOrder'

export default function SettingsView({ onTabChange, onAddBoard }) {
  const { user } = useUser()
  const features = useFeatures()
  // The switches are the whole team's, so leads flip them: ours, not a
  // visiting team's login (the server refuses those too: server/teamDocs.js).
  const { canEditTeamSettings: canSwitch, canEditRoleDescriptions, canEditMessageGroups, canEditOrgChart, canEditPermissions, canViewAppVisits, myTeamNumber } = usePermissions()
  // A switch that does nothing for a visiting team isn't shown to one.
  const visiting = !!myTeamNumber && !isHomeTeamNumber(myTeamNumber)
  const switches = FEATURES.filter(f => !(f.homeOnly && visiting))
  // Not until the switches have come from the server on this computer: until
  // then they show this device's guess, which may be all off.
  const { loaded: featuresLoaded, error: featuresError, retry: retryFeatures } = useFeaturesStatus()
  const [switchError, setSwitchError] = useState('')
  // The left menu's order, the team's (navOrder.js). RoleSpec is only on a
  // local build, so it isn't offered on the deployed site.
  const navPositions = useNavPositions()
  const navIds = arrange(NAV_ITEMS.filter((i) => i.id !== 'role-spec' || import.meta.env.DEV).map((i) => i.id), navPositions)
  // The lower part is its own list (Unfinished Tabs, like RoleSpec, only on
  // a local build); each list saves only its own places.
  const navFootIds = arrange(NAV_FOOT_ITEMS.filter((i) => i.id !== 'unfinished-tabs' || import.meta.env.DEV).map((i) => i.id), navPositions)
  const navLabel = Object.fromEntries([...NAV_ITEMS, ...NAV_FOOT_ITEMS].map((i) => [i.id, i.label]))
  const [navError, setNavError] = useState('')
  const moveNav = (ids, from, to) => {
    if (to < 0 || to >= ids.length) return
    const next = [...ids]
    const [id] = next.splice(from, 1)
    next.splice(to, 0, id)
    setNavError('')
    saveNavOrder(next).catch((e) => setNavError(e?.message || 'Could not save the menu order. Try again.'))
  }
  const resetNav = () => {
    setNavError('')
    resetNavOrder().catch((e) => setNavError(e?.message || 'Could not reset the menu order. Try again.'))
  }
  // How many people the home page's app check leaderboard lists.
  const { checkLeaderboardSize } = useHomeScreen()
  const [sizeError, setSizeError] = useState('')
  const changeSize = (size) => {
    setSizeError('')
    setLeaderboardSize(size).catch((e) => setSizeError(e?.message || 'Could not save the leaderboard size. Try again.'))
  }
  // The switch being saved: it shows as flipped at once, but App checks must
  // wait for the server, which refuses the numbers while its copy is off.
  const [savingSwitch, setSavingSwitch] = useState('')
  const flip = (key) => {
    setSwitchError('')
    setSavingSwitch(key)
    Promise.resolve(setFeature(key, !features[key]))
      .catch((e) => setSwitchError(e?.message || 'Could not save that switch. Try again.'))
      .finally(() => setSavingSwitch((k) => (k === key ? '' : k)))
  }
  const { isSupported: pushSupported, isSubscribed: pushSubscribed, permission: pushPermission, subscribe: pushSubscribe, unsubscribe: pushUnsubscribe } = usePushNotifications()
  const { choice: themeChoice } = useTheme()
  const dragOn = useBoardDrag()
  const [notifPrefs, setNotifPrefs] = useState({ enabled: true, calendar: true, chat: true })
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  const [pushTestNote, setPushTestNote] = useState('')

  // Sends an alert to this person's own devices, to see that they arrive.
  const sendPushTest = async () => {
    setPushTestNote('Sending...')
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/push-test`, { method: 'POST', headers: jsonHeaders(), body: '{}' })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) setPushTestNote(out.error || 'The test could not be sent.')
      else if (out.sent) setPushTestNote(`Sent to ${out.sent} device${out.sent === 1 ? '' : 's'}. It can take a few seconds to show up.`)
      else setPushTestNote('No device could be reached. Turn notifications off and on again here, then retry.')
    } catch {
      setPushTestNote('The test could not be sent. Check your connection.')
    }
  }
  const notifPrefsLoaded = useRef(false)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwError, setPwError] = useState('')
  const [pwSuccess, setPwSuccess] = useState(false)
  const [pwSubmitting, setPwSubmitting] = useState(false)

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
  const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

  // Load notification prefs from profile
  useEffect(() => {
    if (!user) return
    fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}&select=notification_prefs`, {
      headers: restHeaders(),
    })
      .then(res => res.ok ? res.json() : [])
      .then(rows => {
        if (rows[0]?.notification_prefs) setNotifPrefs(rows[0].notification_prefs)
      })
      .catch(() => {})
  }, [user])

  // Auto-save notification prefs
  useEffect(() => {
    if (!user) return
    if (!notifPrefsLoaded.current) {
      notifPrefsLoaded.current = true
      return
    }
    fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}`, {
      method: 'PATCH',
      headers: {
        ...restHeaders(),
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal',
      },
      body: JSON.stringify({ notification_prefs: notifPrefs }),
    }).catch(err => console.error('Failed to save notification prefs:', err))
  }, [notifPrefs, user])

  // The rows of "People and positions" this person can see. A list, so that a
  // single one can go in "Team and app" instead of getting a card to itself.
  const peopleRows = [
    // Role descriptions: this team's leads, unless an Admin changed it (server/teamDocs.js)
    canEditRoleDescriptions && <RoleDescriptionsEditor key="role-descriptions" />,
    // Org chart: Admins only (server/teamDocs.js)
    canEditOrgChart && <OrgChartEditor key="org-chart" />,
    // Position permissions: our own Admins only (server/teamDocs.js)
    canEditPermissions && <PositionPermissionsEditor key="position-permissions" />,
    // Message groups: Admins, and any position they ticked (server/teamDocs.js)
    features.messages && canEditMessageGroups && <MessageGroupsEditor key="message-groups" />,
    // App checks: our Admins only (server/appVisits.js)
    features.appVisits && savingSwitch !== 'appVisits' && canViewAppVisits && <AppVisits key="app-checks" />,
  ].filter(Boolean)

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <h2 className="text-xl font-bold text-gray-100 flex items-center gap-2">
        <Settings size={22} className="text-brand-silver" />
        Settings
      </h2>

      <SettingsGroup title="My settings" description="Your personal settings.">
        {/* ─── Appearance ─── */}
        <SettingsSection icon={SunMoon} title="Appearance">
          <p className="text-xs text-gray-600 mb-3">Dark or light, for the whole app on this device.</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
            {THEME_CHOICES.map(({ key, label }) => {
              const Icon = key === 'dark' ? Moon : key === 'light' ? Sun : Monitor
              const on = themeChoice === key
              return (
                <button
                  key={key}
                  role="radio"
                  aria-checked={on}
                  onClick={() => setThemeChoice(key)}
                  className={`flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 text-sm font-semibold transition-colors ${
                    on ? 'border-brand-blue-dark bg-brand-blue/20 text-gray-800' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <Icon size={18} />
                  {label}
                </button>
              )
            })}
          </div>
        </SettingsSection>

        {/* ─── Push Notifications ─── */}
        <SettingsSection icon={Bell} title="Push Notifications">
          {!pushSupported ? (
            <p className="text-sm text-gray-600">Push notifications are not supported in this browser.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-700">Enable push notifications</p>
                  <p className="text-xs text-gray-600">
                    {pushPermission === 'denied'
                      ? 'Notifications are blocked in browser settings'
                      : pushSubscribed
                      ? 'Receiving push notifications on this device'
                      : 'Not subscribed on this device'}
                  </p>
                </div>
                <button
                  onClick={async () => {
                    setPushBusy(true)
                    setPushError('')
                    try {
                      if (pushSubscribed) {
                        const ok = await pushUnsubscribe()
                        if (ok) {
                          setNotifPrefs(prev => ({ ...prev, enabled: false }))
                        } else {
                          setPushError('Failed to unsubscribe')
                        }
                      } else {
                        const ok = await pushSubscribe()
                        if (ok) {
                          setNotifPrefs(prev => ({ ...prev, enabled: true }))
                        } else {
                          setPushError(
                            pushPermission === 'denied'
                              ? 'Blocked in browser settings — check site permissions'
                              : 'Subscribe failed — check browser console for details'
                          )
                        }
                      }
                    } catch (err) {
                      setPushError(err.message)
                    }
                    setPushBusy(false)
                  }}
                  disabled={pushPermission === 'denied' || pushBusy}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-40 ${
                    pushSubscribed && notifPrefs.enabled ? 'bg-brand-blue-dark' : 'bg-gray-300'
                  }`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    pushSubscribed && notifPrefs.enabled ? 'translate-x-6' : 'translate-x-1'
                  }`} />
                </button>
              </div>
              {pushBusy && <p className="text-xs text-gray-600">Working...</p>}
              {pushError && <p className="text-xs text-red-600">{pushError}</p>}

              {pushSubscribed && (
                <>
                  <div>
                    <button
                      type="button"
                      onClick={sendPushTest}
                      disabled={pushTestNote === 'Sending...'}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      Send a test notification
                    </button>
                    {pushTestNote && <p role="status" className="text-xs text-gray-600 mt-1">{pushTestNote}</p>}
                  </div>
                  <div className="flex items-center justify-between pl-4 border-l-2 border-gray-100">
                    <p className="text-sm text-gray-600">Calendar events</p>
                    <button
                      onClick={() => setNotifPrefs(prev => ({ ...prev, calendar: !prev.calendar }))}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                        notifPrefs.calendar ? 'bg-brand-blue-dark' : 'bg-gray-300'
                      }`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        notifPrefs.calendar ? 'translate-x-6' : 'translate-x-1'
                      }`} />
                    </button>
                  </div>
                  <p className="text-xs text-gray-600 italic">Leads can force-send important notifications even if you turn these off.</p>
                </>
              )}
            </div>
          )}
        </SettingsSection>

        {/* ─── Daily Pulse — local-only for now, so the switch is hidden on the
             deployed site rather than offering to toggle something that isn't
             there. The stored preference is left alone and works again if the
             feature comes back. ─── */}
        {import.meta.env.DEV && (
          <SettingsSection icon={Bell} iconClass="text-brand-yellow-dark" title="Daily Team Pulse">
            <p className="text-xs text-gray-600 mb-3">A quick 15-second check-in once a day. Your responses are anonymous to leaders.</p>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-gray-700">Show daily pulse popup</p>
              <button
                onClick={() => setNotifPrefs(prev => ({ ...prev, pulse: prev.pulse === false }))}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  notifPrefs.pulse !== false ? 'bg-brand-yellow-dark' : 'bg-gray-300'
                }`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  notifPrefs.pulse !== false ? 'translate-x-6' : 'translate-x-1'
                }`} />
              </button>
            </div>
          </SettingsSection>
        )}

        {/* ─── Moving tasks ─── A drop saves at once with no undo, so dragging
            is off unless someone switches it on (lib/boardDrag.js). */}
        <SettingsSection icon={Move} title="Moving tasks">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-700">Drag tasks between columns</p>
              <p className="text-xs text-gray-600">For you on this device. When it's off, open a task and use Move to.</p>
            </div>
            <button
              role="switch"
              aria-checked={dragOn}
              aria-label="Drag tasks between columns"
              onClick={() => setBoardDrag(!dragOn)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                dragOn ? 'bg-brand-blue-dark' : 'bg-gray-300'
              }`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                dragOn ? 'translate-x-6' : 'translate-x-1'
              }`} />
            </button>
          </div>
        </SettingsSection>

        {/* ─── Change Password ─── */}
        <SettingsSection icon={Lock} title="Change Password">
          <form onSubmit={async (e) => {
            e.preventDefault()
            setPwError('')
            setPwSuccess(false)
            if (newPassword.length < 6) {
              setPwError('Password must be at least 6 characters')
              return
            }
            if (newPassword !== confirmPassword) {
              setPwError('Passwords do not match')
              return
            }
            setPwSubmitting(true)
            try {
              const { error } = await supabase.auth.updateUser({ password: newPassword })
              if (error) throw error
              setPwSuccess(true)
              setNewPassword('')
              setConfirmPassword('')
              setTimeout(() => setPwSuccess(false), 3000)
            } catch (err) {
              setPwError(err.message)
            } finally {
              setPwSubmitting(false)
            }
          }} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">New Password</label>
              <PasswordInput value={newPassword} onChange={setNewPassword} placeholder="Enter new password" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Confirm Password</label>
              <PasswordInput value={confirmPassword} onChange={setConfirmPassword} placeholder="Confirm new password" />
            </div>
            {pwError && <p className="text-sm text-red-600">{pwError}</p>}
            {pwSuccess && <p className="text-sm text-green-700">Password updated successfully!</p>}
            <button
              type="submit"
              disabled={pwSubmitting || !newPassword || !confirmPassword}
              className="px-4 py-2 bg-brand-blue text-brand-black rounded-lg text-sm font-medium hover:bg-brand-blue-dark hover:text-white transition-colors disabled:opacity-40"
            >
              {pwSubmitting ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </SettingsSection>
      </SettingsGroup>

      <SettingsGroup title="Team and app" description="How the app is set up for the team.">
        {/* ─── Features ─── */}
        {/* The Scrum boards are the app; everything else is switched on here. */}
        <SettingsSection icon={LayoutGrid} title="Features">
          <p className="text-xs text-gray-600 mb-3">
            {canSwitch
              ? 'Switch on the parts of the app the team uses. This changes the app for everyone on every computer; anything off disappears from the menu.'
              : 'The parts of the app the team uses. Leads switch these on and off for everyone.'}
          </p>
          {!featuresLoaded && !featuresError && (
            <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading team settings...</p>
          )}
          {featuresError && (
            <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
              <p className="text-xs text-amber-800 flex-1">Couldn't load the team settings: {featuresError}</p>
              <button onClick={() => retryFeatures()} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
            </div>
          )}
          {switchError && <p className="text-xs text-red-600 mb-2" role="alert">{switchError}</p>}
          <div className="divide-y divide-gray-100">
            {switches.map(f => (
              <div key={f.key} className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-700">{f.label}</p>
                  <p className="text-xs text-gray-600">{f.desc}</p>
                </div>
                <button
                  role="switch"
                  aria-checked={!!features[f.key]}
                  aria-label={f.label}
                  disabled={f.locked || !canSwitch || !featuresLoaded}
                  onClick={() => flip(f.key)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                    features[f.key] ? 'bg-brand-blue-dark' : 'bg-gray-300'
                  }`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    features[f.key] ? 'translate-x-6' : 'translate-x-1'
                  }`} />
                </button>
              </div>
            ))}
          </div>
        </SettingsSection>

        {/* ─── Home screen ─── The edit button used to sit on Home's own top bar. */}
        {canSwitch && features.home && (
          <SettingsSection icon={Pencil} title="Home screen">
            <p className="text-xs text-gray-600 mb-3">Choose the background and which parts of the home page show. This changes it for everyone on the team.</p>
            <button
              onClick={() => { requestHomeEdit(); onTabChange?.('home') }}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-brand-black bg-brand-yellow hover:bg-brand-yellow-dark transition-colors"
            >
              Edit home screen
            </button>
            {features.checkLeaderboard && features.appVisits && !visiting && (
              <div className="mt-4">
                <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-700">
                  People on the leaderboard
                  <select
                    value={leaderboardSize(checkLeaderboardSize)}
                    onChange={(e) => changeSize(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-gray-300 text-sm text-gray-800 bg-white"
                  >
                    {LEADERBOARD_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                {sizeError && <p className="text-xs text-red-600 mt-2" role="alert">{sizeError}</p>}
              </div>
            )}
          </SettingsSection>
        )}

        {/* ─── Menu order ─── The left menu, for everyone on the team (S5). */}
        {canSwitch && (
          <SettingsSection icon={ListOrdered} title="Menu order">
            <p className="text-xs text-gray-600 mb-3">The order of the menu down the left side, its upper and its lower part. This changes it for everyone on the team. Items someone can't use stay hidden for them, and Log out always stays at the bottom.</p>
            {[
              { ids: navIds, label: 'Menu order' },
              { ids: navFootIds, label: 'Lower part of the menu', heading: true },
            ].map(({ ids, label, heading }) => (
              <div key={label}>
                {heading && <h4 className="text-xs font-semibold text-gray-600 mt-4 mb-2">{label}</h4>}
                <ol className="space-y-1" aria-label={label}>
                  {ids.map((id, i) => (
                    <li key={id} className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gray-50">
                      <span className="w-5 text-xs text-gray-500 tabular-nums">{i + 1}</span>
                      <span className="flex-1 text-sm text-gray-700">{navLabel[id]}</span>
                      <button onClick={() => moveNav(ids, i, i - 1)} disabled={i === 0} aria-label={`Move ${navLabel[id]} up`}
                        className="p-1 rounded text-gray-600 hover:bg-gray-200 disabled:opacity-30 disabled:hover:bg-transparent">
                        <ArrowUp size={14} />
                      </button>
                      <button onClick={() => moveNav(ids, i, i + 1)} disabled={i === ids.length - 1} aria-label={`Move ${navLabel[id]} down`}
                        className="p-1 rounded text-gray-600 hover:bg-gray-200 disabled:opacity-30 disabled:hover:bg-transparent">
                        <ArrowDown size={14} />
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
            {navError && <p className="text-xs text-red-600 mt-2" role="alert">{navError}</p>}
            {(hasPlaces(navPositions, NAV_ITEMS) || hasPlaces(navPositions, NAV_FOOT_ITEMS)) && (
              <button onClick={resetNav} className="mt-3 text-xs font-semibold text-brand-blue-ink hover:underline">
                Back to the usual order
              </button>
            )}
          </SettingsSection>
        )}

        {/* ─── Boards: add one, or ask for one; hidden for guests ─── */}
        <BoardsSettings onAddBoard={onAddBoard} />

        {peopleRows.length === 1 && peopleRows}
      </SettingsGroup>

      {peopleRows.length > 1 && (
        <SettingsGroup title="People and positions" description="Who does what, and what they can do.">
          {peopleRows}
        </SettingsGroup>
      )}
    </div>
  )
}
