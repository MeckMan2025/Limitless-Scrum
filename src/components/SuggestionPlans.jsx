// Plans for approved suggestions, on the Suggestions page.
//
// The suggestion agent writes a plan for each idea a Co-Founder approves:
// the problem, the opportunity, the plan and the files it would touch. A plan
// approver reads it here and approves it, asks for changes or rejects it.
// Once approved, the agent builds it and puts it on the preview; the approver
// presses Go live to put it on the live site.
//
// Since 1.9.0 an approver approves each plan into a release, a version they
// pick or type; the agent builds it on its own, and the release as a whole
// goes to the preview (Send to preview) and then live (Go live), with
// everything in it. A plan can move to another release until then.
//
// Who is an approver, and every move a plan makes, is decided on the server
// (server/planRules.js). The buttons here only ask; a refused click says why.

import { useState, useEffect, useCallback } from 'react'
import { Check, X, MessageCircle, Rocket, RotateCcw, ExternalLink, Sparkles, ChevronDown, ChevronUp, Package, Hammer, Send, Trash2, Plus } from 'lucide-react'
import { supabase } from '../supabase'
import { restHeaders, jsonHeaders } from '../lib/restHeaders'
import { channelName } from '../lib/realtimeChannel'
import { activityText, progress } from '../lib/planProgress'
import { LATEST_VERSION } from '../data/changelog'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL

export const PLAN_STATUS = {
  requested: { label: 'Waiting for a plan', style: 'bg-gray-100 text-gray-600' },
  planning: { label: 'Claude is writing a plan', style: 'bg-gray-100 text-gray-600' },
  plan_ready: { label: 'Plan ready for review', style: 'bg-amber-100 text-amber-700' },
  changes_requested: { label: 'Waiting to revise the plan', style: 'bg-gray-100 text-gray-600' },
  approved: { label: 'Approved, waiting to build', style: 'bg-blue-100 text-blue-700' },
  building: { label: 'Being built', style: 'bg-blue-100 text-blue-700' },
  built: { label: 'Built, waiting for its release', style: 'bg-indigo-100 text-indigo-700' },
  on_preview: { label: 'On the preview', style: 'bg-purple-100 text-purple-700' },
  go_live_requested: { label: 'Waiting to go live', style: 'bg-purple-100 text-purple-700' },
  going_live: { label: 'Going live', style: 'bg-purple-100 text-purple-700' },
  live: { label: 'Live', style: 'bg-green-100 text-green-700' },
  needs_attention: { label: 'Needs attention', style: 'bg-red-100 text-red-600' },
  closed: { label: 'No change needed', style: 'bg-gray-100 text-gray-500' },
  rejected: { label: 'Not going ahead', style: 'bg-gray-100 text-gray-500' },
}
const KIND = { change: 'Change recommended', no_change: 'No change recommended', needs_info: 'Needs more information' }
// Plans that want something from an approver, in the order they should be looked at.
const WAITING = ['needs_attention', 'on_preview', 'plan_ready']
const MOVING = ['requested', 'planning', 'changes_requested', 'approved', 'building', 'built', 'go_live_requested', 'going_live']

export const RELEASE_STATUS = {
  open: { label: 'Open', style: 'bg-gray-100 text-gray-600' },
  preview_requested: { label: 'Waiting to go to the preview', style: 'bg-blue-100 text-blue-700' },
  preparing: { label: 'Being put together', style: 'bg-blue-100 text-blue-700' },
  on_preview: { label: 'On the preview', style: 'bg-purple-100 text-purple-700' },
  go_live_requested: { label: 'Waiting to go live', style: 'bg-purple-100 text-purple-700' },
  going_live: { label: 'Going live', style: 'bg-purple-100 text-purple-700' },
  live: { label: 'Live', style: 'bg-green-100 text-green-700' },
  needs_attention: { label: 'Needs attention', style: 'bg-red-100 text-red-600' },
}
// Releases whose plans can still change (server/planRules.js RELEASE_OPEN).
const RELEASE_OPEN = ['open', 'needs_attention']
// Plans that sit in a release and can move to another.
const MOVABLE = ['approved', 'building', 'built', 'needs_attention']

