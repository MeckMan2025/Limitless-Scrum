import { useMemo, useState } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import { ROLE_DESC, roleLabel } from '../data/orgRoles'
import { ROLE_GUIDE } from '../data/roleGuide'
import { useRoleDescriptions } from '../lib/roleDescriptions'
import { useOrgChart } from '../lib/orgChart'
import {
  buildChart, flatGroups, ownPositions, isBuiltInPosition, protectedTags, protectPatch, addPositionPatch, describePatch,
} from '../lib/orgChartRules'
import { PROTECT_HELP, protectedMessage } from '../lib/protectedPositions'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'
import SettingsSection from './SettingsSection'
import PositionForm, { mainButton } from './PositionForm'

// Settings › Role descriptions: a team's own wording for its roles, shown on
// the Org Chart, in User Management's role pickers and in the role guide.
// Each box starts with the wording in use now, the team's or the built-in
// default. Only real changes are saved: a box cleared, or the same as its
// default, uses the default. Reset puts a role back entirely.
// Each team has its own copy (src/lib/roleDescriptions.js), changed by its
// leads and admins (server/teamDocs.js).
//
// Admins also protect a position here (src/lib/protectedPositions.js). That is
// saved on its own, as soon as it is ticked, with the Org Chart, which only
// Admins write; Save and Reset don't touch it.
//
// Admins can add a role here too. It is the same thing as a position added in
// Settings › Org chart, saved in the Org Chart and never with the wording above,
// so there is only one list of them.

const MAX = 600
// An added role in the list. Marked, so it can't be mistaken for a role guide
// entry of the same name that isn't a position (Financial, Scrummers).
const OWN = 'own:'
const ownValue = (tag) => OWN + tag
const isOwnValue = (v) => v.startsWith(OWN)
const guideOf = Object.fromEntries(ROLE_GUIDE.flatMap(g => g.roles.map(r => [r.name, r])))
const ROLES = [...new Set([...Object.keys(ROLE_DESC), ...Object.keys(guideOf)])]
  .filter(r => r !== 'Guest')
  .sort((a, b) => roleLabel(a).localeCompare(roleLabel(b)))
const lines = (v) => (Array.isArray(v) ? v.join('\n') : '')
const toList = (s) => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 20)
// The built-in wording as the boxes show it; empty where there is none.
const defaultsOf = (role) => ({
  desc: ROLE_DESC[role] || '', summary: guideOf[role]?.summary || '',
  objectives: lines(guideOf[role]?.objectives), sources: lines(guideOf[role]?.sources),
})
// The boxes as they are stored.
const tidy = (f) => ({
  desc: f.desc.trim(), summary: f.summary.trim(), objectives: toList(f.objectives), sources: toList(f.sources),
})

// The checkbox for Admins; for other leads, a line if the position is
// protected. If the Org Chart couldn't load, the editor below says so.
function Protection({ role }) {
  const { saved, loaded, save } = useOrgChart()
  const { canEditOrgChart } = usePermissions()
  const { addToast } = useToast()
  const [busy, setBusy] = useState(false)
  const on = protectedTags(saved).includes(role)

  if (!canEditOrgChart) return on ? <p className="text-xs text-gray-600 mb-3">{protectedMessage([role])}.</p> : null

  const onChange = async (e) => {
    const protect = e.target.checked
    setBusy(true)
    try {
      await save(protectPatch(role, protect))
      addToast(`${roleLabel(role)} is ${protect ? 'now' : 'no longer'} protected`, 'success')
    } catch (err) { addToast(err?.message || "Couldn't save that. Try again.", 'error') }
    setBusy(false)
  }
  return (
    <div className="mb-3">
      <label className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700">
        <input type="checkbox" checked={on} onChange={onChange} disabled={!loaded || busy} aria-describedby="role-protect-help" className="h-4 w-4 accent-brand-blue-dark" />
        Protected position
      </label>
      <p id="role-protect-help" className="text-xs text-gray-600 mt-1">{PROTECT_HELP}</p>
    </div>
  )
}

