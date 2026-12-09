import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, MessageCircle, PenSquare, Send, Search, RotateCw } from 'lucide-react'
import { useMessages, MAX_BODY } from '../contexts/MessagesContext'

// Direct messages: who you have talked to on the left, one conversation on
// the right. On a phone it is one or the other. The messages themselves, and
// keeping them live, are MessagesContext's.

function Avatar({ person, size = 'w-9 h-9' }) {
  const name = person?.display_name || '?'
  if (person?.avatar_url) {
    return <img src={person.avatar_url} alt="" className={`${size} rounded-full object-cover shrink-0 border border-gray-100`} />
  }
  return (
    <div className={`${size} rounded-full shrink-0 bg-gradient-to-br from-brand-blue to-brand-yellow flex items-center justify-center text-sm font-bold text-gray-700`}>
      {name.trim().charAt(0).toUpperCase()}
    </div>
  )
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function shortWhen(iso) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return timeOf(iso)
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}
const dayLabel = (iso) => {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
}

function ConversationList({ conversations, personById, me, openId, onOpen, onNew }) {
  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* pl-14: the app's menu button sits over this corner, as on other pages */}
      <div className="flex items-center gap-2 pl-14 pr-3 py-3 border-b border-gray-100">
        <h2 className="text-lg font-bold text-gray-700 flex-1">Messages</h2>
        <button
          onClick={onNew}
          title="New message"
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-dark transition-colors text-xs font-semibold text-gray-700 shadow-sm"
        >
          <PenSquare size={14} /> New
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {conversations.length === 0 && (
          <div className="p-6 text-center text-sm text-gray-600">
            <MessageCircle size={28} className="mx-auto mb-2 text-gray-500" />
            No messages yet. Start one with <b>New</b>.
          </div>
        )}
        {conversations.map(({ other, last, unread }) => {
          const person = personById(other)
          const mine = String(last.sender_id) === me
          return (
            <button
              key={other}
              onClick={() => onOpen(other)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors border-b border-gray-100/60 ${
                openId === other ? 'bg-brand-yellow/20' : 'hover:bg-brand-blue/15'
              }`}
            >
              <Avatar person={person} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className={`truncate min-w-0 flex-1 text-sm ${unread ? 'font-bold text-gray-800' : 'font-semibold text-gray-700'}`}>
                    {person?.display_name || 'Former teammate'}
                  </span>
                  <span className="text-[11px] text-gray-600 shrink-0">{shortWhen(last.created_at)}</span>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`truncate min-w-0 flex-1 text-xs ${unread ? 'text-gray-800' : 'text-gray-600'}`}>
                    {mine ? 'You: ' : ''}{last.body}
                  </span>
                  {unread > 0 && (
                    <span className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function NewMessagePicker({ people, onPick, onCancel }) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? people.filter(p => p.display_name.toLowerCase().includes(s)) : people
  }, [people, q])
  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex items-center gap-2 pl-14 pr-3 py-3 border-b border-gray-100">
        <button onClick={onCancel} title="Back" className="p-1.5 rounded-lg text-gray-500 hover:bg-white/60"><ArrowLeft size={18} /></button>
        <h2 className="text-lg font-bold text-gray-700 flex-1">New message</h2>
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/80 border border-gray-100">
          <Search size={14} className="text-gray-400" />
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Find a teammate"
            className="flex-1 bg-transparent outline-none text-sm text-gray-700 placeholder:text-gray-400"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {shown.map(p => (
          <button key={p.id} onClick={() => onPick(p.id)} className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-brand-blue/15 transition-colors">
            <Avatar person={p} size="w-8 h-8" />
            <span className="truncate text-sm font-semibold text-gray-700">{p.display_name}</span>
          </button>
        ))}
        {shown.length === 0 && <p className="p-6 text-center text-sm text-gray-600">Nobody by that name.</p>}
      </div>
    </div>
  )
}

function Thread({ other, onBack }) {
  const { messages, me, personById, send, retry, markRead, setActiveThread } = useMessages()
  const person = personById(other)
  const [text, setText] = useState('')
  const endRef = useRef(null)
  const thread = useMemo(
    () => messages.filter(m => (String(m.sender_id) === me && String(m.recipient_id) === other) || (String(m.sender_id) === other && String(m.recipient_id) === me)),
    [messages, me, other],
  )

  // While this thread is on screen: no toasts for it, and whatever arrives is read.
  useEffect(() => {
    setActiveThread(other)
    return () => setActiveThread(null)
  }, [other, setActiveThread])
  useEffect(() => {
    if (document.visibilityState === 'visible') markRead(other)
    const onVisible = () => { if (document.visibilityState === 'visible') markRead(other) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [other, thread.length, markRead])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [thread.length, other])

  const lastMine = [...thread].reverse().find(m => String(m.sender_id) === me)
  const over = text.length > MAX_BODY
  const submit = () => {
    if (!text.trim() || over) return
    send(other, text)
    setText('')
  }

  let lastDay = null
  return (
    <div className="flex flex-col min-w-0 min-h-0 h-full">
      {/* On a phone the thread fills the screen, under the menu button */}
      <div className="flex items-center gap-3 pl-14 md:pl-3 pr-3 py-2.5 border-b border-gray-100 min-w-0">
        <button onClick={onBack} title="All messages" className="md:hidden p-1.5 rounded-lg text-gray-500 hover:bg-white/60"><ArrowLeft size={18} /></button>
        <Avatar person={person} />
        <h3 className="font-bold text-gray-700 truncate">{person?.display_name || 'Former teammate'}</h3>
      </div>

      <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-1.5">
        {thread.length === 0 && <p className="text-center text-sm text-gray-600 py-6">Say hello to {person?.display_name || 'them'}.</p>}
        {thread.map(m => {
          const mine = String(m.sender_id) === me
          const day = dayLabel(m.created_at)
          const showDay = day !== lastDay
          lastDay = day
          return (
            <div key={m.id} className="min-w-0">
              {showDay && <div className="text-center text-[11px] font-semibold text-gray-600 py-2">{day}</div>}
              <div className={`flex min-w-0 ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`min-w-0 max-w-[80%] rounded-2xl px-3 py-2 shadow-sm ${
                  mine ? 'bg-brand-blue/40 text-gray-800 rounded-br-md' : 'bg-white/80 border border-gray-100 text-gray-700 rounded-bl-md'
                } ${m.failed ? 'opacity-70 border border-red-500' : ''}`}>
                  <p className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.body}</p>
                  <p className={`text-[10px] mt-0.5 ${mine ? 'text-right' : ''} text-gray-600`}>
                    {timeOf(m.created_at)}
                    {mine && m === lastMine && (
                      m.failed ? null
                        : m.pending ? ' · Sending…'
                        : m.read_at ? ` · Read ${shortWhen(m.read_at)}`
                        : ' · Sent'
                    )}
                  </p>
                  {m.failed && (
                    <button onClick={() => retry(m.id)} className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-red-500">
                      <RotateCw size={11} /> Not sent ({m.failed}). Tap to try again
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        <div ref={endRef} />
      </div>

      <div className="border-t border-gray-100 p-2.5">
        <div className="flex items-end gap-2">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
            }}
            rows={1}
            placeholder={`Message ${person?.display_name || ''}`.trim()}
            className="flex-1 resize-none max-h-40 min-h-[40px] px-3 py-2 rounded-xl bg-white/80 border border-gray-100 text-sm text-gray-700 placeholder:text-gray-400 outline-none focus:border-brand-blue"
            style={{ fieldSizing: 'content' }}
          />
          <button
            onClick={submit}
            disabled={!text.trim() || over}
            title="Send (Enter). Shift+Enter for a new line"
            className="h-10 w-10 shrink-0 rounded-xl bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 disabled:hover:bg-brand-yellow flex items-center justify-center text-gray-700 shadow-sm transition-colors"
          >
            <Send size={16} />
          </button>
        </div>
        {text.length > MAX_BODY - 200 && (
          <p className={`text-[11px] mt-1 text-right ${over ? 'text-red-500 font-semibold' : 'text-gray-400'}`}>
            {text.length} / {MAX_BODY}
          </p>
        )}
      </div>
    </div>
  )
}

export default function MessagesView() {
  const { conversations, people, personById, me } = useMessages()
  const [openId, setOpenId] = useState(null)
  const [picking, setPicking] = useState(false)

  const open = (id) => { setOpenId(String(id)); setPicking(false) }

  return (
    // The app's frame grows with its content (min-h-screen), so the page is
    // held to the screen's height here: the list and the thread scroll inside
    // themselves, and the thread's header and the message box stay in view.
    // 100dvh follows a phone's browser bars as they come and go.
    <div className="flex-1 min-w-0 h-[100dvh] min-h-0 flex flex-col p-2 sm:p-4">
      {/* bg-white/90: opaque enough that grey text reads over the dark page */}
      <div className="flex-1 min-h-0 flex rounded-2xl overflow-hidden border-2 border-gray-100 bg-white/90 shadow-sm">
        <div className={`${openId ? 'hidden md:flex' : 'flex'} flex-col w-full md:w-80 md:shrink-0 md:border-r border-gray-100 min-w-0 min-h-0`}>
          {picking
            ? <NewMessagePicker people={people} onPick={open} onCancel={() => setPicking(false)} />
            : <ConversationList conversations={conversations} personById={personById} me={me} openId={openId} onOpen={open} onNew={() => setPicking(true)} />}
        </div>
        <div className={`${openId ? 'flex' : 'hidden md:flex'} flex-col flex-1 min-w-0 min-h-0`}>
          {openId
            ? <Thread key={openId} other={openId} onBack={() => setOpenId(null)} />
            : (
              <div className="flex-1 flex flex-col items-center justify-center text-gray-600 text-sm gap-2">
                <MessageCircle size={32} className="text-gray-500" />
                Pick a conversation, or start a new one.
              </div>
            )}
        </div>
      </div>
    </div>
  )
}
