import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, ChevronRight, X } from 'lucide-react'
import { useGuides, loadGuide, guideBoardName } from '../lib/guides'
import { cleanDocHtml, docHasContent } from '../lib/officeHtml'
import { showDocImages } from '../lib/office'

// Guides outside Office: a board's list of them, reading one, ticking them on
// the task form, and opening them from a task. They are written and marked in
// Office (OfficeView.jsx, "Guide for").

const HOW_TO_ADD = 'To add one, open your document in Office and pick a board under "Guide for".'
const GONE = 'Guide no longer available'

const edited = (iso) => (iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const titleOf = (g) => g.title || 'Untitled document'

// On the page's body, so it sits over whatever opened it. `z` is its layer;
// `covered` while another window is on top, so Escape closes only that one.
// Office links' windows use it too, with their own icon (OfficeLinks.jsx).
export function Window({ title, onClose, z, covered, wide, icon: Icon = BookOpen, children }) {
  useEffect(() => {
    if (covered) return
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, covered])
  return createPortal(
    <div className={`fixed inset-0 ${z} bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`bg-white w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'} max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-xl`}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
          <Icon size={18} className="text-brand-blue-ink shrink-0" />
          <h2 className="flex-1 min-w-0 text-base font-bold text-gray-800 break-words">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  )
}

function LoadError({ text, onRetry }) {
  return (
    <p role="alert" className="text-sm text-red-700">
      {text} <button type="button" onClick={onRetry} className="font-semibold underline">Try again</button>
    </p>
  )
}

// One guide, to read. Above the task popup (z-[91]), below the toasts.
export function GuideReader({ guide, boards, onClose }) {
  const [full, setFull] = useState(undefined) // undefined: loading; null: gone
  const [error, setError] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setFull(undefined)
    setError(false)
    loadGuide(guide.id).then(g => { if (live) setFull(g) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [guide.id, tries])
  const html = useMemo(() => cleanDocHtml(full?.html || ''), [full])
  const hasContent = docHasContent(html)
  // Set by hand, not by React, so its photos can be fetched with the sign-in
  // once they are on the page (src/lib/office.js showDocImages).
  const body = useRef(null)
  useEffect(() => {
    if (!body.current) return
    body.current.innerHTML = html
    showDocImages(body.current)
  }, [html, hasContent])
  const shown = full || guide
  return (
    <Window title={titleOf(shown)} onClose={onClose} z="z-[95]" wide>
      <div className="overflow-y-auto px-5 sm:px-8 py-4">
        {error ? <LoadError text="This guide couldn't be loaded." onRetry={() => setTries(n => n + 1)} />
          : full === undefined ? <p className="py-10 text-center text-sm text-gray-600">Loading…</p>
            : full === null ? <p className="py-10 text-center text-sm text-gray-700">This guide is no longer available.</p>
              : (
                <>
                  <p className="text-xs text-gray-600 mb-2">
                    Guide: {guideBoardName(boards, full.guide_board)} · by {full.owner_name} · edited {edited(full.updated_at)}
                  </p>
                  {hasContent
                    ? <div ref={body} className="office-doc text-gray-800 leading-relaxed break-words" />
                    : <p className="py-10 text-center text-sm text-gray-600">Nothing is written in this guide yet.</p>}
                </>
              )}
      </div>
    </Window>
  )
}

// The Guides button on a board: that board's guides. `boardId` null is Main:
// every guide, grouped by board.
export function BoardGuides({ boardId, boards, onClose }) {
  const { guides, loading, error, reload } = useGuides()
  const [reading, setReading] = useState(null)
  const closeReader = useCallback(() => setReading(null), [])

  const groups = useMemo(() => {
    const all = guides || []
    if (boardId) return [{ id: boardId, guides: all.filter(g => g.guide_board === boardId) }].filter(x => x.guides.length)
    const known = new Set(boards.map(b => b.id))
    return [
      ...boards.map(b => ({ id: b.id, name: b.name, guides: all.filter(g => g.guide_board === b.id) })),
      { id: '', name: 'Deleted board', guides: all.filter(g => !known.has(g.guide_board)) },
    ].filter(x => x.guides.length)
  }, [guides, boards, boardId])

  return (
    <>
      <Window title={boardId ? `${guideBoardName(boards, boardId)} guides` : 'All guides'} onClose={onClose} z="z-[60]" covered={!!reading}>
        <div className="overflow-y-auto p-4 space-y-4">
          {error ? <LoadError text={error} onRetry={reload} />
            : loading ? <p className="py-6 text-center text-sm text-gray-600">Loading…</p>
              : groups.length === 0 ? (
                <p className="py-6 text-center text-sm text-gray-600">
                  {boardId ? 'No guides for this board yet.' : 'No guides yet.'} {HOW_TO_ADD}
                </p>
              ) : groups.map(group => (
                <section key={group.id}>
                  {group.name && <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-600">{group.name}</h3>}
                  <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                    {group.guides.map(g => (
                      <li key={g.id}>
                        <button type="button" onClick={() => setReading(g)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left hover:bg-brand-blue/15">
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm font-semibold text-gray-800 break-words">{titleOf(g)}</span>
                            <span className="block text-xs text-gray-600 truncate">by {g.owner_name} · edited {edited(g.updated_at)}</span>
                          </span>
                          <ChevronRight size={16} className="text-gray-500 shrink-0" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
        </div>
      </Window>
      {reading && <GuideReader guide={reading} boards={boards} onClose={closeReader} />}
    </>
  )
}

// The task form's tick list: guides of the task's boards (`taskBoards`, ids)
// first, then the rest in board order. `value` is the attached ids; the ones
// that can't be found stay attached until someone unticks them.
export function GuidePicker({ value, onToggle, boards, taskBoards }) {
  const { guides, loading, error, reload } = useGuides()
  if (loading) return <p className="text-sm text-gray-600">Loading guides…</p>
  if (error) {
    return <LoadError text={value.length ? `${error} What's attached stays attached.` : error} onRetry={reload} />
  }
  const rank = (g) => {
    const i = boards.findIndex(b => b.id === g.guide_board)
    const place = i < 0 ? boards.length : i
    return taskBoards.includes(g.guide_board) ? place : place + boards.length + 1
  }
  const sorted = [...guides].sort((a, b) => rank(a) - rank(b)) // already by title
  const gone = value.filter(id => !guides.some(g => g.id === id))
  if (!sorted.length && !gone.length) return <p className="text-sm text-gray-600">No guides yet. {HOW_TO_ADD}</p>
  const row = 'flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50'
  return (
    <div className="max-h-44 overflow-y-auto rounded-lg border border-gray-200 divide-y">
      {gone.map(id => (
        <label key={id} className={row}>
          <input type="checkbox" checked onChange={() => onToggle(id)} className="accent-brand-blue-dark" />
          <span className="text-gray-600 italic">{GONE}</span>
        </label>
      ))}
      {sorted.map(g => (
        <label key={g.id} className={row}>
          <input type="checkbox" checked={value.includes(g.id)} onChange={() => onToggle(g.id)} className="accent-brand-blue-dark shrink-0" />
          <span className="flex-1 min-w-0 break-words">{titleOf(g)}</span>
          <span className="max-w-[40%] truncate text-xs text-gray-600">{guideBoardName(boards, g.guide_board)}</span>
        </label>
      ))}
    </div>
  )
}

// The task popup's guides, each opening to read over the popup.
export function TaskGuides({ ids, boards }) {
  const { guides, loading, error, reload } = useGuides()
  const [reading, setReading] = useState(null)
  const closeReader = useCallback(() => setReading(null), [])
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-600 mb-1 flex items-center gap-1"><BookOpen size={11} /> Guides</p>
      {error ? <LoadError text={error} onRetry={reload} />
        : loading ? <p className="text-sm text-gray-600">Loading guides…</p>
          : (
            <div className="space-y-1.5">
              {ids.map(id => {
                const g = guides.find(x => x.id === id)
                if (!g) return <p key={id} className="text-sm italic text-gray-600">{GONE}</p>
                return (
                  <button key={id} type="button" onClick={() => setReading(g)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-200 text-left hover:bg-brand-blue/15 transition-colors">
                    <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 break-words">{titleOf(g)}</span>
                    <ChevronRight size={15} className="text-gray-500 shrink-0" />
                  </button>
                )
              })}
            </div>
          )}
      {reading && <GuideReader guide={reading} boards={boards} onClose={closeReader} />}
    </div>
  )
}
