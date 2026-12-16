import { useState } from 'react'
import { KeyRound, Lock } from 'lucide-react'
import { ROLE_PICKER_GROUPS, roleLabel } from '../data/orgRoles'
import { LEAD_TAGS } from '../lib/leadTags'
import { useOrgChart } from '../lib/orgChart'
import { ownPickerGroups } from '../lib/orgChartRules'
import {
  PERMISSIONS, PERMISSION_GROUPS, EVERYONE,
  positionHas, isCustomized, permissionsPatch, resetPermissionsPatch,
} from '../lib/permissionRules'
import { usePositionPermissions } from '../lib/positionPermissions'
import { useToast } from './ToastProvider'

// Settings › Position permissions: what each position can do, as check-boxes,
// for our own team's Admins only (server/teamDocs.js position_permissions). The
// list, and which boxes can be changed, is src/lib/permissionRules.js.

// Guest is an access level, not a position.
const BUILT_IN = ROLE_PICKER_GROUPS.filter(g => g.label !== 'Access')

// Who has a locked permission: "All lead positions, Finance".
const names = (tags) => tags.map(roleLabel).join(', ')
const withLeads = (tags) => (LEAD_TAGS.every(t => tags.includes(t))
  ? ['All lead positions', ...tags.filter(t => !LEAD_TAGS.includes(t)).map(roleLabel)].join(', ')
  : names(tags))
const whoHas = (p) => {
  if (p.positions !== EVERYONE) return p.positions.length ? withLeads(p.positions) : 'No position on our team'
  if (!p.except) return 'Everyone'
  return `Everyone except ${withLeads(p.except).replace(/^All lead/, 'all lead')}`
}

function Permission({ permission: p, on, busy, onToggle }) {
  const id = `permission-${p.key}`
  return (
    <div className={`flex items-start gap-2 px-2 py-1.5 rounded-lg ${p.editable ? 'hover:bg-gray-50' : 'bg-gray-50'}`}>
      <input id={id} type="checkbox" checked={on} disabled={!p.editable || busy} onChange={onToggle} aria-describedby={`${id}-about`}
        className="mt-0.5 h-4 w-4 shrink-0 accent-brand-blue-dark disabled:opacity-50" />
      <div className="min-w-0">
        <label htmlFor={id} className={`text-sm font-medium ${p.editable ? 'text-gray-700 cursor-pointer' : 'text-gray-500'}`}>{p.name}</label>
        <div id={`${id}-about`} className="text-xs text-gray-600">
          <p>{p.desc}</p>
          {!p.editable && (
            <p className="mt-0.5">
              <Lock size={10} className="inline mr-1 align-baseline" aria-hidden="true" />
              <span className="font-semibold">{p.fixed ? 'Always fixed' : "Can't be changed yet"}.</span> Has it today: {whoHas(p)}.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function PositionPermissionsEditor() {
  const { saved, loaded, error, retry, save } = usePositionPermissions()
  const { saved: orgChart } = useOrgChart()
  const { addToast } = useToast()
  const [picked, setPicked] = useState('')
  // Only the boxes changed here: { <key>: true or false }. The others keep
  // following what is saved, so someone else's change arriving isn't undone.
  const [edits, setEdits] = useState({})
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState('')

  const groups = [...BUILT_IN, ...ownPickerGroups(orgChart)]
  // A position deleted meanwhile isn't there to edit any more.
  const position = groups.some(g => g.roles.includes(picked)) ? picked : ''
  const changes = Object.fromEntries(Object.entries(edits).filter(([key, on]) => on !== positionHas(position, key, saved)))
  const changed = Object.keys(changes).length > 0

  const clear = () => { setEdits({}); setSaveError('') }
  const run = async (patch, ok) => {
    setBusy(true)
    setSaveError('')
    try {
      await save(patch)
      setEdits({})
      addToast(ok, 'success')
    } catch (e) {
      setSaveError(e?.message || "Couldn't save that. Try again.")
    }
    setBusy(false)
  }
  const submit = (e) => {
    e.preventDefault()
    if (position && changed && !busy) run(permissionsPatch(position, changes), `Saved what ${roleLabel(position)} can do`)
  }

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <KeyRound size={16} className="text-brand-blue-ink" />
        Position permissions
      </h3>
      <p className="text-xs text-gray-600 mb-2">
        What each position can do in the app. Pick a position to see its boxes. The grey ones are locked. Someone with several positions can do anything that any of them allows.
      </p>
      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 mb-3">
        Many leads can give positions to people, themselves included, except Admin, Mentor, Coach and Team Lead. So what you tick for any other position, those leads can hand out. Protecting a position limits who can give it.
      </p>
      {!loaded && !error && <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading position permissions...</p>}
      {error && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't load the position permissions: {error}</p>
          <button type="button" onClick={() => retry()} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}

      {loaded && (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="permissions-position">Position</label>
            <select id="permissions-position" value={position} onChange={e => { setPicked(e.target.value); clear() }} disabled={busy || changed}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-blue-dark disabled:opacity-60">
              <option value="">Pick a position</option>
              {groups.map(g => (
                <optgroup key={g.label} label={g.label}>
                  {g.roles.map(tag => <option key={tag} value={tag}>{roleLabel(tag)}</option>)}
                </optgroup>
              ))}
            </select>
            {changed && <p className="text-xs text-gray-600 mt-1">Save or cancel your changes before picking another position.</p>}
          </div>

          {position && (
            <>
              {PERMISSION_GROUPS.map(group => (
                <fieldset key={group}>
                  <legend className="text-sm font-semibold text-gray-700 mb-1">{group}</legend>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {PERMISSIONS.filter(p => p.group === group).map(p => {
                      const on = changes[p.key] ?? positionHas(position, p.key, saved)
                      return <Permission key={p.key} permission={p} on={on} busy={busy} onToggle={() => setEdits(v => ({ ...v, [p.key]: !on }))} />
                    })}
                  </div>
                </fieldset>
              ))}
              {saveError && <p className="text-xs text-red-700" role="alert">{saveError}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={!changed || busy} className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50">
                  {busy ? 'Saving...' : 'Save'}
                </button>
                <button type="button" onClick={clear} disabled={!changed || busy} className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50">
                  Cancel
                </button>
                {isCustomized(position, saved) && (
                  <button type="button" onClick={() => run(resetPermissionsPatch(position), `${roleLabel(position)} is back to the usual permissions`)} disabled={busy}
                    className="text-xs font-semibold text-brand-blue-ink hover:underline disabled:opacity-50">
                    Back to the usual permissions
                  </button>
                )}
              </div>
            </>
          )}
        </form>
      )}
    </section>
  )
}
