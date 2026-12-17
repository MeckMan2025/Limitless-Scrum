// Task sign-off (server/taskSignoff.js): a task at 100% is completed only when
// the lead or co-lead of every department it involves has marked it done.
// Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { start } from './test-harness.mjs'
import { departmentsOf, signoffState, signoffSummary, LEAD_TAGS, ANY_LEAD } from '../src/lib/taskSignoff.js'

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
  await make('copm', 'Cam Comanager', ['Co-Project Manager'])
  await make('pmbl', 'Pat Twohats', ['Project Manager', 'Business Lead'])
  await make('mem', 'Ann Member', ['Programming'])
  await make('lou', 'Lou Lead', ['CAD'])
  // Another team's Business Lead: their team is set the way User Management does it.
  await make('vic', 'Vic Visitor', ['Business Lead'])
  const moved = await h.rest(P.cof.token, 'PATCH', `/profiles?id=eq.${P.vic.id}`, { body: { team_number: '1234' } })
  assert.equal(moved.status, 200)
  assert.equal(moved.body[0].team_number, '1234')
  // The custom boards the tests file tasks on: two of the home team's, one of team 1234's.
  // (The app files a visiting team's board under owner_team, as here.)
  for (const [id, who, team] of [['custom-board', 'cof'], ['1765000000000abc', 'cof'], ['away-board', 'vic', '1234']]) {
    const r = await h.rest(P[who].token, 'POST', '/boards', { body: { id, name: id, permanent: false, ...(team ? { owner_team: team } : {}) } })
    assert.equal(r.status, 201, id)
  }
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
  await patch('pm', t.id, { status: '75', completed_at: forged })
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

test("a member can't lower a waiting task's sign-off by moving its sides or board (Security-2 #1)", async () => {
  const t = await add({ sides: ['business'], board_id: 'business' })
  for (const body of [
    { sides: ['custom-board'], board_id: 'custom-board' },
    { sides: ['custom-board'] },
    { board_id: 'custom-board', sides: ['business', 'custom-board'] },
  ]) assert.equal((await patch('mem', t.id, body)).status, 403, JSON.stringify(body))
  // Spellings of Business are Business: stored normalised, and Business still signs.
  for (const sides of [['Business'], [' business'], ['business ', 'BUSINESS']]) {
    const r = await patch('mem', t.id, { sides })
    assert.equal(r.status, 200, JSON.stringify(sides))
    assert.deepEqual(r.body[0].sides, ['business'])
  }
  const hw = await add({ sides: ['hardware '], board_id: 'custom-board' })
  assert.deepEqual(hw.sides, ['hardware'])
  assert.equal((await markDone('pm', hw.id)).status, 403, 'Technical signs, not any lead')
  assert.equal((await markDone('pm', t.id)).status, 403, 'still Business')
  assert.equal((await row(t.id)).status, 'done')
  // A lead may still move it (and every department signs again); a member may before 100%.
  assert.equal((await patch('pm', t.id, { sides: ['business', 'custom-board'] })).status, 200)
  const open = await add({ status: 'todo', sides: ['business'] })
  assert.equal((await patch('mem', open.id, { sides: ['custom-board'], board_id: 'custom-board' })).status, 200)
})

test("sides and boards must be the team's own real boards (Security-2 #1, #2)", async () => {
  assert.equal((await h.rest(P.pm.token, 'POST', '/tasks', { body: { title: 'x', description: 'd', sides: ['made-up'], status: 'todo' } })).status, 400)
  assert.equal((await h.rest(P.pm.token, 'POST', '/tasks', { body: { title: 'x', description: 'd', sides: ['away-board'], status: 'todo' } })).status, 400, "another team's board")
  assert.equal((await h.rest(P.pm.token, 'POST', '/tasks', { body: { title: 'x', description: 'd', board_id: 'away-board', sides: [], status: 'todo' } })).status, 400)
  const t = await add({ status: 'todo', sides: ['business'] })
  assert.equal((await patch('pm', t.id, { sides: ['away-board'] })).status, 400)
  assert.equal((await patch('pm', t.id, { board_id: 'nowhere' })).status, 400)
  // Team 1234's own board is fine for them.
  assert.equal((await h.rest(P.vic.token, 'POST', '/tasks', { body: { title: 'x', description: 'd', board_id: 'away-board', sides: ['away-board'], status: 'todo', owner_team: '1234' } })).status, 201)
})

