// Task sign-off (server/taskSignoff.js): a task at 100% is completed only when
// the lead or co-lead of every department it involves has marked it done.
// Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const add = async (fields, who = 'pm') => {
  const r = await h.rest(P[who].token, 'POST', '/tasks', { body: { title: 'T', description: 'd', board_id: 'business', sides: ['business', 'hardware'],
    assignee: 'Ann Member', assignees: ['Ann Member'], lead: 'Lou Lead', status: 'done', due_date: '2026-12-20', ...fields } })
  assert.equal(r.status, 201)
  return r.body[0]
}
const markDone = (who, id) => h.rest(P[who].token, 'PATCH', `/tasks?id=eq.${id}`, { body: { status: 'completed', completed_at: new Date().toISOString() } })
const patch = (who, id, body) => h.rest(P[who].token, 'PATCH', `/tasks?id=eq.${id}`, { body })
const row = async (id, who = 'pm') => (await h.rest(P[who].token, 'GET', `/tasks?id=eq.${id}`)).body[0]

before(async () => {
  h = await start('scrum-signoff-test-')
  const make = async (key, name, tags) => {
    // Invited with their roles (cli.js approve, inside h.signup): a new
    // profile takes its roles from the invitation, not from the request.
    const who = await h.signup(`${key}@example.org`, tags.join(',') || undefined)
    const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
    assert.equal(r.status, 201, name)
    assert.deepEqual(r.body[0].function_tags, tags, `${name}'s roles come from the invitation`)
    P[key] = { ...who, name }
  }
  await make('bl', 'Bea Business', ['Business Lead'])
  await make('tl', 'Ted Technical', ['Technical Lead'])
  await make('cpl', 'Cora Software', ['Co-Programming Lead'])
  await make('both', 'Bo Both', ['Co-Business Lead', 'Technical Lead'])
  await make('cof', 'Cy Founder', ['Co-Founder'])
  await make('pm', 'Pam Manager', ['Project Manager'])
  await make('mem', 'Ann Member', ['Programming'])
  await make('lou', 'Lou Lead', ['CAD'])
  // Another team's Business Lead: their team is set the way User Management does it.
  await make('vic', 'Vic Visitor', ['Business Lead'])
  const moved = await h.rest(P.cof.token, 'PATCH', `/profiles?id=eq.${P.vic.id}`, { body: { team_number: '1234' } })
  assert.equal(moved.status, 200)
  assert.equal(moved.body[0].team_number, '1234')
})
after(() => h?.stop())

test('a new task cannot start completed, and sign-offs cannot be written by hand', async () => {
  const t = await add({ status: 'completed', done_signoffs: { business: { by: 'Forged' }, hardware: { by: 'Forged' } } })
  assert.equal(t.status, 'done')
  assert.deepEqual(t.done_signoffs, {})
  await patch('pm', t.id, { done_signoffs: { business: { by: 'Forged' }, hardware: { by: 'Forged' } } })
  assert.deepEqual((await row(t.id)).done_signoffs, {})
})

test('two departments: Business signs, still waiting; Technical signs, completed', async () => {
  const t = await add({})
  for (const who of ['mem', 'cof', 'pm', 'cpl']) assert.equal((await markDone(who, t.id)).status, 403, `${who} may not sign`)
  const a = await markDone('bl', t.id)
  assert.equal(a.status, 200)
  assert.equal(a.body[0].status, 'done', 'still at 100%')
  assert.equal(a.body[0].done_signoffs.business.by, 'Bea Business')
  assert.equal(a.body[0].done_signoffs.hardware, undefined)
  assert.equal((await markDone('bl', t.id)).status, 403, 'Business has signed; Technical is the one waiting')
  const b = await markDone('tl', t.id)
  assert.equal(b.body[0].status, 'completed')
  assert.ok(b.body[0].completed_at)
  assert.equal(b.body[0].done_signoffs.hardware.by, 'Ted Technical')
})

