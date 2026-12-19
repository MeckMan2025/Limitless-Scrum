import { useEffect, useRef, useState } from 'react'
import { MousePointerClick, Move, Pencil, Send, Trash2, X } from 'lucide-react'
import { supabase } from '../supabase'
import { useUser } from '../contexts/UserContext'
import { useToast } from './ToastProvider'
import { stampStored } from '../lib/teamScope'
import { notify } from '../lib/notify'
import { MAX_TEXT, MAX_WORDS, setPicking, stopTextChanges, textChangesSuggestion, tidy, useTextChangeMode } from '../lib/textChanges'

// Suggesting new wording by pointing at it (lib/textChanges.js). A bar at the
// bottom of the app, over every screen, with a box to type the new words and a
// list to check before sending.
//
// The page is only ever read, never made editable or rewritten: React owns
// those nodes, and changing them under it breaks the screen.

// Marks this component's own controls, which Pick text leaves alone.
const OWN = 'data-text-changes'

const FIELD = 'input, textarea, select'
const CONTROL = 'button, a, label, summary, [role="button"], [role="switch"], [role="tab"], [role="menuitem"]'
// How far outside the letters still counts as on them: the gap between two lines.
const SLOP = 4

// The closest wording to a point inside `root`, no further than `within`.
// Without a point (a button pressed from the keyboard) it is the first one.
function wordsNear(root, point, within) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let best = ''
  let bestDistance = Infinity
  for (let first = walker.nextNode(); first; first = walker.nextNode()) {
    // React writes "Team {number}" as two text nodes side by side: read them
    // together, starting from the first.
    if (first.previousSibling?.nodeType === Node.TEXT_NODE) continue
    // Not what is inside a field: that is what someone typed or chose.
    if (first.parentElement?.closest(`${FIELD}, script, style`)) continue
    let last = first
    let text = first.data
    while (last.nextSibling?.nodeType === Node.TEXT_NODE) { last = last.nextSibling; text += last.data }
    text = tidy(text)
    if (!text) continue
    range.setStart(first, 0)
    range.setEnd(last, last.length)
    for (const r of range.getClientRects()) {
      if (!r.width || !r.height) continue // hidden
      if (!point) return text
      const distance = Math.hypot(Math.max(r.left - point.x, 0, point.x - r.right), Math.max(r.top - point.y, 0, point.y - r.bottom))
      if (distance <= within && distance < bestDistance) { best = text; bestDistance = distance }
    }
  }
  return best
}

// An item's own wording when it shows none: never a field's value.
function labelOf(el) {
  for (const name of ['placeholder', 'title', 'aria-label', 'alt']) {
    const text = tidy(el.getAttribute(name))
    if (text) return text
  }
  return ''
}

// The wording someone tapped, or '' when there is none.
function wordsAt(target, point) {
  const control = target.closest(CONTROL)
  const field = target.closest(FIELD)
  if (field) return labelOf(field) || (control ? wordsNear(control, point, Infinity) : '')

  const under = point && wordsNear(target, point, SLOP)
  if (under) return under
  // The icon or the edge of a button: the button's own words.
  const inControl = control && wordsNear(control, point, Infinity)
  if (inControl) return inControl

  // An icon's label sits on what holds it, not on the drawing.
  let el = target.closest('svg')?.parentElement || target
  // Without a control, only the item itself is asked. A window or section can have a label too; with words inside it, the tap
  // just missed them, and the label isn't what was pointed at.
  if (!control) return tidy(el.textContent) ? '' : labelOf(el)
  for (; el; el = el.parentElement) {
    const label = labelOf(el)
    if (label) return label
    if (el === control) break
  }
  return ''
}

const primary = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 disabled:cursor-not-allowed text-gray-700 text-sm font-semibold transition-colors'
const plain = 'px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40 text-gray-700 text-sm font-medium transition-colors'

function Dialog({ title, children }) {
  return (
    <div className="fixed inset-0 z-[310] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div role="dialog" aria-modal="true" aria-label={title}
        className="bg-white w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-xl">
        <h2 className="px-4 py-3 border-b border-gray-100 text-base font-bold text-gray-800">{title}</h2>
        {children}
      </div>
    </div>
  )
}