test('a side named after an Object property is no department and breaks nothing (Security-2 #3)', async () => {
  for (const s of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(departmentsOf({ sides: [s] }), [ANY_LEAD], s)
    assert.deepEqual(departmentsOf({ sides: [s, 'business'] }), ['business'], s)
    assert.deepEqual(departmentsOf({ sides: [], board_id: s }), [ANY_LEAD], s)
    assert.equal((await h.rest(P.pm.token, 'POST', '/tasks', { body: { title: 'x', description: 'd', sides: [s], status: 'todo' } })).status, 400, s)
  }
})

test('only a lead reopens a completed task or undoes its sign-offs (Andrew, 1.8.0)', async () => {
  // Ann is on the task, so she may move it about until it's signed.
  const t = await add({ sides: ['business', 'hardware'] })
  assert.equal((await markDone('bl', t.id)).status, 200)
  assert.equal((await row(t.id)).status, 'done')
  for (const status of ['75', 'todo']) {
    const r = await patch('mem', t.id, { status })
    assert.equal(r.status, 403, `a member moving a signed task to ${status}`)
  }
  assert.ok((await row(t.id)).done_signoffs.business, 'Business sign-off kept')
  assert.equal((await markDone('tl', t.id)).status, 200)
  assert.equal((await row(t.id)).status, 'completed')
  for (const status of ['done', '75', 'todo']) assert.equal((await patch('mem', t.id, { status })).status, 403, `a member reopening to ${status}`)
  // Editing a completed task in place is still fine.
  assert.equal((await patch('mem', t.id, { description: 'Notes after' })).status, 200)
  assert.equal((await row(t.id)).status, 'completed')
  // A lead reopens it; the sign-offs start again.
  const r = await patch('pm', t.id, { status: '75' })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body[0].done_signoffs, {})
  // Unsigned at 100%: a member may still move it back.
  const u = await add({ sides: ['business'] })
  assert.equal((await patch('mem', u.id, { status: '75' })).status, 200)
})

test('the Project Manager signs for the missing leads once another lead has signed (1.8.8)', async () => {
  const t = await add({})
  const early = await markDone('pm', t.id)
  assert.equal(early.status, 403, 'nobody has signed yet')
  assert.match(early.body.message, /another lead must sign/i)
  assert.deepEqual((await row(t.id)).done_signoffs, {})
  const first = (await markDone('bl', t.id)).body[0]
  assert.equal(first.done_signoffs.business.by_id, P.bl.id, 'a sign-off keeps who made it')
  assert.equal(first.done_signoffs.business.as, undefined)
  const r = await markDone('pm', t.id)
  assert.equal(r.status, 200)
  const done = r.body[0]
  assert.equal(done.status, 'completed')
  assert.equal(done.done_signoffs.business.by, 'Bea Business', 'the first sign-off is left alone')
  const { by, by_id, as } = done.done_signoffs.hardware
  assert.deepEqual({ by, by_id, as }, { by: 'Pam Manager', by_id: P.pm.id, as: 'Project Manager' })
  assert.equal(signoffSummary(done), 'Business ✓ Bea · Technical ✓ Pam (Project Manager)')
  // Three departments: one sign-off is enough for them to cover the other two.
  const three = await add({ sides: ['business', 'hardware', 'software'] })
  assert.equal((await markDone('cpl', three.id)).status, 200)
  const all = (await markDone('pm', three.id)).body[0]
  assert.equal(all.status, 'completed')
  assert.equal(all.done_signoffs.business.as, 'Project Manager')
  assert.equal(all.done_signoffs.hardware.as, 'Project Manager')
})

test("a Project Manager's own sign-off is not the other lead's (1.8.8)", async () => {
  const t = await add({ sides: ['business', 'hardware', 'software'] })
  const own = (await markDone('pmbl', t.id)).body[0]
  assert.equal(own.status, 'done', 'signed as Business Lead only')
  assert.deepEqual(Object.keys(own.done_signoffs), ['business'])
  assert.equal(own.done_signoffs.business.as, undefined)
  const again = await markDone('pmbl', t.id)
  assert.equal(again.status, 403, 'alone, they go no further')
  assert.match(again.body.message, /another lead must sign/i)
  assert.equal((await markDone('tl', t.id)).status, 200)
  const r = (await markDone('pmbl', t.id)).body[0]
  assert.equal(r.status, 'completed', 'a different person has signed')
  assert.equal(r.done_signoffs.software.as, 'Project Manager')
  // Another lead first: one press signs their own department and the missing one.
  const u = await add({ sides: ['business', 'hardware', 'software'] })
  assert.equal((await markDone('tl', u.id)).status, 200)
  const both = (await markDone('pmbl', u.id)).body[0]
  assert.equal(both.status, 'completed')
  assert.equal(both.done_signoffs.business.as, undefined, 'their own department')
  assert.equal(both.done_signoffs.software.as, 'Project Manager')
})

