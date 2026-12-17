import { useEffect, useState, useCallback } from 'react'
import { Bell, Check, Trash2 } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders, ensureUserToken } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'
import { channelName } from '../lib/realtimeChannel'

// What you have not read yet, on the home page itself.
//
// The bell in the top bar showed only a number: what the notifications were
// stayed hidden until you opened it. This card spells out each unread one
// (what, the detail, when) with a button to mark it read, and is not drawn at
// all when there is nothing unread. The bell is still there, with the whole
// history. Marking one read here clears it from the inbox, the bell included,
// so a notification dealt with on the home page is not waiting there again.

const url = import.meta.env.VITE_SUPABASE_URL
const SHOWN = 5
const whenText = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export default function HomeNotifications() {
  const { user } = useUser()
  const [items, setItems] = useState([])
  const me = user?.id

  const load = useCallback(async () => {
    if (!me) return
    try {
      await ensureUserToken()
      const res = await fetch(`${url}/rest/v1/notifications?user_id=eq.${me}&read=not.is.true&select=*&order=created_at.desc&limit=30`, { headers: restHeaders() })
      if (res.ok) setItems((await res.json()).filter(n => !n.read))
    } catch { /* offline: keep what we have */ }
  }, [me])

  useEffect(() => {
    if (!me) return
    load()
    // Any change to my notifications, from this page, the bell or another device.
    const ch = supabase.channel(channelName('home-notifications'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${me}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me, load])

  // Read here means dealt with: it is deleted, not just marked read, so the
  // bell (which keeps read ones as history) drops it too.
  const markRead = (id) => {
    setItems(prev => prev.filter(n => n.id !== id))
    ensureUserToken().then(() => fetch(`${url}/rest/v1/notifications?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: restHeaders(),
    })).catch(() => {}).finally(load)
  }
  // Clear, as in the bell: these leave the inbox for good, not just marked read.
  const clearAll = () => {
    setItems([])
    ensureUserToken().then(() => fetch(`${url}/rest/v1/notifications?user_id=eq.${me}&read=not.is.true`, {
      method: 'DELETE', headers: restHeaders(),
    })).catch(() => {}).finally(load)
  }

  if (!items.length) return null
  const more = items.length - SHOWN

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 border-l-4 border-l-brand-blue-dark p-4" aria-labelledby="home-notifications-title">
      <div className="flex items-center gap-2 mb-2">
        <Bell size={18} className="text-brand-blue-ink" />
        <h2 id="home-notifications-title" className="font-semibold text-gray-700 flex-1">
          {items.length} new {items.length === 1 ? 'notification' : 'notifications'}
        </h2>
        {items.length > 1 && (
          <button type="button" onClick={clearAll} title="Clear these from your inbox" className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-gray-700 border border-gray-300 hover:bg-gray-100">
            <Trash2 size={13} /> Clear all
          </button>
        )}
      </div>
      <ul className="divide-y divide-gray-100">
        {items.slice(0, SHOWN).map(n => (
          <li key={n.id} className="flex items-start gap-3 py-2">
            <span className="w-2 h-2 rounded-full bg-brand-blue-dark mt-1.5 shrink-0" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gray-800 break-words">{n.title || 'Notification'}</p>
              {n.body && <p className="text-sm text-gray-600 break-words">{n.body}</p>}
              <p className="text-xs text-gray-500 mt-0.5">{whenText(n.created_at)}</p>
            </div>
            <button type="button" onClick={() => markRead(n.id)} title="Mark read and clear" aria-label={`Mark read and clear: ${n.title || 'notification'}`}
              className="shrink-0 p-1.5 rounded-lg text-gray-500 hover:text-green-700 hover:bg-green-50">
              <Check size={16} />
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-xs text-gray-600 mt-1">and {more} more: open the bell at the top right to see them all.</p>}
    </section>
  )
}
