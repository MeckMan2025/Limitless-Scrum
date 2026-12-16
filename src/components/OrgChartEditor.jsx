import { useCallback, useEffect, useMemo, useState } from 'react'
import { Network, Plus, ArrowUp, ArrowDown } from 'lucide-react'
import { roleLabel } from '../data/orgRoles'
import { restHeaders } from '../lib/restHeaders'
import { storedTeamScope } from '../lib/teamScope'
import { inviteRoles } from '../lib/inviteRoles'
import { useOrgChart, newGroupId } from '../lib/orgChart'
import {
  buildChart, flatGroups, hasOrder, tidyName, positionNameRefusal, ownPositions, protectedTags,
  MAX_POSITION_NAME, GROUP_COLORS, BUILT_IN_PARENTS,
  addPositionPatch, describePatch, removePositionPatch, movePatch, groupPatch, removeGroupPatch, orderPatch, resetOrderPatch,
} from '../lib/orgChartRules'
import { PROTECT_HELP } from '../lib/protectedPositions'
import { resetPermissionsPatch } from '../lib/permissionRules'
import { usePositionPermissions } from '../lib/positionPermissions'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'

// Settings › Org chart: the team's own positions and groups, and the order of
// the Org Chart, for Admins only (server/teamDocs.js org_chart). The built-in
// positions can be moved and ordered too, and the built-in groups ordered;
// neither can be renamed or deleted (src/lib/orgChartRules.js).

const MAX_DESC = 600
const MAX_GROUP_NAME = 40
const field = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-blue-dark disabled:opacity-60'
const label = 'block text-xs font-semibold text-gray-600 mb-1'
const plainButton = 'px-2.5 py-1 rounded-lg text-xs font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50'
const mainButton = 'px-4 py-2 rounded-lg text-sm font-semibold bg-brand-blue-dark text-white disabled:opacity-50'
const cancelButton = 'px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100 disabled:opacity-50'
const DOT = { orange: 'bg-orange-500', blue: 'bg-blue-500', green: 'bg-green-500', teal: 'bg-teal-500', purple: 'bg-purple-500', red: 'bg-red-500' }
const COLOR_NAME = { orange: 'Orange', blue: 'Blue', green: 'Green', teal: 'Teal', purple: 'Purple', red: 'Red' }

// ---- who has a position ------------------------------------------------------