const vt = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim()); return m ? m.slice(1).map(Number) : null }
const vcmp = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }
// The next patch after everything released or planned: the release a new one suggests.
export function nextVersion(releases) {
  const all = [LATEST_VERSION, ...Object.keys(releases || {})].map(vt).filter(Boolean).sort(vcmp)
  const top = all[all.length - 1] || [1, 0, 0]
  return `${top[0]}.${top[1]}.${top[2] + 1}`
}

// The last few plans that went live, newest first: the Recently live boxes.
const newestLive = (plans) => Object.values(plans)
  .filter((p) => p.status === 'live')
  .sort((a, b) => String(b.live_at).localeCompare(String(a.live_at)))
  .slice(0, 5)

// Every plan, kept up to date, and whether this person may approve them. For
// an approver, also the Recently live boxes they have dismissed: a list of
// plan ids on their own profile, so it only changes their own page.
export function usePlans(enabled, userId) {
  const [plans, setPlans] = useState({})
  const [releases, setReleases] = useState({})
  const [canApprove, setCanApprove] = useState(false)
  const [dismissed, setDismissed] = useState([])
  const [dismissedLoaded, setDismissedLoaded] = useState(false)
  const [dismissing, setDismissing] = useState(false)

  useEffect(() => {
    if (!enabled) return
    let gone = false
    fetch(`${supabaseUrl}/rest/v1/suggestion_plans?select=*`, { headers: restHeaders() })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => { if (!gone && Array.isArray(rows)) setPlans(Object.fromEntries(rows.map((p) => [p.id, p]))) })
      .catch(() => {})
    fetch(`${supabaseUrl}/rest/v1/suggestion_releases?select=*`, { headers: restHeaders() })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => { if (!gone && Array.isArray(rows)) setReleases(Object.fromEntries(rows.map((r) => [r.id, r]))) })
      .catch(() => {})
    fetch(`${supabaseUrl}/functions/v1/suggestion-plan`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ action: 'me' }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (!gone) setCanApprove(!!b?.canApprove) })
      .catch(() => {})
    const channel = supabase
      .channel(channelName('suggestion-plans'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'suggestion_plans' }, (payload) => {
        if (payload.new?.id) setPlans((prev) => ({ ...prev, [payload.new.id]: payload.new }))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'suggestion_releases' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          const gone = payload.old?.id
          if (gone) setReleases((prev) => { const next = { ...prev }; delete next[gone]; return next })
        } else if (payload.new?.id) setReleases((prev) => ({ ...prev, [payload.new.id]: payload.new }))
      })
      .subscribe()
    return () => { gone = true; supabase.removeChannel(channel) }
  }, [enabled])

  // One of the approver's buttons. Resolves to an error message, or '' when it worked.
  const act = useCallback(async (action, suggestionId, extra = {}) => {
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/suggestion-plan`, {
        method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ action, suggestionId, ...extra }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) return body?.error || res.statusText
      // A release's answer is a release; a plan's, a plan.
      if (body?.id && body.deleted) setReleases((prev) => { const next = { ...prev }; delete next[body.id]; return next })
      else if (body?.id && body.version && !body.suggestion_id) setReleases((prev) => ({ ...prev, [body.id]: body }))
      else if (body?.id) setPlans((prev) => ({ ...prev, [body.id]: body }))
      return ''
    } catch (err) {
      return err.message
    }
  }, [])

  // Only a list that really loaded counts as loaded: saving on top of a failed
  // load would wipe the earlier dismissals.
  useEffect(() => {
    setDismissed([]); setDismissedLoaded(false)
    if (!canApprove || !userId) return
    let gone = false
    fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${userId}&select=dismissed_live_plans`, { headers: restHeaders() })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (gone || !Array.isArray(rows) || !rows.length) return
        const ids = rows[0].dismissed_live_plans
        setDismissed(Array.isArray(ids) ? ids : [])
        setDismissedLoaded(true)
      })
      .catch(() => {})
    return () => { gone = true }
  }, [canApprove, userId])

  // Clear one Recently live box from this person's page. Resolves to an error
  // message, or '' when it worked. One save at a time, because each save
  // writes the whole list and two at once would overwrite each other.
  const dismissLive = async (planId) => {
    if (dismissing || !dismissedLoaded) return ''
    setDismissing(true)
    try {
      // Ids no longer among the newest are dropped, so the list stays short.
      const recent = newestLive(plans).map((p) => p.id)
      const next = [...new Set([...dismissed, planId])].filter((id) => recent.includes(id))
      const res = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${userId}&select=id`, {
        method: 'PATCH', headers: jsonHeaders({ Prefer: 'return=representation' }), body: JSON.stringify({ dismissed_live_plans: next }),
      })
      const rows = res.ok ? await res.json() : []
      if (!rows.length) throw new Error(res.ok ? 'no row came back' : res.statusText)
      setDismissed(next)
      return ''
    } catch (err) {
      console.error('Failed to dismiss a live plan:', err)
      return "Couldn't dismiss that. Try again."
    } finally {
      setDismissing(false)
    }
  }

  return { plans, releases, canApprove, act, dismissed, dismissedLoaded, dismissing, dismissLive }
}

export function PlanBadge({ plan }) {
  if (!plan) return null
  const s = PLAN_STATUS[plan.status] || PLAN_STATUS.requested
  const label = plan.status === 'live' && plan.version ? `Live in ${plan.version}` : s.label
  return <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${s.style}`}>{label}</span>
}