function EditBox({ change, onSave, onCancel }) {
  const [text, setText] = useState(change.newText)
  const words = tidy(text)
  // Said, not cut off: the field takes more than it can save.
  const tooLong = words.length > MAX_WORDS
  const canSave = !!words && words !== change.oldText && !tooLong
  return (
    <Dialog title="Change this text">
      <form onSubmit={(e) => { e.preventDefault(); if (canSave) onSave({ ...change, newText: words }) }} className="p-4 space-y-3 overflow-y-auto">
        <div>
          <p className="text-xs font-semibold text-gray-500 mb-1">Now ({change.screen})</p>
          <p className="px-3 py-2 rounded-lg bg-gray-50 text-sm text-gray-700 break-words">{change.oldText}</p>
        </div>
        <div>
          <label htmlFor="text-change-new" className="block text-xs font-semibold text-gray-500 mb-1">Change to</label>
          <textarea id="text-change-new" value={text} onChange={e => setText(e.target.value)} rows={3} autoFocus
            className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-yellow focus:border-transparent resize-none text-sm" />
          <p className={`text-xs ${tooLong ? 'text-red-600' : 'text-gray-500'}`} role={tooLong ? 'alert' : undefined}>
            {words.length} of {MAX_WORDS} characters{tooLong ? '. Make it shorter to save.' : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="submit" disabled={!canSave} className={primary}>Save</button>
          <button type="button" onClick={onCancel} className={plain}>Cancel</button>
        </div>
      </form>
    </Dialog>
  )
}

function ReviewList({ changes, sending, error, onEdit, onRemove, onSend, onBack }) {
  const length = textChangesSuggestion(changes).length
  const tooLong = length > MAX_TEXT
  return (
    <Dialog title="Review and send">
      <div className="p-4 space-y-3 overflow-y-auto">
        <p className="text-xs text-gray-600">
          Teammates can see suggestions. Don't include private information. Names, tasks and other things people typed in are changed on their own screens, not here.
        </p>
        {changes.length === 0 && <p className="py-4 text-center text-sm text-gray-500">No changes yet.</p>}
        {changes.map(c => (
          <div key={`${c.screen}\n${c.oldText}`} className="rounded-xl border border-gray-200 p-3 text-sm text-gray-700 space-y-1">
            <p className="text-xs font-semibold text-gray-500">{c.screen}</p>
            <p className="break-words"><span className="text-gray-500">Now:</span> {c.oldText}</p>
            <p className="break-words"><span className="text-gray-500">Change to:</span> <span className="font-semibold">{c.newText}</span></p>
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={() => onEdit(c)} disabled={sending} className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-800 disabled:opacity-40">
                <Pencil size={12} /> Edit
              </button>
              <button type="button" onClick={() => onRemove(c)} disabled={sending} className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-40">
                <Trash2 size={12} /> Remove
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="px-4 py-3 border-t border-gray-100 space-y-2">
        {tooLong && (
          <p className="text-xs text-red-600" role="alert">
            This is too long for one suggestion ({length.toLocaleString()} of {MAX_TEXT.toLocaleString()} characters). Remove some changes to send it.
          </p>
        )}
        {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onSend} disabled={sending || tooLong || !changes.length} className={primary}>
            <Send size={14} /> {sending ? 'Sending…' : 'Send suggestion'}
          </button>
          <button type="button" onClick={onBack} disabled={sending} autoFocus className={plain}>Back</button>
        </div>
      </div>
    </Dialog>
  )
}

// screen: the current screen's name, saved with each change.
// blocked: a screen nothing may be picked from (App.jsx).
export default function TextChangeMode({ screen, blocked }) {
  const { username, user } = useUser()
  const { addToast } = useToast()
  const { picking } = useTextChangeMode()
  const [changes, setChanges] = useState([])
  const [editing, setEditing] = useState(null) // the change in the edit box
  const [reviewing, setReviewing] = useState(false)
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(null) // { id, text } of the last try at sending

  const active = picking && !blocked
  useEffect(() => { if (blocked) setPicking(false) }, [blocked])
  useEffect(() => { setNotice('') }, [screen, active])

  const same = (a, b) => a.screen === b.screen && a.oldText === b.oldText

  const pick = (target, point) => {
    // A guide opened from a board or a task is an Office document too.
    if (target.closest('.office-doc')) { setNotice("Office documents can't be picked. Change them in Office."); return }
    const oldText = wordsAt(target, point)
    if (!oldText) { setNotice('No text there. Try tapping the words.'); return }
    if (oldText.length > MAX_WORDS) {
      setNotice(`That text is over ${MAX_WORDS} characters, too long to change here. Describe the change in the box on the Suggestions page.`)
      return
    }
    setNotice('')
    const picked = { screen, oldText, newText: oldText }
    setEditing(changes.find(c => same(c, picked)) || picked)
  }
  // The listeners below stay put while the screen and the list change.
  const latestPick = useRef(pick)
  latestPick.current = pick

  // Pick text: every press is caught on its way down, before the app hears it.
  // Only while it is on; the cleanup gives the app its taps back.
  useEffect(() => {
    if (!active) return
    const ours = (e) => !!e.target?.closest?.(`[${OWN}]`)
    // Presses are only kept from the app. Cancelling a touch would stop the
    // page scrolling, and the click that follows it.
    const hide = (e) => { if (!ours(e)) e.stopPropagation() }
    const cancel = (e) => {
      if (ours(e)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const onClick = (e) => {
      if (ours(e)) return
      cancel(e)
      if (!(e.target instanceof Element)) return
      // Enter or Space on a button is a click with no place on the screen.
      const fromKeyboard = e.detail === 0 && !e.clientX && !e.clientY
      latestPick.current(e.target, fromKeyboard ? null : { x: e.clientX, y: e.clientY })
    }
    const listeners = [
      ...['pointerdown', 'pointerup', 'touchstart', 'touchend'].map(type => [type, hide, { capture: true, passive: true }]),
      ...['mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu', 'dragstart'].map(type => [type, cancel, { capture: true }]),
      ['click', onClick, { capture: true }],
    ]
    for (const [type, fn, options] of listeners) window.addEventListener(type, fn, options)
    // iPhones send no click for a tap on plain words unless they look pressable.
    const cursor = document.body.style.cursor
    document.body.style.cursor = 'pointer'
    return () => {
      for (const [type, fn, options] of listeners) window.removeEventListener(type, fn, options)
      document.body.style.cursor = cursor
    }
  }, [active])

  const saveChange = (change) => {
    setChanges(prev => (prev.some(c => same(c, change)) ? prev.map(c => (same(c, change) ? change : c)) : [...prev, change]))
    setEditing(null)
  }

  const cancel = () => {
    if (changes.length && !window.confirm(`Close without sending? Your ${changes.length === 1 ? 'change' : `${changes.length} changes`} will be lost.`)) return
    stopTextChanges()
  }

  const send = async () => {
    const text = textChangesSuggestion(changes)
    if (sending || !changes.length || text.length > MAX_TEXT) return
    setSending(true)
    setError('')
    // Trying the same list again reuses its id, so a save whose answer got
    // lost on the way back is found below rather than sent twice.
    if (attempt.current?.text !== text) attempt.current = { id: String(Date.now()) + Math.random().toString(36).slice(2), text }
    const { id } = attempt.current
    try {
      // The same fields and team stamp as the form on the Suggestions page.
      const { error: refused } = await supabase
        .from('suggestions')
        .insert(stampStored({ id, author: username || user?.email || 'Anonymous', text }))
      // Read it back: only a suggestion that is really there counts as sent.
      const { data: saved } = await supabase.from('suggestions').select('id').eq('id', id).single()
      if (!saved) throw new Error(refused?.message || 'it was not saved')
      notify('suggestion_new', id)
      addToast('Sent for approval', 'success')
      stopTextChanges()
    } catch (err) {
      console.error('Failed to send text changes:', err)
      setError(`Couldn't send that: ${err.message}. Your changes are still here, so you can try again.`)
      setSending(false)
    }
  }

  // Keys and presses here stay here: the windows underneath close on Escape
  // and on a press outside them.
  const onKeyDown = (e) => {
    e.stopPropagation()
    if (e.key !== 'Escape' || sending) return
    if (editing) setEditing(null)
    else setReviewing(false)
  }

  const setting = (on) => `inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${on ? 'bg-brand-blue text-brand-black' : 'bg-white text-gray-600 hover:bg-gray-100'}`
  const help = blocked
    ? "Text can't be picked on Messages and Office, so private messages and documents aren't copied."
    : notice || (active ? 'Tap the words you want to change.' : 'Go to the right screen, then press Pick text.')

  return (
    <div {...{ [OWN]: '' }} onKeyDown={onKeyDown} onMouseDown={e => e.stopPropagation()}>
      <div className="fixed inset-x-0 bottom-0 z-[300] flex justify-center p-2 pointer-events-none" style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
        <div role="region" aria-label="Suggest text changes" className="pointer-events-auto w-full max-w-2xl bg-white border border-gray-300 rounded-2xl shadow-2xl p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="What tapping does" className="flex rounded-lg border border-gray-300 overflow-hidden">
              <button type="button" aria-pressed={!active} onClick={() => setPicking(false)} className={setting(!active)}>
                <Move size={14} /> Move around
              </button>
              <button type="button" aria-pressed={active} onClick={() => setPicking(true)} disabled={blocked} className={setting(active)}>
                <MousePointerClick size={14} /> Pick text
              </button>
            </div>
            <span className="flex-1 min-w-[6rem] text-xs text-gray-600">
              {changes.length} {changes.length === 1 ? 'change' : 'changes'}
              {changes.length > 0 && <span className="font-semibold"> · Not sent yet</span>}
            </span>
            <button type="button" onClick={() => { setError(''); setReviewing(true) }} disabled={!changes.length} className={primary}>Review and send</button>
            <button type="button" onClick={cancel} disabled={sending} className={`${plain} inline-flex items-center gap-1`}><X size={14} /> Cancel</button>
          </div>
          <p className="px-1 text-xs text-gray-600" role="status">{help}</p>
        </div>
      </div>

      {reviewing && !editing && (
        <ReviewList changes={changes} sending={sending} error={error} onSend={send}
          onEdit={setEditing}
          onRemove={(change) => setChanges(prev => prev.filter(c => !same(c, change)))}
          onBack={() => setReviewing(false)} />
      )}
      {editing && (
        <EditBox key={`${editing.screen}\n${editing.oldText}`} change={editing} onSave={saveChange} onCancel={() => setEditing(null)} />
      )}
    </div>
  )
}
