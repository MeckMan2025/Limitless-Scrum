import { useEffect, useState, useCallback } from 'react'
import { Trash2, X, RotateCcw } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders } from '../lib/restHeaders'
import { taskLabel } from '../lib/taskProject'
import { channelName } from '../lib/realtimeChannel'
import { boardForSide } from '../lib/taskTeams'

// The task Trash: tasks deleted in the last 30 days, newest first. Restore
// puts one back exactly as it was; Delete forever (leads only) removes it for
// good. After 30 days the server removes it by itself (server/taskTrash.js),
// and the server also decides who may do what: this screen only offers it.

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000
const url = import.meta.env.VITE_SUPABASE_URL
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init, headers: restHeaders({ 'Content-Type': 'application/json', ...(init.headers || {}) }),
})
const daysLeft = (iso) => Math.max(0, TRASH_DAYS - Math.floor((Date.now() - Date.parse(iso)) / DAY))
const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// scope: the same owner_team filter the boards load with.
// boards: [{ id, name }] the boards on screen, for names.
// fallbackBoardId: where a task goes back to if its own board was removed.
export default function TaskTrash({ scope, boards, fallbackBoardId, myId, isLead, onClose, onRestored, onToast }) {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  const [confirmId, setConfirmId] = useState(null)

  const load = useCallback(async () => {
    try {
      const res = await rest(`tasks?select=*&deleted_at=not.is.null&${scope}&order=deleted_at.desc`)
      if (!res.ok) throw new Error(String(res.status))
      setItems(await res.json()); setError('')
    } catch {
      setError('Could not load the Trash. Check your connection and try again.')
      setItems(prev => prev || [])
    }
  }, [scope])

  useEffect(() => {
    load()
    const ch = supabase.channel(channelName('task-trash'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, load)
      .subscribe()
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { supabase.removeChannel(ch); window.removeEventListener('keydown', onKey) }
  }, [load, onClose])

  const boardName = (t) => {
    // Sides are boards (taskTeams.js): 'hardware' is the Technical board.
    const ids = t.sides?.length ? t.sides.map(boardForSide) : [t.board_id]
    const named = ids.map(id => boards.find(b => b.id === id)?.name).filter(Boolean)
    return named.length ? named.join(', ') : null
  }

  const restore = async (t) => {
    setBusy(t.id)
    try {
      const res = await rest(`tasks?id=eq.${encodeURIComponent(t.id)}&deleted_at=not.is.null`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ deleted_at: null }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body) || !body.length) throw new Error(body?.message || 'Could not restore it.')
      let row = body[0]
      // Its board was removed while it was in the Trash: put it on a board
      // that's still here, so it doesn't come back invisible.
      if (!boardName(row) && fallbackBoardId) {
        const moved = await rest(`tasks?id=eq.${encodeURIComponent(t.id)}`, {
          method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ board_id: fallbackBoardId, sides: [] }),
        })
        const m = await moved.json().catch(() => null)
        if (moved.ok && Array.isArray(m) && m[0]) row = m[0]
      }
      setItems(prev => (prev || []).filter(x => x.id !== t.id))
      onRestored?.(row)
      onToast?.(`Restored "${taskLabel(row)}".`, 'success')
    } catch (err) {
      onToast?.(err.message || 'Could not restore it.', 'error')
    }
    setBusy(null)
  }

  const destroy = async (t) => {
    setBusy(t.id)
    try {
      const res = await rest(`tasks?id=eq.${encodeURIComponent(t.id)}&deleted_at=not.is.null`, { method: 'DELETE', headers: { Prefer: 'return=representation' } })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || 'Could not delete it.')
      setItems(prev => (prev || []).filter(x => x.id !== t.id))
      onToast?.(`Deleted "${taskLabel(t)}" for good.`, 'success')
    } catch (err) {
      onToast?.(err.message, 'error')
    }
    setConfirmId(null)
    setBusy(null)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="task-trash-title" onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[85vh] rounded-t-2xl sm:rounded-xl shadow-xl flex flex-col">
        <div className="flex items-center gap-2 p-4 border-b">
          <Trash2 size={18} className="text-gray-700 shrink-0" />
          <h2 id="task-trash-title" className="text-lg font-bold text-gray-800 flex-1 min-w-0">Trash</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100"><X size={20} /></button>
        </div>
        <p className="px-4 pt-3 text-xs text-gray-600">Deleted tasks stay here for {TRASH_DAYS} days, then they're gone for good.</p>
        <div className="flex-1 min-h-0 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2">
          {error && <p className="text-sm text-red-700">{error} <button type="button" onClick={load} className="underline font-semibold">Retry</button></p>}
          {items == null && !error && <p className="text-sm text-gray-600">Loading…</p>}
          {items?.length === 0 && !error && <p className="text-sm text-gray-600 py-6 text-center">The Trash is empty.</p>}
          {items?.map(t => {
            const left = daysLeft(t.deleted_at)
            const canRestore = isLead || String(t.deleted_by_id) === String(myId)
            return (
              <div key={t.id} className="rounded-lg border border-gray-200 p-3" data-trash-id={t.id}>
                <p className="font-semibold text-gray-800 break-words [overflow-wrap:anywhere]">{taskLabel(t)}</p>
                <p className="text-xs text-gray-700 mt-0.5">
                  {boardName(t) || 'A removed board'} · deleted by {t.deleted_by || 'someone'}, {when(t.deleted_at)}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <span className={`text-xs font-semibold ${left <= 3 ? 'text-red-700' : 'text-gray-700'}`}>
                    {left === 0 ? 'Goes today' : `${left} day${left === 1 ? '' : 's'} left`}
                  </span>
                  <div className="ml-auto flex flex-wrap gap-2">
                    {canRestore && (
                      <button type="button" disabled={busy === t.id} onClick={() => restore(t)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black disabled:opacity-60">
                        <RotateCcw size={14} /> Restore
                      </button>
                    )}
                    {isLead && (confirmId === t.id ? (
                      <>
                        <button type="button" disabled={busy === t.id} onClick={() => destroy(t)}
                          className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60">Delete forever?</button>
                        <button type="button" onClick={() => setConfirmId(null)} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 hover:bg-gray-100">Keep</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setConfirmId(t.id)}
                        className="px-3 py-1.5 rounded-lg text-sm font-medium text-red-700 border border-red-200 hover:bg-red-50">Delete forever</button>
                    ))}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
