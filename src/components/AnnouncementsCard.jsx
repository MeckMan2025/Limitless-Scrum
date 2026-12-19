import { useEffect, useState, useCallback, useMemo, useRef, Fragment } from 'react'
import { Megaphone, Plus, Trash2, Users, Pencil, Bold, Italic, List } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { ROLE_PICKER_GROUPS, roleLabel } from '../data/orgRoles'
import { useOrgChart } from '../lib/orgChart'
import { ownPickerGroups } from '../lib/orgChartRules'
import { storedTeamScope } from '../lib/teamScope'
import { channelName } from '../lib/realtimeChannel'
import { notify } from '../lib/notify'
import { parseAnnouncement, wrapSelection, bulletLines, insertAt, officeLink } from '../lib/announcementText'
import { LinkFromOffice, OfficeLink } from './OfficeLinks'

// Announcements on the home screen. Leads (account admins) post them, for
// everyone or for the people holding chosen positions, edit and delete them.
// Everyone else sees the ones meant for them; a lead sees them all, each
// marked with who it is for. The server decides who may post
// (server/announcementRules.js) and only ever shows this team's.

const url = import.meta.env.VITE_SUPABASE_URL
const MAX = 1000
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init,
  headers: restHeaders({ 'Content-Type': 'application/json', ...(init.headers || {}) }),
})
const whenText = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const live = (a) => !a.expires_at || Date.parse(a.expires_at) > Date.now()
// Guest is an account kind, not a position to announce to.
const GROUPS = ROLE_PICKER_GROUPS.filter(g => g.label !== 'Access')

const audienceText = (a) => (a.audience?.everyone || !a.audience?.roles?.length ? 'Everyone' : a.audience.roles.map(roleLabel).join(', '))

function useAnnouncements() {
  const [items, setItems] = useState([])
  const [loaded, setLoaded] = useState(false)
  const load = useCallback(async () => {
    try {
      const res = await rest('home_announcements?select=*&order=created_at.desc&limit=50')
      if (res.ok) setItems(await res.json())
    } catch { /* offline: keep what we have */ }
    setLoaded(true)
  }, [])
  useEffect(() => {
    load()
    const ch = supabase.channel(channelName('home-announcements'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'home_announcements' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load])
  return { items, loaded, reload: load }
}

// A bell notification for each person the announcement is for, so it is seen
// by someone who is not on the home page. The server reads the announcement
// and its audience (server/notify.js).
const notifyAudience = (announcement) => notify('announcement', announcement.id)

// The local calendar day of a stored last-day time, for a date input.
const dayInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// An announcement's text, with its **bold**, _italic_, "- " bullets and links
// (src/lib/announcementText.js), drawn as React elements: no stored HTML is
// ever put on the page. Line breaks show as typed.
const drawPieces = (pieces) => pieces.map((p, i) => {
  if (p.bold) return <strong key={i}>{drawPieces(p.bold)}</strong>
  if (p.italic) return <em key={i}>{drawPieces(p.italic)}</em>
  if (p.link) return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="underline text-brand-blue-dark">{p.link}</a>
  if (p.office) return <OfficeLink key={i} id={p.office} title={p.title} />
  return <Fragment key={i}>{p.text}</Fragment>
})

function AnnouncementBody({ text }) {
  const blocks = useMemo(() => parseAnnouncement(text), [text])
  return (
    <div className="text-sm text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      {blocks.map((b, i) => (b.list
        ? <ul key={i} className="list-disc pl-5">{b.list.map((item, j) => <li key={j}>{drawPieces(item)}</li>)}</ul>
        : <p key={i}>
            {b.lines.map((line, j) => <Fragment key={j}>{j > 0 && '\n'}{drawPieces(line)}</Fragment>)}
            {/* A blank last line (before a list) needs a second break to show. */}
            {!b.lines[b.lines.length - 1].length && '\n'}
          </p>))}
    </div>
  )
}

