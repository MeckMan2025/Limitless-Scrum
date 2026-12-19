import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Briefcase, Image as ImageIcon, FileText, Upload, Plus, Search, Share2, Trash2, Download, X, ChevronLeft, ChevronRight,
  Check, Users, User, Lock, Globe, ArrowLeft, Bold, Italic, Underline, Strikethrough, List, ListOrdered, Quote, Heading1,
  Heading2, Link2, AlignLeft, AlignCenter, AlignRight, Undo2, Redo2, Eraser, Printer, Pencil, RotateCw,
} from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useToast } from './ToastProvider'
import NotificationBell from './NotificationBell'
import { useOffice, useOfficeFile, uploadOfficePhoto, uploadOfficeDocImage, showDocImages, officeFileUrl, downloadOfficePhoto, shareSummary, sharedWith, ONLY_ME } from '../lib/office'
import { cleanDocHtml, docText, safeHref } from '../lib/officeHtml'
import { guideBoardName } from '../lib/guides'

// The Office tab: the team's shared photos and documents.
//
// Each photo and document is its owner's, and is shared with Everyone on the
// team, with certain people, or with groups (the same groups as Messages:
// Settings › Message groups). Only those it is shared with ever get it: the
// server sees to that (server/officeRules.js). A document can also let them
// edit it, like a shared Google Doc: everyone's saves arrive live, and a save
// made on an old copy is refused rather than overwriting someone's work.
//
// A document's owner can make it the guide for a board ("Guide for"). Everyone
// on the team can then read it, from that board and from tasks (Guides.jsx),
// so it stays out of "Shared with me".
//
// A task's work document (task_id) is started and opened from the task
// (TaskDetailModal.jsx). Everyone on the task can edit it, and its sharing
// follows the task, so it has no Share button and can't be a guide.

const fmt = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  const today = new Date()
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

function Avatar({ person, size = 'w-8 h-8' }) {
  const name = person?.display_name || '?'
  if (person?.avatar_url) return <img src={person.avatar_url} alt="" className={`${size} rounded-full object-cover shrink-0 border border-gray-100`} />
  return (
    <div className={`${size} rounded-full shrink-0 bg-gradient-to-br from-brand-blue to-brand-yellow flex items-center justify-center text-xs font-bold text-gray-700`}>
      {name.trim().charAt(0).toUpperCase()}
    </div>
  )
}

function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={title} className={`bg-white w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-xl`}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
          <h2 className="flex-1 text-base font-bold text-gray-800 truncate">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

// ---- sharing --------------------------------------------------------------------

