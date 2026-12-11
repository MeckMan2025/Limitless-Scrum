import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { restHeaders } from '../lib/restHeaders'
import { storedTeamScope } from '../lib/teamScope'
import { useUser } from './UserContext'
import { useFeatures } from '../lib/features'
import { useToast } from '../components/ToastProvider'
import { channelName } from '../lib/realtimeChannel'

// Direct messages: one person to another, live.
//
// The server only ever hands this browser the messages it is part of
// (server/dm.js), for reads and live updates alike, so everything here is
// already ours. The provider sits above the app so the sidebar's unread badge
// and the "new message" toast work from any tab:
//
//   - loads your messages, then keeps them live over the realtime websocket;
//   - loads again whenever that socket (re)subscribes, the page comes back
//     into view, or the network comes back, so nothing sent while the laptop
//     slept or the signal dropped goes missing;
//   - sends optimistically: your message shows at once, under an id chosen
//     here that the server keeps, and is marked if it fails;
//   - sends one message to several people at once (sendMany): each gets it
//     as their own direct message, in their own conversation with you;
//   - deletes a conversation for you only (deleteConversation): the server
//     hides those messages from you and leaves the other person's copy alone;
//   - toasts "New message from <name>" (never the text) unless you are
//     already looking at that thread, at most once every 20 seconds per sender.

// Guests and team (shared) logins have no Messages tab, so they are not
// offered as recipients. The server refuses them too (server/dm.js canReceive).
const canReceive = (p) => {
  const tags = Array.isArray(p.function_tags) ? p.function_tags : []
  return p.authority_tier !== 'guest' && !tags.includes('Guest') && !tags.includes('Team')
}

export const MAX_BODY = 2000
const TOAST_GAP_MS = 20000
const LOAD_LIMIT = 2000

const url = import.meta.env.VITE_SUPABASE_URL
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init,
  headers: { ...restHeaders(), 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
})

const MessagesContext = createContext({
  enabled: false, messages: [], people: [], conversations: [], unreadTotal: 0,
  personById: () => null, send: async () => {}, sendMany: async () => {}, retry: () => {}, markRead: () => {},
  deleteConversation: async () => true, setActiveThread: () => {},
})

const byTime = (a, b) => String(a.created_at).localeCompare(String(b.created_at))

