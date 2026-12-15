import { useEffect, useState, useCallback } from 'react'
import { BarChart3, Plus, X, Lock, Unlock, Trash2, Check, Pencil, Eye, EyeOff } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders, jsonHeaders } from '../lib/restHeaders'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { channelName } from '../lib/realtimeChannel'

// Polls on the home screen. A poll is tracked (under each option are the names
// of who picked it) or anonymous (counts only), chosen when it's made. On an
// anonymous poll stamped leads_see_voters, Admins and Team Leads can press See
// who voted, and the poll tells everyone so; older ones have no stamp and stay
// secret from everyone. Leads (account admins) add polls; the poster or a lead
// edits, closes and deletes them. Everyone else taps an option to vote, taps
// another to change it, or taps theirs again to take it back. The server
// decides who may do what (server/pollRules.js) and only ever shows this
// team's polls.

const url = import.meta.env.VITE_SUPABASE_URL
const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, {
  ...init,
  headers: restHeaders({ 'Content-Type': 'application/json', ...(init.headers || {}) }),
})
// What an anonymous poll tells its voters when Admins and Team Leads can look.
const LEADS_CAN_LOOK = 'Anonymous to the team: only Admins and Team Leads can see who voted for what.'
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

// For a datetime-local input: the local time, to the minute.
const localInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