function CanEditBox({ value, onChange }) {
  return (
    <label className="flex items-center gap-2 text-sm text-gray-700">
      <input type="checkbox" checked={!!value.edit} onChange={e => onChange({ ...value, edit: e.target.checked })} className="w-4 h-4 accent-brand-blue-dark" />
      They can edit it too (only you can change who it's shared with)
    </label>
  )
}

// Who it goes to: Only me, Everyone on the team, or certain people and groups.
function SharePicker({ value, onChange, people, groups, me, kind }) {
  const [q, setQ] = useState('')
  const mode = value.everyone ? 'everyone' : (value.people?.length || value.groups?.length || value.custom) ? 'some' : 'me'
  const setMode = (m) => onChange(m === 'everyone' ? { ...value, everyone: true, people: [], groups: [], custom: false }
    : m === 'some' ? { ...value, everyone: false, custom: true } : { ...ONLY_ME, edit: value.edit })
  const others = people.filter(p => String(p.id) !== String(me))
  const shownGroups = groups.filter(g => g.members.some(p => String(p.id) !== String(me)))
  const s = q.trim().toLowerCase()
  const fp = s ? others.filter(p => p.display_name.toLowerCase().includes(s)) : others
  const fg = s ? shownGroups.filter(g => g.name.toLowerCase().includes(s)) : shownGroups
  const toggle = (field, id) => {
    const cur = new Set(value[field] || [])
    if (cur.has(id)) cur.delete(id); else cur.add(id)
    onChange({ ...value, everyone: false, custom: true, [field]: [...cur] })
  }
  const Choice = ({ id, icon: Icon, label, hint }) => (
    <button type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
      className={`flex-1 min-w-0 flex flex-col items-center gap-1 px-2 py-2.5 rounded-xl border-2 text-center transition-colors ${mode === id ? 'border-brand-blue-dark bg-brand-blue/20' : 'border-gray-200 hover:bg-gray-50'}`}>
      <Icon size={18} className="text-brand-blue-ink" />
      <span className="text-xs font-semibold text-gray-800">{label}</span>
      <span className="text-[10px] text-gray-600 leading-tight">{hint}</span>
    </button>
  )
  const Row = ({ on, onClick, children }) => (
    <button type="button" role="checkbox" aria-checked={on} onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2 text-left transition-colors ${on ? 'bg-brand-blue/25' : 'hover:bg-brand-blue/15'}`}>
      <span className={`w-5 h-5 shrink-0 rounded-md border-2 flex items-center justify-center ${on ? 'bg-brand-blue-dark border-brand-blue-dark' : 'border-gray-300'}`}>
        {on && <Check size={13} className="text-white" />}
      </span>
      {children}
    </button>
  )
  const heading = 'px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500'
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Share with" className="flex gap-2">
        <Choice id="me" icon={Lock} label="Only me" hint="Private" />
        <Choice id="everyone" icon={Globe} label="Everyone" hint="The whole team" />
        <Choice id="some" icon={Users} label="Certain people" hint="People or groups" />
      </div>
      {mode === 'some' && (
        <div className="rounded-xl border border-gray-200 overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
            <Search size={14} className="text-gray-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a teammate or a group" aria-label="Find a teammate or a group"
              className="flex-1 bg-transparent outline-none text-sm text-gray-700 placeholder:text-gray-400" />
          </div>
          <div className="max-h-64 overflow-y-auto">
            {fg.length > 0 && <p className={heading}>Groups</p>}
            {fg.map(g => (
              <Row key={g.id} on={(value.groups || []).includes(g.id)} onClick={() => toggle('groups', g.id)}>
                <Users size={15} className="text-brand-blue-ink shrink-0" />
                <span className="truncate flex-1 text-sm font-semibold text-gray-700">{g.name}</span>
                <span className="text-xs text-gray-600 shrink-0">{g.members.length}</span>
              </Row>
            ))}
            {fp.length > 0 && <p className={heading}>People</p>}
            {fp.map(p => (
              <Row key={p.id} on={(value.people || []).map(String).includes(String(p.id))} onClick={() => toggle('people', String(p.id))}>
                <Avatar person={p} size="w-7 h-7" />
                <span className="truncate text-sm font-semibold text-gray-700">{p.display_name}</span>
              </Row>
            ))}
            {fg.length === 0 && fp.length === 0 && <p className="p-4 text-center text-sm text-gray-600">Nobody by that name.</p>}
          </div>
          <p className="px-3 py-2 text-[11px] text-gray-600 border-t border-gray-100">A group is whoever is in it now, so people who join it later see this too.</p>
        </div>
      )}
      {kind === 'doc' && mode !== 'me' && <CanEditBox value={value} onChange={onChange} />}
    </div>
  )
}

const cleanShare = (v) => ({ everyone: !!v.everyone, people: v.people || [], groups: v.groups || [], edit: !!v.edit })
const shareReady = (v) => v.everyone || !v.custom || (v.people?.length || v.groups?.length)

function ShareDialog({ item, office, me, onClose }) {
  const { addToast } = useToast()
  const [value, setValue] = useState(() => ({ ...ONLY_ME, ...(item.share || {}) }))
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      await office.change(item.id, { share: cleanShare(value) })
      addToast('Sharing saved', 'success')
      onClose()
    } catch (e) { addToast(e.message, 'error') } finally { setSaving(false) }
  }
  return (
    <Modal title={`Share "${item.title || (item.kind === 'photo' ? 'Photo' : 'Document')}"`} onClose={onClose}>
      <div className="p-4 overflow-y-auto">
        {item.guide_board ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-800"><Globe size={16} className="text-brand-blue-ink shrink-0" /> Guides are shared with everyone</p>
            <CanEditBox value={value} onChange={setValue} />
          </div>
        ) : (
          <SharePicker value={value} onChange={setValue} people={office.people} groups={office.groups} me={me} kind={item.kind} />
        )}
      </div>
      <div className="flex justify-end gap-2 px-4 py-3 border-t border-gray-100">
        <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100">Cancel</button>
        <button onClick={save} disabled={saving || !shareReady(value)} className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black disabled:opacity-40">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Modal>
  )
}

// ---- photos ---------------------------------------------------------------------

function UploadDialog({ files, office, me, onClose }) {
  const { addToast } = useToast()
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [share, setShare] = useState(ONLY_ME)
  const [progress, setProgress] = useState(null)
  const previews = useMemo(() => files.slice(0, 12).map(f => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach(u => URL.revokeObjectURL(u)), [previews])

  const upload = async () => {
    setProgress(0)
    const rows = []
    let failed = 0
    for (const [i, f] of files.entries()) {
      try {
        const photo = await uploadOfficePhoto(f, me)
        rows.push({ kind: 'photo', photo, title: files.length > 1 && title ? `${title} (${i + 1})` : title, caption, share: cleanShare(share) })
      } catch { failed++ }
      setProgress(i + 1)
    }
    try {
      if (rows.length) await office.add(rows)
      addToast(failed ? `${rows.length} uploaded; ${failed} couldn't be read (try JPEG or PNG)` : `${rows.length === 1 ? 'Photo' : `${rows.length} photos`} uploaded`, failed ? 'error' : 'success')
      onClose()
    } catch (e) {
      addToast(e.message, 'error')
      setProgress(null)
    }
  }
  const busy = progress !== null
  return (
    <Modal title={`Upload ${files.length === 1 ? 'a photo' : `${files.length} photos`}`} onClose={busy ? () => {} : onClose} wide>
      <div className="p-4 overflow-y-auto space-y-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {previews.map(u => <img key={u} src={u} alt="" className="h-20 w-20 shrink-0 object-cover rounded-lg border border-gray-100" />)}
          {files.length > previews.length && <div className="h-20 w-20 shrink-0 rounded-lg bg-gray-100 flex items-center justify-center text-sm text-gray-600">+{files.length - previews.length}</div>}
        </div>
        <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="Title (optional)" aria-label="Title"
          className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm outline-none focus:border-brand-blue" />
        <textarea value={caption} onChange={e => setCaption(e.target.value)} maxLength={2000} rows={2} placeholder="Caption (optional)" aria-label="Caption"
          className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm outline-none focus:border-brand-blue resize-none" />
        <p className="text-xs font-semibold text-gray-700">Share with</p>
        <SharePicker value={share} onChange={setShare} people={office.people} groups={office.groups} me={me} kind="photo" />
      </div>
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-gray-100">
        {busy && <p className="flex-1 text-xs text-gray-600">Uploading {progress} of {files.length}…</p>}
        <button onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-40">Cancel</button>
        <button onClick={upload} disabled={busy || !shareReady(share)} className="px-4 py-2 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black disabled:opacity-40">
          {busy ? 'Uploading…' : 'Upload'}
        </button>
      </div>
    </Modal>
  )
}

