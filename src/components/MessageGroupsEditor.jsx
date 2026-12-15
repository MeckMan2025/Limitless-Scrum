import { useEffect, useMemo, useState } from 'react'
import { Users, Plus, Search } from 'lucide-react'
import { roleLabel } from '../data/orgRoles'
import { useMessages, MAX_GROUP } from '../contexts/MessagesContext'
import { buildGroups, groupMembers, allPositions, nameTaken } from '../lib/messageGroupRules'
import { useMessageGroups, newGroupId } from '../lib/messageGroups'
import { useToast } from './ToastProvider'

// Settings › Message groups: the groups offered when someone starts a new
// message, for Admins only (server/teamDocs.js message_groups). Every position
// is a group already, even if nobody holds it yet; here they are renamed,
// changed, deleted and put back, and new ones made
// (src/lib/messageGroupRules.js).

const MAX_NAME = 60
const field = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-dark'
const label = 'block text-xs font-semibold text-gray-600 mb-1'
const plainButton = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50'
const count = (n) => `${n} ${n === 1 ? 'person' : 'people'}`
const same = (a, b) => a.length === b.length && a.every(x => b.includes(x))
const flip = (list, x) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x])

function Tick({ on, onChange, children }) {
  return (
    <label className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm text-gray-700 hover:bg-gray-50 cursor-pointer min-w-0">
      <input type="checkbox" checked={on} onChange={onChange} className="h-4 w-4 shrink-0 accent-brand-blue-dark" />
      {children}
    </label>
  )
}