const url = import.meta.env.VITE_SUPABASE_URL
const getRows = async (path) => {
  const res = await fetch(`${url}/rest/v1/${path}`, { headers: restHeaders() })
  if (!res.ok) throw new Error(`The server said ${res.status}`)
  return res.json()
}
const tally = (lists) => {
  const n = {}
  for (const tag of lists.flatMap(tags => [...new Set(tags)])) n[tag] = (n[tag] || 0) + 1
  return n
}
// { held, invited }: for each position, how many people hold it and how many
// pending invitations give it. An invitation stays on the list after its
// person has an account; by then it is their profile that counts.
async function loadUsage() {
  const [profiles, invites] = await Promise.all([
    getRows(`profiles?${storedTeamScope()}&select=id,email,function_tags`),
    getRows(`approved_emails?${storedTeamScope()}&select=id,email,role`),
  ])
  const norm = (v) => String(v || '').trim().toLowerCase()
  const joined = new Set(profiles.map(p => norm(p.email)).filter(Boolean))
  return {
    held: tally(profiles.map(p => p.function_tags || [])),
    invited: tally(invites.filter(i => !joined.has(norm(i.email))).map(i => inviteRoles(i.role).tags)),
  }
}
// "2 people hold it · on 1 pending invitation", or '' when it is free.
const usedText = (usage, tag) => {
  const held = usage.held[tag] || 0, invited = usage.invited[tag] || 0
  return [
    held && `${held} ${held === 1 ? 'person holds' : 'people hold'} it`,
    invited && `on ${invited} pending invitation${invited === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ')
}

// ---- the two forms -----------------------------------------------------------

// Saving for a form: a save that fails shows why and keeps what was typed.
function useSubmit(ready, save) {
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

function FormEnd({ error, ready, busy, onClose }) {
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

const groupOptions = (groups) => groups.map(g => {
  const parent = g.parent && groups.find(x => x.id === g.parent)
  return <option key={g.id} value={g.id}>{parent ? `${parent.name} › ${g.name}` : g.name}</option>
})

// A new position, or (with `position`) the description of one, and whether it
// is protected (src/lib/protectedPositions.js).
function PositionForm({ position, isProtected, hasPermissions, groups, taken, canSave, onSave, onClose }) {
  const [name, setName] = useState(position?.tag || '')
  const [desc, setDesc] = useState(position?.desc || '')
  const [group, setGroup] = useState(groups[0]?.id || '')
  // As it was when the form opened, like the description.
  const [wasProtected] = useState(isProtected)
  const [protect, setProtect] = useState(isProtected)
  const tidy = tidyName(name)
  const wrong = position || !tidy ? null
    : positionNameRefusal(tidy) || (taken.includes(tidy.toLowerCase()) ? 'There is already a position with that name.' : null)
  const ready = canSave && !!tidy && !wrong && desc.trim().length <= MAX_DESC && (!position || desc.trim() !== position.desc || protect !== wasProtected)
  // Editing sends the protection only if it was changed here; a new position
  // always does, so it never picks up an old mark left under its name.
  const { busy, error, submit } = useSubmit(ready, () => onSave({ name: tidy, desc, group, protect: position && protect === wasProtected ? undefined : protect }))

  return (
    <form onSubmit={submit} className="space-y-3">
      <h4 className="text-sm font-semibold text-gray-700">{position ? `Edit ${position.tag}` : 'New position'}</h4>
      {!position && (
        <div>
          <label className={label} htmlFor="org-position-name">Name</label>
          <input id="org-position-name" value={name} onChange={e => setName(e.target.value)} maxLength={MAX_POSITION_NAME} placeholder="Travel Lead" className={field} />
          {wrong
            ? <p className="text-xs text-red-700 mt-1">{wrong}</p>
            : <p className="text-xs text-gray-600 mt-1">The name can't be changed later. To rename a position, add a new one and move people over.</p>}
        </div>
      )}
      <div>
        <label className={label} htmlFor="org-position-desc">Description</label>
        <textarea id="org-position-desc" rows={3} value={desc} onChange={e => setDesc(e.target.value)} placeholder="Plans buses, hotels and meals for competitions." className={field} />
        {desc.trim().length > MAX_DESC && <p className="text-xs text-red-700 mt-1">At most {MAX_DESC} characters.</p>}
      </div>
      {!position && (
        <div>
          <label className={label} htmlFor="org-position-group">Group</label>
          <select id="org-position-group" value={group} onChange={e => setGroup(e.target.value)} className={field}>{groupOptions(groups)}</select>
        </div>
      )}
      <div>
        <label className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700">
          <input type="checkbox" checked={protect} onChange={e => setProtect(e.target.checked)} aria-describedby="org-position-protect-help" className="h-4 w-4 accent-brand-blue-dark" />
          Protected position
        </label>
        <p id="org-position-protect-help" className="text-xs text-gray-600 mt-1">{PROTECT_HELP}</p>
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

// A new group, or (with `group`) editing one.
function GroupForm({ group, groups, canSave, onSave, onClose }) {
  const [name, setName] = useState(group?.name || '')
  const [color, setColor] = useState(group?.color || GROUP_COLORS[0])
  const [parent, setParent] = useState(group?.parent || '')
  const taken = groups.some(g => g.id !== group?.id && g.name.toLowerCase() === name.trim().toLowerCase())
  const changed = !group || name.trim() !== group.name || color !== group.color || parent !== (group.parent || '')
  const ready = canSave && !!name.trim() && !taken && changed
  const { busy, error, submit } = useSubmit(ready, () => onSave({ name, color, parent }))
  // Groups go one level deep, so one holding others can't go inside another.
  const hasParts = !!group && groups.some(g => g.parent === group.id)
  const parents = groups.filter(g => !g.parent && g.id !== group?.id && (g.own || BUILT_IN_PARENTS.includes(g.id)))

  return (
    <form onSubmit={submit} className="space-y-3">
      <h4 className="text-sm font-semibold text-gray-700">{group ? `Edit ${group.name}` : 'New group'}</h4>
      <div>
        <label className={label} htmlFor="org-group-name">Name</label>
        <input id="org-group-name" value={name} onChange={e => setName(e.target.value)} maxLength={MAX_GROUP_NAME} placeholder="Travel" className={field} />
        {taken && <p className="text-xs text-red-700 mt-1">Another group already has that name.</p>}
      </div>
      <fieldset>
        <legend className={label}>Color</legend>
        <div className="flex flex-wrap gap-2">
          {GROUP_COLORS.map(c => (
            <label key={c} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border-2 text-xs font-semibold text-gray-700 cursor-pointer focus-within:ring-2 focus-within:ring-brand-blue-dark ${color === c ? 'border-brand-blue-dark bg-gray-50' : 'border-gray-200 hover:bg-gray-50'}`}>
              <input type="radio" name="org-group-color" value={c} checked={color === c} onChange={() => setColor(c)} className="sr-only" />
              <span className={`h-3 w-3 rounded-full ${DOT[c]}`} />
              {COLOR_NAME[c]}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className={label} htmlFor="org-group-parent">Part of</label>
        <select id="org-group-parent" value={parent} onChange={e => setParent(e.target.value)} disabled={hasParts} className={field}>
          <option value="">Nothing (a group of its own)</option>
          {groupOptions(parents)}
        </select>
        {hasParts && <p className="text-xs text-gray-600 mt-1">This group has groups inside it, so it can't be part of another one.</p>}
      </div>
      <FormEnd error={error} ready={ready} busy={busy} onClose={onClose} />
    </form>
  )
}