function PhotoTile({ item, onOpen, office }) {
  const src = useOfficeFile(item.photo?.thumb_path || item.photo?.path)
  return (
    <button onClick={onOpen} className="group relative aspect-square rounded-xl overflow-hidden bg-gray-100 border border-gray-100 focus:outline-none focus:ring-2 focus:ring-brand-blue-dark">
      {src ? <img src={src} alt={item.title || item.caption || 'Photo'} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
        : <div className="w-full h-full flex items-center justify-center"><ImageIcon size={22} className="text-gray-400" /></div>}
      <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/70 to-transparent text-left">
        {item.title && <p className="text-[11px] font-semibold text-white truncate">{item.title}</p>}
        <p className="text-[10px] text-white/85 truncate">{item.owner_name} · {shareSummary(item.share, office)}</p>
      </div>
    </button>
  )
}

function PhotoViewer({ items, index, setIndex, office, me, onShare, onClose }) {
  const { addToast } = useToast()
  const item = items[index]
  const src = useOfficeFile(item?.photo?.path)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => { setEditing(false); setConfirm(false) }, [index])
  useEffect(() => {
    const onKey = (e) => {
      if (editing) return
      if (e.key === 'ArrowLeft' && index > 0) setIndex(index - 1)
      if (e.key === 'ArrowRight' && index < items.length - 1) setIndex(index + 1)
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items.length, editing, setIndex, onClose])
  if (!item) return null
  const mine = String(item.owner_id) === String(me)
  const save = async () => {
    try { await office.change(item.id, { title, caption }); setEditing(false) } catch (e) { addToast(e.message, 'error') }
  }
  const del = async () => {
    try { await office.remove(item.id); addToast('Photo deleted', 'success'); if (items.length <= 1) onClose(); else setIndex(Math.max(0, index - 1)) } catch (e) { addToast(e.message, 'error') }
  }
  const btn = 'p-2 rounded-lg text-white/90 hover:bg-white/15'
  return (
    <div className="fixed inset-0 z-[60] bg-black/95 flex flex-col" role="dialog" aria-label="Photo">
      <div className="flex items-center gap-1 px-3 py-2 text-white">
        <p className="flex-1 min-w-0 text-sm font-semibold truncate">{item.title || 'Photo'} <span className="font-normal text-white/70">· {index + 1} of {items.length}</span></p>
        <button className={btn} title="Download" aria-label="Download" onClick={() => downloadOfficePhoto(item).catch(() => addToast("Couldn't download that photo", 'error'))}><Download size={18} /></button>
        {mine && <button className={btn} title="Share" aria-label="Share" onClick={() => onShare(item)}><Share2 size={18} /></button>}
        {mine && <button className={btn} title="Edit title and caption" aria-label="Edit title and caption" onClick={() => { setTitle(item.title || ''); setCaption(item.caption || ''); setEditing(true) }}><Pencil size={18} /></button>}
        {mine && <button className={btn} title="Delete" aria-label="Delete" onClick={() => setConfirm(true)}><Trash2 size={18} /></button>}
        <button className={btn} title="Close" aria-label="Close" onClick={onClose}><X size={20} /></button>
      </div>
      {confirm && (
        <div className="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2" role="alertdialog">
          <p className="flex-1 text-sm text-red-800">Delete this photo for everyone it's shared with?</p>
          <button onClick={() => setConfirm(false)} className="px-3 py-1 rounded-md text-sm font-semibold text-gray-700 hover:bg-white">Keep</button>
          <button onClick={del} className="px-3 py-1 rounded-md text-sm font-semibold bg-red-600 text-white hover:bg-red-700">Delete</button>
        </div>
      )}
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2">
        {src ? <img src={src} alt={item.title || item.caption || 'Photo'} className="max-w-full max-h-full object-contain" /> : <RotateCw size={24} className="text-white/60 animate-spin" />}
        {index > 0 && <button onClick={() => setIndex(index - 1)} aria-label="Previous photo" className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white hover:bg-black/70"><ChevronLeft size={22} /></button>}
        {index < items.length - 1 && <button onClick={() => setIndex(index + 1)} aria-label="Next photo" className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/50 text-white hover:bg-black/70"><ChevronRight size={22} /></button>}
      </div>
      <div className="px-4 py-3 text-white/90 text-sm space-y-1 max-h-[35dvh] overflow-y-auto">
        {editing ? (
          <div className="space-y-2">
            <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="Title" aria-label="Title" className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 outline-none" />
            <textarea value={caption} onChange={e => setCaption(e.target.value)} maxLength={2000} rows={2} placeholder="Caption" aria-label="Caption" className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 outline-none resize-none" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-md hover:bg-white/10">Cancel</button>
              <button onClick={save} className="px-3 py-1.5 rounded-md bg-brand-yellow text-brand-black font-semibold">Save</button>
            </div>
          </div>
        ) : (
          <>
            {item.caption && <p className="whitespace-pre-wrap">{item.caption}</p>}
            <p className="text-xs text-white/60">{item.owner_name} · {fmt(item.created_at)} · Shared with {shareSummary(item.share, office)}</p>
          </>
        )}
      </div>
    </div>
  )
}

function Photos({ items, office, me }) {
  const [files, setFiles] = useState(null)
  const [open, setOpen] = useState(null)
  const [sharing, setSharing] = useState(null)
  const input = useRef(null)
  return (
    <div>
      <input ref={input} type="file" accept="image/*" multiple className="hidden"
        onChange={e => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) setFiles(f.slice(0, 50)) }} />
      <div className="flex justify-end mb-3">
        <button onClick={() => input.current?.click()} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black text-sm font-semibold">
          <Upload size={16} /> Upload photos
        </button>
      </div>
      {items.length === 0
        ? <Empty icon={ImageIcon} text="No photos here yet. Upload some and choose who sees them." />
        : (
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {items.map((it, i) => <PhotoTile key={it.id} item={it} office={office} onOpen={() => setOpen(i)} />)}
          </div>
        )}
      {files && <UploadDialog files={files} office={office} me={me} onClose={() => setFiles(null)} />}
      {open !== null && items[open] && <PhotoViewer items={items} index={open} setIndex={setOpen} office={office} me={me} onShare={setSharing} onClose={() => setOpen(null)} />}
      {sharing && <ShareDialog item={items.find(i => i.id === sharing.id) || sharing} office={office} me={me} onClose={() => setSharing(null)} />}
    </div>
  )
}

