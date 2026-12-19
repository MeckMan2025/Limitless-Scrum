import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Image as ImageIcon, Link2, Search } from 'lucide-react'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { useFeatures } from '../lib/features'
import { listOfficeItems, loadOfficeItem, useOfficeFile, officeFileUrl, showDocImages } from '../lib/office'
import { cleanDocHtml, docHasContent } from '../lib/officeHtml'
import { Window } from './Guides'

// Pointing at an Office photo or document from a message or an announcement:
// the button that picks one, and the link that opens it. In the text a link is
// [title](office:ID) (src/lib/announcementText.js).
//
// A link shares nothing. Picking lists what the server lets this person see,
// and opening asks the server again as whoever tapped it
// (server/officeRules.js), so someone it isn't shared with gets nothing.

const titleOf = (item) => item.title || (item.kind === 'photo' ? 'Photo' : 'Untitled document')

// Who can open it, in a word or two, so a sender sees when the readers can't.
function sharedLabel(item) {
  if (item.task_id) return 'People on its task'
  if (item.share?.everyone) return 'Everyone'
  return item.share?.people?.length || item.share?.groups?.length ? 'Certain people' : 'Only you'
}

function LoadError({ text, onRetry }) {
  return (
    <p role="alert" className="py-10 text-center text-sm text-red-700">
      {text} <button type="button" onClick={onRetry} className="font-semibold underline">Try again</button>
    </p>
  )
}

// ---- picking one ------------------------------------------------------------------

const LISTS = [
  { kind: 'photo', label: 'Photos', icon: ImageIcon, none: 'No photos in Office that you can see.' },
  { kind: 'doc', label: 'Documents', icon: FileText, none: 'No documents in Office that you can see.' },
]