// One group, new or being edited. `start` is taken once, when the form opens:
// a save that fails, or someone else's change arriving, keeps what was typed.
function GroupForm({ start, isNew, groups, people, canSave, onSave, onClose }) {
  const [name, setName] = useState(start.name)
  const [roles, setRoles] = useState(start.roles)
  const [ids, setIds] = useState(start.people)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Every position, held or not, and any ticked one that is neither in the
  // role picker nor held any more.
  const positions = useMemo(
    () => [...new Set([...allPositions(people), ...start.roles])].sort((a, b) => roleLabel(a).localeCompare(roleLabel(b))),
    [people, start.roles],
  )
  const s = q.trim().toLowerCase()
  const shown = s ? people.filter(p => p.display_name.toLowerCase().includes(s)) : people
  const members = groupMembers({ roles, people: ids }, people)
  // Saved ids not on the list (it is still loading, or they have left) stay in
  // the group, so saving early can't empty it.
  const unknown = ids.filter(id => !people.some(p => String(p.id) === id)).length

  const taken = !!name.trim() && nameTaken(groups, name, start.id)
  const changed = isNew || name.trim() !== start.name || !same(roles, start.roles) || !same(ids, start.people)
  const ready = canSave && !busy && changed && !!name.trim() && !taken && (roles.length > 0 || ids.length > 0)

  const submit = async (e) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      await onSave({ name, roles, people: ids })
    } catch (err) {
      setError(err?.message || "Couldn't save that. Try again.")
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <h4 className="text-sm font-semibold text-gray-700">{isNew ? 'New group' : `Edit ${start.name}`}</h4>
      <div>
        <label className={label} htmlFor="message-group-name">Name</label>
        <input id="message-group-name" value={name} onChange={e => setName(e.target.value)} maxLength={MAX_NAME} placeholder="Travel group" className={field} />
        {taken && <p className="text-xs text-red-700 mt-1">Another group already has that name.</p>}
      </div>
      <fieldset>
        <legend className={label}>Positions</legend>
        <p className="text-xs text-gray-600 mb-1">Everyone who holds a ticked position is in the group, also when roles change. To leave one of them out, untick the position and tick the people you want.</p>
        <div className="grid sm:grid-cols-2 max-h-48 overflow-y-auto border border-gray-200 rounded-lg p-1">
          {positions.map(tag => (
            <Tick key={tag} on={roles.includes(tag)} onChange={() => setRoles(v => flip(v, tag))}>
              <span className="truncate flex-1">{roleLabel(tag)}</span>
              <span className="text-xs text-gray-600 shrink-0">{groupMembers({ roles: [tag], people: [] }, people).length}</span>
            </Tick>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className={label}>People</legend>
        <div className="flex items-center gap-2 px-3 py-2 mb-1 rounded-lg border border-gray-300">
          <Search size={14} className="text-gray-500 shrink-0" />
          <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
            placeholder="Find a teammate" aria-label="Find a teammate" className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-700" />
        </div>
        <div className="grid sm:grid-cols-2 max-h-60 overflow-y-auto border border-gray-200 rounded-lg p-1">
          {shown.map(p => (
            <Tick key={p.id} on={ids.includes(String(p.id))} onChange={() => setIds(v => flip(v, String(p.id)))}>
              <span className="truncate flex-1">{p.display_name}</span>
            </Tick>
          ))}
          {shown.length === 0 && <p className="p-2 text-sm text-gray-600">{s ? 'Nobody by that name.' : 'No teammates loaded yet.'}</p>}
        </div>
        {unknown > 0 && <p className="text-xs text-gray-600 mt-1">Also saved in this group: {count(unknown)} not on this list. They get no messages while they aren't on it.</p>}
      </fieldset>
      <p className="text-xs font-semibold text-gray-700" role="status">{count(members.length)} in this group</p>
      {members.length > MAX_GROUP && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          A conversation holds at most {MAX_GROUP} people, including the sender, so nobody can message this whole group at once.
        </p>
      )}
      {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!ready} className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50">
          {busy ? 'Saving...' : 'Save'}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50">
          Cancel
        </button>
      </div>
    </form>
  )
}

export default function MessageGroupsEditor() {
  // Everyone who can receive messages, you included: an Admin can be in a group.
  const { allPeople, refreshPeople } = useMessages()
  // Once, on opening: live changes keep the list current from there, except
  // for your own positions (lib/messagePeople.js).
  useEffect(() => { refreshPeople() }, [refreshPeople])
  const { saved, loaded, error, retry, save, remove, reset } = useMessageGroups()
  const { addToast } = useToast()
  const [editing, setEditing] = useState(null) // { start, isNew }
  const [confirmId, setConfirmId] = useState(null)
  const [busy, setBusy] = useState(false)
  const groups = useMemo(() => buildGroups(saved, allPeople, { includeDeleted: true }), [saved, allPeople])

  const run = async (fn, ok) => {
    setBusy(true)
    try { await fn(); addToast(ok, 'success') } catch (e) { addToast(e?.message || "Couldn't save that. Try again.", 'error') }
    setBusy(false)
  }
  const openNew = () => { setConfirmId(null); setEditing({ start: { id: newGroupId(), name: '', roles: [], people: [] }, isNew: true }) }
  const openEdit = (g) => { setConfirmId(null); setEditing({ start: g, isNew: false }) }
  const onSave = async (fields) => {
    await save(editing.start.id, fields)
    setEditing(null)
    addToast(`Saved the group ${fields.name.trim()}`, 'success')
  }
  const onDelete = (g) => { setConfirmId(null); run(() => remove(g.id), `Deleted the group ${g.name}`) }

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <Users size={16} className="text-brand-blue-ink" />
        Message groups
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        The groups anyone can pick when they start a new message. Each position has one already, even if nobody holds it yet. Everyone on the team can see the groups and who is in them. Conversations already started keep their people.
      </p>
      {!loaded && !error && <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading message groups...</p>}
      {error && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't load the message groups: {error}</p>
          <button onClick={() => retry()} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}

      {editing ? (
        <GroupForm key={editing.start.id} start={editing.start} isNew={editing.isNew} groups={groups} people={allPeople}
          canSave={loaded} onSave={onSave} onClose={() => setEditing(null)} />
      ) : loaded && (
        <>
          <ul className="space-y-1 mb-3" aria-label="Message groups">
            {groups.map(g => (
              <li key={g.id} className="px-3 py-2 rounded-lg bg-gray-50">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex-1 min-w-[9rem]">
                    <p className={`text-sm font-medium break-words ${g.deleted ? 'text-gray-500 line-through' : 'text-gray-700'}`}>{g.name}</p>
                    <p className="text-xs text-gray-600">
                      {g.deleted ? 'Deleted' : count(g.members.length)}{g.changed && !g.custom && !g.deleted ? ' · edited' : ''}
                    </p>
                  </div>
                  {g.changed && !g.custom && (
                    <button onClick={() => run(() => reset(g.id), `${roleLabel(g.id.slice('role:'.length))} is back to the default`)} disabled={busy} className={plainButton}>Reset to default</button>
                  )}
                  {!g.deleted && (
                    <>
                      <button onClick={() => openEdit(g)} disabled={busy} aria-label={`Edit ${g.name}`} className={plainButton}>Edit</button>
                      <button onClick={() => setConfirmId(g.id)} disabled={busy} aria-label={`Delete ${g.name}`} className={plainButton}>Delete</button>
                    </>
                  )}
                </div>
                {/* Asked in the page, not a browser dialog. */}
                {confirmId === g.id && !g.deleted && (
                  <div className="flex flex-wrap items-center gap-2 mt-2 p-2 rounded-lg border border-red-200 bg-red-50" role="alertdialog" aria-label={`Delete ${g.name}`}>
                    <p className="flex-1 min-w-[12rem] text-xs text-red-800">
                      Delete {g.name}? Nobody on the team can pick it for a new message any more. {g.custom ? "It can't be brought back." : 'Reset to default brings the position\'s own group back.'}
                    </p>
                    <button onClick={() => onDelete(g)} disabled={busy} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-700 hover:bg-red-800">Delete</button>
                    <button onClick={() => setConfirmId(null)} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-100">Keep</button>
                  </div>
                )}
              </li>
            ))}
            {groups.length === 0 && <li className="text-sm text-gray-600">No groups to show yet.</li>}
          </ul>
          <button onClick={openNew} disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50 flex items-center gap-2">
            <Plus size={14} />
            New group
          </button>
        </>
      )}
    </section>
  )
}