export function MessagesProvider({ children }) {
  const { user } = useUser()
  const feat = useFeatures()
  const { addToast } = useToast()
  const me = user?.id ? String(user.id) : null
  const enabled = !!me && !!feat.messages

  const [byId, setById] = useState({}) // id -> message
  const [people, setPeople] = useState([]) // teammates: { id, display_name, avatar_url }
  const activeRef = useRef(null) // the other person's id, while their thread is on screen
  const lastToast = useRef({}) // sender id -> ms
  const peopleRef = useRef([])
  peopleRef.current = people
  // The messages as of the last render, for the live handler and the
  // read-marking to look at without waiting for React.
  const byIdRef = useRef({})
  byIdRef.current = byId

  // ---- loading ------------------------------------------------------------------

  const load = useCallback(async () => {
    if (!enabled || document.visibilityState === 'hidden') return
    try {
      const res = await rest(`direct_messages?order=created_at.desc&limit=${LOAD_LIMIT}`)
      if (!res.ok) return
      const rows = await res.json()
      const newest = rows[0]?.created_at || ''
      setById(prev => {
        const next = {}
        // `hidden` only exists in no-account mode, where the browser's own
        // database stores the hide as a column (the server never sends it).
        for (const r of rows) if (!r.hidden) next[r.id] = r
        for (const m of Object.values(prev)) {
          if (next[m.id]) continue
          // Our own sends still on their way or failed, and anything that came
          // in live after this load's answer was put together.
          if (m.pending || m.failed || String(m.created_at) > newest) next[m.id] = m
        }
        return next
      })
    } catch { /* offline: the next reconnect loads again */ }
  }, [enabled])

  const loadPeople = useCallback(async () => {
    if (!enabled) return
    try {
      const res = await rest(`profiles?${storedTeamScope()}&select=id,display_name,avatar_url,authority_tier,function_tags`)
      if (!res.ok) return
      const rows = await res.json()
      setPeople(rows.filter(p => p.id && p.display_name && canReceive(p)).map(p => ({ ...p, function_tags: Array.isArray(p.function_tags) ? p.function_tags : [] })).sort((a, b) => a.display_name.localeCompare(b.display_name)))
    } catch { /* ignore */ }
  }, [enabled])

  useEffect(() => {
    if (!enabled) { setById({}); setPeople([]); return }
    load(); loadPeople()
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', load)
    window.addEventListener('focus', load)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', load)
      window.removeEventListener('focus', load)
    }
  }, [enabled, load, loadPeople])

  // ---- live -----------------------------------------------------------------------

  const toastFor = useCallback((m) => {
    if (String(m.recipient_id) !== me || String(m.sender_id) === me) return
    const onScreen = activeRef.current === String(m.sender_id) && document.visibilityState === 'visible'
    if (onScreen) return
    const now = Date.now()
    if (now - (lastToast.current[m.sender_id] || 0) < TOAST_GAP_MS) return
    lastToast.current[m.sender_id] = now
    const name = peopleRef.current.find(p => String(p.id) === String(m.sender_id))?.display_name || 'Someone'
    // The name only, never the text: what a message says stays in the thread.
    addToast(`💬 New message from ${name}`, 'info', 5000)
  }, [me, addToast])

  useEffect(() => {
    if (!enabled) return
    const channel = supabase
      .channel(channelName(`direct-messages-${me}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          const gone = payload.old?.id
          if (gone) setById(prev => { if (!prev[gone]) return prev; const next = { ...prev }; delete next[gone]; return next })
          return
        }
        const m = payload.new
        if (!m?.id) return
        const fresh = payload.eventType === 'INSERT' && !byIdRef.current[m.id]
        setById(prev => ({ ...prev, [m.id]: m }))
        if (fresh) toastFor(m)
      })
      // Every (re)subscribe: after a dropped socket, a sleep or a new token.
      .subscribe((status) => { if (status === 'SUBSCRIBED') load() })
    return () => { supabase.removeChannel(channel) }
  }, [enabled, me, load, toastFor])

  // ---- writing ----------------------------------------------------------------------

  const post = useCallback(async (m) => {
    try {
      const res = await rest('direct_messages', {
        method: 'POST',
        body: JSON.stringify({ id: m.id, recipient_id: m.recipient_id, body: m.body }),
      })
      if (!res.ok) {
        let why = 'Not sent'
        try { why = (await res.json())?.message || why } catch { /* keep */ }
        throw new Error(why)
      }
      const [saved] = await res.json()
      setById(prev => ({ ...prev, [saved.id]: saved }))
    } catch (e) {
      setById(prev => prev[m.id] ? { ...prev, [m.id]: { ...prev[m.id], pending: false, failed: e.message || 'Not sent' } } : prev)
    }
  }, [])

  const send = useCallback(async (to, text) => {
    const body = String(text || '').trim()
    if (!enabled || !to || !body || body.length > MAX_BODY) return
    const m = {
      id: crypto.randomUUID(), sender_id: me, recipient_id: String(to), body,
      created_at: new Date().toISOString(), read_at: null, pending: true,
    }
    setById(prev => ({ ...prev, [m.id]: m }))
    await post(m)
  }, [enabled, me, post])

  // The same text to several people: one direct message each.
  const sendMany = useCallback(async (ids, text) => {
    const to = [...new Set((ids || []).map(String))].filter(id => id && id !== me)
    await Promise.all(to.map(id => send(id, text)))
    return to.length
  }, [me, send])

  // Delete my side of the conversation with `other`. Gone here at once; the
  // server hides each message from me (server/dm.js) and the other person
  // keeps theirs. False if the server could not be told: the messages are
  // loaded back.
  const deleteConversation = useCallback(async (other) => {
    if (!enabled || !other) return false
    const them = String(other)
    const mine = (m) => (String(m.sender_id) === me && String(m.recipient_id) === them) || (String(m.sender_id) === them && String(m.recipient_id) === me)
    setById(prev => Object.fromEntries(Object.entries(prev).filter(([, m]) => !mine(m))))
    const hide = (from, to) => rest(`direct_messages?sender_id=eq.${encodeURIComponent(from)}&recipient_id=eq.${encodeURIComponent(to)}`, {
      method: 'PATCH', body: JSON.stringify({ hidden: true }), headers: { Prefer: 'return=minimal' },
    })
    try {
      const done = await Promise.all([hide(me, them), hide(them, me)])
      if (done.every(r => r.ok)) return true
    } catch { /* offline */ }
    load()
    return false
  }, [enabled, me, load])

  const retry = useCallback((id) => {
    const m = byIdRef.current[id]
    if (!m?.failed) return
    const again = { ...m, failed: null, pending: true }
    setById(prev => ({ ...prev, [id]: again }))
    post(again)
  }, [post])

  // Everything from `other` to me that is still unread, marked read: shown
  // read here at once, stamped by the server.
  const markRead = useCallback((other) => {
    if (!enabled || !other) return
    const unread = Object.values(byIdRef.current)
      .filter(m => String(m.sender_id) === String(other) && String(m.recipient_id) === me && !m.read_at)
    if (!unread.length) return
    const now = new Date().toISOString()
    setById(prev => {
      const next = { ...prev }
      for (const m of unread) if (next[m.id]) next[m.id] = { ...next[m.id], read_at: now }
      return next
    })
    rest(`direct_messages?sender_id=eq.${encodeURIComponent(other)}&recipient_id=eq.${encodeURIComponent(me)}&read_at=is.null`, {
      method: 'PATCH', body: JSON.stringify({ read_at: now }), headers: { Prefer: 'return=minimal' },
    }).catch(() => {})
  }, [enabled, me])

  const setActiveThread = useCallback((other) => { activeRef.current = other ? String(other) : null }, [])

  // ---- reading ----------------------------------------------------------------------

  const value = useMemo(() => {
    const messages = Object.values(byId).sort(byTime)
    const personById = (id) => people.find(p => String(p.id) === String(id)) || null
    const convs = {}
    for (const m of messages) {
      const other = String(m.sender_id) === me ? String(m.recipient_id) : String(m.sender_id)
      const c = (convs[other] ||= { other, last: null, unread: 0 })
      c.last = m
      if (String(m.recipient_id) === me && !m.read_at) c.unread++
    }
    const conversations = Object.values(convs).sort((a, b) => byTime(b.last, a.last))
    const unreadTotal = conversations.reduce((n, c) => n + c.unread, 0)
    return {
      enabled, me, messages, people: people.filter(p => String(p.id) !== me), conversations, unreadTotal,
      personById, send, sendMany, retry, markRead, deleteConversation, setActiveThread,
    }
  }, [byId, people, enabled, me, send, sendMany, retry, markRead, deleteConversation, setActiveThread])

  return <MessagesContext.Provider value={value}>{children}</MessagesContext.Provider>
}

export function useMessages() {
  return useContext(MessagesContext)
}