test('holding both departments signs both at once', async () => {
  const t = await add({})
  const r = await markDone('both', t.id)
  assert.equal(r.body[0].status, 'completed')
  assert.deepEqual(Object.keys(r.body[0].done_signoffs).sort(), ['business', 'hardware'])
})

test('leaving 100% clears the sign-offs', async () => {
  const t = await add({})
  await markDone('bl', t.id)
  await patch('pm', t.id, { status: '75', completed_at: null })
  assert.deepEqual((await row(t.id)).done_signoffs, {})
  await patch('pm', t.id, { status: 'done' })
  assert.equal((await markDone('tl', t.id)).body[0].status, 'done', 'Business must sign again')
})

test('changing the sides clears the sign-offs; an added department must sign too', async () => {
  const t = await add({})
  await markDone('bl', t.id)
  await patch('pm', t.id, { title: 'Renamed', sides: ['business', 'hardware'] })
  assert.equal((await row(t.id)).done_signoffs.business.by, 'Bea Business', 'an edit that keeps the departments keeps them')
  await patch('pm', t.id, { sides: ['business', 'hardware', 'software'] })
  assert.deepEqual((await row(t.id)).done_signoffs, {})
  await markDone('bl', t.id); await markDone('tl', t.id)
  assert.equal((await row(t.id)).status, 'done', 'Software still waiting')
  assert.equal((await markDone('cpl', t.id)).body[0].status, 'completed', 'a co-lead signs for Software')
})

test('department from the board when there are no sides; any lead when there is none', async () => {
  const tech = await add({ sides: [], board_id: 'technical' })
  assert.equal((await markDone('bl', tech.id)).status, 403)
  assert.equal((await markDone('tl', tech.id)).body[0].status, 'completed')
  const none = await add({ sides: [], board_id: 'custom-board' })
  assert.equal((await markDone('mem', none.id)).status, 403, 'a member cannot')
  assert.equal((await markDone('cof', none.id)).body[0].status, 'completed', 'any lead can, a Co-Founder included')
})

test('only from 100%, only one task by id', async () => {
  const t = await add({ status: '50' })
  assert.equal((await markDone('bl', t.id)).status, 409, 'not at 100%')
  await patch('pm', t.id, { status: 'done' })
  assert.equal((await h.rest(P.bl.token, 'PATCH', `/tasks?title=eq.T`, { body: { status: 'completed' } })).status, 400, 'by title')
  const up = await h.rest(P.bl.token, 'POST', '/tasks', { body: { ...(await row(t.id)), status: 'completed' }, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })
  assert.equal(up.status, 400, 'by upsert')
  assert.equal((await row(t.id)).status, 'done')
})

test('a completed task stays completed through an edit; reopening clears it', async () => {
  const t = await add({ sides: ['business'] })
  const done = (await markDone('bl', t.id)).body[0]
  await patch('pm', t.id, { title: 'Edited after', status: 'completed' })
  const e = await row(t.id)
  assert.equal(e.status, 'completed')
  assert.equal(e.completed_at, done.completed_at)
  assert.deepEqual(e.done_signoffs, done.done_signoffs)
  await patch('pm', t.id, { status: 'done' })
  assert.deepEqual((await row(t.id)).done_signoffs, {}, 'reopened at 100%: sign again')
})

test('notifications: the department leads when it reaches 100%, the people on it when completed', async () => {
  const t = await add({ status: '75', title: 'Notify me' })
  await patch('mem', t.id, { status: 'done' })
  const mine = async (who) => (await h.rest(P[who].token, 'GET', `/notifications?user_id=eq.${P[who].id}&task_id=eq.${t.id}`)).body.map((n) => n.type)
  assert.deepEqual(await mine('bl'), ['task_signoff'])
  assert.deepEqual(await mine('both'), ['task_signoff'], 'Co-Business Lead and Technical Lead: asked once')
  assert.deepEqual(await mine('tl'), ['task_signoff'])
  assert.deepEqual(await mine('cof'), [], 'senior leads are not asked')
  assert.deepEqual(await mine('mem'), [])
  await markDone('bl', t.id); await markDone('tl', t.id)
  assert.deepEqual(await mine('mem'), ['task_completed'], 'the assignee')
  assert.deepEqual(await mine('lou'), ['task_completed'], 'the task lead')
})

