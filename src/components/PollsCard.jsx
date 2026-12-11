import { useEffect, useState, useCallback } from 'react'
import { BarChart3, Plus, X, Lock, Unlock, Trash2, Check } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { channelName } from '../lib/realtimeChannel'

// Polls on the home screen. Not anonymous: under each option are the names of
// who picked it. Leads (account admins) add, close and delete polls; everyone
// else taps an option to vote, taps another to change it, or taps theirs again
// to take it back. The server decides who may do what (server/pollRules.js)
// and only ever shows this team's polls.

const url = import.meta.env.VITE_SUPABASE_URL
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init,
  headers: restHeaders({ 'Content-Type': 'application/json', ...(init.headers || {}) }),
})
const isOpen = (p) => !p.closed && !(p.closes_at && Date.parse(p.closes_at) <= Date.now())
const whenText = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function usePolls() {
  const [polls, setPolls] = useState([])
  const [votes, setVotes] = useState([])
  const [loaded, setLoaded] = useState(false)
  const load = useCallback(async () => {
    try {
      const [p, v] = await Promise.all([rest('polls?select=*&order=created_at.desc'), rest('poll_votes?select=*')])
      if (p.ok) setPolls(await p.json())
      if (v.ok) setVotes(await v.json())
    } catch { /* offline: keep what we have */ }
    setLoaded(true)
  }, [])
  useEffect(() => {
    load()
    const ch = supabase.channel(channelName('home-polls'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'polls' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load])
  return { polls, votes, loaded, reload: load }
}

function NewPollForm({ onDone }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [closesAt, setClosesAt] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const filled = options.map(o => o.trim()).filter(Boolean)
  const ready = question.trim() && filled.length >= 2

  const save = async (e) => {
    e.preventDefault()
    if (!ready || saving) return
    setSaving(true); setError('')
    const res = await rest('polls', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ question: question.trim(), options: filled, closes_at: closesAt ? new Date(closesAt).toISOString() : null }),
    }).catch(() => null)
    setSaving(false)
    if (res?.ok) return onDone(true)
    const body = await res?.json().catch(() => null)
    setError(body?.message || 'Could not save the poll. Try again.')
  }

  return (
    <form onSubmit={save} className="rounded-lg border border-gray-200 p-3 space-y-2 bg-gray-50">
      <input value={question} onChange={e => setQuestion(e.target.value)} maxLength={300} placeholder="Question" aria-label="Poll question"
        className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-800 bg-white" />
      {options.map((o, i) => (
        <div key={i} className="flex gap-2">
          <input value={o} maxLength={120} placeholder={`Option ${i + 1}`} aria-label={`Option ${i + 1}`}
            onChange={e => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
            className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-800 bg-white" />
          {options.length > 2 && (
            <button type="button" onClick={() => setOptions(options.filter((_, j) => j !== i))} aria-label={`Remove option ${i + 1}`}
              className="p-2 rounded-lg text-gray-600 hover:bg-gray-200"><X size={16} /></button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {options.length < 6 && (
          <button type="button" onClick={() => setOptions([...options, ''])} className="text-sm font-medium text-brand-blue-ink hover:underline">+ Add option</button>
        )}
        <label className="ml-auto flex items-center gap-2 text-xs text-gray-700">
          Closes (optional)
          <input type="datetime-local" value={closesAt} onChange={e => setClosesAt(e.target.value)} aria-label="Closes at"
            className="px-2 py-1 rounded border border-gray-300 text-xs text-gray-800 bg-white" />
        </label>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone(false)} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 hover:bg-gray-200">Cancel</button>
        <button type="submit" disabled={!ready || saving}
          className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${ready && !saving ? 'bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black' : 'bg-gray-200 text-gray-600 cursor-not-allowed'}`}>
          {saving ? 'Saving…' : 'Post poll'}
        </button>
      </div>
    </form>
  )
}

function Poll({ poll, votes, me, canVote, isAdmin, onChanged }) {
  const open = isOpen(poll)
  const mine = votes.find(v => v.user_id === me)
  const total = votes.length
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const act = async (fn) => {
    if (busy) return
    setBusy(true); setError('')
    const res = await fn().catch(() => null)
    setBusy(false)
    if (!res?.ok) {
      const body = await res?.json().catch(() => null)
      setError(body?.message || 'That didn\'t go through. Try again.')
    }
    onChanged()
  }
  const vote = (option) => act(() => (mine?.option === option
    ? rest(`poll_votes?id=eq.${encodeURIComponent(mine.id)}`, { method: 'DELETE' })
    : rest('poll_votes', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ poll_id: poll.id, option }) })))
  const setClosed = (closed) => act(() => rest(`polls?id=eq.${poll.id}`, { method: 'PATCH', body: JSON.stringify(closed ? { closed: true } : { closed: false, closes_at: null }) }))
  const remove = () => act(() => rest(`polls?id=eq.${poll.id}`, { method: 'DELETE' }))
  const [confirmDelete, setConfirmDelete] = useState(false)

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="flex items-start gap-2">
        <p className="flex-1 min-w-0 font-semibold text-gray-800 break-words [overflow-wrap:anywhere]">{poll.question}</p>
        {!open && <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-gray-700 bg-gray-200 rounded px-1.5 py-0.5">Closed</span>}
      </div>
      <p className="text-xs text-gray-600 mt-0.5">
        From {poll.created_by}{poll.closes_at && open ? ` · closes ${whenText(poll.closes_at)}` : ''} · {total} {total === 1 ? 'vote' : 'votes'}
      </p>
      <ul className="mt-2 space-y-2">
        {poll.options.map(option => {
          const who = votes.filter(v => v.option === option)
          const pct = total ? Math.round((who.length / total) * 100) : 0
          const picked = mine?.option === option
          const tappable = open && canVote && !busy
          return (
            <li key={option}>
              <button type="button" disabled={!tappable} onClick={() => vote(option)} aria-pressed={picked}
                aria-label={`${option}: ${who.length} ${who.length === 1 ? 'vote' : 'votes'}${picked ? ', your vote' : ''}`}
                className={`relative w-full overflow-hidden rounded-lg border text-left px-3 py-2 ${picked ? 'border-brand-blue-dark' : 'border-gray-300'} ${tappable ? 'hover:border-brand-blue-dark' : 'cursor-default'}`}>
                <span className={`absolute inset-y-0 left-0 ${picked ? 'bg-brand-blue/25' : 'bg-gray-200'}`} style={{ width: `${pct}%` }} aria-hidden="true" />
                <span className="relative flex items-center gap-2 text-sm">
                  {picked && <Check size={14} className="shrink-0 text-brand-blue-ink" />}
                  <span className="flex-1 min-w-0 font-medium text-gray-800 break-words [overflow-wrap:anywhere]">{option}</span>
                  <span className="shrink-0 text-xs font-semibold text-gray-700">{who.length} · {pct}%</span>
                </span>
              </button>
              {who.length > 0 && (
                <p className="mt-0.5 px-1 text-xs text-gray-700 break-words">{who.map(v => v.voter_name).sort().join(', ')}</p>
              )}
            </li>
          )
        })}
      </ul>
      {open && canVote && <p className="mt-2 text-[11px] text-gray-600">{mine ? 'Tap another answer to change your vote, or yours to take it back.' : 'Tap an answer to vote. Everyone sees who voted for what.'}</p>}
      {open && !canVote && <p className="mt-2 text-[11px] text-gray-600">Guests and team logins can see polls but not vote.</p>}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
      {isAdmin && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {open
            ? <button type="button" onClick={() => setClosed(true)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-gray-700 border border-gray-300 hover:bg-gray-100"><Lock size={12} /> Close poll</button>
            : <button type="button" onClick={() => setClosed(false)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-gray-700 border border-gray-300 hover:bg-gray-100"><Unlock size={12} /> Reopen</button>}
          {confirmDelete
            ? <>
                <button type="button" onClick={remove} className="px-2.5 py-1 rounded-lg text-xs font-semibold text-white bg-red-700 hover:bg-red-800">Delete poll and votes</button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="px-2.5 py-1 rounded-lg text-xs text-gray-700 hover:bg-gray-100">Keep</button>
              </>
            : <button type="button" onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50"><Trash2 size={12} /> Delete</button>}
        </div>
      )}
    </div>
  )
}

export default function PollsCard() {
  const { user, isTeam } = useUser()
  const { isGuest, canAdminAccounts } = usePermissions()
  const { polls, votes, loaded, reload } = usePolls()
  const [adding, setAdding] = useState(false)
  const isAdmin = !!canAdminAccounts && !isTeam
  const canVote = !isGuest && !isTeam
  // Everyone sees the open polls; leads also see closed ones, to reopen or delete.
  const shown = polls.filter(p => isOpen(p) || isAdmin)
  if (!loaded || (!shown.length && !isAdmin)) return null

  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-100 p-4" aria-labelledby="home-polls-title">
      <div className="flex items-center gap-2 mb-3">
        <BarChart3 size={18} className="text-brand-blue-ink" />
        <h2 id="home-polls-title" className="font-semibold text-gray-700 flex-1">Polls</h2>
        {isAdmin && !adding && (
          <button type="button" onClick={() => setAdding(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-semibold bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black">
            <Plus size={14} /> New poll
          </button>
        )}
      </div>
      <div className="space-y-3">
        {adding && <NewPollForm onDone={(saved) => { setAdding(false); if (saved) reload() }} />}
        {shown.length === 0 && !adding && <p className="text-sm text-gray-600">No polls yet. Ask the team something with New poll.</p>}
        {shown.map(p => (
          <Poll key={p.id} poll={p} votes={votes.filter(v => v.poll_id === p.id)} me={user?.id} canVote={canVote} isAdmin={isAdmin} onChanged={reload} />
        ))}
      </div>
    </section>
  )
}