export default function RoleDescriptionsEditor() {
  const { overrides, save, reset } = useRoleDescriptions()
  const { saved, loaded, error: chartError, retry, save: saveOrgChart } = useOrgChart()
  const { canEditOrgChart, canEditPermissions } = usePermissions()
  const { addToast } = useToast()
  const [role, setRole] = useState(ROLES[0]) // a built-in role, or ownValue() of an added one
  const [adding, setAdding] = useState(false)
  const [formNo, setFormNo] = useState(0) // a new number starts an added role's form fresh
  const own = useMemo(() => (canEditOrgChart ? ownPositions(saved) : []), [saved, canEditOrgChart])
  const groups = useMemo(() => flatGroups(buildChart(saved)), [saved])
  const taken = useMemo(() => own.map(p => p.tag.toLowerCase()), [own])
  const mine = overrides[role] || {}
  const guide = guideOf[role]
  // The wording in use now: the team's, or the default where it has none.
  const start = useMemo(() => {
    const def = defaultsOf(role)
    return {
      desc: mine.desc || def.desc, summary: mine.summary || def.summary,
      objectives: lines(mine.objectives) || def.objectives, sources: lines(mine.sources) || def.sources,
    }
  }, [role, mine.desc, mine.summary, mine.objectives, mine.sources]) // eslint-disable-line react-hooks/exhaustive-deps
  // Only the boxes typed in, over the wording in use. So a save that fails (the
  // stored copy changes and changes back) keeps what was typed, and emptying
  // this shows the wording in use again.
  const [edits, setEdits] = useState({})
  const form = { ...start, ...edits }
  const [busy, setBusy] = useState(false)

  const changed = JSON.stringify(form) !== JSON.stringify(start)
  const tooLong = [form.desc, form.summary].some(v => v.length > MAX)
  const set = (k) => (e) => { const v = e.target.value; setEdits(x => ({ ...x, [k]: v })) }
  const pickRole = (e) => { setRole(e.target.value); setEdits({}) }
  const run = async (fn, ok) => {
    setBusy(true)
    try { await fn(); setEdits({}); addToast(ok, 'success') } catch (e) { addToast(e?.message || "Couldn't save that. Try again.", 'error') }
    setBusy(false)
  }
  const onReset = () => run(() => reset(role), `${roleLabel(role)} is back to the default`)
  // A field that says the same as its default is sent empty ("use the
  // default"), so it keeps following the built-in wording when that changes.
  const onSave = () => {
    const fields = tidy(form)
    const def = tidy(defaultsOf(role))
    for (const k of Object.keys(fields)) {
      if (JSON.stringify(fields[k]) === JSON.stringify(def[k])) fields[k] = Array.isArray(fields[k]) ? [] : ''
    }
    // Nothing of the team's own left: not an edited role any more.
    if (Object.values(fields).every(v => v.length === 0)) return onReset()
    return run(() => save(role, fields), `Saved the description of ${roleLabel(role)}`)
  }

  const field = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-dark'
  const customized = Object.keys(overrides).filter(r => overrides[r])
  const builtInOptions = ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}{overrides[r] ? ' (edited)' : ''}</option>)

  // ---- the roles Admins added ----
  const showAdd = canEditOrgChart && adding
  const ownRole = own.find(p => ownValue(p.tag) === role)
  // The one picked was deleted, here in Org chart or on another computer.
  if (isOwnValue(role) && !ownRole) setRole(ROLES[0])
  const freshForm = () => setFormNo(n => n + 1)
  // A save that fails rejects, and the form shows why (PositionForm.jsx). The
  // list is off meanwhile, so the answer finds the same role still picked.
  const saveChart = async (patch, ok) => {
    setBusy(true)
    try { await saveOrgChart(patch) } finally { setBusy(false) }
    addToast(ok, 'success')
  }
  const addRole = async ({ name, desc, group, protect }) => {
    await saveChart(addPositionPatch(name, { desc, group, protect }), `Added the role ${name}`)
    setAdding(false)
    setRole(ownValue(name))
    setEdits({})
  }
  const saveOwnRole = async ({ name, desc, protect }) => {
    await saveChart(describePatch(name, desc, protect), `Saved the role ${name}`)
    freshForm()
  }

  return (
    <SettingsSection icon={BookOpen} title="Role descriptions">
      <p className="text-xs text-gray-600 mb-3">
        Your team's own wording for each role, shown on the Org Chart, in the role pickers and in the role guide. Each box starts with the wording in use now. To go back to the default, clear a box and save.
      </p>
      {canEditOrgChart && (
        <>
          <p className="text-xs text-gray-600 mb-3">
            Roles you add here also appear on the Org Chart. To move or delete one, go to Settings › Org chart.
          </p>
          {chartError && (
            <div className="mb-3 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
              <p className="text-xs text-amber-800 flex-1">Couldn't load the roles your team added, or which positions are protected: {chartError}</p>
              <button type="button" onClick={() => retry()} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
            </div>
          )}
          <button type="button" onClick={() => setAdding(true)} disabled={!loaded || adding || busy} className={`${mainButton} flex items-center gap-2 mb-3`}>
            <Plus size={14} /> Add a role
          </button>
        </>
      )}
      <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-role">Role</label>
      <select id="role-desc-role" value={role} onChange={pickRole} disabled={busy || showAdd} className={`${field} mb-3 disabled:opacity-60`}>
        {canEditOrgChart ? (
          <>
            <optgroup label="Built-in">{builtInOptions}</optgroup>
            {own.length > 0 && (
              <optgroup label="Added by your team">
                {own.map(p => <option key={p.tag} value={ownValue(p.tag)}>{p.tag}</option>)}
              </optgroup>
            )}
          </>
        ) : builtInOptions}
      </select>

      {showAdd ? (
        <PositionForm key="new" newHeading="New role" position={null} isProtected={false} hasPermissions={canEditPermissions} groups={groups} taken={taken} canSave={loaded} onSave={addRole} onClose={() => setAdding(false)} />
      ) : ownRole ? (
        <PositionForm key={`${role} ${formNo}`} position={ownRole} isProtected={protectedTags(saved).includes(ownRole.tag)} hasPermissions={canEditPermissions} groups={groups} taken={taken} canSave={loaded} onSave={saveOwnRole} onClose={freshForm} />
      ) : (
        <>
          {/* Not for the guide's entries that aren't positions (Financial, Scrummers). */}
          {isBuiltInPosition(role) && <Protection role={role} />}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-desc">Short description</label>
              <textarea id="role-desc-desc" rows={2} value={form.desc} onChange={set('desc')} placeholder={ROLE_DESC[role] || 'No default'} className={field} />
              {form.desc.length > MAX && <p className="text-xs text-red-700 mt-1">At most {MAX} characters.</p>}
            </div>
            {guide && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-summary">Role guide summary</label>
                  <textarea id="role-desc-summary" rows={2} value={form.summary} onChange={set('summary')} placeholder={guide.summary} className={field} />
                  {form.summary.length > MAX && <p className="text-xs text-red-700 mt-1">At most {MAX} characters.</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-objectives">Common objectives, one per line</label>
                  <textarea id="role-desc-objectives" rows={4} value={form.objectives} onChange={set('objectives')} placeholder={lines(guide.objectives)} className={field} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-sources">Where to look, one per line</label>
                  <textarea id="role-desc-sources" rows={3} value={form.sources} onChange={set('sources')} placeholder={lines(guide.sources)} className={field} />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button onClick={onSave} disabled={!changed || tooLong || busy}
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50">
              Save
            </button>
            {overrides[role] && (
              <button onClick={onReset} disabled={busy}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50">
                Reset to default
              </button>
            )}
            {customized.length > 0 && <span className="text-xs text-gray-600">{customized.length} role{customized.length === 1 ? '' : 's'} edited</span>}
          </div>
        </>
      )}
    </SettingsSection>
  )
}
