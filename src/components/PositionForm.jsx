import { useId, useState } from 'react'
import { tidyName, positionNameRefusal, MAX_POSITION_NAME } from '../lib/orgChartRules'
import { PROTECT_HELP } from '../lib/protectedPositions'

// The form for a position the team adds, and the pieces it shares with the
// group form. Used in Settings › Org chart and Settings › Role descriptions:
// both save to the same Org Chart (src/lib/orgChartRules.js).

const MAX_DESC = 600
export const field = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-blue-dark disabled:opacity-60'
export const label = 'block text-xs font-semibold text-gray-600 mb-1'
export const mainButton = 'px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50'
const cancelButton = 'px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50'

// Saving for a form: a save that fails shows why and keeps what was typed.
export function useSubmit(ready, save) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      await save()
    } catch (err) {
      setError(err?.message || "Couldn't save that. Try again.")
      setBusy(false)
    }
  }
  return { busy, error, submit }
}

export function FormEnd({ error, ready, busy, onClose }) {
  return (
    <>
      {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!ready || busy} className={mainButton}>{busy ? 'Saving...' : 'Save'}</button>
        <button type="button" onClick={onClose} disabled={busy} className={cancelButton}>Cancel</button>
      </div>
    </>
  )
}

export const groupOptions = (groups) => groups.map(g => {
  const parent = g.parent && groups.find(x => x.id === g.parent)
  return <option key={g.id} value={g.id}>{parent ? `${parent.name} › ${g.name}` : g.name}</option>
})

// A new position, or (with `position`) the description of one, and whether it
// is protected (src/lib/protectedPositions.js).
export default function PositionForm({ position, isProtected, hasPermissions, groups, taken, canSave, onSave, onClose, newHeading = 'New position' }) {
  // Two of these can be on the page at once, one in each Settings section.
  const id = useId()
  const [name, setName] = useState(position?.tag || '')
  // Only what was changed here, over what is saved; null until then. So a form
  // left open follows a change made in the other section, and can't put the
  // old wording back.
  const [newDesc, setNewDesc] = useState(null)
  const [newProtect, setNewProtect] = useState(null)
  const desc = newDesc ?? position?.desc ?? ''
  const protect = newProtect ?? isProtected
  const [group, setGroup] = useState(groups[0]?.id || '')
  const tidy = tidyName(name)
  const wrong = position || !tidy ? null
    : positionNameRefusal(tidy) || (taken.includes(tidy.toLowerCase()) ? 'There is already a position with that name.' : null)
  const ready = canSave && !!tidy && !wrong && desc.trim().length <= MAX_DESC && (!position || desc.trim() !== position.desc || protect !== isProtected)
  // Editing sends the protection only if it was changed here; a new position
  // always does, so it never picks up an old mark left under its name.
  const { busy, error, submit } = useSubmit(ready, () => onSave({ name: tidy, desc, group, protect: position && protect === isProtected ? undefined : protect }))

  return (
    <form onSubmit={submit} className="space-y-3">
      <h4 className="text-sm font-semibold text-gray-700">{position ? `Edit ${position.tag}` : newHeading}</h4>
      {!position && (
        <div>
          <label className={label} htmlFor={`${id}-name`}>Name</label>
          <input id={`${id}-name`} value={name} onChange={e => setName(e.target.value)} maxLength={MAX_POSITION_NAME} placeholder="Travel Lead" className={field} />
          {wrong
            ? <p className="text-xs text-red-700 mt-1">{wrong}</p>
            : <p className="text-xs text-gray-600 mt-1">The name can't be changed later. To rename a position, add a new one and move people over.</p>}
        </div>
      )}
      <div>
        <label className={label} htmlFor={`${id}-desc`}>Description</label>
        <textarea id={`${id}-desc`} rows={3} value={desc} onChange={e => setNewDesc(e.target.value)} placeholder="Plans buses, hotels and meals for competitions." className={field} />
        {desc.trim().length > MAX_DESC && <p className="text-xs text-red-700 mt-1">At most {MAX_DESC} characters.</p>}
      </div>
      {!position && (
        <div>
          <label className={label} htmlFor={`${id}-group`}>Group</label>
          <select id={`${id}-group`} value={group} onChange={e => setGroup(e.target.value)} className={field}>{groupOptions(groups)}</select>
        </div>
      )}
      <div>
        <label className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700">
          <input type="checkbox" checked={protect} onChange={e => setNewProtect(e.target.checked)} aria-describedby={`${id}-protect-help`} className="h-4 w-4 accent-brand-blue-dark" />
          Protected position
        </label>
        <p id={`${id}-protect-help`} className="text-xs text-gray-600 mt-1">{PROTECT_HELP}</p>
      </div>
      <p className="text-xs text-gray-600">
        {hasPermissions
          ? "A new position is a title with a description: holding it doesn't let anyone do more in the app until an Admin ticks something for it in Settings › Position permissions."
          : "A position is a title with a description. It doesn't change what anyone can do in the app."}
        {' '}Protecting it only limits who can give it or take it away.
      </p>
      <FormEnd error={error} ready={ready} busy={busy} onClose={onClose} />
    </form>
  )
}