// "12 min", "1 hr 5 min", "2 days": never less than a minute.
function span(ms) {
  const min = Math.max(1, Math.round(ms / 60000))
  if (min < 60) return `${min} min`
  const hours = Math.floor(min / 60)
  if (hours < 24) return min % 60 ? `${hours} hr ${min % 60} min` : `${hours} hr`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day' : `${days} days`
}

// The time of day, with the date when it isn't today.
function clock(ms, now) {
  const at = new Date(ms)
  const time = { hour: 'numeric', minute: '2-digit' }
  return at.toDateString() === new Date(now).toDateString()
    ? at.toLocaleTimeString([], time)
    : at.toLocaleString([], { month: 'short', day: 'numeric', ...time })
}

function Estimate({ p, now }) {
  if (p.waiting) {
    return (
      <p>Not started, 0%. {p.typical === null ? 'Not enough past plans to estimate yet.' : `Usually takes about ${span(p.typical)} once it starts.`}</p>
    )
  }
  if (p.typical === null) return <p>Not enough past plans to estimate yet.</p>
  // No start time was saved, so there is nothing to measure from.
  if (p.percent === null) return null
  return (
    <>
      <div role="progressbar" aria-label="Estimated progress of this step" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent}
        className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
        <div className="h-full rounded-full bg-brand-blue-dark" style={{ width: `${p.percent}%` }} />
      </div>
      <p>
        About {p.percent}% of this step. {p.late
          ? `Taking longer than usual (usually about ${span(p.typical)}).`
          : `Estimated finish ${clock(p.finishAt, now)} (about ${span(p.finishAt - now)} left).`}
      </p>
    </>
  )
}

// What a plan in progress is doing and for how long; nothing for any other
// plan. The estimates are for approvers, who come back to act on the result;
// they need every plan (a list) to measure past ones.
export function PlanActivity({ plan, plans = [], canApprove = false }) {
  const text = activityText(plan?.status)
  const active = !!text
  // Only redraws, so the minutes keep counting while the page is open.
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [active])
  if (!active) return null

  const now = Date.now()
  const p = progress(plan, plans, now)
  let since = ''
  if (p.elapsed !== null) {
    const short = p.elapsed < 60000
    if (p.waiting) since = short ? 'Waiting for less than a minute.' : `Waiting for ${span(p.elapsed)}.`
    else since = short ? 'Started just now.' : `Started ${span(p.elapsed)} ago.`
  }
  return (
    <div className="mt-1 space-y-1.5 text-xs text-gray-500">
      <p>{text} {since}</p>
      {canApprove && <Estimate p={p} now={now} />}
    </div>
  )
}

function Section({ title, children }) {
  if (!children || (Array.isArray(children) && !children.length)) return null
  return (
    <div>
      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-0.5">{title}</h4>
      <div className="text-sm text-gray-700 whitespace-pre-wrap break-words">{children}</div>
    </div>
  )
}

const btn = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors text-xs font-medium disabled:opacity-40'

