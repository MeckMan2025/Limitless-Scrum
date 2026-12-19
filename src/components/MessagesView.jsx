import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, MessageCircle, PenSquare, Send, Search, RotateCw, Trash2, Check, Users } from 'lucide-react'
import { useMessages, MAX_BODY, MAX_GROUP, isGroupKey } from '../contexts/MessagesContext'
import { useToast } from './ToastProvider'
import { buildGroups } from '../lib/messageGroupRules'
import { useMessageGroups } from '../lib/messageGroups'
import NotificationBell from './NotificationBell'
import { usePermissions } from '../hooks/usePermissions'
import { useUser } from '../contexts/UserContext'
import { parseLinks, plainLinks, insertAt, officeLink } from '../lib/announcementText'
import { LinkFromOffice, OfficeLink } from './OfficeLinks'

// Direct messages: the page's top bar, then who you have talked to on the
// left and one conversation on the right. On a phone it is one or the other.
// The messages themselves, and keeping them live, are MessagesContext's.
//
// A new message can go to several people at once, picked by name or by
// group (a position's holders, or one an Admin made in Settings › Message
// groups): two or more people make a group conversation, one thread they all
// read and answer, which keeps its people. A conversation can be
// deleted for you only; for a group that means leaving it.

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

// A group's name: its other members, "Ana, Ben +3".
function groupName(members, me, personById) {
  const names = (members || []).filter(id => String(id) !== me).map(id => personById(id)?.display_name || 'Former teammate').sort()
  return names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`
}
const firstName = (p) => String(p?.display_name || 'Someone').split(' ')[0]

function GroupAvatar({ size = 'w-9 h-9' }) {
  return (
    <div className={`${size} rounded-full shrink-0 bg-gradient-to-br from-brand-yellow to-brand-blue flex items-center justify-center text-gray-700`} aria-hidden="true">
      <Users size={16} />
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

// A message's text as typed, with its web addresses and Office links tappable
// (src/lib/announcementText.js): drawn as React elements, never as HTML.
function MessageText({ text }) {
  const pieces = useMemo(() => parseLinks(text), [text])
  return pieces.map((p, i) => {
    if (p.link) return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="underline text-brand-blue-ink">{p.link}</a>
    if (p.office) return <OfficeLink key={i} id={p.office} title={p.title} />
    return <Fragment key={i}>{p.text}</Fragment>
  })
}

// Puts a picked Office item's link at a message box's cursor, then the cursor
// after it.
function insertLink(box, setText, item) {
  const el = box.current
  if (!el) return
  const next = insertAt(el.value, el.selectionStart, el.selectionEnd, officeLink(item))
  setText(next.value)
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.start, next.end) })
}

function ConversationList({ conversations, personById, me, openId, onOpen }) {
  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex-1 overflow-y-auto">
        {conversations.length === 0 && (
          <div className="p-6 text-center text-sm text-gray-600">
            <MessageCircle size={28} className="mx-auto mb-2 text-gray-500" />
            No messages yet. Start one with <b>New message</b>.
          </div>
        )}
        {conversations.map(({ other, members, last, unread }) => {
          const group = isGroupKey(other)
          const person = group ? null : personById(other)
          const mine = String(last.sender_id) === me
          const from = mine ? 'You: ' : group ? `${firstName(personById(last.sender_id))}: ` : ''
          return (
            <button
              key={other}
              onClick={() => onOpen(other)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors border-b border-gray-100/60 ${
                openId === other ? 'bg-brand-yellow/20' : 'hover:bg-brand-blue/15'
              }`}
            >
              {group ? <GroupAvatar /> : <Avatar person={person} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className={`truncate min-w-0 flex-1 text-sm ${unread ? 'font-bold text-gray-800' : 'font-semibold text-gray-700'}`}>
                    {group ? groupName(members, me, personById) : person?.display_name || 'Former teammate'}
                  </span>
                  <span className="text-[11px] text-gray-600 shrink-0">{shortWhen(last.created_at)}</span>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`truncate min-w-0 flex-1 text-xs ${unread ? 'text-gray-800' : 'text-gray-600'}`}>
                    {from}{plainLinks(last.body)}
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