// ---- the list ----------------------------------------------------------------

function Arrows({ name, ids, at, onOrder }) {
  const move = (to) => {
    const next = [...ids]
    const [id] = next.splice(at, 1)
    next.splice(to, 0, id)
    onOrder(next)
  }
  const arrow = 'p-1 rounded text-gray-600 hover:bg-gray-200 disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <span className="flex items-center shrink-0">
      <button type="button" onClick={() => move(at - 1)} disabled={at === 0} aria-label={`Move ${name} up`} className={arrow}><ArrowUp size={14} /></button>
      <button type="button" onClick={() => move(at + 1)} disabled={at === ids.length - 1} aria-label={`Move ${name} down`} className={arrow}><ArrowDown size={14} /></button>
    </span>
  )
}

// Asked in the page, not a browser dialog.
function ConfirmDelete({ name, busy, onDelete, onKeep }) {
  return (
    <div className="flex flex-wrap items-center gap-2 mt-2 p-2 rounded-lg border border-red-200 bg-red-50" role="alertdialog" aria-label={`Delete ${name}`}>
      <p className="flex-1 min-w-[10rem] text-xs text-red-800">Delete {name}? It can't be brought back.</p>
      <button type="button" onClick={onDelete} disabled={busy} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50">Delete</button>
      <button type="button" onClick={onKeep} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-100">Keep</button>
    </div>
  )
}

function PositionRow({ position, group, ids, at, list }) {
  const { groups, usage, busy, confirmId, setConfirmId, onOrder, onMove, onEditPosition, onDeletePosition } = list
  const { tag, own } = position
  const name = roleLabel(tag)
  const used = own && usage ? usedText(usage, tag) : ''
  return (
    <li className="px-3 py-1.5 rounded-lg bg-gray-50">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[8rem]">
          <p className="text-sm text-gray-700 break-words">{name}</p>
          {own && <p className="text-xs text-gray-600">Added by your team{usage ? ` · ${used || 'nobody holds it'}` : ''}</p>}
        </div>
        <select value={group.id} onChange={e => onMove(position, e.target.value)} disabled={busy} aria-label={`Group for ${name}`}
          className="max-w-[11rem] px-2 py-1 border border-gray-300 rounded-lg text-xs bg-white text-gray-700 disabled:opacity-50">
          {groupOptions(groups)}
        </select>
        {own && (
          <>
            <button type="button" onClick={() => onEditPosition(position)} disabled={busy} aria-label={`Edit ${name}`} className={plainButton}>Edit</button>
            <button type="button" onClick={() => setConfirmId(tag)} disabled={busy || !usage || !!used} aria-label={`Delete ${name}`}
              title={used ? `Can't be deleted yet: ${used}` : undefined} className={plainButton}>Delete</button>
          </>
        )}
        <Arrows name={name} ids={ids} at={at} onOrder={onOrder} />
      </div>
      {own && confirmId === tag && <ConfirmDelete name={name} busy={busy} onDelete={() => onDeletePosition(position)} onKeep={() => setConfirmId(null)} />}
    </li>
  )
}

