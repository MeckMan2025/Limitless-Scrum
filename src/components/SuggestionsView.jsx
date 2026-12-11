import { useState, useEffect } from 'react'
import { onlyMyTeam, stampStored, teamScope } from '../lib/teamScope'
import { likeLiteral } from '../lib/pgrstValue'
import { restHeaders } from '../lib/restHeaders'
import { Send, Trash2, Check, Clock, X, MessageCircle, Pencil, Copy } from 'lucide-react'
import { supabase } from '../supabase'
import { useUser } from '../contexts/UserContext'
import { usePermissions } from '../hooks/usePermissions'
import { triggerPush } from '../utils/pushHelper'
import { ideaReviewerIds } from '../lib/cofounders'
import NotificationBell from './NotificationBell'
import { suggestionsText, byPriority } from '../lib/suggestionCopy'

const PRIORITIES = [1, 2, 3, 4, 5]

// Priority 1 is the most important. Set by an approver; shown to everyone who sees the card.
function PriorityBadge({ p }) {
  if (!p) return null
  return <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-black text-brand-yellow font-semibold" title="Priority: 1 is the most important">P{p}</span>
}

// The text of a suggestion, editable in place by whoever may (the server checks).
function SuggestionText({ s, canEdit, onSave }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(s.text || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!editing) {
    return (
      <>
        <p className="text-sm text-gray-700 whitespace-pre-wrap break-words mt-1">{s.text}</p>
        {canEdit && (
          <button type="button" onClick={() => { setText(s.text || ''); setError(''); setEditing(true) }}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-700">
            <Pencil size={12} /> Edit
          </button>
        )}
      </>
    )
  }
  const save = async () => {
    if (!text.trim() || saving) return
    setSaving(true); setError('')
    const err = await onSave(text.trim())
    setSaving(false)
    if (err) setError(err); else setEditing(false)
  }
  return (
    <div className="mt-1 space-y-2">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={5000} aria-label="Edit suggestion" autoFocus
        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-yellow focus:border-transparent resize-none text-sm" />
      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={!text.trim() || saving}
          className="px-3 py-1.5 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 text-gray-700 text-xs font-semibold">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 text-xs font-medium">Cancel</button>
      </div>
    </div>
  )
}

// One suggestion per line, with its replies and priority, to the clipboard.
function CopySuggestions({ list }) {
  const [done, setDone] = useState('')
  if (!list.length) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(suggestionsText(list))
      setDone(`Copied ${list.length} ${list.length === 1 ? 'suggestion' : 'suggestions'}`)
    } catch {
      setDone("Couldn't copy. Your browser may not allow it here.")
    }
    setTimeout(() => setDone(''), 4000)
  }
  return (
    <div className="flex items-center justify-end gap-2">
      {done && <span className="text-xs text-gray-500" role="status">{done}</span>}
      <button type="button" onClick={copy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-medium">
        <Copy size={13} /> Copy suggestions
      </button>
    </div>
  )
}
import { usePlans, PlanBadge, PlansPanel } from './SuggestionPlans'
import { suggestionsText, byPriority } from '../lib/suggestionCopy'

const PRIORITIES = [1, 2, 3, 4, 5]

// Priority 1 is the most important. Set by an approver; shown to everyone who sees the card.
function PriorityBadge({ p }) {
  if (!p) return null
  return <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-black text-brand-yellow font-semibold" title="Priority: 1 is the most important">P{p}</span>
}

// The text of a suggestion, editable in place by whoever may (the server checks).
function SuggestionText({ s, canEdit, onSave }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(s.text || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!editing) {
    return (
      <>
        <p className="text-sm text-gray-700 whitespace-pre-wrap break-words mt-1">{s.text}</p>
        {canEdit && (
          <button type="button" onClick={() => { setText(s.text || ''); setError(''); setEditing(true) }}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-700">
            <Pencil size={12} /> Edit
          </button>
        )}
      </>
    )
  }
  const save = async () => {
    if (!text.trim() || saving) return
    setSaving(true); setError('')
    const err = await onSave(text.trim())
    setSaving(false)
    if (err) setError(err); else setEditing(false)
  }
  return (
    <div className="mt-1 space-y-2">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={5000} aria-label="Edit suggestion" autoFocus
        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-yellow focus:border-transparent resize-none text-sm" />
      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={!text.trim() || saving}
          className="px-3 py-1.5 rounded-lg bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 text-gray-700 text-xs font-semibold">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 text-xs font-medium">Cancel</button>
      </div>
    </div>
  )
}