test("only the task's own team signs it off (review SF1)", async () => {
  const home = await add({ sides: ['business'] })
  // Another team's task is as good as not there (teamScope.js): nothing matches.
  const r = await markDone('vic', home.id)
  assert.deepEqual([r.status, r.body], [200, []], "another team's Business Lead can't sign a home task")
  assert.equal((await row(home.id)).status, 'done')
  assert.deepEqual((await row(home.id)).done_signoffs, {})
  // Their own task, made by them: a home account can't write into another team.
  const theirs = await add({ sides: ['business'] }, 'vic')
  assert.equal(theirs.owner_team, '1234')
  assert.deepEqual((await markDone('bl', theirs.id)).body, [], "a home Business Lead can't sign the visiting team's task")
  assert.equal((await markDone('vic', theirs.id)).status, 200, 'their own Business Lead can')
  const done = await row(theirs.id, 'vic')
  assert.equal(done.status, 'completed')
  assert.equal(done.done_signoffs.business.by, 'Vic Visitor')
  assert.equal((await markDone('bl', home.id)).status, 200, 'and the home lead signs the home task')
})

test('completed_at is the server\'s, never the client\'s', async () => {
  const forged = '2020-01-01T00:00:00.000Z'
  const open = await add({ status: 'todo', completed_at: forged })
  assert.equal(open.completed_at ?? null, null, 'a new open task has none')
  await patch('mem', open.id, { completed_at: forged })
  assert.equal((await row(open.id)).completed_at ?? null, null, 'an edit cannot set it')
  const before = Date.now()
  await patch('mem', open.id, { status: 'done', completed_at: forged })
  const at100 = (await row(open.id)).completed_at
  assert.ok(Date.parse(at100) >= before - 1000, 'reaching 100% stamps now')
  await patch('mem', open.id, { title: 'Renamed', completed_at: forged })
  assert.equal((await row(open.id)).completed_at, at100, 'kept while it stays at 100%')
  const t = await add({ sides: ['business'] })
  assert.equal((await markDone('bl', t.id)).status, 200)
  const doneAt = (await row(t.id)).completed_at
  assert.notEqual(doneAt, forged, 'Mark Done sends a time; the server picks its own')
  await patch('mem', t.id, { completed_at: forged })
  assert.equal((await row(t.id)).completed_at, doneAt, 'a completed task keeps its time')
  await patch('mem', t.id, { status: '75', completed_at: forged })
  assert.equal((await row(t.id)).completed_at ?? null, null, 'reopened: none')
})

test('sides are boards: a custom board has no department; older side keys keep theirs (S18)', async () => {
  // Only on a custom board: any lead signs.
  const custom = await add({ sides: ['1765000000000abc'], board_id: '1765000000000abc' })
  assert.equal((await markDone('mem', custom.id)).status, 403, 'not a member')
  assert.equal((await markDone('pm', custom.id)).status, 200, 'a lead')
  assert.equal((await row(custom.id)).status, 'completed')
  // A custom board alongside Business: Business signs.
  const mixed = await add({ sides: ['1765000000000abc', 'business'], board_id: '1765000000000abc' })
  assert.equal((await markDone('pm', mixed.id)).status, 403, 'any lead is not enough')
  assert.equal((await markDone('bl', mixed.id)).status, 200)
  assert.equal((await row(mixed.id)).status, 'completed')
  // Sides stored by board id, as older tasks may: technical is hardware, programming is software.
  const old = await add({ sides: ['technical', 'programming'], board_id: 'technical' })
  assert.equal((await markDone('pm', old.id)).status, 403)
  assert.equal((await markDone('tl', old.id)).status, 200)
  assert.equal((await row(old.id)).status, 'done', 'still waiting for software')
  assert.equal((await markDone('cpl', old.id)).status, 200)
  assert.equal((await row(old.id)).status, 'completed')
})