function GroupBlock({ group, ids, at, list }) {
  const { busy, confirmId, setConfirmId, onOrder, onEditGroup, onDeleteGroup } = list
  const empty = !group.roles.length && !group.subs.length
  const tags = group.roles.map(r => r.tag)
  const subIds = group.subs.map(s => s.id)
  return (
    <li className="rounded-xl border border-gray-200 p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className={`h-3 w-3 rounded-full shrink-0 ${DOT[group.color]}`} />
        <h4 className="flex-1 min-w-[6rem] text-sm font-semibold text-gray-700 break-words">{group.name}</h4>
        {group.own && (
          <>
            <button type="button" onClick={() => onEditGroup(group)} disabled={busy} aria-label={`Edit the group ${group.name}`} className={plainButton}>Edit</button>
            <button type="button" onClick={() => setConfirmId(group.id)} disabled={busy || !empty} aria-label={`Delete the group ${group.name}`}
              title={empty ? undefined : 'Move everything out of it first'} className={plainButton}>Delete</button>
          </>
        )}
        <Arrows name={`the group ${group.name}`} ids={ids} at={at} onOrder={onOrder} />
      </div>
      {group.own && empty && confirmId === group.id && (
        <div className="mb-2"><ConfirmDelete name={`the group ${group.name}`} busy={busy} onDelete={() => onDeleteGroup(group)} onKeep={() => setConfirmId(null)} /></div>
      )}
      {group.roles.length > 0 && (
        <ol className="space-y-1" aria-label={`Positions in ${group.name}`}>
          {group.roles.map((r, i) => <PositionRow key={r.tag} position={r} group={group} ids={tags} at={i} list={list} />)}
        </ol>
      )}
      {empty && <p className="text-xs text-gray-600">Nothing in this group yet.</p>}
      {group.subs.length > 0 && (
        <ol className="space-y-2 mt-2" aria-label={`Groups in ${group.name}`}>
          {group.subs.map((s, i) => <GroupBlock key={s.id} group={s} ids={subIds} at={i} list={list} />)}
        </ol>
      )}
    </li>
  )
}