// ---- documents ------------------------------------------------------------------

function DocList({ items, office, me, boards, onOpen }) {
  const { addToast } = useToast()
  const [making, setMaking] = useState(false)
  const create = async () => {
    setMaking(true)
    try {
      const [row] = await office.add([{ kind: 'doc', title: 'Untitled document', html: '<p></p>', share: ONLY_ME }])
      onOpen(row.id)
    } catch (e) { addToast(e.message, 'error') } finally { setMaking(false) }
  }
  return (
    <div>
      <div className="flex justify-end mb-3">
        <button onClick={create} disabled={making} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black text-sm font-semibold disabled:opacity-50">
          <Plus size={16} /> New document
        </button>
      </div>
      {items.length === 0
        ? <Empty icon={FileText} text="No documents here yet. Start one and choose who can see or edit it." />
        : (
          <ul className="bg-white rounded-xl border border-gray-100 divide-y divide-gray-100 overflow-hidden">
            {items.map(d => (
              <li key={d.id}>
                <button onClick={() => onOpen(d.id)} className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-brand-blue/10">
                  <FileText size={20} className="text-brand-blue-ink mt-0.5 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-gray-800 truncate">{d.title || 'Untitled document'}</span>
                    {d.guide_board && (
                      <span className="inline-block max-w-full truncate my-0.5 px-2 py-0.5 rounded-full bg-brand-blue/25 text-[11px] font-semibold text-brand-blue-ink">
                        Guide: {guideBoardName(boards, d.guide_board)}
                      </span>
                    )}
                    <span className="block text-xs text-gray-600 truncate">{docText(d.html).slice(0, 140) || 'Empty'}</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5 truncate">
                      {String(d.owner_id) === String(me) ? 'You' : d.owner_name} · edited {fmt(d.updated_at)}{d.updated_by_id && String(d.updated_by_id) !== String(d.owner_id) ? ` by ${d.updated_by}` : ''} · {sharedWith(d, office)}{d.share?.edit ? ' (can edit)' : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}

const SAVE_DELAY_MS = 1200

function DocEditor({ item, office, me, boards, onBack }) {
  const { addToast } = useToast()
  const mine = String(item.owner_id) === String(me)
  // A work document is here only for people on its task, who all edit it.
  const canEdit = mine || !!item.task_id || item.share?.edit === true
  const editor = useRef(null)
  const [title, setTitle] = useState(item.title || '')
  const [status, setStatus] = useState('saved') // saved | dirty | saving | error | conflict
  const [sharing, setSharing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  // The rev this screen's text is based on, and whether there are unsaved changes.
  const base = useRef(item.rev || 1)
  const dirty = useRef(false)
  const timer = useRef(null)
  const saving = useRef(false)
  const [incoming, setIncomingState] = useState(null) // a newer copy that arrived while you were typing
  const incomingRef = useRef(null)
  const setIncoming = (v) => { incomingRef.current = v; setIncomingState(v) }
  const photoInput = useRef(null)
  const photoRange = useRef(null) // where the cursor was when Insert photo was pressed
  const [adding, setAdding] = useState(false)

  // Put saved HTML on screen, photos and all.
  const showHtml = (html) => {
    if (!editor.current) return
    editor.current.innerHTML = cleanDocHtml(html || '')
    showDocImages(editor.current)
  }

  // First load.
  useEffect(() => {
    showHtml(item.html)
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* older browsers */ }
  }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Someone else's save, live.
  useEffect(() => {
    const rev = item.rev || 1
    if (rev <= base.current) return
    if (String(item.updated_by_id) === String(me) && saving.current) return
    if (!dirty.current) {
      base.current = rev
      showHtml(item.html)
      setTitle(item.title || '')
      setIncoming(null)
      setStatus('saved')
    } else {
      setIncoming(item)
    }
  }, [item, me]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (overRev) => {
    if (!canEdit || saving.current) return
    clearTimeout(timer.current)
    saving.current = true
    setStatus('saving')
    const html = editor.current?.innerHTML ?? ''
    try {
      dirty.current = false
      const row = await office.change(item.id, { title, html, rev: overRev ?? base.current })
      base.current = row?.rev || base.current + 1
      setIncoming(null)
      setStatus(dirty.current ? 'dirty' : 'saved')
    } catch (e) {
      dirty.current = true
      if (e.conflict) {
        setStatus('conflict')
        const fresh = await office.fetchOne(item.id)
        if (fresh) setIncoming(fresh)
      } else {
        setStatus('error')
        addToast(e.message, 'error')
      }
    } finally {
      saving.current = false
    }
  }
  const touched = () => {
    if (!canEdit) return
    dirty.current = true
    setStatus(s => (s === 'conflict' ? s : 'dirty'))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { if (!incomingRef.current) save() }, SAVE_DELAY_MS)
  }
  // Save on the way out.
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  const leave = async () => { if (dirty.current && !incomingRef.current) await save(); onBack() }

  const loadTheirs = () => {
    const it = incoming
    if (!it) return
    base.current = it.rev || 1
    dirty.current = false
    showHtml(it.html)
    setTitle(it.title || '')
    setIncoming(null)
    setStatus('saved')
  }
  const keepMine = () => { const rev = incoming?.rev; setIncoming(null); save(rev) }

  // "Guide for": the board this is the guide for, or '' for not a guide. It is
  // a save like any other, so it waits for the text's and counts as this
  // screen's own: otherwise it would look like someone else's newer version.
  const [marking, setMarking] = useState(false)
  const markGuide = async (board) => {
    setMarking(true)
    try {
      while (saving.current) await new Promise(r => setTimeout(r, 100))
      if (dirty.current && !incomingRef.current) await save()
      if (dirty.current || incomingRef.current) {
        addToast('Your latest changes need saving first. Then pick the board again.', 'error')
        return
      }
      saving.current = true
      const row = await office.change(item.id, { guide_board: board || null, rev: base.current })
      base.current = row?.rev || base.current + 1
      addToast(board ? `Now a guide for ${guideBoardName(boards, board)}, shared with everyone on the team`
        : "No longer a guide. It's still shared with everyone; press Share to change that.", 'success')
    } catch (e) {
      saving.current = false
      if (e.conflict) await office.fetchOne(item.id).catch(() => {})
      addToast(e.conflict ? 'Someone just saved this document. Pick the board again.' : e.message, 'error')
    } finally {
      saving.current = false
      setMarking(false)
    }
  }
  // Typed while the board was being saved: save it now.
  useEffect(() => { if (!marking && dirty.current) touched() }, [marking]) // eslint-disable-line react-hooks/exhaustive-deps

  const cmd = (name, value) => {
    if (!canEdit) return
    editor.current?.focus()
    document.execCommand(name, false, value)
    touched()
  }
  const link = () => {
    const href = safeHref(window.prompt('Link address (https://…)') || '')
    if (href) cmd('createLink', href)
  }
  // Insert photo: remember where the cursor is (the button doesn't take the
  // focus), pick a file, upload it, and put it there. On screen it shows from a
  // blob: address; the server keeps only data-office, so that is never stored.
  const pickPhoto = () => {
    if (!canEdit || adding) return
    const sel = window.getSelection()
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null
    photoRange.current = range && editor.current?.contains(range.commonAncestorContainer) ? range.cloneRange() : null
    photoInput.current?.click()
  }
  const insertPhoto = async (file) => {
    if (!file || !canEdit) return
    setAdding(true)
    try {
      const path = await uploadOfficeDocImage(file, me)
      const el = editor.current
      if (!el) return
      el.focus()
      const sel = window.getSelection()
      let range = photoRange.current
      // Gone from the page (someone else's save was loaded meanwhile), or never
      // in the document: add it at the end.
      if (!range || !el.contains(range.commonAncestorContainer)) {
        range = document.createRange()
        range.selectNodeContents(el)
        range.collapse(false)
      }
      sel.removeAllRanges()
      sel.addRange(range)
      document.execCommand('insertHTML', false, `<img data-office="${path}" alt=""><p><br></p>`)
      showDocImages(el)
      touched()
    } catch (e) {
      addToast(e.message || "That photo couldn't be added", 'error')
    } finally {
      photoRange.current = null
      setAdding(false)
    }
  }
  const print = async () => {
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<!doctype html><title>${title.replace(/</g, '&lt;')}</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;line-height:1.5}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:12px;color:#444}img{max-width:100%}</style><h1>${title.replace(/</g, '&lt;')}</h1>${cleanDocHtml(editor.current?.innerHTML || '')}`)
    w.document.close()
    // The photos come from this page's blob: addresses, which that window (same
    // origin) can use. Print once they have loaded, or failed to.
    await Promise.all([...w.document.querySelectorAll('img[data-office]')].map(async (img) => {
      const src = await officeFileUrl(img.getAttribute('data-office'))
      if (!src) return
      await new Promise((done) => { img.onload = done; img.onerror = done; img.src = src })
    }))
    w.focus(); w.print()
  }
  const del = async () => {
    try { await office.remove(item.id); addToast('Document deleted', 'success'); onBack() } catch (e) { addToast(e.message, 'error') }
  }

  const Tool = ({ icon: Icon, label, onClick }) => (
    <button type="button" title={label} aria-label={label} onMouseDown={e => e.preventDefault()} onClick={onClick} disabled={!canEdit}
      className="p-1.5 rounded-md text-gray-700 hover:bg-brand-blue/25 disabled:opacity-30"><Icon size={16} /></button>
  )
  const statusText = adding ? 'Adding photo…'
    : { saved: 'All changes saved', dirty: 'Editing…', saving: 'Saving…', error: "Couldn't save. Retrying when you type.", conflict: 'Someone else saved first' }[status]

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm flex flex-col min-h-[70dvh]">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-gray-100">
        <button onClick={leave} title="Back to documents" aria-label="Back to documents" className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100"><ArrowLeft size={18} /></button>
        <input value={title} onChange={e => { setTitle(e.target.value); touched() }} readOnly={!canEdit} maxLength={200} aria-label="Document title"
          className="flex-1 min-w-[10rem] text-lg font-bold text-gray-800 outline-none bg-transparent rounded px-1 focus:bg-gray-50" />
        <span className="text-[11px] text-gray-500" aria-live="polite">{canEdit ? statusText : 'View only'}</span>
        <button onClick={print} title="Print or save as PDF" aria-label="Print or save as PDF" className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100"><Printer size={17} /></button>
        {mine && !item.task_id && <button onClick={() => setSharing(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black text-sm font-semibold"><Share2 size={15} /> Share</button>}
        {mine && <button onClick={() => setConfirm(true)} title="Delete document" aria-label="Delete document" className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50"><Trash2 size={17} /></button>}
      </div>
      <p className="px-4 pt-1.5 text-[11px] text-gray-500 truncate">
        {mine ? 'Yours' : `${item.owner_name}'s`} · shared with {sharedWith(item, office)}{item.share?.edit ? ', who can edit' : ''} · last edited {fmt(item.updated_at)} by {item.updated_by}
      </p>
      {mine && !item.task_id && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-2">
          <label htmlFor="doc-guide-board" className="text-xs font-semibold text-gray-700">Guide for</label>
          <select id="doc-guide-board" value={item.guide_board || ''} onChange={e => markGuide(e.target.value)} disabled={marking} aria-describedby="doc-guide-note"
            className="max-w-full px-2 py-1 rounded-lg border border-gray-200 text-sm disabled:opacity-50">
            <option value="">Not a guide</option>
            {boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            {item.guide_board && !boards.some(b => b.id === item.guide_board) && <option value={item.guide_board}>Deleted board</option>}
          </select>
          <span id="doc-guide-note" className="text-[11px] text-gray-600">
            {item.guide_board ? `Everyone on the team can read${item.share?.edit ? ' and edit' : ''} this.`
              : `Picking a board shares this with everyone on the team straight away${item.share?.edit ? ', and they can edit it' : ''}.`}
          </span>
        </div>
      )}
      {confirm && (
        <div className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2" role="alertdialog">
          <p className="flex-1 text-sm text-red-800">Delete this document for everyone it's shared with?</p>
          <button onClick={() => setConfirm(false)} className="px-3 py-1 rounded-md text-sm font-semibold text-gray-700 hover:bg-white">Keep</button>
          <button onClick={del} className="px-3 py-1 rounded-md text-sm font-semibold bg-red-600 text-white hover:bg-red-700">Delete</button>
        </div>
      )}
      {incoming && (
        <div className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2" role="alert">
          <p className="flex-1 text-sm text-amber-900">{incoming.updated_by || 'Someone'} saved a newer version while you were editing.</p>
          <button onClick={loadTheirs} className="px-3 py-1 rounded-md text-sm font-semibold text-gray-800 hover:bg-white">Load theirs</button>
          <button onClick={keepMine} className="px-3 py-1 rounded-md text-sm font-semibold bg-brand-yellow text-brand-black">Keep mine</button>
        </div>
      )}
      {canEdit && (
        <div className="sticky top-0 z-10 bg-white flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-gray-100" role="toolbar" aria-label="Formatting">
          <Tool icon={Undo2} label="Undo" onClick={() => cmd('undo')} />
          <Tool icon={Redo2} label="Redo" onClick={() => cmd('redo')} />
          <span className="w-px h-5 bg-gray-200 mx-1" />
          <Tool icon={Heading1} label="Heading" onClick={() => cmd('formatBlock', '<h1>')} />
          <Tool icon={Heading2} label="Subheading" onClick={() => cmd('formatBlock', '<h2>')} />
          <Tool icon={FileText} label="Normal text" onClick={() => cmd('formatBlock', '<p>')} />
          <span className="w-px h-5 bg-gray-200 mx-1" />
          <Tool icon={Bold} label="Bold" onClick={() => cmd('bold')} />
          <Tool icon={Italic} label="Italic" onClick={() => cmd('italic')} />
          <Tool icon={Underline} label="Underline" onClick={() => cmd('underline')} />
          <Tool icon={Strikethrough} label="Strikethrough" onClick={() => cmd('strikeThrough')} />
          <Tool icon={Link2} label="Link" onClick={link} />
          <Tool icon={ImageIcon} label="Insert photo" onClick={pickPhoto} />
          <input ref={photoInput} type="file" accept="image/*" className="hidden" aria-hidden="true" tabIndex={-1}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; insertPhoto(f) }} />
          <span className="w-px h-5 bg-gray-200 mx-1" />
          <Tool icon={List} label="Bulleted list" onClick={() => cmd('insertUnorderedList')} />
          <Tool icon={ListOrdered} label="Numbered list" onClick={() => cmd('insertOrderedList')} />
          <Tool icon={Quote} label="Quote" onClick={() => cmd('formatBlock', '<blockquote>')} />
          <span className="w-px h-5 bg-gray-200 mx-1" />
          <Tool icon={AlignLeft} label="Align left" onClick={() => cmd('justifyLeft')} />
          <Tool icon={AlignCenter} label="Center" onClick={() => cmd('justifyCenter')} />
          <Tool icon={AlignRight} label="Align right" onClick={() => cmd('justifyRight')} />
          <Tool icon={Eraser} label="Clear formatting" onClick={() => cmd('removeFormat')} />
        </div>
      )}
      <div
        ref={editor}
        contentEditable={canEdit}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Document text"
        onInput={touched}
        onBlur={() => { if (dirty.current && !incomingRef.current) save() }}
        onPaste={(e) => {
          // Pasted text keeps only the formatting a document can hold. Photos
          // go in with Insert photo, never by pasting.
          const html = e.clipboardData?.getData('text/html')
          if (!html || !canEdit) return
          e.preventDefault()
          document.execCommand('insertHTML', false, cleanDocHtml(html, { keepImage: () => false }))
          touched()
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() }
        }}
        className="office-doc flex-1 px-5 sm:px-10 py-6 outline-none text-gray-800 leading-relaxed"
      />
      {sharing && <ShareDialog item={item} office={office} me={me} onClose={() => setSharing(false)} />}
    </div>
  )
}

function Empty({ icon: Icon, text }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-gray-600 bg-white/70 rounded-xl border border-dashed border-gray-200">
      <Icon size={30} className="text-gray-400" />
      <p className="max-w-xs">{text}</p>
    </div>
  )
}

// ---- the page -------------------------------------------------------------------

const FILTERS = [['all', 'All'], ['mine', 'Mine'], ['shared', 'Shared with me']]

// boards: the team's boards, { id, name }, without Main (App.jsx teamBoards).
// openDocId: a document to open straight away (a task's work document), or
// null; onDocOpened: it has been, so coming back to Office later shows the list.
export default function OfficeView({ boards = [], openDocId = null, onDocOpened }) {
  const { user, isTeam } = useUser()
  const { isGuest } = usePermissions()
  const me = user?.id ? String(user.id) : ''
  const office = useOffice(isGuest || isTeam ? '' : me)
  const [section, setSection] = useState(() => { if (openDocId) return 'docs'; try { return localStorage.getItem('scrum-office-section') || 'photos' } catch { return 'photos' } })
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [openDoc, setOpenDoc] = useState(openDocId)
  useEffect(() => {
    if (!openDocId) return
    setSection('docs')
    setOpenDoc(openDocId)
    onDocOpened?.()
  }, [openDocId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem('scrum-office-section', section) } catch { /* private window */ } }, [section])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return office.items.filter(it => it.kind === (section === 'photos' ? 'photo' : 'doc'))
      .filter(it => {
        if (filter === 'all') return true
        const mine = String(it.owner_id) === me
        // Guides go to everyone, so they'd bury what was shared with you personally.
        return filter === 'mine' ? mine : !mine && !it.guide_board
      })
      .filter(it => !s || [it.title, it.caption, it.owner_name, it.kind === 'doc' ? docText(it.html) : ''].some(t => String(t || '').toLowerCase().includes(s)))
  }, [office.items, section, filter, q, me])

  if (isGuest || isTeam) {
    return (
      <div className="flex-1 min-w-0 flex items-center justify-center p-6">
        <div className="max-w-sm text-center bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <Briefcase size={28} className="mx-auto text-gray-500 mb-2" />
          <h1 className="text-lg font-bold text-gray-800">Office is for team members</h1>
          <p className="text-sm text-gray-700 mt-1">Guests and team logins can't share photos or documents.</p>
        </div>
      </div>
    )
  }

  const doc = openDoc ? office.items.find(i => i.id === openDoc) : null
  // Asked for, but deleted or no longer shared with this person.
  const docGone = !!openDoc && !doc && office.loaded && !office.error
  const tab = (id, Icon, label) => (
    <button role="tab" aria-selected={section === id} onClick={() => { setSection(id); setOpenDoc(null) }}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${section === id ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-600 hover:text-gray-800'}`}>
      <Icon size={15} /> {label}
    </button>
  )

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 shrink-0">
        <div className="px-4 py-3 flex items-center justify-between gap-3 text-gray-200">
          <div className="min-w-0">
            <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">Office</h1>
            <p className="text-sm text-gray-300 truncate">Photos and documents, shared with whoever you choose</p>
          </div>
          <NotificationBell />
        </div>
      </header>
      <div className="p-3 sm:p-5 max-w-6xl w-full mx-auto">
        {doc ? (
          <DocEditor key={doc.id} item={doc} office={office} me={me} boards={boards} onBack={() => setOpenDoc(null)} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div role="tablist" aria-label="Office" className="flex gap-1 p-1 rounded-xl bg-gray-100">
                {tab('photos', ImageIcon, 'Photos')}
                {tab('docs', FileText, 'Documents')}
              </div>
              <div className="flex gap-1 p-1 rounded-xl bg-gray-100" role="group" aria-label="Whose">
                {FILTERS.map(([id, label]) => (
                  <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${filter === id ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-600 hover:text-gray-800'}`}>
                    {id === 'mine' ? <User size={13} /> : id === 'shared' ? <Users size={13} /> : null}{label}
                  </button>
                ))}
              </div>
              <div className="flex-1 min-w-[12rem] flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-gray-200">
                <Search size={14} className="text-gray-400" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder={section === 'photos' ? 'Search photos' : 'Search documents'} aria-label="Search"
                  className="flex-1 bg-transparent outline-none text-sm text-gray-700 placeholder:text-gray-400" />
              </div>
            </div>
            {docGone && (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900" role="status">
                <span className="flex-1">That document is no longer available. It was deleted, or it isn't shared with you any more.</span>
                <button onClick={() => setOpenDoc(null)} className="font-semibold hover:underline">OK</button>
              </div>
            )}
            {office.error && (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                <span className="flex-1">{office.error}</span>
                <button onClick={office.reload} className="font-semibold hover:underline">Try again</button>
              </div>
            )}
            {!office.loaded ? <p className="py-16 text-center text-sm text-gray-600">Loading…</p>
              : section === 'photos' ? <Photos items={shown} office={office} me={me} />
                : <DocList items={shown} office={office} me={me} boards={boards} onOpen={setOpenDoc} />}
          </>
        )}
      </div>
    </div>
  )
}