// Which release: one that is still open, or a new version typed in.
function ReleasePicker({ releases, value, onChange, exclude }) {
  const open = Object.values(releases || {}).filter((r) => RELEASE_OPEN.includes(r.status) && r.id !== exclude)
    .sort((a, b) => vcmp(vt(a.id), vt(b.id)))
  const known = open.some((r) => r.id === value)
  const [typing, setTyping] = useState(() => !known && !!value)
  return (
    <span className="flex items-center gap-1.5 flex-wrap">
      <label className="text-xs text-gray-500" htmlFor={`rel-${exclude || 'new'}`}>Release</label>
      {!typing && open.length > 0 ? (
        <select id={`rel-${exclude || 'new'}`} value={known ? value : ''} onChange={(e) => { if (e.target.value === '+') { setTyping(true); onChange(nextVersion(releases)) } else onChange(e.target.value) }}
          className="text-xs border rounded-lg px-2 py-1.5 bg-white">
          {!known && <option value="" disabled>Pick a release</option>}
          {open.map((r) => <option key={r.id} value={r.id}>{r.id}{r.status === 'needs_attention' ? ' (needs attention)' : ''}</option>)}
          <option value="+">New release…</option>
        </select>
      ) : (
        <input id={`rel-${exclude || 'new'}`} value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder={nextVersion(releases)}
          aria-label="New release version" className="w-24 text-xs border rounded-lg px-2 py-1.5" />
      )}
      {typing && open.length > 0 && <button type="button" onClick={() => { setTyping(false); onChange(open[0].id) }} className="text-[11px] text-gray-500 underline">pick one</button>}
    </span>
  )
}

