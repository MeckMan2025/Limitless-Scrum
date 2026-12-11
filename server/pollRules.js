// Home page polls: the polls and poll_votes tables, answered here instead of by
// rest.js's generic code, because who may do what is the whole point.
//
//   polls       { id, team_number, question, options[], created_by, created_at,
//                 closes_at?, closed }
//   poll_votes  { id: `${poll_id}:${user_id}`, poll_id, user_id, voter_name,
//                 option, team_number, created_at, updated_at }
//
// Votes are not anonymous: everyone who can see a poll sees who voted for what.
//
// - Only account admins (functions.js authorizeAdmin: a home-team lead, or a
//   visiting team's full-access controller) create, edit, close or delete
//   polls, and only on their own team. Who made it is stamped from the profile.
// - One vote per person per poll. The vote's id, user_id and voter_name come
//   from the sign-in, never from the request, so nobody can vote as someone
//   else. Voting again changes the vote; deleting it takes it back.
// - No votes on a closed poll or one past its closing time.
// - Guests and shared team logins see the polls but don't vote.
// - Other teams' polls and votes are invisible: not read, not written, and not
//   sent over realtime (publish's `only`).

import { randomUUID } from 'node:crypto'
import { filterRows, orderRows, project, RESERVED } from '../src/lib/restQuery.js'
import { pool, readTable, lockTable, putRow, deleteRow, transaction } from './db.js'
import { publish } from './realtime.js'
import { authorizeAdmin, teamKey } from './functions.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { parsePrefer } from './restWrite.js'
import { callerScope } from './teamScope.js'

export const POLL_TABLES = ['polls', 'poll_votes']
const MAX_OPTIONS = 6
const json = (status, body, headers = {}) => ({ status, body, headers })
const refuse = (status, message) => json(status, { code: status === 403 ? '42501' : 'PGRST100', message, details: null, hint: null })

async function profileOf(id) {
  return (await readTable(pool, 'profiles', new URLSearchParams({ id: `eq.${id}` })))
    .find((r) => String(r.id) === String(id)) || null
}

// The caller's team (null = home), name, and whether they may vote.
async function whoIs(claims) {
  const p = await profileOf(claims.sub)
  const tags = Array.isArray(p?.function_tags) ? p.function_tags : []
  const teamLogin = tags.includes('Team') || /^team\d+@teams\.radical$/i.test(claims.email || '')
  // The app's rule (usePermissions): no tier means guest.
  const guest = !p || tags.includes('Guest') || (!teamLogin && (p.authority_tier || 'guest') === 'guest')
  // One definition of "your team" (teamScope.js); no profile: undefined, matching no poll.
  return { team: (await callerScope(claims))?.team, name: p?.display_name || claims.email || 'Someone', canVote: !!p && !guest && !teamLogin }
}

// Everyone on one team, for realtime.
async function teamAudience(team) {
  const ids = (await readTable(pool, 'profiles')).filter((p) => teamKey(p.team_number) === team).map((p) => String(p.id))
  return new Set(ids)
}

const isOpen = (poll, now = Date.now()) => !poll.closed && !(poll.closes_at && Date.parse(poll.closes_at) <= now)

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
    const rows = orderRows(filterRows(mine(await readTable(pool, table, query)), query), query.get('order'))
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

  // ---- polls: admins of this team only ---------------------------------------
  if (table === 'polls') {
    const who = await authorizeAdmin(claims)
    if (!who || (who.team ?? null) !== me.team) return refuse(403, 'Only a lead can add or change polls')

    if (method === 'POST') {
      const incoming = Array.isArray(body) ? body : [body || {}]
      const rows = []
      for (const input of incoming) {
        const clean = cleanPoll(input || {}, null)
        if (typeof clean === 'string') return refuse(400, clean)
        rows.push({ closes_at: null, closed: false, ...clean, id: randomUUID(), team_number: teamNumber, created_by: me.name, created_at: now })
      }
      await transaction(async (db) => { await lockTable(db, 'polls'); for (const r of rows) await putRow(db, 'polls', r) })
      publish(rows.map((record) => ({ table, type: 'INSERT', record, only: audience })))
      return done(rows, 201)
    }

    if (method === 'PATCH') {
      const clean = cleanPoll(body && typeof body === 'object' ? body : {}, true)
      if (typeof clean === 'string') return refuse(400, clean)
      const changes = []
      const out = await transaction(async (db) => {
        await lockTable(db, 'polls')
        const matched = filterRows(mine(await readTable(db, 'polls', query)), query)
        const res = []
        for (const r of matched) {
          const u = { ...r, ...clean, updated_at: now }
          await putRow(db, 'polls', u)
          changes.push({ table, type: 'UPDATE', record: u, old_record: r, only: audience })
          res.push(u)
        }
        return res
      })
      // Options that are gone take their votes with them.
      if ('options' in clean) {
        for (const p of out) {
          const stale = (await readTable(pool, 'poll_votes', new URLSearchParams({ poll_id: `eq.${p.id}` })))
            .filter((v) => String(v.poll_id) === String(p.id) && !p.options.includes(v.option))
          if (!stale.length) continue
          await transaction(async (db) => { await lockTable(db, 'poll_votes'); for (const v of stale) await deleteRow(db, 'poll_votes', v.id) })
          changes.push(...stale.map((v) => ({ table: 'poll_votes', type: 'DELETE', old_record: v, only: audience })))
        }
      }
      publish(changes)
      return done(out, 200)
    }

    if (method === 'DELETE') {
      const changes = []
      const out = await transaction(async (db) => {
        await lockTable(db, 'polls')
        await lockTable(db, 'poll_votes')
        const matched = filterRows(mine(await readTable(db, 'polls', query)), query)
        const votes = await readTable(db, 'poll_votes')
        for (const p of matched) {
          await deleteRow(db, 'polls', p.id)
          changes.push({ table, type: 'DELETE', old_record: p, only: audience })
          for (const v of votes.filter((x) => String(x.poll_id) === String(p.id))) {
            await deleteRow(db, 'poll_votes', v.id)
            changes.push({ table: 'poll_votes', type: 'DELETE', old_record: v, only: audience })
          }
        }
        return matched
      })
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
    const id = `${poll.id}:${claims.sub}`
    let change
    const row = await transaction(async (db) => {
      await lockTable(db, 'poll_votes')
      const old = (await readTable(db, 'poll_votes', new URLSearchParams({ id: `eq.${id}` }))).find((v) => v.id === id)
      const r = { id, poll_id: poll.id, user_id: String(claims.sub), voter_name: me.name, option, team_number: teamNumber,
        created_at: old?.created_at || now, updated_at: now }
      await putRow(db, 'poll_votes', r)
      change = { table, type: old ? 'UPDATE' : 'INSERT', record: r, old_record: old, only: audience }
      return r
    })
    publish([change])
    return done([row], 201)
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
        changes.push({ table, type: 'DELETE', old_record: v, only: audience })
        res.push(v)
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
