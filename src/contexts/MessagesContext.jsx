import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { restHeaders } from '../lib/restHeaders'
import { storedTeamScope, rowIsMine } from '../lib/teamScope'
import { canReceive, peopleNeedReload } from '../lib/messagePeople'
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
//   - keeps the list of teammates current the same way, so the message groups
//     follow people's positions (lib/messagePeople.js says which changes count);
//   - sends optimistically: your message shows at once, under an id chosen
//     here that the server keeps, and is marked if it fails;
//   - a message to several people starts a group conversation (sendGroup):
//     one thread everyone in it reads and answers (server/dm.js);
//   - deletes a conversation for you only (deleteConversation): the server
//     hides those messages from you and leaves the other person's copy alone.
//     For a group that is leaving it: you stop getting its messages too;
//   - toasts "New message from <name>" (never the text) unless you are
//     already looking at that thread, at most once every 20 seconds per sender;
//   - says who is typing in each conversation (typing), and tells the others
//     when you are (noteTyping). The server decides who hears it
//     (server/dm.js), and never gets the text.

export const MAX_BODY = 2000
const TOAST_GAP_MS = 20000
// While you type, the others are told this often; each signal shows this long.
const TYPING_GAP_MS = 3000
const TYPING_SHOWN_MS = 6000
// Several profile changes close together make one reload of the people.
const PEOPLE_RELOAD_MS = 500
const LOAD_LIMIT = 2000

const url = import.meta.env.VITE_SUPABASE_URL
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init,
  headers: { ...restHeaders(), 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
})

const MessagesContext = createContext({
  enabled: false, messages: [], people: [], allPeople: [], conversations: [], unreadTotal: 0,
  personById: () => null, send: async () => {}, sendGroup: async () => null, retry: () => {}, markRead: () => {},
  deleteConversation: async () => true, setActiveThread: () => {}, refreshPeople: async () => {},
  typing: {}, noteTyping: () => {},
})

const byTime = (a, b) => String(a.created_at).localeCompare(String(b.created_at))

// A conversation is known by a key: the other person's id for one-to-one, or
// 'g:<conversation_id>' for a group.
// A group can have at most this many people, you included (server/dm.js MAX_SEND).
export const MAX_GROUP = 50
export const groupKey = (cid) => `g:${cid}`
export const isGroupKey = (key) => String(key || '').startsWith('g:')
const cidOf = (key) => String(key).slice(2)
// Which conversation a message belongs to, for this person.
export const keyOf = (m, me) => (m.conversation_id ? groupKey(m.conversation_id)
  : String(m.sender_id) === me ? String(m.recipient_id) : String(m.sender_id))