// A new announcement, or (with `a`) editing one. An edit tells nobody again.
function AnnouncementForm({ a, onDone }) {
  const { user, username } = useUser()
  // The built-in positions, then the ones the team's Admins added.
  const { saved: orgChart } = useOrgChart()
  const groups = [...GROUPS, ...ownPickerGroups(orgChart)]
  const [text, setText] = useState(a?.body || '')
  const box = useRef(null)
  // A toolbar button: change the selected text, then put the cursor back.
  const format = (change) => {
    const el = box.current
    if (!el) return
    const next = change(text, el.selectionStart, el.selectionEnd)
    setText(next.value)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.start, next.end) })
  }
  const tool = 'p-1.5 rounded text-gray-700 hover:bg-gray-200'
  const [everyone, setEveryone] = useState(a ? !!(a.audience?.everyone || !a.audience?.roles?.length) : true)
  const [roles, setRoles] = useState(() => new Set(a?.audience?.roles || []))
  const [until, setUntil] = useState(dayInput(a?.expires_at))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const ready = text.trim() && text.length <= MAX && (everyone || roles.size > 0)

  const toggleRole = (tag) => {
    const next = new Set(roles)
    if (next.has(tag)) next.delete(tag); else next.add(tag)
    setRoles(next)
  }

  const save = async (e) => {
    e.preventDefault()
    if (!ready || saving) return
    setSaving(true); setError('')
    const fields = {
      body: text.trim(),
      audience: everyone ? { everyone: true, roles: [] } : { everyone: false, roles: [...roles] },
      // Through the end of that day.
      expires_at: until ? new Date(`${until}T23:59:59`).toISOString() : null,
    }
    const res = await (a
      ? rest(`home_announcements?id=eq.${encodeURIComponent(a.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          // The server stamps these itself; sent for no-account mode, which has no server.
          body: JSON.stringify({ ...fields, edited_at: new Date().toISOString(), edited_by: username }),
        })
      : rest('home_announcements', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ ...fields, created_by: username, created_by_id: user?.id }),
        })
    ).catch(() => null)
    setSaving(false)
    if (res?.ok) {
      const [saved] = await res.json().catch(() => [])
      if (saved && !a) notifyAudience(saved, user?.id)
      return onDone(true)
    }
    const body = await res?.json().catch(() => null)
    setError(body?.message || (a ? 'Could not save the change. Try again.' : 'Could not post the announcement. Try again.'))
  }

  const chip = (on) => `px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
    on ? 'bg-brand-blue-dark border-brand-blue-dark text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-100'
  }`

  return (
    <form onSubmit={save} className="rounded-lg border border-gray-200 p-3 space-y-3 bg-gray-50" aria-label={a ? 'Edit announcement' : 'New announcement'}>
      <div>
        {/* mousedown kept from the textarea so the selection stays put on a computer. */}
        <div className="flex gap-1 mb-1" role="toolbar" aria-label="Formatting">
          <button type="button" aria-label="Bold" title="Bold" onMouseDown={e => e.preventDefault()} onClick={() => format((v, s, e) => wrapSelection(v, s, e, '**'))} className={tool}><Bold size={14} /></button>
          <button type="button" aria-label="Italic" title="Italic" onMouseDown={e => e.preventDefault()} onClick={() => format((v, s, e) => wrapSelection(v, s, e, '_'))} className={tool}><Italic size={14} /></button>
          <button type="button" aria-label="Bullet list" title="Bullet list" onMouseDown={e => e.preventDefault()} onClick={() => format(bulletLines)} className={tool}><List size={14} /></button>
          <LinkFromOffice onPick={(item) => format((v, s, e) => insertAt(v, s, e, officeLink(item)))} />
        </div>
        <textarea
          ref={box}
          value={text}
          onChange={e => setText(e.target.value)}
          rows={3}
          autoFocus
          placeholder="What does the team need to know?"
          aria-label="Announcement"
          className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-800 bg-white"
        />
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="text-[11px] text-gray-600">**bold**, _italic_, start a line with - for a list. Links work.</p>
          {text.length > MAX - 150 && (
            <p className={`text-[11px] text-right ml-auto ${text.length > MAX ? 'text-red-600 font-semibold' : 'text-gray-600'}`}>{text.length} / {MAX}</p>
          )}
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-gray-700 mb-1.5">Who is it for?</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Who is it for?">
          <button type="button" role="radio" aria-checked={everyone} onClick={() => setEveryone(true)} className={chip(everyone)}>Everyone</button>
          <button type="button" role="radio" aria-checked={!everyone} onClick={() => setEveryone(false)} className={chip(!everyone)}>Chosen positions</button>
        </div>
        {!everyone && (
          <div className="mt-2 space-y-2">
            {groups.map(g => (
              <div key={g.label}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">{g.label}</p>
                <div className="flex flex-wrap gap-1.5">
                  {g.roles.map(tag => (
                    <button key={tag} type="button" role="checkbox" aria-checked={roles.has(tag)} onClick={() => toggleRole(tag)} className={chip(roles.has(tag))}>
                      {roleLabel(tag)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {roles.size === 0 && <p className="text-xs text-gray-600">Pick at least one position.</p>}
          </div>
        )}
      </div>

      <label className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
        Show until (optional)
        <input type="date" value={until} onChange={e => setUntil(e.target.value)} aria-label="Show until"
          className="px-2 py-1 rounded border border-gray-300 text-xs text-gray-800 bg-white" />
        <span className="text-gray-600">Left empty, it stays until a lead deletes it.</span>
      </label>

      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone(false)} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 hover:bg-gray-200">Cancel</button>
        <button type="submit" disabled={!ready || saving}
          className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${ready && !saving ? 'bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black' : 'bg-gray-200 text-gray-600 cursor-not-allowed'}`}>
          {saving ? (a ? 'Saving…' : 'Posting…') : (a ? 'Save changes' : 'Post announcement')}
        </button>
      </div>
    </form>
  )
}

