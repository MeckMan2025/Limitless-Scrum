// The task Trash (server/taskTrash.js): a deleted task is hidden from every
// read, comes back exactly as it was, only the right people restore it or
// delete it for good, and the purge takes only what's over 30 days old.
// Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { start } from './test-harness.mjs'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
const { RealtimeClient } = await import(join(SERVER_DIR, '..', 'node_modules/@supabase/realtime-js/dist/main/index.js'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let h, lead, pm, member, team, visitor, teamLead
const task = (title, extra = {}) => ({
  title, description: 'd', board_id: 'business', sides: ['business', 'software'], assignee: 'Mo Member', assignees: ['Mo Member', 'Pat Lead'],
  lead: 'Pat Lead', status: '50', due_date: '2026-12-20', ...extra,
})
const get = async (who, q) => (await h.rest(who.token, 'GET', `/tasks?${q}`)).body
const one = async (id) => (await get(lead, `id=eq.${id}&deleted_at=not.is.null`))[0] || (await get(lead, `id=eq.${id}`))[0]
const trash = (who, id, body = { deleted_at: new Date().toISOString() }) => h.rest(who.token, 'PATCH', `/tasks?id=eq.${id}`, { body })
const restore = (who, id) => h.rest(who.token, 'PATCH', `/tasks?id=eq.${id}&deleted_at=not.is.null`, { body: { deleted_at: null } })
const add = async (title, extra) => (await h.rest(lead.token, 'POST', '/tasks', { body: task(title, extra) })).body[0]

before(async () => {
  h = await start('scrum-trash-test-')
  // Invited with their roles (cli.js approve, inside h.signup): a new
  // profile takes its roles from the invitation, not from the request.
  // A team login's team comes from its address (teamNNNN@teams.radical).
  const make = async (email, name, roles) => {
    const who = await h.signup(email, roles)
    const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
    assert.equal(r.status, 201, name)
    assert.deepEqual(r.body[0].function_tags, roles.split(','), `${name}'s roles come from the invitation`)
    return { ...who, name }
  }
  lead = await make('lead@example.org', 'Pat Lead', 'Co-Founder')
  pm = await make('pm@example.org', 'Paula PM', 'Project Manager')
  member = await make('member@example.org', 'Mo Member', 'Programming')
  team = await make('team9082@teams.radical', 'Team Login', 'Team')
  // A custom board to file tasks on (a task's board must be a real one: taskSignoff.js).
  assert.equal((await h.rest(lead.token, 'POST', '/boards', { body: { id: 'custom-1', name: 'Custom', permanent: false } })).status, 201)
  visitor = await make('team1234@teams.radical', 'Visiting Team', 'Team')
  teamLead = await make('tlead@example.org', 'Tia Teamlead', 'Team Lead')
})
after(() => h?.stop())

test('a new task cannot arrive already trashed or name a deleter', async () => {
  const r = await h.rest(lead.token, 'POST', '/tasks', { body: task('Forged', { deleted_at: '2020-01-01T00:00:00Z', deleted_by: 'Someone', deleted_by_id: member.id }) })
  assert.equal(r.status, 201)
  assert.equal(r.body[0].deleted_at, undefined)
  assert.equal(r.body[0].deleted_by, undefined)
  assert.equal((await get(member, `id=eq.${r.body[0].id}`)).length, 1)
})

test('a trashed task is hidden from every read path, and stamped from the sign-in', async () => {
  const t = await add('Hide me')
  const r = await trash(team, t.id, { deleted_at: '1999-01-01T00:00:00Z', deleted_by: 'Forged', deleted_by_id: lead.id, title: 'changed?' })
  assert.equal(r.status, 200)
  const row = await one(t.id)
  assert.equal(row.deleted_by, 'Team Login')
  assert.equal(row.deleted_by_id, team.id)
  assert.ok(Date.now() - Date.parse(row.deleted_at) < 60_000, 'deleted_at is now, not what was sent')
  assert.equal(row.title, 'Hide me', 'trashing changes nothing else')
  for (const q of ['select=*', `id=eq.${t.id}`, 'owner_team=is.null', 'board_id=eq.business', 'assignee=eq.Mo%20Member',
    'assignees=cs.{Mo Member}', 'sides=ov.{software}', 'status=eq.50', 'select=id,title&order=created_at.desc&limit=100', `or=(id.eq.${t.id},title.eq.x)`]) {
    assert.equal((await get(member, q)).some((x) => x.id === t.id), false, `hidden from ?${q}`)
  }
  const single = await h.rest(member.token, 'GET', `/tasks?id=eq.${t.id}`, { headers: { Accept: 'application/vnd.pgrst.object+json' } })
  assert.equal(single.status, 406, 'a single-object read finds nothing')
  const count = await h.api('HEAD', `/rest/v1/tasks?id=eq.${t.id}`, { auth: member.token, headers: { Prefer: 'count=exact' } })
  assert.equal(count.status, 200)
  // An ordinary edit doesn't reach it.
  const edit = await h.rest(lead.token, 'PATCH', `/tasks?id=eq.${t.id}`, { body: { title: 'Edited in the bin' } })
  assert.equal(edit.body.length, 0)
  assert.equal((await one(t.id)).title, 'Hide me')
  // Asking for it by name finds it: that's the Trash.
  assert.equal((await get(member, 'deleted_at=not.is.null&select=*')).some((x) => x.id === t.id), true)
})

test('restore puts it back exactly as it was; only the deleter or a lead may', async () => {
  const t = await add('Bring me back')
  const before = await one(t.id)
  assert.equal((await trash(lead, t.id)).status, 200)
  assert.equal((await restore(member, t.id)).status, 403, 'a member who did not delete it')
  assert.equal((await restore(team, t.id)).status, 403, 'a team login who did not delete it')
  assert.equal((await restore(pm, t.id)).status, 200, 'another lead')
  const after = await one(t.id)
  for (const k of ['title', 'board_id', 'sides', 'assignee', 'assignees', 'lead', 'status', 'due_date', 'description', 'created_at']) {
    assert.deepEqual(after[k], before[k], k)
  }
  assert.equal(after.deleted_at, null)
  assert.equal((await get(member, `id=eq.${t.id}`)).length, 1, 'back on the boards')
  // The deleter restores their own.
  assert.equal((await trash(team, t.id)).status, 200)
  assert.equal((await restore(team, t.id)).status, 200)
  assert.equal((await get(member, `id=eq.${t.id}`)).length, 1)
})

test('only leads trash or delete for good', async () => {
  const t = await add('Keep me')
  assert.equal((await trash(member, t.id)).status, 403, 'a member cannot trash')
  assert.equal((await h.rest(member.token, 'DELETE', `/tasks?id=eq.${t.id}`)).status, 403, 'a member cannot delete')
  assert.equal((await h.rest(team.token, 'DELETE', `/tasks?id=eq.${t.id}`)).status, 403, 'a team login cannot delete for good')
  assert.equal((await get(member, `id=eq.${t.id}`)).length, 1)
  await trash(team, t.id)
  assert.equal((await h.rest(team.token, 'DELETE', `/tasks?id=eq.${t.id}&deleted_at=not.is.null`)).status, 403)
  const del = await h.rest(lead.token, 'DELETE', `/tasks?id=eq.${t.id}&deleted_at=not.is.null`)
  assert.equal(del.status, 200)
  assert.equal(del.body.length, 1)
  assert.equal(await one(t.id), undefined, 'gone for good')
})

test('trashing a whole board trashes each of its tasks, restorably', async () => {
  const a = await add('Board A1', { board_id: 'custom-1', sides: [] })
  const b = await add('Board A2', { board_id: 'custom-1', sides: [] })
  const r = await h.rest(lead.token, 'PATCH', '/tasks?board_id=eq.custom-1', { body: { deleted_at: 'now' } })
  assert.equal(r.body.length, 2)
  assert.equal((await get(member, 'board_id=eq.custom-1')).length, 0)
  assert.equal((await restore(lead, a.id)).status, 200)
  assert.deepEqual((await get(member, 'board_id=eq.custom-1')).map((x) => x.id), [a.id])
  assert.ok((await one(b.id)).deleted_at)
})

test('realtime: trashing reads as a delete, restoring as an insert', async () => {
  const t = await add('Live')
  const c = new RealtimeClient(`${h.base.replace('http', 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  c.setAuth(member.token)
  const seen = []
  c.channel('t').on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, (p) => seen.push([p.eventType, p.new?.id || p.old?.id])).subscribe()
  await sleep(800)
  await trash(lead, t.id); await sleep(300)
  await restore(lead, t.id); await sleep(500)
  c.disconnect()
  assert.deepEqual(seen, [['DELETE', t.id], ['INSERT', t.id]])
})

test('the purge removes only tasks in the Trash for over 30 days', async () => {
  const old = await add('Old'), young = await add('Young'), live = await add('Live one')
  await trash(lead, old.id); await trash(lead, young.id)
  // Back-date them in the database, as if they were deleted long ago.
  const pg = (await import(join(SERVER_DIR, 'node_modules/pg/lib/index.js'))).default
  const db = new pg.Client({ host: h.env.PGHOST, port: Number(h.env.PGPORT), user: h.env.PGUSER, database: h.env.PGDATABASE })
  await db.connect()
  const backdate = (id, days) => db.query(`update scrum.rows set data = jsonb_set(data, '{deleted_at}', to_jsonb($2::text)) where tbl = 'tasks' and id = $1`,
    [id, new Date(Date.now() - days * 864e5).toISOString()])
  await backdate(old.id, 31); await backdate(young.id, 29)
  await db.end()
  // The same purge the server runs at start-up and every three hours.
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  const { purgeTrash } = await import('./taskTrash.js')
  const { pool } = await import('./db.js')
  assert.equal(await purgeTrash(), 1)
  await pool.end()
  assert.equal(await one(old.id), undefined, 'over 30 days: gone')
  assert.ok((await one(young.id))?.deleted_at, '29 days: still in the Trash')
  assert.equal((await one(live.id))?.deleted_at, undefined, 'live task untouched')
})

test('a trashed task cannot be edited, however the request is put (review S1)', async () => {
  const t = await add('In the bin')
  await trash(lead, t.id)
  const seen = []
  const c = new RealtimeClient(`${h.base.replace('http', 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  c.setAuth(member.token)
  c.channel('s1').on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, (p) => seen.push(p.eventType)).subscribe()
  await sleep(800)
  const a = await h.rest(member.token, 'PATCH', `/tasks?id=eq.${t.id}&deleted_at=not.is.null`, { body: { title: 'edited 1' } })
  assert.equal(a.body.length, 0, 'naming deleted_at does not let an edit in')
  const b = await h.rest(member.token, 'PATCH', `/tasks?or=(id.eq.${t.id},title.eq.deleted_at)`, { body: { title: 'edited 2' } })
  assert.equal(b.body.length, 0, 'nor does the word inside or=()')
  const c1 = await h.rest(member.token, 'POST', '/tasks', { body: { id: t.id, title: 'edited 3' }, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })
  assert.equal(c1.status, 409, 'an upsert onto it is refused')
  const c2 = await h.rest(member.token, 'POST', '/tasks?on_conflict=title', { body: { title: 'In the bin', description: 'edited 4' }, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })
  assert.equal(c2.status, 400, 'nor on another column (not a key the app upserts on)')
  await sleep(400)
  c.disconnect()
  assert.deepEqual(seen, [], 'nothing went out over realtime')
  const row = await one(t.id)
  assert.equal(row.title, 'In the bin')
  assert.equal(row.description, 'd')
  // A read that names the Trash still sees it; a read that only mentions the word does not.
  assert.equal((await get(member, `or=(id.eq.${t.id},title.eq.deleted_at)`)).length, 0)
  assert.equal((await get(member, `or=(deleted_at.not.is.null,id.eq.none)&id=eq.${t.id}`)).length, 1)
})

test('only your own team\'s tasks are trashed, restored or deleted (review N1)', async () => {
  const t = await add('Home team task')
  const r = await trash(visitor, t.id)
  assert.equal((r.body || []).length, 0, 'a visiting team login matches nothing of ours')
  assert.equal((await one(t.id)).deleted_at ?? null, null)
  await trash(lead, t.id)
  assert.equal(((await restore(visitor, t.id)).body || []).length, 0)
  assert.ok((await one(t.id)).deleted_at, 'still in the Trash')
  await restore(lead, t.id)
})

test('a Team Lead is a lead here too: trash, restore and delete for good (review SF2)', async () => {
  const mine = await add('Team Lead trashes')
  const theirs = await add('Co-Founder trashed')
  assert.equal((await h.rest(teamLead.token, 'PATCH', `/tasks?id=eq.${mine.id}`, { body: { deleted_at: 'now' } })).status, 200)
  assert.equal((await h.rest(lead.token, 'PATCH', `/tasks?id=eq.${theirs.id}`, { body: { deleted_at: 'now' } })).status, 200)
  const back = await restore(teamLead, theirs.id)
  assert.equal(back.status, 200, "restores someone else's")
  assert.equal(back.body.length, 1)
  const del = await h.rest(teamLead.token, 'DELETE', `/tasks?id=eq.${mine.id}&deleted_at=not.is.null`)
  assert.ok([200, 204].includes(del.status), `deletes for good: ${del.status}`)
  assert.equal((await h.rest(lead.token, 'GET', `/tasks?id=eq.${mine.id}&deleted_at=not.is.null`)).body.length, 0)
})