// onDismiss is only passed once the person's dismissed list has loaded.
export function PlanCard({ plan, plans, releases = {}, suggestion, canApprove, act, formatDate, onDismiss, dismissing }) {
  const [open, setOpen] = useState(WAITING.includes(plan.status))
  // The release an approval goes into: the newest open one, or the next version.
  const [release, setRelease] = useState(() => {
    const openRels = Object.values(releases).filter((r) => r.status === 'open').sort((a, b) => vcmp(vt(b.id), vt(a.id)))
    return openRels[0]?.id || nextVersion(releases)
  })
  const [moving, setMoving] = useState(false)
  const [moveTo, setMoveTo] = useState('')
  const myRelease = plan.release ? releases[plan.release] : null
  const canMove = !!plan.release && MOVABLE.includes(plan.status) && !(plan.status === 'needs_attention' && plan.failed_step === 'live')
    && (!myRelease || RELEASE_OPEN.includes(myRelease.status))
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (action, extra) => {
    if (busy) return
    setBusy(true); setError('')
    const err = await act(action, plan.id, extra)
    setBusy(false)
    if (err) setError(err)
    else { setFeedbackOpen(false); setFeedback(''); setMoving(false) }
  }

  const last = (plan.history || []).slice(-1)[0]
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 space-y-3">
      <button onClick={() => setOpen(!open)} className="w-full text-left">
        <div className="flex items-center gap-2 flex-wrap">
          <PlanBadge plan={plan} />
          {plan.kind && plan.status !== 'live' && <span className="text-[11px] text-gray-400">{KIND[plan.kind]}</span>}
          {plan.release && !plan.version && <span className="text-[11px] text-gray-500 flex items-center gap-1"><Package size={11} /> Release {plan.release}</span>}
          {plan.version && <span className="text-[11px] text-gray-400">v{plan.version}</span>}
          <span className="ml-auto text-gray-400">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
        </div>
        <p className="mt-1 font-semibold text-gray-800">{plan.title || 'Plan on its way'}</p>
        {plan.summary && <p className="text-sm text-gray-500">{plan.summary}</p>}
      </button>
      {/* Outside the button: screen readers skip a progress bar inside one. */}
      <PlanActivity plan={plan} plans={plans} canApprove={canApprove} />

      {open && (
        <div className="space-y-3 border-t border-gray-100 pt-3">
          {suggestion && (
            <Section title="The suggestion">
              <span className="italic text-gray-500">“{suggestion.text}”</span>
            </Section>
          )}
          <Section title="Problem">{plan.problem}</Section>
          <Section title="Opportunity">{plan.opportunity}</Section>
          <Section title="Plan">{plan.plan}</Section>
          {plan.files?.length > 0 && (
            <Section title="Files">{plan.files.map((f) => <code key={f} className="block text-xs text-gray-600">{f}</code>)}</Section>
          )}
          <Section title="What's New will say">{plan.whats_new}</Section>
          {plan.kind !== 'change' && <Section title="Reply Claude drafted for the teammate">{plan.reply_draft}</Section>}
          {plan.questions?.length > 0 && <Section title="Questions">{plan.questions.map((q) => `• ${q}`).join('\n')}</Section>}
          {plan.feedback && ['changes_requested', 'planning', 'plan_ready'].includes(plan.status) && (
            <Section title={`Changes asked for by ${plan.feedback_by || 'an approver'}`}>{plan.feedback}</Section>
          )}
          {plan.status === 'needs_attention' && plan.error && (
            <div className="rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 whitespace-pre-wrap break-words">{plan.error}</div>
          )}
          {(plan.preview_url || plan.pr_url) && (
            <div className="flex gap-3 flex-wrap text-xs">
              {plan.preview_url && <a href={plan.preview_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-brand-blue-dark underline"><ExternalLink size={12} /> Try it on the preview</a>}
              {plan.pr_url && <a href={plan.pr_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-gray-500 underline"><ExternalLink size={12} /> The release on GitHub</a>}
            </div>
          )}
          {last && <p className="text-[11px] text-gray-400">{PLAN_STATUS[last.status]?.label || last.status} · {last.by} · {formatDate(last.at)}</p>}
        </div>
      )}

      {canApprove && (
        <div className="space-y-2">
          {feedbackOpen && (
            <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} maxLength={2000} autoFocus
              placeholder="What should Claude change in the plan?"
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue focus:border-transparent resize-none text-sm" />
          )}
          <div className="flex items-center gap-2 flex-wrap">
            {plan.status === 'plan_ready' && !feedbackOpen && (
              <>
                {plan.kind === 'change' && <ReleasePicker releases={releases} value={release} onChange={setRelease} />}
                <button disabled={busy || (plan.kind === 'change' && !vt(release))} onClick={() => run('approve', plan.kind === 'change' ? { revision: plan.revision, release } : { revision: plan.revision })} className={`${btn} bg-green-50 hover:bg-green-100 text-green-700`}>
                  <Check size={14} /> {plan.kind === 'change' ? `Approve into ${vt(release) ? release : 'a release'}` : 'Agree and close'}
                </button>
                <button disabled={busy} onClick={() => { setOpen(true); setFeedbackOpen(true) }} className={`${btn} bg-brand-blue/15 hover:bg-brand-blue/30 text-gray-600`}>
                  <MessageCircle size={14} /> {plan.kind === 'needs_info' ? 'Answer the questions' : 'Request changes'}
                </button>
              </>
            )}
            {feedbackOpen && (
              <>
                <button disabled={busy || !feedback.trim()} onClick={() => run('request_changes', { feedback })} className={`${btn} bg-brand-blue/30 hover:bg-brand-blue/50 text-gray-700`}>
                  <MessageCircle size={14} /> Send to Claude
                </button>
                <button onClick={() => setFeedbackOpen(false)} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-500`}>Cancel</button>
              </>
            )}
            {canMove && !moving && (
              <button disabled={busy} onClick={() => { setMoving(true); setMoveTo('') }} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-600`}>
                <Package size={14} /> Move to another release
              </button>
            )}
            {moving && (
              <>
                <ReleasePicker releases={releases} value={moveTo} onChange={setMoveTo} exclude={plan.release} />
                <button disabled={busy || !vt(moveTo)} onClick={() => run('assign_release', { release: moveTo })} className={`${btn} bg-brand-blue/30 hover:bg-brand-blue/50 text-gray-700`}>Move</button>
                <button onClick={() => setMoving(false)} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-500`}>Cancel</button>
              </>
            )}
            {plan.status === 'built' && (!myRelease || RELEASE_OPEN.includes(myRelease.status)) && (
              <button disabled={busy} onClick={() => run('rebuild')} title="Build it again on today's main (when it no longer merges with its release)" className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-600`}>
                <Hammer size={14} /> Rebuild
              </button>
            )}
            {plan.status === 'on_preview' && !plan.release && (
              <button disabled={busy} onClick={() => run('go_live')} className={`${btn} bg-purple-100 hover:bg-purple-200 text-purple-700`}>
                <Rocket size={14} /> Go live
              </button>
            )}
            {plan.status === 'needs_attention' && (
              <button disabled={busy} onClick={() => run('retry')} className={`${btn} bg-amber-50 hover:bg-amber-100 text-amber-700`}>
                <RotateCcw size={14} /> Try again
              </button>
            )}
            {['plan_ready', 'requested', 'changes_requested', 'needs_attention'].includes(plan.status) && !feedbackOpen && (
              <button disabled={busy} onClick={() => run('reject')} className={`${btn} bg-red-50 hover:bg-red-100 text-red-500`}>
                <X size={14} /> Reject
              </button>
            )}
            {plan.status === 'live' && onDismiss && (
              <button disabled={dismissing} onClick={async () => { setError(''); setError(await onDismiss(plan.id)) }} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-500`}>
                <X size={14} /> Dismiss
              </button>
            )}
          </div>
          {plan.status === 'on_preview' && !plan.release && (
            <p className="text-[11px] text-gray-400">Go live puts this release, and anything else on the preview, on the live site in a minute or two.</p>
          )}
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
      )}
    </div>
  )
}

// One release: what is in it, where it is, and the approver's buttons for it.
function ReleaseCard({ rel, plans, canApprove, act, formatDate }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inIt = plans.filter((p) => p.release === rel.id && !['rejected', 'closed'].includes(p.status))
  const notBuilt = inIt.filter((p) => p.status !== 'built')
  const s = RELEASE_STATUS[rel.status] || RELEASE_STATUS.open
  const run = async (action) => {
    if (busy) return
    setBusy(true); setError('')
    const err = await act(action, undefined, { release: rel.id })
    setBusy(false)
    if (err) setError(err)
  }
  const last = (rel.history || []).slice(-1)[0]
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Package size={16} className="text-brand-blue-ink" />
        <p className="font-semibold text-gray-800">Release {rel.id}</p>
        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${s.style}`}>{s.label}</span>
        <span className="text-[11px] text-gray-400">{inIt.length} {inIt.length === 1 ? 'change' : 'changes'}</span>
      </div>
      {inIt.length > 0 ? (
        <ul className="text-sm text-gray-700 space-y-0.5">
          {inIt.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              <span className="truncate">{p.title || 'A plan'}</span>
              <PlanBadge plan={p} />
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-gray-500">Nothing in it yet. Approve a plan into it, or move one here.</p>}
      {rel.status === 'needs_attention' && rel.error && (
        <div className="rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 whitespace-pre-wrap break-words">{rel.error}</div>
      )}
      {(rel.preview_url || rel.pr_url) && (
        <div className="flex gap-3 flex-wrap text-xs">
          {rel.preview_url && <a href={rel.preview_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-brand-blue-dark underline"><ExternalLink size={12} /> Try it on the preview</a>}
          {rel.pr_url && <a href={rel.pr_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-gray-500 underline"><ExternalLink size={12} /> The release on GitHub</a>}
        </div>
      )}
      {canApprove && (
        <div className="flex items-center gap-2 flex-wrap">
          {rel.status === 'open' && inIt.length > 0 && (
            <button disabled={busy || notBuilt.length > 0} onClick={() => run('preview_release')} title={notBuilt.length ? 'Wait until everything in it is built' : undefined}
              className={`${btn} bg-blue-50 hover:bg-blue-100 text-blue-700`}>
              <Send size={14} /> Send to preview
            </button>
          )}
          {rel.status === 'on_preview' && (
            <button disabled={busy} onClick={() => run('go_live_release')} className={`${btn} bg-purple-100 hover:bg-purple-200 text-purple-700`}>
              <Rocket size={14} /> Go live
            </button>
          )}
          {rel.status === 'needs_attention' && (
            <button disabled={busy} onClick={() => run('retry_release')} className={`${btn} bg-amber-50 hover:bg-amber-100 text-amber-700`}>
              <RotateCcw size={14} /> Try again
            </button>
          )}
          {rel.status === 'open' && inIt.length === 0 && (
            <button disabled={busy} onClick={() => run('delete_release')} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-500`}>
              <Trash2 size={14} /> Remove
            </button>
          )}
        </div>
      )}
      {canApprove && rel.status === 'open' && notBuilt.length > 0 && inIt.length > 0 && (
        <p className="text-[11px] text-gray-400">Send to preview once everything in it is built, or move what isn't to a later release.</p>
      )}
      {canApprove && rel.status === 'on_preview' && (
        <p className="text-[11px] text-gray-400">Go live puts everything in release {rel.id} on the live site in a minute or two.</p>
      )}
      {last && <p className="text-[11px] text-gray-400">{RELEASE_STATUS[last.status]?.label || last.status} · {last.by} · {formatDate(last.at)}</p>}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  )
}

function NewRelease({ releases, act }) {
  const [open, setOpen] = useState(false)
  const [v, setV] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) {
    return (
      <button onClick={() => { setOpen(true); setV(nextVersion(releases)); setError('') }} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-600`}>
        <Plus size={14} /> New release
      </button>
    )
  }
  const make = async () => {
    setBusy(true); setError('')
    const err = await act('create_release', undefined, { release: v })
    setBusy(false)
    if (err) setError(err); else setOpen(false)
  }
  return (
    <span className="flex items-center gap-2 flex-wrap">
      <input value={v} onChange={(e) => setV(e.target.value.trim())} aria-label="New release version" className="w-24 text-xs border rounded-lg px-2 py-1.5" />
      <button disabled={busy || !vt(v)} onClick={make} className={`${btn} bg-brand-blue/30 hover:bg-brand-blue/50 text-gray-700`}>Make release</button>
      <button onClick={() => setOpen(false)} className={`${btn} bg-gray-50 hover:bg-gray-100 text-gray-500`}>Cancel</button>
      {error && <span className="text-xs text-red-500">{error}</span>}
    </span>
  )
}

// The top of the reviewers' Suggestions page: what is waiting on an approver,
// what is on its way, and the last few that went live (less any this approver
// has dismissed).
export function PlansPanel({ plans, releases = {}, suggestions, canApprove, act, formatDate, dismissed, dismissedLoaded, dismissing, dismissLive }) {
  const all = Object.values(plans)
  // Releases still on their way, oldest version first; a live one only while something of it is in Recently live.
  const byId = Object.fromEntries(suggestions.map((s) => [s.id, s]))
  const waiting = all.filter((p) => WAITING.includes(p.status)).sort((a, b) => WAITING.indexOf(a.status) - WAITING.indexOf(b.status))
  const moving = all.filter((p) => MOVING.includes(p.status))
  // Picked first, then hidden, so an older release never moves up to fill the gap.
  const live = newestLive(plans).filter((p) => !dismissed.includes(p.id))
  const activeReleases = Object.values(releases).filter((r) => r.status !== 'live').sort((a, b) => vcmp(vt(a.id) || [0, 0, 0], vt(b.id) || [0, 0, 0]))
  if (!waiting.length && !moving.length && !live.length && !activeReleases.length && !canApprove) return null

  const group = (label, rows) => rows.length > 0 && (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">{label} <span className="font-normal">({rows.length})</span></h3>
      {rows.map((p) => (
        <PlanCard key={p.id} plan={p} plans={all} releases={releases} suggestion={byId[p.id]} canApprove={canApprove} act={act} formatDate={formatDate}
          onDismiss={dismissedLoaded ? dismissLive : null} dismissing={dismissing} />
      ))}
    </div>
  )
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-gray-700">
        <Sparkles size={18} className="text-brand-yellow-dark" />
        <h2 className="text-lg font-semibold">Plans and releases</h2>
      </div>
      {(activeReleases.length > 0 || canApprove) && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Releases <span className="font-normal">({activeReleases.length})</span></h3>
            {canApprove && <span className="ml-auto"><NewRelease releases={releases} act={act} /></span>}
          </div>
          {activeReleases.map((r) => <ReleaseCard key={r.id} rel={r} plans={all} canApprove={canApprove} act={act} formatDate={formatDate} />)}
        </div>
      )}
      {group(canApprove ? 'Waiting on you' : 'Waiting on an approver', waiting)}
      {group('On their way', moving)}
      {group('Recently live', live)}
    </div>
  )
}