// One suggestion per line, with its replies and priority, to the clipboard.
function CopySuggestions({ list }) {
  const [done, setDone] = useState('')
  if (!list.length) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(suggestionsText(list))
      setDone(`Copied ${list.length} ${list.length === 1 ? 'suggestion' : 'suggestions'}`)
    } catch {
      setDone("Couldn't copy. Your browser may not allow it here.")
    }
    setTimeout(() => setDone(''), 4000)
  }
  return (
    <div className="flex items-center justify-end gap-2">
      {done && <span className="text-xs text-gray-500" role="status">{done}</span>}
      <button type="button" onClick={copy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-medium">
        <Copy size={13} /> Copy suggestions
      </button>
    </div>
  )
}

const STATUS_STYLES = {
  pending: 'bg-yellow-100 text-yellow-700',
  approved: 'bg-green-100 text-green-700',
  denied: 'bg-red-100 text-red-600',
}

// A reviewer's reply, under the idea. The server stamps who wrote it and when.
function ReplyBubble({ s, formatDate }) {
  if (!s.reply) return null
  return (
    <div className="mt-2 rounded-lg bg-brand-blue/15 border border-brand-blue/30 px-3 py-2">
      <div className="flex items-center gap-1.5 text-[11px] text-gray-500 mb-0.5">
        <MessageCircle size={12} />
        <span className="font-semibold text-gray-600">{s.replied_by || 'A reviewer'}</span>
        {s.replied_at && <span>· {formatDate(s.replied_at)}</span>}
      </div>
      <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">{s.reply}</p>
    </div>
  )
}

