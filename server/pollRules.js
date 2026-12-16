// Home page polls: the polls and poll_votes tables, answered here instead of by
// rest.js's generic code, because who may do what is the whole point.
//
//   polls       { id, team_number, question, options[], anonymous, created_by,
//                 created_by_id, created_at, closes_at?, closed, edited_at?,
//                 leads_see_voters? (true on anonymous polls since 1.8.19) }
//   poll_votes  { id, poll_id, user_id, voter_name, option, team_number,
//                 created_at, updated_at }
//                 id is `${poll_id}:${user_id}` on a tracked poll. On an
//                 anonymous one: a random uuid (so it names nobody), no
//                 voter_name stored at all, and anonymous: true, which the
//                 rename cascade (renameCascade.js) skips.
//
// A poll is tracked (everyone sees who voted for what) or anonymous, chosen
// when it's made and fixed after. On an anonymous poll nobody, admins
// included, gets a voter's name or id back from a read or over realtime. Each
// vote shows only its option, and your own vote also carries your user_id so
// the app knows it's yours. Read filters run on what you may see, so
// ?user_id=eq.<someone> finds nothing.
//
// The one way to the names is pollVoters (functions.js poll-voters): Admins
// (the Co-Founder tag) and Team Leads, on their own team's polls, and only
// where the poll carries leads_see_voters. The server stamps that on each new
// anonymous poll, whose voters are told who can look before they choose, and
// no request can set or remove it. Anonymous polls from before 1.8.19 promised
// that nobody sees who voted for what; they have no stamp and stay secret.
//
// - On our team, the positions with the 'polls' permission (every lead, unless
//   our Admins changed it: src/lib/permissionRules.js) create polls; on a
//   visiting team, its full-access controller (functions.js authorizeAdmin).
//   Only ever on their own team. Who made it is stamped from the profile.
// - The poster or one of those edits, closes, reopens or deletes it. Editing the
//   options clears the votes on any option whose text changed or was removed;
//   votes are kept by their option's text, so none moves to another option.
// - One vote per person per poll. The vote's id, user_id and voter_name come
//   from the sign-in, never from the request, so nobody can vote as someone
//   else. Voting again changes the vote; deleting it takes it back.
// - No votes on a closed poll or one past its closing time.
// - Guests and shared team logins see the polls but don't vote.
// - Other teams' polls and votes are invisible: not read, not written, and not
//   sent over realtime (publish's `only`).

import { randomUUID } from 'node:crypto'
import { deleteCapRefusal } from './writeLimits.js'
import { filterRows, orderRows, project, RESERVED } from '../src/lib/restQuery.js'
import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { authorizeAdmin, teamKey } from './functions.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { parsePrefer } from './restWrite.js'
import { callerScope, leadMay } from './teamScope.js'

export const POLL_TABLES = ['polls', 'poll_votes']
const MAX_OPTIONS = 6
// Who may see an anonymous poll's voters. Same rule as canSeePollVoters in
// src/hooks/usePermissions.js.
const VOTER_VIEWER_TAGS = ['Co-Founder', 'Team Lead']
const json = (status, body, headers = {}) => ({ status, body, headers })
const refuse = (status, message) => json(status, { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null })

