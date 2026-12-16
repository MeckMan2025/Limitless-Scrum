// What a plan in progress is doing, and how far along its current step is
// likely to be. Plain functions, so the server tests can run them.
//
// The suggestion agent sends no live detail, only the moment a plan enters each
// step (its saved history). So the words say what a step includes, and the
// estimate is how long the same step usually took for past plans. It covers
// the current step only: the whole journey stops for an approver's decision.

const WAIT = 'the agent checks for work every 10 minutes and does one job at a time.'

const ACTIVITY = {
  requested: `Waiting to start the plan: ${WAIT}`,
  changes_requested: `Waiting to revise the plan: ${WAIT}`,
  planning: "Claude is reading the app's code and writing the plan.",
  approved: `Waiting to start the build: ${WAIT}`,
  building: 'In this step Claude makes the change, then the app is built and tested.',
  go_live_requested: `Waiting to go live: ${WAIT}`,
  going_live: 'The release is being put on the live site and checked.',
}

// The working step each waiting status leads to.
const NEXT_STEP = { requested: 'planning', changes_requested: 'planning', approved: 'building', go_live_requested: 'going_live' }
// The status that means a working step finished.
const DONE = { planning: ['plan_ready'], building: ['on_preview', 'built'], going_live: ['live'] }

const MIN_RUNS = 3
const MAX_RUNS = 10

const historyOf = (plan) => (Array.isArray(plan?.history) ? plan.history : [])
// NaN when missing or invalid. (new Date(null) would be 1970, not invalid.)
const timeOf = (at) => (typeof at === 'string' ? Date.parse(at) : NaN)

// One sentence for a plan in progress; '' for any other status.
export function activityText(status) {
  return ACTIVITY[status] || ''
}

// How long a working step usually takes, in ms: the median of the most
// recently finished runs among all plans (a list). null with too few to say.
export function typicalMs(plans, step) {
  const runs = []
  for (const plan of plans) {
    let start = NaN
    for (const entry of historyOf(plan)) {
      const at = timeOf(entry?.at)
      // Starting again restarts the clock.
      if (entry?.status === step) { start = at; continue }
      if (DONE[step]?.includes(entry?.status) && at > start) runs.push({ end: at, ms: at - start })
      // Anything else in between (needs_attention) means that run didn't finish.
      start = NaN
    }
  }
  if (runs.length < MIN_RUNS) return null
  const ms = runs.sort((a, b) => b.end - a.end).slice(0, MAX_RUNS).map((r) => r.ms).sort((a, b) => a - b)
  const mid = Math.floor(ms.length / 2)
  return ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2
}

// Where a plan in progress stands at `now` (ms); null for any other status.
// startedAt, elapsed, typical, percent and finishAt are null when unknown. For
// a waiting plan, typical is for the step it waits for, and there is no
// finishAt because the wait can't be predicted.
export function progress(plan, plans, now) {
  const status = plan?.status
  if (!activityText(status)) return null
  const waiting = status in NEXT_STEP
  const typical = typicalMs(plans, waiting ? NEXT_STEP[status] : status)

  const last = historyOf(plan).slice(-1)[0]
  const at = last?.status === status ? timeOf(last.at) : NaN
  const startedAt = Number.isNaN(at) ? null : at
  // A device clock that runs behind the server's counts as just started.
  const elapsed = startedAt === null ? null : Math.max(0, now - startedAt)

  const result = { waiting, startedAt, elapsed, typical, percent: null, finishAt: null, late: false }
  if (waiting) return { ...result, percent: 0 }
  if (typical === null || elapsed === null) return result
  return {
    ...result,
    // Never 100: only the agent can say the step is really done.
    percent: Math.min(95, Math.round((elapsed / typical) * 20) * 5),
    finishAt: now + typical - elapsed,
    late: elapsed >= typical,
  }
}