export default function OrgChartEditor() {
  const { saved, loaded, error, retry, save } = useOrgChart()
  // Only our own team has position permissions, not a visiting one.
  const { canEditPermissions } = usePermissions()
  const { save: savePermissions } = usePositionPermissions()
  const { addToast } = useToast()
  const [editing, setEditing] = useState(null) // { kind: 'position' | 'group', item }
  const [confirmId, setConfirmId] = useState(null)
  const [busy, setBusy] = useState(false)
  const chart = useMemo(() => buildChart(saved), [saved])
  const groups = useMemo(() => flatGroups(chart), [chart])
  const taken = useMemo(() => ownPositions(saved).map(p => p.tag.toLowerCase()), [saved])

  // Who holds what, to know which positions can be deleted. Until it has
  // loaded, none can.
  const [usage, setUsage] = useState(null)
  const [usageError, setUsageError] = useState('')
  const refreshUsage = useCallback(async () => {
    setUsageError('')
    try {
      const now = await loadUsage()
      setUsage(now)
      return now
    } catch (e) {
      setUsage(null)
      setUsageError(e?.message || 'Could not reach the server')
      throw new Error("Couldn't check who holds that position. Try again.")
    }
  }, [])
  useEffect(() => { refreshUsage().catch(() => { /* shown as usageError */ }) }, [refreshUsage])

  const run = async (fn, ok) => {
    setBusy(true)
    try { await fn(); if (ok) addToast(ok, 'success') } catch (e) { addToast(e?.message || "Couldn't save that. Try again.", 'error') }
    setBusy(false)
  }
  const open = (kind, item = null) => { setConfirmId(null); setEditing({ kind, item }) }
  const close = () => setEditing(null)

  const savePosition = async ({ name, desc, group, protect }) => {
    await save(editing.item ? describePatch(name, desc, protect) : addPositionPatch(name, { desc, group, protect }))
    close()
    addToast(`Saved the position ${name}`, 'success')
  }
  const saveGroup = async (fields) => {
    await save(groupPatch(editing.item?.id || newGroupId(), fields, editing.item))
    close()
    addToast(`Saved the group ${fields.name.trim()}`, 'success')
  }

  const list = {
    groups, usage, busy, confirmId, setConfirmId,
    // As in Menu order: shown at once, put back if it couldn't be saved.
    onOrder: (ids) => { save(orderPatch(ids)).catch(e => addToast(e?.message || 'Could not save the order. Try again.', 'error')) },
    onMove: (p, to) => run(() => save(movePatch(p.tag, to)), `Moved ${roleLabel(p.tag)} to ${groups.find(g => g.id === to)?.name}`),
    onEditPosition: (p) => open('position', p),
    onEditGroup: (g) => open('group', g),
    // Looked up again first: someone may have been given it since.
    onDeletePosition: (p) => {
      setConfirmId(null)
      run(async () => {
        const used = usedText(await refreshUsage(), p.tag)
        if (used) throw new Error(`${p.tag} can't be deleted yet: ${used}`)
        // What it was allowed goes first, so a later position with the same
        // name starts clean. If that fails, the position stays.
        if (canEditPermissions) await savePermissions(resetPermissionsPatch(p.tag))
        await save(removePositionPatch(p.tag))
      }, `Deleted the position ${p.tag}`)
    },
    onDeleteGroup: (g) => { setConfirmId(null); run(() => save(removeGroupPatch(g.id)), `Deleted the group ${g.name}`) },
  }
  const topIds = chart.map(g => g.id)

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <h3 className="font-semibold text-gray-700 mb-1 flex items-center gap-2">
        <Network size={16} className="text-brand-blue-ink" />
        Org chart
      </h3>
      <p className="text-xs text-gray-600 mb-3">
        Add positions and groups, move positions between groups and change the order. This changes the Org Chart for everyone on the team, but not what anyone can do in the app{canEditPermissions ? '; that is in Position permissions' : ''}. Protecting a position only limits who can give it or take it away; the built-in ones are protected in Role descriptions. Team Lead stays at the top, and Project Managers and Mentors & Coaches at the bottom. To delete a position you added, first take it off everyone who holds it; to delete a group, first move everything out of it.
      </p>
      {!loaded && !error && <p className="text-xs text-gray-600 mb-2 animate-pulse" role="status">Loading the Org Chart...</p>}
      {error && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't load the Org Chart: {error}</p>
          <button type="button" onClick={() => retry()} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}
      {usageError && (
        <div className="mb-2 flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200" role="alert">
          <p className="text-xs text-amber-800 flex-1">Couldn't check who holds each position, so none can be deleted: {usageError}</p>
          <button type="button" onClick={() => refreshUsage().catch(() => { /* shown as usageError */ })} className="text-xs px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100">Retry</button>
        </div>
      )}

      {editing?.kind === 'position' ? (
        <PositionForm key={editing.item?.tag || 'new'} position={editing.item} isProtected={!!editing.item && protectedTags(saved).includes(editing.item.tag)} hasPermissions={canEditPermissions} groups={groups} taken={taken} canSave={loaded} onSave={savePosition} onClose={close} />
      ) : editing?.kind === 'group' ? (
        <GroupForm key={editing.item?.id || 'new'} group={editing.item} groups={groups} canSave={loaded} onSave={saveGroup} onClose={close} />
      ) : loaded && (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <button type="button" onClick={() => open('position')} disabled={busy} className={`${mainButton} flex items-center gap-2`}><Plus size={14} /> Add position</button>
            <button type="button" onClick={() => open('group')} disabled={busy} className={`${mainButton} flex items-center gap-2`}><Plus size={14} /> Add group</button>
          </div>
          <ol className="space-y-3" aria-label="Org Chart groups">
            {chart.map((g, i) => <GroupBlock key={g.id} group={g} ids={topIds} at={i} list={list} />)}
          </ol>
          {hasOrder(saved) && (
            <button type="button" onClick={() => run(() => save(resetOrderPatch()), 'The Org Chart is back to the usual order')} disabled={busy}
              className="mt-3 text-xs font-semibold text-brand-blue-ink hover:underline disabled:opacity-50">
              Back to the usual order
            </button>
          )}
        </>
      )}
    </section>
  )
}