async function profileOf(id) {
  return (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` })))
    .find((r) => String(r.id) === String(id)) || null
}

// The caller's team (null = home), name, whether they may vote, and whether
// they may see who voted on an anonymous poll that says so.
async function whoIs(claims) {
  const p = await profileOf(claims.sub)
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  const teamLogin = tags.includes('Team') || /^team\d+@teams\.radical$/i.test(claims.email || '')
  // The app's rule (usePermissions): no tier means guest.
  const guest = !p || tags.includes('Guest') || (!teamLogin && (p.authority_tier || 'guest') === 'guest')
  // One definition of "your team" (teamScope.js); no profile: undefined, matching no poll.
  const person = !!p && !guest && !teamLogin
  const scope = await callerScope(claims)
  return {
    scope, team: scope?.team, name: p?.display_name || claims.email || 'Someone',
    canVote: person, canSeeVoters: person && tags.some((t) => VOTER_VIEWER_TAGS.includes(t)),
  }
}

// Everyone on one team, for realtime.
async function teamAudience(team) {
  const ids = (await readTable(pool, 'profiles')).filter((p) => teamKey(p.team_number) === team).map((p) => String(p.id))
  return new Set(ids)
}

const isOpen = (poll, now = Date.now()) => !poll.closed && !(poll.closes_at && Date.parse(poll.closes_at) <= now)

// What a vote shows to `viewer` (a user id). Tracked polls: all of it.
// Anonymous: never a name; someone else's vote shows only its poll, option
// and opaque id (no user_id, and no times that could be matched to a person).
function visibleVote(v, poll, viewer) {
  if (!poll?.anonymous && !v?.anonymous) return v
  const { voter_name, user_id, created_at, updated_at, ...rest } = v
  return String(user_id) === String(viewer) ? { ...rest, user_id, created_at, updated_at } : rest
}
// For realtime: an anonymous poll's vote goes out naming nobody.
const publicVote = (v, poll) => (v && poll?.anonymous ? visibleVote(v, poll, null) : v)

// A poll as a lead typed it, cleaned. Returns an error message or the fields.
function cleanPoll(input, old) {
  const out = {}
  if (!old || 'question' in input) {
    const q = String(input.question ?? '').trim().slice(0, 300)
    if (!q) return 'A poll needs a question'
    out.question = q
  }
  if (!old || 'options' in input) {
    const opts = Array.isArray(input.options) ? input.options.map((o) => String(o ?? '').trim().slice(0, 120)).filter(Boolean) : []
    if (opts.length < 2 || opts.length > MAX_OPTIONS) return `A poll needs 2 to ${MAX_OPTIONS} options`
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) return 'Two options are the same'
    out.options = opts
  }
  if ('closes_at' in input) {
    if (input.closes_at == null || input.closes_at === '') out.closes_at = null
    else if (Number.isNaN(Date.parse(input.closes_at))) return 'The closing time is not a date'
    else out.closes_at = new Date(input.closes_at).toISOString()
  }
  if ('closed' in input) out.closed = !!input.closed
  return out
}

// Who voted for what on an anonymous poll, for those the poll says can look
// (the top of this file). Answers functions.js poll-voters with
// { voters: [{ option, name }] }, by name: no ids or times, and nothing is
// published. Names are read from the profiles now, never stored on a vote.
export async function pollVoters(claims, pollId) {
  const no = (status, error) => ({ status, body: { error } })
  const id = String(pollId ?? '')
  const me = await whoIs(claims)
  const poll = (await readTable(pool, 'polls', new URLSearchParams({ id: `eq.${id}` })))
    .find((p) => String(p.id) === id && teamKey(p.team_number) === me.team)
  if (!poll) return no(404, 'No such poll')
  if (!me.canSeeVoters) return no(403, 'Only Admins and Team Leads can see who voted')
  if (poll.anonymous !== true || poll.leads_see_voters !== true) return no(403, "This poll doesn't let anyone look up who voted")

  const votes = (await readTable(pool, 'poll_votes', new URLSearchParams({ poll_id: `eq.${id}` })))
    .filter((v) => String(v.poll_id) === id)
  const names = new Map((await readTable(pool, 'profiles')).map((p) => [String(p.id), String(p.display_name ?? '').trim() || 'No name yet']))
  const voters = votes
    .map((v) => ({ option: v.option, name: names.get(String(v.user_id)) ?? 'Former member' }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { status: 200, body: { voters } }
}

export async function handlePolls(method, table, query, body, req, claims) {
  // Prefer as rest.js reads it (restWrite.js). Polls and votes never upsert
  // onto a row the body names: a poll gets a new id, a vote is always
  // <poll>:<you>, with your name from your profile.
  const { wantRows } = parsePrefer(req.headers.prefer)
  const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
  const select = query.get('select')
  const me = await whoIs(claims)
  const now = new Date().toISOString()

  const reply = (rows, status = 200) => {
    if (single) {
      if (rows.length !== 1) return refuse(406, 'JSON object requested, multiple (or no) rows returned')
      return json(status, project(rows[0], select))
    }
    return json(status, rows.map((r) => project(r, select)), { 'Content-Range': rows.length ? `0-${rows.length - 1}/*` : '*/*' })
  }
  const done = (rows, status) => (wantRows || single ? reply(rows, status) : json(status === 200 ? 204 : status, undefined))

  // Only ever this team's rows.
  const mine = (rows) => rows.filter((r) => teamKey(r.team_number) === me.team)

  if (method === 'GET' || method === 'HEAD') {
    let all = mine(await readTable(pool, table, table === 'poll_votes' ? new URLSearchParams() : query))
    if (table === 'poll_votes') {
      const polls = new Map(mine(await readTable(pool, 'polls')).map((p) => [String(p.id), p]))
      all = all.map((v) => visibleVote(v, polls.get(String(v.poll_id)), claims.sub))
    }
    const rows = orderRows(filterRows(all, query), query.get('order'))
    const offset = Number(query.get('offset') || 0)
    const limit = query.get('limit') ? Number(query.get('limit')) : undefined
    const r = reply(rows.slice(offset, limit != null ? offset + limit : undefined))
    return method === 'HEAD' ? { ...r, body: undefined } : r
  }

  // A change or removal must say which rows: one with no filter at all would
  // reach every poll (or every vote of yours) at once.
  if ((method === 'PATCH' || method === 'DELETE') && ![...query.keys()].some((k) => !RESERVED.has(k))) {
    return refuse(400, 'Say which rows: a filter such as id=eq.<id> is needed')
  }

  const audience = await teamAudience(me.team)
  const teamNumber = me.team ?? HOME_TEAM_NUMBER

  // ---- polls: those who manage this team's make them; the poster or one of them changes them
  if (table === 'polls') {
    const who = me.team === null ? null : await authorizeAdmin(claims)
    const admin = me.team === null ? leadMay(me.scope, 'polls') : !!who && who.team === me.team
    const mayChange = (p) => admin || (p.created_by_id != null && String(p.created_by_id) === String(claims.sub))
    if (!admin && method === 'POST') return refuse(403, "Your positions don't let you add polls")
    if (!admin && method !== 'PATCH' && method !== 'DELETE') return refuse(403, "Your positions don't let you add or change polls")

    if (method === 'POST') {
      const incoming = Array.isArray(body) ? body : [body || {}]
      const rows = []
      for (const input of incoming) {
        const clean = cleanPoll(input || {}, null)
        if (typeof clean === 'string') return refuse(400, clean)
        const anonymous = input?.anonymous === true
        // leads_see_voters is the server's alone: cleanPoll drops one a request sends, here and on an edit.
        rows.push({ closes_at: null, closed: false, ...clean, anonymous, ...(anonymous ? { leads_see_voters: true } : {}), id: randomUUID(),
          team_number: teamNumber, created_by: me.name, created_by_id: String(claims.sub), created_at: now })
      }
      await transaction(async (db) => { await lockTable(db, 'polls'); for (const r of rows) await putRow(db, 'polls', r) })
      publish(rows.map((record) => ({ table, type: 'INSERT', record, only: audience })))
      return done(rows, 201)
    }

    if (method === 'PATCH') {
      const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
      const clean = cleanPoll(input, true)
      if (typeof clean === 'string') return refuse(400, clean)
      const changes = []
      const out = await transaction(async (db) => {
        await lockTable(db, 'polls')
        await lockTable(db, 'poll_votes')
        const matched = filterRows(mine(await readTable(db, 'polls', query)), query)
        if (matched.some((r) => !mayChange(r))) throw Object.assign(new Error(), { answer: refuse(403, 'Only the person who posted a poll, or someone whose position manages polls, can change it') })
        if ('anonymous' in input && matched.some((r) => !!r.anonymous !== (input.anonymous === true))) {
          throw Object.assign(new Error(), { answer: refuse(400, "A poll can't switch between anonymous and tracked once it's posted") })
        }
        const votes = await readTable(db, 'poll_votes')
        const res = []
        for (const r of matched) {
          const edited = ('question' in clean && clean.question !== r.question) || ('options' in clean && JSON.stringify(clean.options) !== JSON.stringify(r.options))
          const u = { ...r, ...clean, updated_at: now, ...(edited ? { edited_at: now } : {}) }
          await putRow(db, 'polls', u)
          changes.push({ table, type: 'UPDATE', record: u, old_record: r, only: audience })
          res.push(u)
          // Votes are kept by their option's text: one whose option changed or
          // went is cleared, never moved to another.
          if ('options' in clean) {
            for (const v of votes.filter((x) => String(x.poll_id) === String(u.id) && !u.options.includes(x.option))) {
              await deleteRow(db, 'poll_votes', v.id)
              changes.push({ table: 'poll_votes', type: 'DELETE', old_record: publicVote(v, u), only: audience })
            }
          }
        }
        return res
      }).catch((e) => { if (e.answer) return e; throw e })
      if (out instanceof Error) return out.answer
      publish(changes)
      return done(out, 200)
    }

    if (method === 'DELETE') {
      const changes = []
      const out = await transaction(async (db) => {
        await lockTable(db, 'polls')
        await lockTable(db, 'poll_votes')
        const matched = filterRows(mine(await readTable(db, 'polls', query)), query)
        const tooMany = deleteCapRefusal('polls', query, matched.length)
        if (tooMany) throw Object.assign(new Error(), { answer: refuse(400, tooMany) })
        if (matched.some((r) => !mayChange(r))) throw Object.assign(new Error(), { answer: refuse(403, 'Only the person who posted a poll, or someone whose position manages polls, can delete it') })
        const votes = await readTable(db, 'poll_votes')
        for (const p of matched) {
          await deleteRow(db, 'polls', p.id)
          changes.push({ table, type: 'DELETE', old_record: p, only: audience })
          for (const v of votes.filter((x) => String(x.poll_id) === String(p.id))) {
            await deleteRow(db, 'poll_votes', v.id)
            changes.push({ table: 'poll_votes', type: 'DELETE', old_record: publicVote(v, p), only: audience })
          }
        }
        return matched
      }).catch((e) => { if (e.answer) return e; throw e })
      if (out instanceof Error) return out.answer
      publish(changes)
      return done(out, 200)
    }
    return refuse(405, 'Method not allowed')
  }

  // ---- poll_votes: your own, one per poll ------------------------------------
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    if (!me.canVote) return refuse(403, 'Guests and team logins can see polls but not vote')
    const input = Array.isArray(body) ? body[0] : body
    // PATCH ?poll_id=eq.X or ?id=eq.X: the poll is the one named.
    const pollId = String(input?.poll_id ?? query.get('poll_id')?.replace(/^eq\./, '') ?? String(query.get('id') || '').replace(/^eq\./, '').split(':')[0] ?? '')
    const poll = mine(await readTable(pool, 'polls', new URLSearchParams({ id: `eq.${pollId}` }))).find((p) => String(p.id) === pollId)
    if (!poll) return refuse(404, 'No such poll')
    if (!isOpen(poll)) return refuse(403, 'This poll is closed')
    const option = String(input?.option ?? '')
    if (!poll.options.includes(option)) return refuse(400, 'That is not one of the poll\'s options')
    let change
    const row = await transaction(async (db) => {
      await lockTable(db, 'poll_votes')
      // Your one vote on this poll, found by who you are (an anonymous vote's id names nobody).
      const old = (await readTable(db, 'poll_votes', new URLSearchParams({ poll_id: `eq.${poll.id}` })))
        .find((v) => String(v.poll_id) === String(poll.id) && String(v.user_id) === String(claims.sub))
      const id = old?.id ?? (poll.anonymous ? randomUUID() : `${poll.id}:${claims.sub}`)
      const r = poll.anonymous
        ? { id, poll_id: poll.id, user_id: String(claims.sub), anonymous: true, option, team_number: teamNumber, created_at: old?.created_at || now, updated_at: now }
        : { id, poll_id: poll.id, user_id: String(claims.sub), voter_name: me.name, option, team_number: teamNumber, created_at: old?.created_at || now, updated_at: now }
      await putRow(db, 'poll_votes', r)
      change = { table, type: old ? 'UPDATE' : 'INSERT', record: publicVote(r, poll), old_record: publicVote(old, poll), only: audience }
      return r
    })
    publish([change])
    return done([visibleVote(row, poll, claims.sub)], 201)
  }

  if (method === 'DELETE') {
    // Taking back your own vote, while the poll is open. (A lead deleting the
    // poll removes its votes above.)
    const changes = []
    const out = await transaction(async (db) => {
      await lockTable(db, 'poll_votes')
      const matched = filterRows(mine(await readTable(db, 'poll_votes', query)), query).filter((v) => String(v.user_id) === String(claims.sub))
      const polls = await readTable(db, 'polls')
      const res = []
      for (const v of matched) {
        const poll = polls.find((p) => String(p.id) === String(v.poll_id))
        if (poll && !isOpen(poll)) continue
        await deleteRow(db, 'poll_votes', v.id)
        changes.push({ table, type: 'DELETE', old_record: publicVote(v, poll), only: audience })
        res.push(visibleVote(v, poll, claims.sub))
      }
      return res
    })
    publish(changes)
    return done(out, 200)
  }
  return refuse(405, 'Method not allowed')
}

// Once ever, on the home team: Andrew's poll. A flag in server_meta records
// that it ran, so deleting the poll later doesn't bring it back.
export async function seedPolls() {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const { rowCount } = await client.query(
      `insert into server_meta (key, value) values ('seed_poll_pizza', $1) on conflict (key) do nothing`, [new Date().toISOString()])
    if (rowCount) {
      await putRow(client, 'polls', {
        id: randomUUID(), team_number: HOME_TEAM_NUMBER, question: 'Should Franz buy Caleb a Pizza?', options: ['Yes', 'No'],
        created_by: 'Andrew', created_at: new Date().toISOString(), closes_at: null, closed: false,
      })
    }
    await client.query('commit')
  } catch (e) {
    await client.query('rollback').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}