test('nobody else stands in, and a single department still needs its own lead (1.8.8)', async () => {
  const t = await add({})
  assert.equal((await markDone('bl', t.id)).status, 200)
  for (const who of ['copm', 'cof', 'mem']) assert.equal((await markDone(who, t.id)).status, 403, who)
  assert.equal((await row(t.id)).status, 'done')
  const one = await add({ sides: ['hardware'] })
  const r = await markDone('pm', one.id)
  assert.equal(r.status, 403)
  assert.match(r.body.message, /Only the Technical lead or co-lead/)
  assert.equal((await markDone('tl', one.id)).body[0].status, 'completed')
})

test('older sign-offs, saved without an id, are told apart by name (1.8.8)', async () => {
  const own = await add({}), other = await add({})
  assert.equal((await markDone('pmbl', own.id)).status, 200)
  assert.equal((await markDone('bl', other.id)).status, 200)
  // As they were saved before 1.8.8.
  const db = new pg.Client({ host: h.env.PGHOST, port: Number(h.env.PGPORT), user: h.env.PGUSER, database: h.env.PGDATABASE })
  await db.connect()
  try {
    for (const t of [own, other]) {
      await db.query(`update scrum.rows set data = data #- '{done_signoffs,business,by_id}' where tbl = 'tasks' and id = $1`, [t.id])
    }
  } finally { await db.end() }
  assert.equal((await row(own.id)).done_signoffs.business.by_id, undefined)
  assert.equal((await markDone('pmbl', own.id)).status, 403, 'their own, by name')
  assert.equal((await markDone('pmbl', other.id)).body[0].status, 'completed', "someone else's, by name")
})

test('the app offers a stand-in only when the server allows it (1.8.8)', () => {
  const me = { id: 'pam', name: 'Pam Manager' }
  const task = (doneSignoffs, sides = ['business', 'hardware']) => ({ status: 'done', sides, doneSignoffs })
  const signed = { business: { by: 'Bea Business', by_id: 'bea' } }
  const standIn = (t, tags = ['Project Manager'], who = me) => signoffState(t, tags, who).standIn
  assert.deepEqual(standIn(task({})), [])
  assert.deepEqual(standIn(task(signed)), ['hardware'])
  assert.deepEqual(signoffState(task(signed), ['Project Manager'], me).mine, [], 'kept apart from their own')
  assert.deepEqual(standIn(task(signed), ['Co-Project Manager']), [])
  assert.deepEqual(standIn(task({ business: { by: 'Old Name', by_id: 'pam' } })), [], 'the id decides, not the name')
  assert.deepEqual(standIn(task({ business: { by: 'Pam Manager', by_id: 'pam2' } })), ['hardware'], 'a namesake is someone else')
  assert.deepEqual(standIn(task({ business: {} })), [], 'nobody can tell who signed')
})

test('Presentation is part of Business: its Lead signs Business, its co-lead signs nothing (Andrew, 1.8.0)', () => {
  // Through the shared rule the server signs with (stampTask -> canSign); the
  // Presentation roles join the role list with 8a, so no account can hold them yet here.
  const biz = { sides: ['business'], status: 'done' }
  const tech = { sides: ['hardware'], status: 'done' }
  assert.deepEqual(signoffState(biz, ['Presentation Lead']).mine, ['business'])
  assert.deepEqual(signoffState(biz, ['Co-Presentation Lead']).mine, [])
  assert.deepEqual(signoffState(tech, ['Presentation Lead']).mine, [])
  assert.ok(LEAD_TAGS.includes('Presentation Lead'), 'the Presentation Lead is a lead')
  assert.ok(!LEAD_TAGS.includes('Co-Presentation Lead'), 'the Co-Presentation Lead is not')
  assert.deepEqual(signoffState({ sides: [] }, ['Presentation Lead']).mine, [ANY_LEAD])
  assert.deepEqual(signoffState({ sides: [] }, ['Co-Presentation Lead']).mine, [], 'not even an any-lead task')
})