function OfficePicker({ onPick, onClose }) {
  const { user } = useUser()
  const me = String(user?.id ?? '')
  const [items, setItems] = useState(null) // null: loading
  const [error, setError] = useState(false)
  const [tries, setTries] = useState(0)
  const [kind, setKind] = useState('photo')
  const [q, setQ] = useState('')
  useEffect(() => {
    let live = true
    setItems(null)
    setError(false)
    listOfficeItems().then(rows => { if (live) setItems(rows) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [tries])

  const s = q.trim().toLowerCase()
  const found = useMemo(
    () => (items || []).filter(it => !s || [titleOf(it), it.owner_name].some(t => String(t || '').toLowerCase().includes(s))),
    [items, s],
  )
  const list = LISTS.find(l => l.kind === kind)
  const shown = found.filter(it => it.kind === kind)
  return (
    <Window title="Link from Office" onClose={onClose} z="z-[60]" icon={Link2}>
      <div className="px-4 pt-3 space-y-2">
        <p className="text-xs text-gray-700">Only people it's shared with can open it. Linking doesn't change who it's shared with. Its title will show in your text.</p>
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200">
          <Search size={14} className="text-gray-400" />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search Office" aria-label="Search Office"
            className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-700 placeholder:text-gray-400" />
        </div>
        {/* How many of each match, so a search shows when the other list has it. */}
        <div role="tablist" aria-label="Photos or documents" className="flex gap-1 p-1 rounded-xl bg-gray-100">
          {LISTS.map(({ kind: k, label, icon: Icon }) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${kind === k ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-600 hover:text-gray-800'}`}>
              <Icon size={15} /> {label}{items && ` (${found.filter(it => it.kind === k).length})`}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-[12rem] overflow-y-auto p-4">
        {error ? <LoadError text="Office couldn't be loaded." onRetry={() => setTries(n => n + 1)} />
          : !items ? <p className="py-10 text-center text-sm text-gray-600">Loading…</p>
            : shown.length === 0 ? <p className="py-10 text-center text-sm text-gray-600">{s ? 'Nothing here by that name.' : list.none}</p>
              : (
                <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                  {shown.map(it => (
                    <li key={it.id}>
                      <button type="button" onClick={() => onPick(it)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-brand-blue/15">
                        <list.icon size={18} className="text-brand-blue-ink shrink-0" />
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-gray-800 break-words">{titleOf(it)}</span>
                          <span className="block text-xs text-gray-600 truncate">{String(it.owner_id) === me ? 'You' : it.owner_name} · {sharedLabel(it)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
      </div>
    </Window>
  )
}

// The button and its window. onPick gets the item ({ id, kind, title, … }).
// Not there when Office is off, or for those it isn't for.
export function LinkFromOffice({ onPick, className = '' }) {
  const features = useFeatures()
  const { isTeam } = useUser()
  const { isGuest } = usePermissions()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  if (!features.office || isGuest || isTeam) return null
  return (
    <>
      {/* mousedown kept from the text box so its cursor stays put on a computer. */}
      <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1 px-1.5 py-1 rounded text-xs font-semibold text-gray-700 hover:bg-gray-200 ${className}`}>
        <Link2 size={14} /> Link from Office
      </button>
      {open && <OfficePicker onPick={(item) => { setOpen(false); onPick(item) }} onClose={close} />}
    </>
  )
}

// ---- opening one ------------------------------------------------------------------

function LinkedPhoto({ item, onRetry }) {
  const path = item.photo?.path
  const src = useOfficeFile(path)
  // useOfficeFile has nothing both while loading and when it can't be loaded.
  // This asks for the same file, which is fetched once, to tell them apart.
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    officeFileUrl(path).then(s => { if (live && !s) setFailed(true) })
    return () => { live = false }
  }, [path])
  if (failed) return <LoadError text="This photo couldn't be loaded." onRetry={onRetry} />
  if (!src) return <p className="py-10 text-center text-sm text-gray-600">Loading…</p>
  return (
    <>
      <img src={src} alt={item.title || item.caption || 'Photo'} className="mx-auto max-w-full max-h-[70dvh] object-contain rounded-lg" />
      {item.caption && <p className="mt-2 text-sm text-gray-800 whitespace-pre-wrap break-words">{item.caption}</p>}
    </>
  )
}

function LinkedDocument({ item }) {
  const html = useMemo(() => cleanDocHtml(item.html || ''), [item])
  const hasContent = docHasContent(html)
  // Set by hand, not by React, so its photos can be fetched with the sign-in
  // once they are on the page, as in Guides.jsx GuideReader.
  const body = useRef(null)
  useEffect(() => {
    if (!body.current) return
    body.current.innerHTML = html
    showDocImages(body.current)
  }, [html, hasContent])
  return hasContent
    ? <div ref={body} className="office-doc text-gray-800 leading-relaxed break-words" />
    : <p className="py-10 text-center text-sm text-gray-600">Nothing is written in this document yet.</p>
}

function OfficeViewer({ id, title, onClose }) {
  const [item, setItem] = useState(undefined) // undefined: loading; null: deleted or not shared with you
  const [error, setError] = useState(false)
  const [tries, setTries] = useState(0)
  const retry = () => setTries(n => n + 1)
  useEffect(() => {
    let live = true
    setItem(undefined)
    setError(false)
    loadOfficeItem(id).then(it => { if (live) setItem(it) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [id, tries])
  return (
    <Window title={item ? titleOf(item) : title} onClose={onClose} z="z-[95]" wide icon={item?.kind === 'photo' ? ImageIcon : FileText}>
      <div className="overflow-y-auto px-5 sm:px-8 py-4">
        {error ? <LoadError text="This couldn't be loaded." onRetry={retry} />
          : item === undefined ? <p className="py-10 text-center text-sm text-gray-600">Loading…</p>
            : item === null ? <p className="py-10 text-center text-sm text-gray-700">This isn't available. It was deleted, or it isn't shared with you.</p>
              : (
                <>
                  <p className="text-xs text-gray-600 mb-2">by {item.owner_name}</p>
                  {item.kind === 'photo' ? <LinkedPhoto item={item} onRetry={retry} /> : <LinkedDocument item={item} />}
                </>
              )}
      </div>
    </Window>
  )
}

// A link in the text: its title, which opens the item in a window over the
// page. With Office off, just the title.
export function OfficeLink({ id, title }) {
  const features = useFeatures()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  if (!features.office) return <>{title}</>
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline text-left underline text-brand-blue-ink">{title}</button>
      {open && <OfficeViewer id={id} title={title} onClose={close} />}
    </>
  )
}