function SuggestionsView() {
  const { username, user } = useUser()
  const { canReviewSuggestions, canSubmitSuggestions, myTeamNumber} = usePermissions()
  const SCOPE = teamScope(myTeamNumber)
  const [suggestions, setSuggestions] = useState([])
  const [newSuggestion, setNewSuggestion] = useState('')
  const [submitError, setSubmitError] = useState('')

  const isReviewer = canReviewSuggestions
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
  const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY
  const headers = restHeaders()
  // Claude's plans for approved ideas, and whether this person approves them.
  const { plans, canApprove, act } = usePlans(!!username)
  const [planError, setPlanError] = useState('')

  // Load suggestions
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    // Plain REST with the anon key, like the rest of the app. This was the one
    // screen still reading through the Supabase JS client, and when that call
    // failed it failed silently — leaving three empty columns that looked like
    // the suggestions had never saved.
    async function load() {
      try {
        // Reviewers read every team's ideas; everyone else sees their own.
        const where = [
          isReviewer ? null : SCOPE,
          'select=*', 'order=created_at.desc',
          !isReviewer && username ? `author=eq.${encodeURIComponent(username)}` : null,
        ].filter(Boolean).join('&')
        const res = await fetch(`${supabaseUrl}/rest/v1/suggestions?${where}`, { headers })
        if (!res.ok) throw new Error(await res.text() || res.statusText)
        const data = await res.json()
        setSuggestions(Array.isArray(data) ? data : [])
        setLoadError('')
      } catch (err) {
        console.error('Failed to load suggestions:', err)
        setLoadError("Couldn't load suggestions — pull down to retry.")
      }
    }
    if (username) load()
  }, [username, isReviewer])

  // Real-time subscription. Reviewers hear about every team's ideas, so the
  // own-team filter only applies to everyone else.
  useEffect(() => {
    const mine = isReviewer ? (h => h) : onlyMyTeam
    const channel = supabase
      .channel('suggestions-changes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'suggestions' }, mine((payload) => {
        setSuggestions(prev => {
          if (prev.some(s => s.id === payload.new.id)) return prev
          if (isReviewer || payload.new.author === username) {
            return [payload.new, ...prev]
          }
          return prev
        })
      }))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'suggestions' }, mine((payload) => {
        setSuggestions(prev => prev.map(s => s.id === payload.new.id ? payload.new : s))
      }))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'suggestions' }, mine((payload) => {
        setSuggestions(prev => prev.filter(s => s.id !== payload.old.id))
      }))
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [isReviewer, username])

  // A suggestion that nobody is told about is a suggestion nobody reads.
  // Every idea goes to the team's Co-Founders (lib/cofounders.js), the same
  // people the "not built yet" idea boxes tell.
  const notifyReviewers = async (suggestion) => {
    try {
      const team = suggestion.team_number ? ` (team ${suggestion.team_number})` : ''
      for (const id of await ideaReviewerIds(supabaseUrl, headers)) {
        if (id === user?.id) continue
        const notif = {
          id: String(Date.now()) + Math.random().toString(36).slice(2) + id.slice(0, 4),
          user_id: id,
          type: 'suggestion',
          title: '💡 New suggestion',
          body: `${suggestion.author}${team}: "${suggestion.text.slice(0, 90)}${suggestion.text.length > 90 ? '…' : ''}"`,
        }
        await fetch(`${supabaseUrl}/rest/v1/notifications`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify(notif),
        })
        triggerPush(notif)
      }
    } catch (err) { console.error('Failed to notify about the suggestion:', err) }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!newSuggestion.trim()) return
    setSubmitError('')

    const authorName = username || user?.email || 'Anonymous'
    const suggestion = {
      id: String(Date.now()) + Math.random().toString(36).slice(2),
      author: authorName,
      text: newSuggestion.trim(),
      created_at: new Date().toISOString(),
    }

    setSuggestions(prev => [suggestion, ...prev])
    setNewSuggestion('')

    try {
      const { error } = await supabase
        .from('suggestions')
        .insert(stampStored({ id: suggestion.id, author: suggestion.author, text: suggestion.text }))
      if (error) {
        console.error('Suggestion insert error:', JSON.stringify(error))
        throw new Error(error.message || error.code || 'Unknown DB error')
      }
      // Verify it saved by reading it back
      const { data: verify } = await supabase
        .from('suggestions')
        .select('*')
        .eq('id', suggestion.id)
        .single()
      notifyReviewers(verify || suggestion)
      if (verify) {
        setSuggestions(prev => prev.map(s => s.id === suggestion.id ? verify : s))
      } else {
        throw new Error('Insert returned no error but row not found in DB')
      }
    } catch (err) {
      console.error('Suggestion save failed:', err)
      setSubmitError('Failed to save — ' + err.message)
      setSuggestions(prev => prev.filter(s => s.id !== suggestion.id))
    }
  }

  const handleSetStatus = async (id, status, priority) => {
    const suggestion = suggestions.find(s => s.id === id)
    if (!suggestion) return
    setSubmitError('')
    const change = priority !== undefined ? { status, priority } : { status }
    setSuggestions(prev => prev.map(s => s.id === id ? { ...s, ...change } : s))

    // Checked: an approval that never saved would never reach the suggestion
    // agent, and used to look approved until the page reloaded.
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/suggestions?id=eq.${id}&select=id`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
        body: JSON.stringify(change),
      })
      const rows = res.ok ? await res.json() : []
      if (!res.ok || !rows.length) throw new Error(res.ok ? 'it was not found' : await res.text())
    } catch (err) {
      console.error('Failed to update suggestion:', err)
      setSuggestions(prev => prev.map(s => s.id === id ? suggestion : s))
      setSubmitError(`Couldn't ${status === 'approved' ? 'approve' : 'deny'} that suggestion: ${err.message}`)
      return
    }

    notifyAuthor(suggestion, {
      type: status === 'approved' ? 'suggestion_approved' : 'suggestion_denied',
      title: status === 'approved' ? 'Suggestion Approved' : 'Suggestion Denied',
      body: `Your suggestion "${preview(suggestion.text)}" was ${status} by ${username}.`,
    })
  }

  // An approver changing the priority later, or an author/approver editing the text.
  const saveFields = async (id, fields) => {
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/suggestions?id=eq.${id}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
        body: JSON.stringify(fields),
      })
      const rows = res.ok ? await res.json() : []
      if (!res.ok || !rows.length) {
        const body = res.ok ? null : await res.json().catch(() => null)
        return body?.message || 'That didn\'t save. Try again.'
      }
      setSuggestions(prev => prev.map(s => s.id === id ? { ...s, ...rows[0] } : s))
      return null
    } catch {
      return 'That didn\'t save. Try again.'
    }
  }
  const [approving, setApproving] = useState(null) // suggestion id picking a priority

  const preview = (text) => `${String(text || '').slice(0, 50)}${String(text || '').length > 50 ? '...' : ''}`

  // Tell the person who suggested it: by account id when the suggestion has
  // one, otherwise by name on the suggestion's own team.
  const notifyAuthor = async (suggestion, { type, title, body }) => {
    try {
      let userId = suggestion.author_id || suggestion.user_id || null
      if (!userId && suggestion.author) {
        const profileRes = await fetch(
          `${supabaseUrl}/rest/v1/profiles?display_name=ilike.${encodeURIComponent(likeLiteral(suggestion.author))}&${teamScope(suggestion.team_number)}&select=id&limit=1`,
          { headers }
        )
        if (profileRes.ok) userId = (await profileRes.json())[0]?.id || null
      }
      if (!userId) return
      const notif = {
        id: String(Date.now()) + Math.random().toString(36).slice(2),
        user_id: userId, type, title, body,
      }
      const notifRes = await fetch(`${supabaseUrl}/rest/v1/notifications`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
        body: JSON.stringify(notif),
      })
      if (!notifRes.ok) console.error('Notification insert failed:', await notifRes.text())
      else triggerPush(notif)
    } catch (err) {
      console.error('Failed to notify suggestion author:', err)
    }
  }

  // A reviewer's reply. One per suggestion; saving again replaces it, saving
  // it empty removes it. The server stamps who replied and when.
  const [replyOpen, setReplyOpen] = useState(null)   // suggestion id being replied to
  const [replyText, setReplyText] = useState('')
  const [replySaving, setReplySaving] = useState(false)

  const openReply = (s) => { setReplyOpen(s.id); setReplyText(s.reply || ''); setSubmitError('') }

  const handleReply = async (suggestion) => {
    if (replySaving) return
    const text = replyText.trim()
    setReplySaving(true); setSubmitError('')
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/suggestions?id=eq.${suggestion.id}&select=id,reply,replied_by,replied_at`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
        body: JSON.stringify({ reply: text || null }),
      })
      const rows = res.ok ? await res.json() : []
      if (!res.ok || !rows.length) throw new Error(res.ok ? 'it was not found' : await res.text())
      setSuggestions(prev => prev.map(s => s.id === suggestion.id ? { ...s, ...rows[0] } : s))
      setReplyOpen(null)
      if (text && text !== (suggestion.reply || '').trim()) {
        notifyAuthor(suggestion, {
          type: 'suggestion_reply',
          title: 'Reply to your suggestion',
          body: `${username} replied to "${preview(suggestion.text)}": ${text.slice(0, 120)}${text.length > 120 ? '...' : ''}`,
        })
      }
    } catch (err) {
      console.error('Failed to save reply:', err)
      setSubmitError(`Couldn't save that reply: ${err.message}`)
    } finally {
      setReplySaving(false)
    }
  }

  const handleDelete = async (id) => {
    const before = suggestions
    setSuggestions(prev => prev.filter(s => s.id !== id))
    try {
      // Checked, because a refused delete used to look exactly like a
      // successful one until the page was reloaded and the row came back.
      const res = await fetch(`${supabaseUrl}/rest/v1/suggestions?id=eq.${id}`, {
        method: 'DELETE',
        headers,
      })
      if (!res.ok) throw new Error(await res.text() || res.statusText)
    } catch (err) {
      console.error('Failed to delete suggestion:', err)
      setSuggestions(before)
      setLoadError("That one couldn't be deleted — it's still there.")
    }
  }

  const formatDate = (timestamp) => {
    const date = new Date(timestamp)
    return date.toLocaleDateString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }

  const submitForm = (
    <form onSubmit={handleSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold text-gray-700 text-center">
        What would make this app better?
      </h2>
      <textarea
        value={newSuggestion}
        onChange={(e) => setNewSuggestion(e.target.value)}
        placeholder="Type your suggestion here..."
        rows={4}
        className="w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-brand-yellow focus:border-transparent resize-none text-sm"
      />
      {submitError && <p className="text-sm text-red-500 text-center">{submitError}</p>}
      <button
        type="submit"
        disabled={!newSuggestion.trim()}
        className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-brand-yellow hover:bg-brand-yellow-dark disabled:opacity-40 disabled:cursor-not-allowed rounded-xl transition-colors font-semibold text-gray-700"
      >
        <Send size={16} />
        Submit Suggestion
      </button>
    </form>
  )

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="bg-brand-black/95 backdrop-blur-sm shadow-md border-b border-brand-yellow/40 sticky top-0 z-10">
        <div className="py-4 px-4 flex items-center text-gray-200">
          <div className="w-10 shrink-0 text-gray-200" />
          <div className="flex-1 text-center">
            <h1 className="text-xl md:text-2xl font-bold bg-gradient-to-r from-brand-blue-dark via-brand-silver-dark to-brand-yellow-dark bg-clip-text text-transparent">
              Suggestions
            </h1>
            <p className="text-sm text-gray-300">
              {isReviewer ? 'Ideas from the team, all in one place' : 'How can we make this app better?'}
            </p>
          </div>
          <NotificationBell />
        </div>
      </header>

      {isReviewer ? (
        <main className="flex-1 p-4 overflow-y-auto">
          <div className="max-w-2xl mx-auto space-y-6">
            {/* Submit form for reviewers too */}
            {submitForm}
            {loadError && <p className="text-sm text-red-500 text-center">{loadError}</p>}
            <CopySuggestions list={suggestions} />

            <PlansPanel plans={plans} suggestions={suggestions} canApprove={canApprove} act={act} formatDate={formatDate} />

            {[
              // Anything not yet decided counts as pending. Dismissing an idea
              // from the bell's 💡 panel sets status 'reviewed', which matched
              // no column and made the suggestion vanish from this board
              // entirely — seen is not the same as answered. Written as
              // "not approved and not denied" so a new status can never
              // silently disappear again.
              { key: 'pending', label: 'Pending', color: 'bg-amber-200', items: suggestions.filter(s => s.status !== 'approved' && s.status !== 'denied') },
              { key: 'approved', label: 'Approved', color: 'bg-green-200', items: suggestions.filter(s => s.status === 'approved').sort(byPriority) },
              { key: 'denied', label: 'Denied', color: 'bg-red-200', items: suggestions.filter(s => s.status === 'denied') },
            ].map(section => (
              <div key={section.key} className="flex flex-col">
                <div className={`${section.color} rounded-t-lg px-4 py-2 font-semibold text-gray-700`}>
                  {section.label}
                  <span className="ml-2 text-sm font-normal text-gray-500">
                    ({section.items.length})
                  </span>
                </div>
                <div className="bg-gray-50 rounded-b-lg p-3 min-h-[60px] space-y-2">
                  {section.items.length === 0 ? (
                    <p className="text-sm text-gray-400 py-2 text-center">No {section.label.toLowerCase()} suggestions</p>
                  ) : (
                    section.items.map((s) => (
                      <div key={s.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className="text-sm font-semibold text-brand-yellow-dark">{s.author}</span>
                          {/* Which team it came from. Home-team ideas carry no number. */}
                          {s.team_number && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-blue/30 text-gray-600 font-medium">Team {s.team_number}</span>
                          )}
                          <span className="text-xs text-gray-400">{formatDate(s.created_at)}{s.edited_at ? ' · edited' : ''}</span>
                          <PriorityBadge p={s.priority} />
                        </div>
                        <SuggestionText s={s} canEdit onSave={(text) => saveFields(s.id, { text })} />
                        {replyOpen === s.id ? (
                          <div className="mt-2 space-y-2">
                            <textarea
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              placeholder={`Reply to ${s.author || 'them'}...`}
                              rows={3}
                              maxLength={2000}
                              autoFocus
                              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue focus:border-transparent resize-none text-sm"
                            />
                            {submitError && <p className="text-xs text-red-500">{submitError}</p>}
                            <div className="flex gap-2">
                              <button onClick={() => handleReply(s)} disabled={replySaving || (!replyText.trim() && !s.reply)}
                                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-blue/30 hover:bg-brand-blue/50 disabled:opacity-40 text-gray-700 text-xs font-medium">
                                <Send size={13} /> {replySaving ? 'Sending...' : !replyText.trim() && s.reply ? 'Remove reply' : 'Send reply'}
                              </button>
                              <button onClick={() => setReplyOpen(null)}
                                      className="px-3 py-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 text-gray-500 text-xs font-medium">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <ReplyBubble s={s} formatDate={formatDate} />
                        )}
                        {s.status === 'approved' && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 text-xs text-gray-600">
                              Priority
                              <select value={s.priority ?? ''} aria-label="Priority"
                                onChange={async (e) => { const err = await saveFields(s.id, { priority: e.target.value ? Number(e.target.value) : null }); if (err) setSubmitError(err) }}
                                className="px-1.5 py-0.5 rounded border border-gray-300 text-xs bg-white">
                                <option value="">None</option>
                                {PRIORITIES.map(p => <option key={p} value={p}>{p}{p === 1 ? ' (most important)' : ''}</option>)}
                              </select>
                            </label>
                          </div>
                        )}
                        {approving === s.id && (
                          <div className="mt-3 rounded-lg bg-green-50 border border-green-200 p-2" role="group" aria-label="Choose a priority">
                            <p className="text-xs text-green-800 mb-1.5">Approve with priority (1 is the most important):</p>
                            <div className="flex flex-wrap gap-1.5">
                              {PRIORITIES.map(p => (
                                <button key={p} type="button" onClick={() => { setApproving(null); handleSetStatus(s.id, 'approved', p) }}
                                  aria-label={`Approve with priority ${p}`}
                                  className="w-9 h-9 rounded-lg bg-white border border-green-300 hover:bg-green-100 text-sm font-semibold text-green-800">{p}</button>
                              ))}
                              <button type="button" onClick={() => setApproving(null)} className="px-3 h-9 rounded-lg text-xs text-gray-500 hover:bg-gray-100">Cancel</button>
                            </div>
                          </div>
                        )}
                        {s.status === 'approved' && (plans[s.id] ? (
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <PlanBadge plan={plans[s.id]} />
                            <span className="text-[11px] text-gray-400">{plans[s.id].title ? `Plan: ${plans[s.id].title}` : 'Details under Plans and releases'}</span>
                          </div>
                        ) : (
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <p className="text-[11px] text-gray-400">Claude writes a plan for approved ideas; it shows up under Plans and releases.</p>
                            {canApprove && (
                              <button
                                onClick={async () => { setPlanError(''); const e = await act('request_plan', s.id); if (e) setPlanError(e) }}
                                className="text-[11px] px-2 py-0.5 rounded-full bg-brand-yellow/30 hover:bg-brand-yellow/50 text-gray-700 font-medium"
                              >
                                Ask Claude for a plan
                              </button>
                            )}
                          </div>
                        ))}
                        {planError && s.status === 'approved' && !plans[s.id] && <p className="mt-1 text-[11px] text-red-500">{planError}</p>}
                        {s.status === 'approved' && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 text-xs text-gray-600">
                              Priority
                              <select value={s.priority ?? ''} aria-label="Priority"
                                onChange={async (e) => { const err = await saveFields(s.id, { priority: e.target.value ? Number(e.target.value) : null }); if (err) setSubmitError(err) }}
                                className="px-1.5 py-0.5 rounded border border-gray-300 text-xs bg-white">
                                <option value="">None</option>
                                {PRIORITIES.map(p => <option key={p} value={p}>{p}{p === 1 ? ' (most important)' : ''}</option>)}
                              </select>
                            </label>
                          </div>
                        )}
                        {approving === s.id && (
                          <div className="mt-3 rounded-lg bg-green-50 border border-green-200 p-2" role="group" aria-label="Choose a priority">
                            <p className="text-xs text-green-800 mb-1.5">Approve with priority (1 is the most important):</p>
                            <div className="flex flex-wrap gap-1.5">
                              {PRIORITIES.map(p => (
                                <button key={p} type="button" onClick={() => { setApproving(null); handleSetStatus(s.id, 'approved', p) }}
                                  aria-label={`Approve with priority ${p}`}
                                  className="w-9 h-9 rounded-lg bg-white border border-green-300 hover:bg-green-100 text-sm font-semibold text-green-800">{p}</button>
                              ))}
                              <button type="button" onClick={() => setApproving(null)} className="px-3 h-9 rounded-lg text-xs text-gray-500 hover:bg-gray-100">Cancel</button>
                            </div>
                          </div>
                        )}
                        <div className="flex items-center gap-2 mt-3">
                          {(!s.status || s.status === 'pending') && approving !== s.id && (
                            <>
                              <button
                                onClick={() => setApproving(s.id)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-50 hover:bg-green-100 transition-colors text-green-600 text-xs font-medium"
                              >
                                <Check size={14} />
                                Approve
                              </button>
                              <button
                                onClick={() => handleSetStatus(s.id, 'denied')}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 transition-colors text-red-500 text-xs font-medium"
                              >
                                <X size={14} />
                                Deny
                              </button>
                            </>
                          )}
                          {replyOpen !== s.id && (
                            <button
                              onClick={() => openReply(s)}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-blue/15 hover:bg-brand-blue/30 transition-colors text-gray-600 text-xs font-medium"
                            >
                              <MessageCircle size={14} />
                              {s.reply ? 'Edit reply' : 'Reply'}
                            </button>
                          )}
                          {s.status && s.status !== 'pending' && (
                            <button
                              onClick={() => handleDelete(s.id)}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 transition-colors text-gray-500 text-xs font-medium"
                            >
                              <Trash2 size={14} />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </main>
      ) : !canSubmitSuggestions ? (
        <main className="flex-1 p-4 overflow-y-auto">
          <div className="max-w-md mx-auto text-center mt-20">
            <p className="text-gray-400">You can view suggestions but need a teammate role to submit.</p>
          </div>
        </main>
      ) : (
        <main className="flex-1 p-4 overflow-y-auto">
          <div className="max-w-md mx-auto space-y-6">
            {submitForm}

            {suggestions.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <h3 className="flex-1 text-sm font-semibold text-gray-500 uppercase tracking-wide">Your Suggestions</h3>
                  <CopySuggestions list={suggestions} />
                </div>
                {suggestions.map((s) => (
                  <div key={s.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_STYLES[s.status] || STATUS_STYLES.pending}`}>
                        {s.status === 'approved' ? 'Approved' : s.status === 'denied' ? 'Denied' : 'Pending'}
                      </span>
                      {/* Where an approved idea is on its way into the app. */}
                      {s.status === 'approved' && <PlanBadge plan={plans[s.id]} />}
                      <span className="text-xs text-gray-400">{s.created_at ? formatDate(s.created_at) : 'Just now'}{s.edited_at ? ' · edited' : ''}</span>
                      <PriorityBadge p={s.priority} />
                    </div>
                    <SuggestionText s={s} canEdit={s.status !== 'denied'} onSave={(text) => saveFields(s.id, { text })} />
                    <ReplyBubble s={s} formatDate={formatDate} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  )
}

export default SuggestionsView