// A new poll, or (with `poll`) editing one. Editing the options clears the
// votes on any option whose text changes or goes; the form says how many first.
function PollForm({ poll, votes = [], onDone }) {
  const [question, setQuestion] = useState(poll?.question || '')
  const [options, setOptions] = useState(poll ? [...poll.options] : ['', ''])
  const [closesAt, setClosesAt] = useState(localInput(poll?.closes_at))
  const [anonymous, setAnonymous] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const filled = options.map(o => o.trim()).filter(Boolean)
  const ready = question.trim() && filled.length >= 2
  const clearing = poll ? votes.filter(v => !filled.includes(v.option)).length : 0

  const save = async (e) => {
    e.preventDefault()
    if (!ready || saving) return
    setSaving(true); setError('')
    const fields = { question: question.trim(), options: filled, closes_at: closesAt ? new Date(closesAt).toISOString() : null }
    const res = await (poll
      ? rest(`polls?id=eq.${poll.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(fields) })
      : rest('polls', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ...fields, anonymous }) })
    ).catch(() => null)
    setSaving(false)
    if (res?.ok) return onDone(true, clearing)
    const body = await res?.json().catch(() => null)
    setError(body?.message || 'Could not save the poll. Try again.')
  }

  return (
    <form onSubmit={save} className="rounded-lg border border-gray-200 p-3 space-y-2 bg-gray-50" aria-label={poll ? 'Edit poll' : 'New poll'}>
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
      {poll
        ? <p className="text-xs text-gray-700">{poll.anonymous ? (poll.leads_see_voters ? LEADS_CAN_LOOK : 'Anonymous: only the counts are shown.') :'Tracked: everyone sees who voted for what.'} This can't change after posting.</p>
        : (
          <fieldset className="text-xs text-gray-700">
            <legend className="font-medium mb-1">Who voted</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <label className="flex items-center gap-1.5">
                <input type="radio" name="poll-kind" checked={!anonymous} onChange={() => setAnonymous(false)} />
                Tracked: names are shown
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="poll-kind" checked={anonymous} onChange={() => setAnonymous(true)} className="shrink-0" />
                Anonymous: the team sees counts only; Admins and Team Leads can see who voted
              </label>
            </div>
          </fieldset>
        )}
      {clearing > 0 && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1" role="status">
          Saving clears {clearing} {clearing === 1 ? 'vote' : 'votes'} on changed or removed options. Those people can vote again.
        </p>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone(false)} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 hover:bg-gray-200">Cancel</button>
        <button type="submit" disabled={!ready || saving}
          className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${ready && !saving ? 'bg-brand-yellow hover:bg-brand-yellow-dark text-brand-black' : 'bg-gray-200 text-gray-600 cursor-not-allowed'}`}>
          {saving ? 'Saving…' : poll ? 'Save changes' : 'Post poll'}
        </button>
      </div>
    </form>
  )
}

function Poll({ poll, votes, me, canVote, isAdmin, canSeeVoters, onChanged }) {
  const open = isOpen(poll)
  const canEdit = isAdmin || (!!me && poll.created_by_id === me)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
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

  // Who voted on an anonymous poll: asked for only when the button is pressed,
  // and forgotten when hidden, so showing it again loads it fresh.
  const leadsCanLook = !!poll.anonymous && poll.leads_see_voters === true
  const mayLook = leadsCanLook && canSeeVoters
  const [voters, setVoters] = useState(null)
  const [votersBusy, setVotersBusy] = useState(false)
  const [votersError, setVotersError] = useState('')
  const toggleVoters = async () => {
    if (votersBusy) return
    setVotersError('')
    if (voters) return setVoters(null)
    setVotersBusy(true)
    const res = await fetch(`${url}/functions/v1/poll-voters`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ poll_id: poll.id }) }).catch(() => null)
    const body = await res?.json().catch(() => null)
    setVotersBusy(false)
    if (res?.ok && Array.isArray(body?.voters)) setVoters(body.voters)
    else setVotersError(body?.error || 'Could not load who voted. Try again.')
  }

  if (editing) {
    return (
      <PollForm poll={poll} votes={votes} onDone={(saved, cleared) => {
        setEditing(false)
        if (saved) {
          setNotice(cleared ? `Saved. ${cleared} ${cleared === 1 ? 'vote' : 'votes'} on changed or removed options ${cleared === 1 ? 'was' : 'were'} cleared.` : 'Saved.')
          onChanged()
        }
      }} />
    )
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="flex items-start gap-2">
        <p className="flex-1 min-w-0 font-semibold text-gray-800 break-words [overflow-wrap:anywhere]">{poll.question}</p>
        {!open && <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-gray-700 bg-gray-200 rounded px-1.5 py-0.5">Closed</span>}
      </div>
      <p className="text-xs text-gray-600 mt-0.5">
        From {poll.created_by}{poll.edited_at ? ' · edited' : ''}{poll.closes_at && open ? ` · closes ${whenText(poll.closes_at)}` : ''} · {total} {total === 1 ? 'vote' : 'votes'}
        {poll.anonymous && <span className="inline-flex items-center gap-0.5 ml-1.5 align-middle"><EyeOff size={11} aria-hidden="true" />Anonymous</span>}
      </p>
      <ul className="mt-2 space-y-2">
        {poll.options.map(option => {
          const who = votes.filter(v => v.option === option)
          const pct = total ? Math.round((who.length / total) * 100) : 0
          const picked = mine?.option === option
          const named = mayLook && voters ? voters.filter(v => v.option === option) : []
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
              {!poll.anonymous && who.length > 0 && (
                <p className="mt-0.5 px-1 text-xs text-gray-700 break-words">{who.map(v => v.voter_name).sort().join(', ')}</p>
              )}
              {named.length > 0 && (
                <p className="mt-0.5 px-1 text-xs text-gray-700 break-words">{named.map(v => v.name).join(', ')}</p>
              )}
            </li>
          )
        })}
      </ul>
      {open && canVote && <p className="mt-2 text-[11px] text-gray-600">{mine ? 'Tap another answer to change your vote, or yours to take it back.' : leadsCanLook ? 'Tap an answer to vote.' : poll.anonymous ? 'Tap an answer to vote. Anonymous: nobody sees who voted for what, only the counts.' : 'Tap an answer to vote. Everyone sees who voted for what.'}</p>}
      {open && !canVote && <p className="mt-2 text-[11px] text-gray-600">Guests and team logins can see polls but not vote.</p>}
      {leadsCanLook && <p className="mt-1 text-[11px] text-gray-600">{LEADS_CAN_LOOK}</p>}
      {mayLook && (
        <div className="mt-2">
          <button type="button" onClick={toggleVoters} disabled={votersBusy}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-gray-700 border border-gray-300 hover:bg-gray-100">
            {voters ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />} {votersBusy ? 'Loading…' : voters ? 'Hide voters' : 'See who voted'}
          </button>
          {voters?.length === 0 && <p className="mt-1 text-xs text-gray-700" role="status">Nobody has voted yet.</p>}
          {votersError && <p className="mt-1 text-xs text-red-700" role="alert">{votersError}</p>}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
      {notice && <p className="mt-1 text-xs text-gray-700" role="status">{notice}</p>}
      {canEdit && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => { setNotice(''); setEditing(true) }} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-gray-700 border border-gray-300 hover:bg-gray-100"><Pencil size={12} /> Edit</button>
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
  const { isGuest, canAdminAccounts, canSeePollVoters } = usePermissions()
  const { polls, votes, loaded, reload } = usePolls()
  const [adding, setAdding] = useState(false)
  const isAdmin = !!canAdminAccounts && !isTeam
  const canVote = !isGuest && !isTeam
  // Everyone sees the open polls; leads also see closed ones, to reopen or delete.
  const shown = polls.filter(p => isOpen(p) || isAdmin || p.created_by_id === user?.id)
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
        {adding && <PollForm onDone={(saved) => { setAdding(false); if (saved) reload() }} />}
        {shown.length === 0 && !adding && <p className="text-sm text-gray-600">No polls yet. Ask the team something with New poll.</p>}
        {shown.map(p => (
          <Poll key={p.id} poll={p} votes={votes.filter(v => v.poll_id === p.id)} me={user?.id} canVote={canVote} isAdmin={isAdmin} canSeeVoters={canSeePollVoters} onChanged={reload} />
        ))}
      </div>
    </section>
  )
}