function Announcement({ a, isAdmin, onChanged }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const remove = async () => {
    setError('')
    const res = await rest(`home_announcements?id=eq.${encodeURIComponent(a.id)}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) setError("That didn't go through. Try again.")
    onChanged()
  }
  const expired = !live(a)
  if (editing) return <AnnouncementForm a={a} onDone={(saved) => { setEditing(false); if (saved) onChanged() }} />
  return (
    <div className={`rounded-lg border border-gray-200 border-l-4 border-l-brand-yellow-dark p-3 ${expired ? 'opacity-60' : ''}`}>
      <AnnouncementBody text={a.body} />
      <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-600">
        <span>From {a.created_by || 'a lead'} · {whenText(a.created_at)}</span>
        {a.edited_at && <span title={`Edited ${whenText(a.edited_at)}${a.edited_by ? ` by ${a.edited_by}` : ''}`}>· edited</span>}
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-medium">
          <Users size={11} /> {audienceText(a)}
        </span>
        {expired && <span className="font-semibold uppercase tracking-wide text-[11px]">No longer shown</span>}
        {!expired && a.expires_at && isAdmin && <span>· until {new Date(a.expires_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>}
      </p>
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
      {isAdmin && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setEditing(true)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-gray-700 border border-gray-300 hover:bg-gray-100"><Pencil size={12} /> Edit</button>
          {confirmDelete
            ? <>
                <button type="button" onClick={remove} className="px-2.5 py-1 rounded-lg text-xs font-semibold text-white bg-red-700 hover:bg-red-800">Delete announcement</button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="px-2.5 py-1 rounded-lg text-xs text-gray-700 hover:bg-gray-100">Keep</button>
              </>
            : <button type="button" onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50"><Trash2 size={12} /> Delete</button>}
        </div>
      )}
    </div>
  )
}

export default function AnnouncementsCard() {
  const { functionTags } = useUser()
  const { canManageAnnouncements: isAdmin } = usePermissions()
  const { items, loaded, reload } = useAnnouncements()
  const [adding, setAdding] = useState(false)
  const shown = useMemo(() => {
    // Whoever manages them sees every one, to check and tidy them; everyone
    // else sees the ones for everyone or for a position they hold, while they
    // are current.
    if (isAdmin) return items
    const mine = functionTags || []
    return items.filter(a => live(a) && (a.audience?.everyone || !a.audience?.roles?.length || a.audience.roles.some(t => mine.includes(t))))
  }, [items, isAdmin, functionTags])
  if (!loaded || (!shown.length && !isAdmin)) return null

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-4" aria-labelledby="home-announcements-title">
      <div className="flex items-center gap-2 mb-3">
        <Megaphone size={18} className="text-brand-yellow-dark" />
        <h2 id="home-announcements-title" className="font-semibold text-gray-700 flex-1">Announcements</h2>
        {isAdmin && !adding && (
          <button type="button" onClick={() => setAdding(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black">
            <Plus size={14} /> New announcement
          </button>
        )}
      </div>
      <div className="space-y-3">
        {adding && <AnnouncementForm onDone={(saved) => { setAdding(false); if (saved) reload() }} />}
        {shown.length === 0 && !adding && <p className="text-sm text-gray-600">No announcements. Tell the team something with New announcement.</p>}
        {shown.map(a => <Announcement key={a.id} a={a} isAdmin={isAdmin} onChanged={reload} />)}
      </div>
    </section>
  )
}
