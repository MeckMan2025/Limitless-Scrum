import { useMemo, useState, useEffect } from 'react'
import { BookOpen } from 'lucide-react'
import { ROLE_DESC, roleLabel } from '../data/orgRoles'
import { ROLE_GUIDE } from '../data/roleGuide'
import { useRoleDescriptions } from '../lib/roleDescriptions'
import { useToast } from './ToastProvider'

// Settings › Role descriptions: a team's own wording for its roles, shown on
// the Org Chart, in User Management's role pickers and in the role guide.
// Empty fields show the built-in default; Reset puts a role back entirely.
// Each team has its own copy (src/lib/roleDescriptions.js), changed by its
// leads and admins (server/teamDocs.js).

const MAX = 600
const guideOf = Object.fromEntries(ROLE_GUIDE.flatMap(g => g.roles.map(r => [r.name, r])))
const ROLES = [...new Set([...Object.keys(ROLE_DESC), ...Object.keys(guideOf)])]
  .filter(r => r !== 'Guest')
  .sort((a, b) => roleLabel(a).localeCompare(roleLabel(b)))
const lines = (v) => (Array.isArray(v) ? v.join('\n') : '')
const toList = (s) => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 20)

export default function RoleDescriptionsEditor() {
  const { overrides, save, reset } = useRoleDescriptions()
  const { addToast } = useToast()
  const [role, setRole] = useState(ROLES[0])
  const mine = overrides[role] || {}
  const guide = guideOf[role]
  const blank = useMemo(() => ({
    desc: mine.desc || '', summary: mine.summary || '', objectives: lines(mine.objectives), sources: lines(mine.sources),
  }), [mine.desc, mine.summary, mine.objectives, mine.sources]) // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setForm(blank) }, [role, blank])

  const changed = JSON.stringify(form) !== JSON.stringify(blank)
  const tooLong = [form.desc, form.summary].some(v => v.length > MAX)
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))
  const run = async (fn, ok) => {
    setBusy(true)
    try { await fn(); addToast(ok, 'success') } catch (e) { addToast(e?.message || "Couldn't save that. Try again.", 'error') }
    setBusy(false)
  }
  const onSave = () => run(() => save(role, {
    desc: form.desc.trim(), summary: form.summary.trim(), objectives: toList(form.objectives), sources: toList(form.sources),
  }), `Saved the description of ${roleLabel(role)}`)
  const onReset = () => run(() => reset(role), `${roleLabel(role)} is back to the default`)

  const field = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-dark'
  const customized = Object.keys(overrides).filter(r => overrides[r])

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <BookOpen size={16} className="text-brand-blue-ink" />
        Role descriptions
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        Your team's own wording for each role, shown on the Org Chart, in the role pickers and in the role guide. Leave a field empty to use the default.
      </p>
      <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="role-desc-role">Role</label>
      <select id="role-desc-role" value={role} onChange={e => setRole(e.target.value)} className={`${field} mb-3`}>
        {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}{overrides[r] ? ' (edited)' : ''}</option>)}
      </select>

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
    </section>
  )
}
