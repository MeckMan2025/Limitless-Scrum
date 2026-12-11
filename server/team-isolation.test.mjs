// Team-owned tables belong to their team (server/teamScope.js): tasks,
// suggestions and requests. On 1.6.0 a visiting team's member read, changed
// and deleted ours, and heard every change live. For each table, a visitor
// and a home member: read, filter, by id, change, delete, write, realtime.
// Suggestions are app feedback: our Co-Founders read and answer every team's.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const TABLES = { tasks: 'owner_team', suggestions: 'team_number', requests: 'team_number' }
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)
const row = (table, id, extra = {}) => ({ id, title: `${table} ${id}`, ...extra })

before(async () => {
  h = await start('scrum-team-isolation-test-')
  for (const [k, roles, name] of [['lead', 'Co-Founder', 'Lena Lead'], ['ben', 'Programming', 'Ben Member']]) {
    P[k] = await h.signup(`${k}@example.org`, roles)
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
  // The visitor leads their own team: the strongest visitor, and one who may
  // delete tasks for good where only leads can (the 1.7 Trash).
  assert.equal((await as('lead')('POST', '/approved_emails', { body: { email: 'vic@example.org', role: 'Team Lead', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'vic@example.org', password: 'test-password-1' } })
  P.vic = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await as('vic')('POST', '/profiles', { body: { id: P.vic.id, display_name: 'Vic Visitor' } })).status, 201)
  // And a plain member of that team.
  assert.equal((await as('lead')('POST', '/approved_emails', { body: { email: 'vim@example.org', role: 'teammate', team_number: '1234' } })).status, 201)
  const m = await h.api('POST', '/auth/v1/signup', { body: { email: 'vim@example.org', password: 'test-password-1' } })
  P.vim = { token: m.body.access_token, id: m.body.user.id }
  assert.equal((await as('vim')('POST', '/profiles', { body: { id: P.vim.id, display_name: 'Vim Visiting Member' } })).status, 201)
})
after(async () => { await h?.stop() })

for (const [table, col] of Object.entries(TABLES)) {
  test(`${table}: a visitor can't read, filter, find, change or delete ours; a home member can`, async () => {
    // Ours: one with a blank team (how the app stores home rows), one marked 9082.
    for (const [id, team] of [[`${table}-h1`, null], [`${table}-h2`, '9082']]) {
      const r = await as('lead')('POST', `/${table}`, { body: row(table, id, { [col]: team }) })
      assert.equal(r.status, 201, JSON.stringify(r.body))
    }
    const ours = [`${table}-h1`, `${table}-h2`]
    const ids = (r) => r.body.map((x) => x.id).filter((id) => ours.includes(id)).sort()
    // The visitor:
    assert.deepEqual(ids(await as('vic')('GET', `/${table}`)), [], 'all')
    assert.deepEqual(ids(await as('vic')('GET', `/${table}?${col}=is.null`)), [], 'filtered to ours')
    assert.deepEqual(ids(await as('vic')('GET', `/${table}?id=eq.${table}-h1`)), [], 'by id')
    assert.deepEqual(ids(await as('vic')('GET', `/${table}?or=(id.eq.${table}-h1,id.eq.${table}-h2)`)), [], 'or=()')
    assert.deepEqual((await as('vic')('PATCH', `/${table}?id=eq.${table}-h1`, { body: { title: 'hijacked' } })).body, [], 'patch')
    assert.deepEqual((await as('vic')('DELETE', `/${table}?id=eq.${table}-h2`)).body, [], 'delete')
    assert.equal((await as('vic')('POST', `/${table}`, { body: row(table, `${table}-h1`, { title: 'over' }), headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })).status, 403, 'upsert onto ours')
    // A visiting member: the same, except that deleting a task for good is a
    // lead's (the 1.7 Trash), which they hear first.
    assert.deepEqual(ids(await as('vim')('GET', `/${table}?or=(id.eq.${table}-h1,id.eq.${table}-h2)`)), [], 'member: or=()')
    assert.deepEqual((await as('vim')('PATCH', `/${table}?id=eq.${table}-h1`, { body: { title: 'hijacked' } })).body, [], 'member: patch')
    const del = await as('vim')('DELETE', `/${table}?id=eq.${table}-h2`)
    if (table === 'tasks') assert.equal(del.status, 403, 'member: delete for good')
    else assert.deepEqual(del.body, [], 'member: delete')
    if (table === 'tasks') assert.deepEqual((await as('vic')('PATCH', `/${table}?id=eq.${table}-h2`, { body: { deleted_at: new Date().toISOString() } })).body, [], 'trash ours')
    // A home member: everything is still there, untouched (and not in the Trash).
    const seen = await as('ben')('GET', `/${table}?or=(id.eq.${table}-h1,id.eq.${table}-h2)`)
    assert.deepEqual(ids(seen), ours)
    assert.equal(seen.body.find((x) => x.id === `${table}-h1`).title, `${table} ${table}-h1`, 'not hijacked')
    assert.deepEqual(ids(await as('ben')('GET', `/${table}?${col}=is.null`)), [`${table}-h1`])
    const patched = await as('ben')('PATCH', `/${table}?id=eq.${table}-h1`, { body: { title: 'edited at home' } })
    assert.equal(patched.body[0]?.title, 'edited at home')
    assert.equal(patched.body[0][col], null, 'a home row keeps its blank team')
    assert.equal((await as('lead')('POST', `/${table}`, { body: row(table, `${table}-h3`) })).status, 201)
    assert.deepEqual((await as('lead')('DELETE', `/${table}?id=eq.${table}-h3`)).body.map((x) => x.id), [`${table}-h3`])
  })

  test(`${table}: a visitor's own rows are theirs; nobody moves rows between teams`, async () => {
    // A visitor's row with no team gets theirs; naming ours is refused.
    const mine = await as('vic')('POST', `/${table}`, { body: row(table, `${table}-v1`) })
    assert.equal(mine.status, 201, JSON.stringify(mine.body))
    assert.equal(mine.body[0][col], '1234', 'stamped with their team')
    assert.equal((await as('vic')('POST', `/${table}`, { body: row(table, `${table}-v2`, { [col]: '9082' }) })).status, 403)
    // Theirs, by them (a suggestion may be withdrawn by its author while pending: suggestionReview.js).
    assert.equal((await as('vic')('POST', `/${table}`, { body: row(table, `${table}-v3`, { [col]: '', author: 'Vic Visitor' }) })).body[0][col], '1234')
    assert.deepEqual((await as('vic')('GET', `/${table}?id=eq.${table}-v1`)).body.map((x) => x.id), [`${table}-v1`])
    assert.deepEqual((await as('ben')('GET', `/${table}?id=eq.${table}-v1`)).body, [], "home doesn't see theirs")
    assert.equal((await as('ben')('POST', `/${table}`, { body: row(table, `${table}-b1`, { [col]: '1234' }) })).status, 403, 'home writing into their team')
    // Moving: a visitor can't hand theirs to us (blank means home), nor we ours to them.
    assert.equal((await as('vic')('PATCH', `/${table}?id=eq.${table}-v1`, { body: { [col]: null } })).status, 403)
    assert.equal((await as('vic')('PATCH', `/${table}?id=eq.${table}-v1`, { body: { [col]: '9082' } })).status, 403)
    assert.equal((await as('ben')('PATCH', `/${table}?id=eq.${table}-h1`, { body: { [col]: '1234' } })).status, 403)
    assert.equal((await as('vic')('PATCH', `/${table}?id=eq.${table}-v1`, { body: { title: 'theirs, edited' } })).body[0]?.title, 'theirs, edited')
    if (table === 'tasks') {
      // Their member can't delete it for good; their lead trashes it, it
      // leaves their boards for their Trash (never ours), and comes back as it was.
      assert.equal((await as('vim')('DELETE', `/${table}?id=eq.${table}-v3`)).status, 403)
      assert.deepEqual((await as('vim')('GET', `/${table}?id=eq.${table}-v3`)).body.map((x) => x.id), [`${table}-v3`], 'still there')
      const trashed = await as('vic')('PATCH', `/${table}?id=eq.${table}-v1`, { body: { deleted_at: new Date().toISOString() } })
      assert.deepEqual(trashed.body.map((x) => x.id), [`${table}-v1`], 'trashed by their lead')
      assert.deepEqual((await as('vim')('GET', `/${table}?id=eq.${table}-v1`)).body, [], 'gone from their boards')
      assert.deepEqual((await as('vim')('GET', `/${table}?id=eq.${table}-v1&deleted_at=not.is.null`)).body.map((x) => x.id), [`${table}-v1`], 'in their Trash')
      assert.deepEqual((await as('ben')('GET', `/${table}?id=eq.${table}-v1&deleted_at=not.is.null`)).body, [], 'not in ours')
      const back = await as('vic')('PATCH', `/${table}?id=eq.${table}-v1`, { body: { deleted_at: null } })
      assert.equal(back.body[0]?.title, 'theirs, edited', 'restored as it was')
      assert.equal(back.body[0]?.[col], '1234', 'still theirs')
      assert.deepEqual((await as('ben')('GET', `/${table}?id=eq.${table}-v1`)).body, [], "home still doesn't see it")
    }
    assert.equal((await as('vic')('DELETE', `/${table}?id=eq.${table}-v3`)).body.length, 1)
  })
}

test("suggestions: our Co-Founders read and answer every team's; other home members don't", async () => {
  assert.equal((await as('vic')('POST', '/suggestions', { body: row('suggestions', 'idea-v') })).status, 201)
  assert.deepEqual((await as('ben')('GET', '/suggestions?id=eq.idea-v')).body, [], 'a home member')
  assert.deepEqual((await as('lead')('GET', '/suggestions?id=eq.idea-v')).body.map((x) => x.id), ['idea-v'], 'a Co-Founder sees it')
  const reply = await as('lead')('PATCH', '/suggestions?id=eq.idea-v', { body: { reply: 'Thanks, on the list' } })
  assert.equal(reply.body[0]?.reply, 'Thanks, on the list')
  assert.equal(reply.body[0]?.team_number, '1234', 'it stays theirs')
  assert.equal((await as('vic')('GET', '/suggestions?id=eq.idea-v')).body[0]?.reply, 'Thanks, on the list', 'they see the answer')
  assert.equal((await as('lead')('PATCH', '/suggestions?id=eq.idea-v', { body: { team_number: null } })).status, 403, 'not moved to us')
  // Tasks and requests have no such reviewer.
  await as('vic')('POST', '/tasks', { body: row('tasks', 'task-v') })
  assert.deepEqual((await as('lead')('GET', '/tasks?id=eq.task-v')).body, [], "a Co-Founder doesn't see their tasks")
  assert.equal((await as('lead')('DELETE', '/suggestions?id=eq.idea-v')).body.length, 1, 'a Co-Founder deletes one')
})

test("a team login is its address's team, even if its profile carries none", async () => {
  const email = 'team1234@teams.radical'
  assert.equal((await as('lead')('POST', '/approved_emails', { body: { email, role: 'Team', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
  assert.ok(s.body.access_token, JSON.stringify(s.body))
  P.tl = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await as('tl')('POST', '/profiles', { body: { id: P.tl.id, display_name: 'Team 1234' } })).status, 201)
  // A profile without its team (old data): the address still says 1234.
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  const db = await import('./db.js')
  await db.pool.query("update rows set data = data - 'team_number' where tbl = 'profiles' and id = $1", [String(P.tl.id)])
  assert.equal((await as('lead')('POST', '/tasks', { body: row('tasks', 'tl-home') })).status, 201)
  assert.deepEqual((await as('tl')('GET', '/tasks?id=eq.tl-home')).body, [], "not ours to see")
  const made = await as('tl')('POST', '/tasks', { body: row('tasks', 'tl-theirs') })
  assert.equal(made.body[0]?.owner_team, '1234', 'stamped with the address\'s team')
  await db.pool.end()
})

test('realtime: each socket hears only its own team\'s tasks, suggestions and requests', async () => {
  const { RealtimeClient } = await import('../node_modules/@supabase/realtime-js/dist/main/index.js')
  const clients = []
  const listen = async (who) => {
    const client = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
    clients.push(client)
    await client.setAuth(P[who].token)
    const got = []
    let wake = () => {}
    const channel = client.channel(`iso-${who}-${Math.random()}`)
    for (const table of Object.keys(TABLES)) channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => { got.push(p); wake() })
    await new Promise((ok, fail) => channel.subscribe((s) => (s === 'SUBSCRIBED' ? ok() : (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') && fail(new Error(s)))))
    const waitFor = (id) => new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`${who}: ${id} not heard in 10 s`)), 10000)
      const check = () => { if (got.some((p) => (p.new?.id ?? p.old?.id) === id)) { clearTimeout(t); ok() } }
      wake = check; check()
    })
    return { got, waitFor }
  }
  try {
    const [ben, vic, lead] = await Promise.all([listen('ben'), listen('vic'), listen('lead')])
    // Ours, then theirs, then a last one of ours: events go out in order, so
    // once each socket has its own last one, the other team's would be in.
    for (const table of Object.keys(TABLES)) {
      await as('lead')('POST', `/${table}`, { body: row(table, `rt-${table}-home`) })
      await as('lead')('PATCH', `/${table}?id=eq.rt-${table}-home`, { body: { title: 'changed' } })
      await as('vic')('POST', `/${table}`, { body: row(table, `rt-${table}-vic`) })
    }
    await as('lead')('DELETE', '/requests?id=eq.rt-requests-home')
    await as('lead')('POST', '/tasks', { body: row('tasks', 'rt-last-home') })
    await vic.waitFor('rt-requests-vic')
    await ben.waitFor('rt-last-home')
    const heard = (l) => [...new Set(l.got.map((p) => p.new?.id ?? p.old?.id))].sort()
    assert.deepEqual(heard(vic), Object.keys(TABLES).map((t) => `rt-${t}-vic`).sort(), 'the visitor hears only theirs')
    await lead.waitFor('rt-last-home')
    assert.ok(heard(lead).includes('rt-suggestions-vic') && !heard(lead).includes('rt-tasks-vic') && !heard(lead).includes('rt-requests-vic'), 'a Co-Founder hears their suggestions only')
    assert.deepEqual(heard(ben), [...Object.keys(TABLES).map((t) => `rt-${t}-home`), 'rt-last-home'].sort(), 'home hears only ours')
  } finally {
    for (const c of clients) c.disconnect()
  }
})