// Who a new message goes to: any mix of people and groups. A group is whoever
// is in it right now (lib/messageGroupRules.js), so the count beside it is how
// many people it adds.
function NewMessagePicker({ people, onSent, onOpen, onCancel }) {
  const { me, allPeople, sendGroup, refreshPeople } = useMessages()
  // Once, on opening: live changes keep the list current from there, except
  // for your own positions (lib/messagePeople.js).
  useEffect(() => { refreshPeople() }, [refreshPeople])
  const { saved } = useMessageGroups()
  const { addToast } = useToast()
  const [q, setQ] = useState('')
  const [pickedPeople, setPickedPeople] = useState(() => new Set())
  const [pickedGroups, setPickedGroups] = useState(() => new Set())
  const [everyone, setEveryone] = useState(false)
  const [text, setText] = useState('')
  const box = useRef(null)
  const [sending, setSending] = useState(false)

  // The groups with somebody to write to, biggest first. `people` leaves you
  // out, so a group of only you has nobody in it here.
  const groups = useMemo(() => buildGroups(saved, people).filter(g => g.members.length > 0), [saved, people])
  // The positions' groups with nobody but you in them, by name: shown so
  // people can see they exist, never picked. From allPeople, so a position
  // only you hold is here even if the role picker doesn't have it. None until
  // the people have loaded, or full groups would look empty for a moment.
  const emptyGroups = useMemo(() => (allPeople.length === 0 ? [] : buildGroups(saved, allPeople)
    .filter(g => !g.custom && g.members.every(p => String(p.id) === me))
    .sort((a, b) => a.name.localeCompare(b.name))), [saved, allPeople, me])

  const s = q.trim().toLowerCase()
  const shownPeople = s ? people.filter(p => p.display_name.toLowerCase().includes(s)) : people
  const shownGroups = s ? groups.filter(g => g.name.toLowerCase().includes(s)) : groups
  const shownEmpty = s ? emptyGroups.filter(g => g.name.toLowerCase().includes(s)) : emptyGroups

  // Everyone in a ticked group.
  const viaGroups = useMemo(
    () => new Set(groups.filter(g => pickedGroups.has(g.id)).flatMap(g => g.members.map(p => String(p.id)))),
    [groups, pickedGroups],
  )
  // Everyone the message will reach, each person once.
  const recipients = useMemo(() => {
    if (everyone) return people
    return people.filter(p => pickedPeople.has(String(p.id)) || viaGroups.has(String(p.id)))
  }, [people, everyone, pickedPeople, viaGroups])

  const toggle = (set, setter, key) => {
    setter(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }
  const over = text.length > MAX_BODY
  // You and up to 49 others (server/dm.js).
  const tooMany = recipients.length + 1 > MAX_GROUP
  const ready = recipients.length > 0 && text.trim() && !over && !tooMany && !sending
  const submit = async () => {
    if (!ready) return
    setSending(true)
    const key = await sendGroup(recipients.map(p => p.id), text)
    setSending(false)
    if (key) return onOpen(key)
    addToast("Couldn't send that. Try again.", 'error')
    onSent()
  }

  const Row = ({ on, onClick, children }) => (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2 text-left transition-colors ${on ? 'bg-brand-blue/25' : 'hover:bg-brand-blue/15'}`}
    >
      <span className={`w-5 h-5 shrink-0 rounded-md border-2 flex items-center justify-center ${on ? 'bg-brand-blue-dark border-brand-blue-dark' : 'border-gray-300'}`}>
        {on && <Check size={13} className="text-white" />}
      </span>
      {children}
    </button>
  )
  const heading = 'px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500'

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex items-center gap-2 px-3 py-3 border-b border-gray-100">
        <button onClick={onCancel} title="Back" aria-label="Back" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"><ArrowLeft size={18} /></button>
        <h2 className="text-lg font-bold text-gray-700 flex-1">New message</h2>
      </div>
      <div className="p-3 pb-0">
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/80 border border-gray-200">
          <Search size={14} className="text-gray-400" />
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Find a teammate or a group"
            className="flex-1 bg-transparent outline-none text-sm text-gray-700 placeholder:text-gray-400"
          />
        </div>
        <p className="text-[11px] text-gray-600 mt-1.5">Tick everyone it should go to. Two or more people make a group conversation everyone in it sees.</p>
      </div>
      <div className="flex-1 overflow-y-auto">
        {!s && people.length > 1 && (
          <Row on={everyone} onClick={() => setEveryone(v => !v)}>
            <Users size={16} className="text-brand-blue-ink shrink-0" />
            <span className="truncate flex-1 text-sm font-semibold text-gray-700">Everyone</span>
            <span className="text-xs text-gray-600 shrink-0">{people.length}</span>
          </Row>
        )}
        {shownGroups.length > 0 && <p className={heading}>Groups</p>}
        {shownGroups.map(g => (
          <Row key={g.id} on={everyone || pickedGroups.has(g.id)} onClick={() => toggle(pickedGroups, setPickedGroups, g.id)}>
            <span className="truncate flex-1 text-sm font-semibold text-gray-700">{g.name}</span>
            <span className="text-xs text-gray-600 shrink-0">{g.members.length}</span>
          </Row>
        ))}
        {shownPeople.length > 0 && <p className={heading}>People</p>}
        {shownPeople.map(p => {
          const viaGroup = everyone || viaGroups.has(String(p.id))
          return (
            <Row key={p.id} on={viaGroup || pickedPeople.has(String(p.id))} onClick={() => toggle(pickedPeople, setPickedPeople, String(p.id))}>
              <Avatar person={p} size="w-8 h-8" />
              <span className="truncate text-sm font-semibold text-gray-700">{p.display_name}</span>
            </Row>
          )
        })}
        {/* Below People, so a long list of them doesn't push teammates down. */}
        {shownEmpty.length > 0 && <p className={heading}>No one else in these yet</p>}
        {shownEmpty.map(g => <p key={g.id} className="truncate px-3 py-2 text-sm text-gray-500">{g.name}</p>)}
        {shownPeople.length === 0 && shownGroups.length === 0 && shownEmpty.length === 0 && <p className="p-6 text-center text-sm text-gray-600">Nobody by that name.</p>}
      </div>

      <div className="border-t border-gray-100 p-2.5 space-y-2">
        <div className="flex items-center gap-2 min-w-0">
          <p className="flex-1 min-w-0 truncate text-xs font-semibold text-gray-700">
            {recipients.length === 0 ? 'Nobody picked yet'
              : tooMany ? `${recipients.length} people: a group can have at most ${MAX_GROUP - 1} besides you`
              : recipients.length <= 3 ? `To ${recipients.map(p => p.display_name).join(', ')}`
              : `To a group of ${recipients.length} people`}
          </p>
          {recipients.length === 1 && (
            <button onClick={() => onOpen(recipients[0].id)} className="shrink-0 text-xs font-semibold text-brand-blue-ink hover:underline">Open conversation</button>
          )}
        </div>
        <div className="flex items-end gap-2">
          <textarea
            ref={box}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
            }}
            rows={1}
            placeholder="Message"
            aria-label="Message"
            className="flex-1 resize-none max-h-32 min-h-[40px] px-3 py-2 rounded-xl bg-white/80 border border-gray-200 text-sm text-gray-700 placeholder:text-gray-400 outline-none focus:border-brand-blue"
            style={{ fieldSizing: 'content' }}
          />
          <button
            onClick={submit}
            disabled={!ready}
            title={recipients.length > 1 ? `Start a group with ${recipients.length} people` : 'Send'}
            aria-label={recipients.length > 1 ? `Start a group with ${recipients.length} people` : 'Send'}
            className="h-10 w-10 shrink-0 rounded-xl bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 disabled:hover:bg-brand-yellow flex items-center justify-center text-brand-black shadow-sm transition-colors"
          >
            <Send size={16} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <LinkFromOffice onPick={(item) => insertLink(box, setText, item)} />
          {over && <p className="ml-auto text-[11px] text-right text-red-500 font-semibold">{text.length} / {MAX_BODY}</p>}
        </div>
      </div>
    </div>
  )
}

// "John Doe is typing…", just above the message box. Its space is always
// there, so nothing jumps as it comes and goes. Long names are cut off, never
// the "is typing…" after them.
function TypingLine({ ids, personById }) {
  const names = ids.map(id => personById(id)?.display_name || 'Someone')
  const name = 'truncate min-w-0'
  return (
    <p className="flex min-w-0 h-4 mb-1 px-1 text-[11px] leading-4 text-gray-600 whitespace-pre" aria-live="polite">
      {names.length === 1 && <><span className={name}>{names[0]}</span><span className="shrink-0">{' is typing…'}</span></>}
      {names.length === 2 && (
        <>
          <span className={name}>{names[0]}</span><span className="shrink-0">{' and '}</span>
          <span className={name}>{names[1]}</span><span className="shrink-0">{' are typing…'}</span>
        </>
      )}
      {names.length > 2 && 'Several people are typing…'}
    </p>
  )
}

function Thread({ other, onBack, onDeleted }) {
  const { messages, me, personById, send, retry, markRead, deleteConversation, setActiveThread, typing, noteTyping } = useMessages()
  const { addToast } = useToast()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const remove = async () => {
    setConfirmDelete(false)
    onDeleted()
    const ok = await deleteConversation(other)
    const group = isGroupKey(other)
    addToast(ok ? (group ? 'You left the group' : 'Conversation deleted') : `Couldn't ${group ? 'leave the group' : 'delete that conversation'}. Try again.`, ok ? 'success' : 'error')
  }
  const group = isGroupKey(other)
  const person = group ? null : personById(other)
  const [text, setText] = useState('')
  const box = useRef(null)
  const endRef = useRef(null)
  const thread = useMemo(
    () => (group
      ? messages.filter(m => `g:${m.conversation_id}` === other)
      : messages.filter(m => !m.conversation_id && ((String(m.sender_id) === me && String(m.recipient_id) === other) || (String(m.sender_id) === other && String(m.recipient_id) === me)))),
    [messages, me, other, group],
  )
  const members = group ? (thread[0]?.members || []) : null
  const title = group ? groupName(members, me, personById) : person?.display_name || 'Former teammate'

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
      <div className="flex items-center gap-3 pl-3 pr-3 py-2.5 border-b border-gray-100 min-w-0">
        <button onClick={onBack} title="All messages" aria-label="All messages" className="md:hidden p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"><ArrowLeft size={18} /></button>
        {group ? <GroupAvatar /> : <Avatar person={person} />}
        <div className="flex-1 min-w-0">
          <h3 className="font-bold text-gray-700 truncate">{title}</h3>
          {group && <p className="text-[11px] text-gray-600 truncate">Group · {members.length} people</p>}
        </div>
        {thread.length > 0 && !confirmDelete && (
          <button onClick={() => setConfirmDelete(true)} title={group ? 'Leave group' : 'Delete conversation'} aria-label={group ? 'Leave group' : 'Delete conversation'} className="shrink-0 p-2 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 transition-colors">
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {/* Asked in the page, not a browser dialog. Deleting is for this person
          only: the other keeps their copy (server/dm.js). */}
      {confirmDelete && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-red-200 bg-red-50" role="alertdialog" aria-label={group ? 'Leave group' : 'Delete conversation'}>
          <p className="flex-1 min-w-[12rem] text-xs text-red-800">
            {group
              ? "Leave this group? Its messages are removed for you and you won't get new ones. The others keep it and aren't told."
              : `Delete this conversation? It is removed for you and can't be brought back. ${person?.display_name || 'The other person'} keeps their copy.`}
          </p>
          <button onClick={remove} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-700 hover:bg-red-800">{group ? 'Leave' : 'Delete'}</button>
          <button onClick={() => setConfirmDelete(false)} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-100">Keep</button>
        </div>
      )}

      <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-1.5">
        {thread.length === 0 && <p className="text-center text-sm text-gray-600 py-6">Say hello to {group ? 'the group' : person?.display_name || 'them'}.</p>}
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
                  {group && !mine && <p className="text-[11px] font-semibold text-brand-blue-ink">{personById(m.sender_id)?.display_name || 'Former teammate'}</p>}
                  <p className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]"><MessageText text={m.body} /></p>
                  <p className={`text-[10px] mt-0.5 ${mine ? 'text-right' : ''} text-gray-600`}>
                    {timeOf(m.created_at)}
                    {mine && m === lastMine && (
                      m.failed ? null
                        : m.pending ? ' · Sending…'
                        : group ? (Object.keys(m.read_by || {}).length ? ` · Read by ${Object.keys(m.read_by).length}` : ' · Sent')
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

      <div className="border-t border-gray-100 p-2.5 pt-1.5">
        <TypingLine ids={typing[other] || []} personById={personById} />
        <div className="flex items-end gap-2">
          <textarea
            ref={box}
            value={text}
            onChange={e => {
              setText(e.target.value)
              if (e.target.value.trim()) noteTyping(other)
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
            }}
            rows={1}
            placeholder={group ? 'Message the group' : `Message ${person?.display_name || ''}`.trim()}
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
        <div className="flex items-center gap-2 mt-1">
          <LinkFromOffice onPick={(item) => insertLink(box, setText, item)} />
          {text.length > MAX_BODY - 200 && (
            <p className={`ml-auto text-[11px] text-right ${over ? 'text-red-500 font-semibold' : 'text-gray-400'}`}>
              {text.length} / {MAX_BODY}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function MessagesView() {
  const { conversations, people, personById, me } = useMessages()
  const [openId, setOpenId] = useState(null)
  const [picking, setPicking] = useState(false)

  const open = (id) => { setOpenId(String(id)); setPicking(false) }
  // Guests and team logins can't send or receive messages (server/dm.js),
  // so they get no inbox or message box, only why.
  const { isGuest } = usePermissions()
  const { isTeam } = useUser()
  if (isGuest || isTeam) {
    return (
      <div className="flex-1 min-w-0 flex items-center justify-center p-6">
        <div className="max-w-sm text-center bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <MessageCircle size={28} className="mx-auto text-gray-500 mb-2" />
          <h1 className="text-lg font-bold text-gray-800">Messages are for team members</h1>
          <p className="text-sm text-gray-700 mt-1">Guests and team logins can't send or receive direct messages.</p>
        </div>
      </div>
    )
  }

  return (
    // The app's frame grows with its content (min-h-screen), so the page is
    // held to the screen's height here: the list and the thread scroll inside
    // themselves, and the thread's header and the message box stay in view.
    // 100dvh follows a phone's browser bars as they come and go.
    <div className="flex-1 min-w-0 h-[100dvh] min-h-0 flex flex-col">
      {/* The same top bar as every other page. */}
      <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 shrink-0">
        <div className="px-4 py-3 flex items-center justify-between gap-3 text-gray-200">
          <div className="min-w-0">
            <h1 className="text-xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
              Messages
            </h1>
            <p className="text-sm text-gray-300 truncate">Direct messages with your teammates</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <NotificationBell />
            <button
              onClick={() => { setPicking(true); setOpenId(null) }}
              className="flex items-center gap-2 px-3 md:px-4 py-2 bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black font-semibold rounded-lg transition-colors"
            >
              <PenSquare size={18} />
              <span className="hidden sm:inline">New message</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col p-2 sm:p-4">
        <div className="flex-1 min-h-0 flex rounded-2xl overflow-hidden border border-gray-200 bg-white shadow-sm">
          <div className={`${openId ? 'hidden md:flex' : 'flex'} flex-col w-full md:w-80 md:shrink-0 md:border-r border-gray-100 min-w-0 min-h-0`}>
            {picking
              ? <NewMessagePicker people={people} onOpen={open} onSent={() => setPicking(false)} onCancel={() => setPicking(false)} />
              : <ConversationList conversations={conversations} personById={personById} me={me} openId={openId} onOpen={open} />}
          </div>
          <div className={`${openId ? 'flex' : 'hidden md:flex'} flex-col flex-1 min-w-0 min-h-0`}>
            {openId
              ? <Thread key={openId} other={openId} onBack={() => setOpenId(null)} onDeleted={() => setOpenId(null)} />
              : (
                <div className="flex-1 flex flex-col items-center justify-center text-gray-600 text-sm gap-2">
                  <MessageCircle size={32} className="text-gray-500" />
                  Pick a conversation, or start a new one.
                </div>
              )}
          </div>
        </div>
      </div>
    </div>
  )
}