// Unread for me: someone else's message I haven't read. A group's read stamps
// are per person (read_by); read_at covers no-account mode, which has no server.
const unreadFor = (m, me) => (m.conversation_id
  ? String(m.sender_id) !== me && !m.read_by?.[me] && !m.read_at
  : String(m.recipient_id) === me && !m.read_at)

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
  const [typing, setTyping] = useState({}) // conversation key -> ids of who is typing there
  const typingTimers = useRef({}) // 'key|id' -> the timer that takes them off again
  const typingSent = useRef({}) // conversation key -> ms we last said we are typing
  const peopleRef = useRef([])
  peopleRef.current = people
  // Loading the people: which load is the newest, whether it is still on its
  // way, the live changes that came meanwhile, and the timer for the next one.
  const peopleLoad = useRef({ turn: 0, busy: false, held: [], timer: null })
  const loadPeopleRef = useRef(null)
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

  // A live change to somebody's profile: load the people again, shortly, if it
  // changes who is listed or what is shown of them.
  const onProfileChange = useCallback((payload) => {
    const l = peopleLoad.current
    // The answer on its way may be from before this change, and the list here
    // is about to be replaced: look at it again once that answer is in.
    if (l.busy) { l.held.push(payload); return }
    if (l.timer) return
    if (!peopleNeedReload(peopleRef.current, payload, me, rowIsMine(payload.new))) return
    l.timer = setTimeout(() => { l.timer = null; loadPeopleRef.current?.() }, PEOPLE_RELOAD_MS)
  }, [me])

  const loadPeople = useCallback(async () => {
    if (!enabled) return
    const l = peopleLoad.current
    const turn = ++l.turn
    l.busy = true
    try {
      const res = await rest(`profiles?${storedTeamScope()}&select=id,display_name,avatar_url,authority_tier,function_tags`)
      if (!res.ok) return
      const rows = await res.json()
      // A newer load has started (or we signed out): its answer is the one to use.
      if (turn !== l.turn) return
      const next = rows.filter(p => p.id && p.display_name && canReceive(p)).map(p => ({ ...p, function_tags: Array.isArray(p.function_tags) ? p.function_tags : [] })).sort((a, b) => a.display_name.localeCompare(b.display_name))
      peopleRef.current = next // for the held changes below, before React renders
      setPeople(next)
    } catch { /* offline: keep the list we have */ } finally {
      if (turn === l.turn) {
        l.busy = false
        l.held.splice(0).forEach(onProfileChange)
      }
    }
  }, [enabled, onProfileChange])
  loadPeopleRef.current = loadPeople

  useEffect(() => {
    if (!enabled) { setById({}); setPeople([]); return }
    load(); loadPeople()
    const onVisible = () => { if (document.visibilityState === 'visible') { load(); loadPeople() } }
    const onOnline = () => { load(); loadPeople() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', load)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', load)
    }
  }, [enabled, load, loadPeople])

  // ---- live -----------------------------------------------------------------------

  const toastFor = useCallback((m) => {
    if (!unreadFor(m, me)) return
    const key = keyOf(m, me)
    const onScreen = activeRef.current === key && document.visibilityState === 'visible'
    if (onScreen) return
    const now = Date.now()
    if (now - (lastToast.current[key] || 0) < TOAST_GAP_MS) return
    lastToast.current[key] = now
    const name = peopleRef.current.find(p => String(p.id) === String(m.sender_id))?.display_name || 'Someone'
    // The name only, never the text: what a message says stays in the thread.
    addToast(m.conversation_id ? `💬 New group message from ${name}` : `💬 New message from ${name}`, 'info', 5000)
  }, [me, addToast])

  const stopTyping = useCallback((key, who) => {
    const id = `${key}|${who}`
    clearTimeout(typingTimers.current[id])
    delete typingTimers.current[id]
    setTyping(prev => {
      if (!prev[key]?.includes(who)) return prev
      const next = { ...prev, [key]: prev[key].filter(x => x !== who) }
      if (!next[key].length) delete next[key]
      return next
    })
  }, [])

  // Someone is typing to us: shown until their message comes, or they have
  // been quiet for a few seconds.
  const onTyping = useCallback(({ payload }) => {
    const key = String(payload?.conversation ?? '')
    const who = String(payload?.from ?? '')
    if (!key || !who || who === me) return
    const id = `${key}|${who}`
    clearTimeout(typingTimers.current[id])
    typingTimers.current[id] = setTimeout(() => stopTyping(key, who), TYPING_SHOWN_MS)
    setTyping(prev => (prev[key]?.includes(who) ? prev : { ...prev, [key]: [...(prev[key] || []), who] }))
  }, [me, stopTyping])

  // Signed out, or someone else signed in: nobody is typing to them yet.
  useEffect(() => () => {
    Object.values(typingTimers.current).forEach(clearTimeout)
    typingTimers.current = {}
    typingSent.current = {}
    setTyping({})
  }, [enabled, me])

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
        if (payload.eventType === 'INSERT') stopTyping(keyOf(m, me), String(m.sender_id))
        if (fresh) toastFor(m)
      })
      .on('broadcast', { event: 'typing' }, onTyping)
      // Every (re)subscribe: after a dropped socket, a sleep or a new token.
      .subscribe((status) => { if (status === 'SUBSCRIBED') load() })
    return () => { supabase.removeChannel(channel) }
  }, [enabled, me, load, toastFor, stopTyping, onTyping])

  // Teammates, on a channel of their own.
  useEffect(() => {
    if (!enabled) return
    const l = peopleLoad.current
    const channel = supabase
      .channel(channelName(`message-people-${me}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onProfileChange)
      // Every (re)subscribe: whatever changed while we weren't listening.
      .subscribe((status) => { if (status === 'SUBSCRIBED') loadPeople() })
    return () => {
      supabase.removeChannel(channel)
      clearTimeout(l.timer)
      // A new turn, so an answer still on its way is dropped.
      Object.assign(l, { turn: l.turn + 1, busy: false, held: [], timer: null })
    }
  }, [enabled, me, loadPeople, onProfileChange])

  // ---- writing ----------------------------------------------------------------------

  const post = useCallback(async (m) => {
    try {
      const res = await rest('direct_messages', {
        method: 'POST',
        // A group's message names its members: the first creates the group with
        // them; on later ones the server keeps the group's own (server/dm.js).
        body: JSON.stringify(m.conversation_id
          ? { id: m.id, conversation_id: m.conversation_id, members: m.members, body: m.body }
          : { id: m.id, recipient_id: m.recipient_id, body: m.body }),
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

  // I'm typing to `other` (a person's id, or a group's key). Called on every
  // keystroke; the server hears of it at most once every few seconds.
  const noteTyping = useCallback((other) => {
    if (!enabled || !other) return
    const key = String(other)
    const now = Date.now()
    if (now - (typingSent.current[key] || 0) < TYPING_GAP_MS) return
    typingSent.current[key] = now
    fetch(`${url}/functions/v1/typing`, {
      method: 'POST', headers: restHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ to: key }),
    }).catch(() => {}) // lost: the line just doesn't show
  }, [enabled])

  // To a conversation: a person's id, or a group's key.
  const send = useCallback(async (to, text) => {
    const body = String(text || '').trim()
    if (!enabled || !to || !body || body.length > MAX_BODY) return
    // The message takes "typing…" away for the others, so typing again says so at once.
    delete typingSent.current[String(to)]
    const base = { id: crypto.randomUUID(), sender_id: me, body, created_at: new Date().toISOString(), read_at: null, pending: true }
    let m
    if (isGroupKey(to)) {
      const cid = cidOf(to)
      const members = Object.values(byIdRef.current).find(x => x.conversation_id === cid)?.members || [me]
      m = { ...base, recipient_id: null, conversation_id: cid, members, read_by: {} }
    } else {
      m = { ...base, recipient_id: String(to) }
    }
    setById(prev => ({ ...prev, [m.id]: m }))
    await post(m)
  }, [enabled, me, post])

  // A message to several people: one person gets a direct message, two or
  // more start a group conversation. Returns the conversation's key.
  const sendGroup = useCallback(async (ids, text) => {
    const others = [...new Set((ids || []).map(String))].filter(id => id && id !== me)
    const body = String(text || '').trim()
    if (!enabled || !others.length || !body || body.length > MAX_BODY || others.length + 1 > MAX_GROUP) return null
    if (others.length === 1) { await send(others[0], body); return others[0] }
    const cid = crypto.randomUUID()
    const m = {
      id: crypto.randomUUID(), sender_id: me, recipient_id: null, conversation_id: cid, members: [me, ...others].sort(),
      body, created_at: new Date().toISOString(), read_at: null, read_by: {}, pending: true,
    }
    setById(prev => ({ ...prev, [m.id]: m }))
    await post(m)
    return groupKey(cid)
  }, [enabled, me, send, post])

  // Delete my side of the conversation with `other`. Gone here at once; the
  // server hides each message from me (server/dm.js) and the other person
  // keeps theirs. False if the server could not be told: the messages are
  // loaded back.
  const deleteConversation = useCallback(async (other) => {
    if (!enabled || !other) return false
    if (isGroupKey(other)) {
      // Leaving a group: the server hides all of it from me, and what comes after.
      const cid = cidOf(other)
      setById(prev => Object.fromEntries(Object.entries(prev).filter(([, m]) => m.conversation_id !== cid)))
      try {
        const res = await rest(`direct_messages?conversation_id=eq.${encodeURIComponent(cid)}`, {
          method: 'PATCH', body: JSON.stringify({ hidden: true }), headers: { Prefer: 'return=minimal' },
        })
        if (res.ok) return true
      } catch { /* offline */ }
      load()
      return false
    }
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
    const key = String(other)
    const unread = Object.values(byIdRef.current).filter(m => keyOf(m, me) === key && unreadFor(m, me))
    if (!unread.length) return
    const now = new Date().toISOString()
    setById(prev => {
      const next = { ...prev }
      for (const m of unread) {
        if (!next[m.id]) continue
        next[m.id] = m.conversation_id ? { ...next[m.id], read_by: { ...(next[m.id].read_by || {}), [me]: now } } : { ...next[m.id], read_at: now }
      }
      return next
    })
    if (isGroupKey(key)) {
      // The server stamps read_by for me alone (server/dm.js).
      rest(`direct_messages?conversation_id=eq.${encodeURIComponent(cidOf(key))}`, {
        method: 'PATCH', body: JSON.stringify({ read_at: now }), headers: { Prefer: 'return=minimal' },
      }).catch(() => {})
      return
    }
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
      const key = keyOf(m, me)
      // other: the key (a person's id, or 'g:…'); members: a group's people.
      const c = (convs[key] ||= { other: key, members: m.conversation_id ? m.members || [] : null, last: null, unread: 0 })
      c.last = m
      if (unreadFor(m, me)) c.unread++
    }
    const conversations = Object.values(convs).sort((a, b) => byTime(b.last, a.last))
    const unreadTotal = conversations.reduce((n, c) => n + c.unread, 0)
    return {
      // people: who you can write to. allPeople: you too, for the message
      // groups (MessageGroupsEditor), which an Admin can put themselves in.
      enabled, me, messages, people: people.filter(p => String(p.id) !== me), allPeople: people, conversations, unreadTotal,
      personById, send, sendGroup, retry, markRead, deleteConversation, setActiveThread, refreshPeople: loadPeople,
      typing, noteTyping,
    }
  }, [byId, people, enabled, me, send, sendGroup, retry, markRead, deleteConversation, setActiveThread, loadPeople, typing, noteTyping])

  return <MessagesContext.Provider value={value}>{children}</MessagesContext.Provider>
}

export function useMessages() {
  return useContext(MessagesContext)
}
