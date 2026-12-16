// The Office tab (officeRules.js): photos and documents seen only by those they
// are shared with (everyone, certain people, message groups), edited by their
// owner or, for a document shared to edit, by those it's shared with; and the
// photo files private in the 'office' bucket (storage.js).
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const T = '/office_items'
const CREW = 'group:0c0ffee0-0000-4000-8000-000000000001'
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)
const ids = (r) => (r.body || []).map((x) => x.id)

async function person(key, roles, name, team) {
  if (team) {
    assert.equal((await as('boss')('POST', '/approved_emails', { body: { email: `${key}@example.org`, role: roles, team_number: team } })).status, 201)
    const s = await h.api('POST', '/auth/v1/signup', { body: { email: `${key}@example.org`, password: 'test-password-1' } })
    P[key] = { token: s.body.access_token, id: s.body.user.id }
  } else {
    P[key] = await h.signup(`${key}@example.org`, roles)
  }
  const r = await as(key)('POST', '/profiles', { body: { id: P[key].id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
}

before(async () => {
  h = await start('scrum-office-test-')
  await person('boss', 'Co-Founder', 'Bo Boss')
  await person('ann', 'CAD', 'Ann Owner')
  await person('ben', 'Programming', 'Ben Coder')
  await person('cat', 'Media', 'Cat Media')
  await person('gus', 'Guest', 'Gus Guest')
  await person('vic', 'Team Lead', 'Vic Visitor', '1234')
})
after(async () => { await h?.stop() })

const doc = (share, extra = {}) => ({ kind: 'doc', title: 'Plan', html: '<p>Hello</p>', share, ...extra })
async function make(key, row) {
  const r = await as(key)('POST', T, { body: row })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return r.body[0]
}
const seen = async (key, id) => ids(await as(key)('GET', `${T}?id=eq.${id}`)).includes(id)

test('only me: nobody else reads it, or finds it with a filter', async () => {
  const d = await make('ann', doc({}, { owner_id: 'forged', team_number: '9999' }))
  assert.equal(d.owner_id, P.ann.id, 'owner from the sign-in')
  assert.equal(d.owner_name, 'Ann Owner')
  assert.notEqual(d.team_number, '9999')
  assert.deepEqual(d.share, { everyone: false, people: [], groups: [], edit: false })
  assert.ok(await seen('ann', d.id))
  for (const k of ['ben', 'boss', 'gus', 'vic']) assert.ok(!(await seen(k, d.id)), `${k} must not see it`)
  assert.equal((await as('ben')('GET', `${T}?title=eq.Plan`)).body.length, 0)
})

test('everyone: the whole team, but not guests or another team', async () => {
  const d = await make('ann', doc({ everyone: true }))
  for (const k of ['ben', 'cat', 'boss']) assert.ok(await seen(k, d.id), `${k} sees it`)
  assert.ok(!(await seen('gus', d.id)), 'a guest does not')
  assert.ok(!(await seen('vic', d.id)), 'another team does not')
})

test('certain people: only those named', async () => {
  const d = await make('ann', doc({ people: [P.ben.id] }))
  assert.ok(await seen('ben', d.id))
  assert.ok(!(await seen('cat', d.id)))
  assert.equal((await as('ann')('POST', T, { body: doc({ people: [P.vic.id] }) })).status, 400, 'not someone on another team')
  assert.equal((await as('ann')('POST', T, { body: doc({ people: ['nobody'] }) })).status, 400, 'not someone who does not exist')
})

test('a group: whoever holds its positions now, and an Admin\'s own groups', async () => {
  const d = await make('ann', doc({ groups: ['role:Programming'] }))
  assert.ok(await seen('ben', d.id), 'Programming sees it')
  assert.ok(!(await seen('cat', d.id)), 'Media does not')
  assert.equal((await as('ann')('POST', T, { body: doc({ groups: ['group:nope'] }) })).status, 400, 'an unknown group is refused')

  const saved = await as('boss')('POST', '/scouting_schedule', {
    body: { id: 'message_groups', data: { [CREW]: { name: 'Crew', roles: [], people: [P.cat.id] } } },
    headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })
  assert.equal(saved.status, 201, JSON.stringify(saved.body))
  const c = await make('ann', doc({ groups: [CREW] }))
  assert.ok(await seen('cat', c.id), 'Cat is in Crew')
  assert.ok(!(await seen('ben', c.id)), 'Ben is not')
})

test('documents are cleaned: no scripts, handlers or javascript: links', async () => {
  const d = await make('ann', doc({}, {
    html: '<h1 onclick="x()">Title</h1><script>alert(1)</script><p style="text-align:center;color:red">Hi <b>there</b></p>'
      + '<img src=x onerror=alert(1)><a href="javascript:alert(1)">bad</a><a href="https://example.org">good</a>',
  }))
  assert.equal(d.html, '<h1>Title</h1><p style="text-align: center">Hi <b>there</b></p><a>bad</a>'
    + '<a href="https://example.org" target="_blank" rel="noopener noreferrer">good</a>')
})

test('editing: the owner, or those shared with when it lets them; only the owner shares or deletes', async () => {
  const view = await make('ann', doc({ people: [P.ben.id] }))
  assert.equal((await as('ben')('PATCH', `${T}?id=eq.${view.id}`, { body: { html: '<p>mine now</p>' } })).status, 403, 'view only')

  const d = await make('ann', doc({ people: [P.ben.id], edit: true }))
  const e = await as('ben')('PATCH', `${T}?id=eq.${d.id}`, { body: { html: '<p>Ben was here</p>', rev: 1 } })
  assert.equal(e.status, 200, JSON.stringify(e.body))
  assert.equal(e.body[0].html, '<p>Ben was here</p>')
  assert.equal(e.body[0].rev, 2)
  assert.equal(e.body[0].updated_by, 'Ben Coder')
  assert.equal(e.body[0].owner_id, P.ann.id, 'still Ann\'s')
  assert.equal((await as('ben')('PATCH', `${T}?id=eq.${d.id}`, { body: { share: { everyone: true } } })).status, 403, 'an editor cannot reshare')
  assert.equal((await as('ben')('DELETE', `${T}?id=eq.${d.id}`)).status, 403, 'an editor cannot delete')
  assert.equal((await as('cat')('PATCH', `${T}?id=eq.${d.id}`, { body: { html: '<p>x</p>' } })).body.length, 0, 'someone it is not shared with reaches nothing')

  // A save based on an old copy is refused, not lost over someone's work.
  const stale = await as('ann')('PATCH', `${T}?id=eq.${d.id}`, { body: { html: '<p>old copy</p>', rev: 1 } })
  assert.equal(stale.status, 409)
  assert.match(stale.body.message, /Ben Coder saved a newer version/)

  // Unsharing: Ben no longer sees it.
  assert.equal((await as('ann')('PATCH', `${T}?id=eq.${d.id}`, { body: { share: {} } })).status, 200)
  assert.ok(!(await seen('ben', d.id)))
  assert.equal((await as('ann')('DELETE', T)).status, 400, 'a delete must say which')
  assert.equal((await as('ann')('DELETE', `${T}?id=eq.${d.id}`)).status, 200)
  assert.ok(!(await seen('ann', d.id)))
})

test('guests write nothing; nobody upserts', async () => {
  assert.equal((await as('gus')('POST', T, { body: doc({}) })).status, 403)
  const d = await make('ann', doc({}))
  assert.equal((await as('ann')('POST', T, { body: { ...doc({}), id: d.id }, headers: { Prefer: 'return=representation,resolution=merge-duplicates' } })).status, 403)
})

// ---- guides ----

const EVERYONE = { everyone: true, people: [], groups: [], edit: false }
const change = (key, id, body) => as(key)('PATCH', `${T}?id=eq.${id}`, { body })
async function board(key, row) {
  const r = await as(key)('POST', '/boards', { body: { permanent: false, ...row } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
}

test('a guide: the whole team reads it, but not guests or another team', async () => {
  const d = await make('ann', doc({}))
  assert.equal(d.guide_board, null)
  assert.ok(!(await seen('ben', d.id)))
  const r = await change('ann', d.id, { guide_board: 'programming' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body[0].guide_board, 'programming')
  assert.deepEqual(r.body[0].share, EVERYONE)
  for (const k of ['ben', 'cat', 'boss']) assert.ok(await seen(k, d.id), `${k} sees it`)
  for (const k of ['gus', 'vic']) assert.ok(!(await seen(k, d.id)), `${k} must not see it`)

  // The list the app asks for: guides only, without their text.
  const plain = await make('ann', doc({ everyone: true }))
  const list = await as('ben')('GET', `${T}?kind=eq.doc&guide_board=not.is.null&select=id,title,guide_board`)
  assert.ok(ids(list).includes(d.id))
  assert.ok(!ids(list).includes(plain.id), 'a normal document is not a guide')
  assert.ok(list.body.every((x) => !('html' in x)))

  const made = await make('ann', doc({ people: [P.ben.id], edit: true }, { guide_board: 'business' }))
  assert.deepEqual(made.share, { ...EVERYONE, edit: true }, 'made as a guide: everyone too')
})

test('a guide\'s sharing can\'t be narrowed, only whether they can edit it', async () => {
  const d = await make('ann', doc({}, { guide_board: 'business' }))
  for (const share of [{}, { people: [P.ben.id] }, { everyone: false, groups: ['role:Programming'] }]) {
    const r = await change('ann', d.id, { share })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body[0].share, EVERYONE)
  }
  assert.deepEqual((await change('ann', d.id, { share: { edit: true } })).body[0].share, { ...EVERYONE, edit: true })
  const edited = await change('ben', d.id, { html: '<p>Better steps</p>' })
  assert.equal(edited.status, 200, 'and then they can')
  assert.deepEqual(edited.body[0].share, { ...EVERYONE, edit: true })
})

test('only the owner marks or unmarks a guide', async () => {
  const view = await make('ann', doc({ everyone: true }))
  assert.equal((await change('ben', view.id, { guide_board: 'business' })).status, 403)
  const d = await make('ann', doc({ everyone: true, edit: true }))
  assert.equal((await change('ben', d.id, { guide_board: 'business' })).status, 403, 'nor someone who can edit it')
  assert.equal((await change('ann', d.id, { guide_board: 'business' })).status, 200)
  assert.equal((await change('ben', d.id, { guide_board: null })).status, 403)
  assert.equal((await change('boss', d.id, { guide_board: '' })).status, 403, 'nor an Admin')
})

test('a guide needs one of the team\'s own boards', async () => {
  await board('vic', { id: 'guide-theirs', name: 'Theirs', owner_team: '1234' })
  const d = await make('ann', doc({}))
  for (const id of ['main', 'made-up', 'guide-theirs', { id: 'business' }]) {
    const r = await change('ann', d.id, { guide_board: id })
    assert.equal(r.status, 400, JSON.stringify(id))
    assert.match(r.body.message, /board/)
    assert.equal((await as('ann')('POST', T, { body: doc({}, { guide_board: id }) })).status, 400, JSON.stringify(id))
  }
  assert.ok(!(await seen('ben', d.id)), 'a refused change shares nothing')

  const theirs = await make('vic', doc({}, { guide_board: 'guide-theirs' }))
  assert.equal(theirs.guide_board, 'guide-theirs', 'their own team can')
  assert.equal((await change('vic', theirs.id, { guide_board: 'business' })).status, 400, 'our three boards are ours')
})

test('a renamed board keeps its guides; a deleted one leaves them readable', async () => {
  await board('boss', { id: 'guide-crew', name: 'Crew' })
  const d = await make('ann', doc({}, { guide_board: 'guide-crew' }))
  assert.equal((await as('boss')('PATCH', '/boards?id=eq.guide-crew', { body: { name: 'Pit crew' } })).status, 200)
  assert.equal((await as('ben')('GET', `${T}?id=eq.${d.id}`)).body[0].guide_board, 'guide-crew')

  assert.ok((await as('boss')('DELETE', '/boards?id=eq.guide-crew')).status < 300)
  assert.ok(await seen('ben', d.id))
  const same = await change('ann', d.id, { title: 'Still here', guide_board: 'guide-crew' })
  assert.equal(same.status, 200, 'sending the same board again changes nothing')
  assert.equal((await change('ann', d.id, { guide_board: 'technical' })).body[0].guide_board, 'technical', 'its owner picks another')
})

test('unmarking a guide leaves it shared; then it can be made private', async () => {
  const d = await make('ann', doc({}, { guide_board: 'business' }))
  const off = await change('ann', d.id, { guide_board: '' })
  assert.equal(off.status, 200, JSON.stringify(off.body))
  assert.equal(off.body[0].guide_board, null)
  assert.deepEqual(off.body[0].share, EVERYONE)
  assert.ok(await seen('ben', d.id))
  assert.equal((await change('ann', d.id, { share: {} })).body[0].share.everyone, false)
  assert.ok(!(await seen('ben', d.id)))
})

// ---- photo files ----

async function upload(key, path, type = 'image/jpeg') {
  const res = await fetch(`${h.base}/api/storage/v1/object/office/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${P[key].token}`, 'Content-Type': type }, body: Buffer.from('fake-jpeg-bytes'),
  })
  return res.status
}
async function read(key, path, how = 'authenticated/') {
  const res = await fetch(`${h.base}/api/storage/v1/object/${how}office/${path}`, { headers: key ? { Authorization: `Bearer ${P[key].token}` } : {} })
  return res.status
}

test('photos: files only under your own id, read only by those it is shared with', async () => {
  const path = `${P.ann.id}/a1.jpg`
  assert.equal(await upload('ann', path), 200)
  assert.equal(await upload('ann', `${P.ann.id}/thumb.jpg`), 200)
  assert.equal(await upload('ben', `${P.ann.id}/sneaky.jpg`), 403, 'not under someone else\'s id')
  assert.equal(await upload('ann', `${P.ann.id}/a.txt`, 'text/plain'), 400, 'photos only')
  assert.equal(await upload('gus', `${P.gus.id}/g.jpg`), 403, 'not a guest')

  assert.equal((await as('ben')('POST', T, { body: { kind: 'photo', photo: { path }, share: {} } })).status, 400, 'not someone else\'s file')
  const p = await make('ann', { kind: 'photo', title: 'Robot', caption: 'Week 1', photo: { path, thumb_path: `${P.ann.id}/thumb.jpg`, width: 800, height: 600 }, share: {} })

  assert.equal(await read(null, path, 'public/'), 404, 'never public')
  assert.equal(await read('ann', path, 'public/'), 404, 'never public, even signed in')
  assert.equal(await read(null, path), 401)
  assert.equal(await read('ann', path), 200)
  assert.equal(await read('ann', path, ''), 200, '/object/office/... too')
  assert.equal(await read('ben', path), 404, 'not shared with Ben yet')

  assert.equal((await as('ann')('PATCH', `${T}?id=eq.${p.id}`, { body: { share: { groups: ['role:Programming'] } } })).status, 200)
  assert.equal(await read('ben', path), 200, 'now it is')
  assert.equal(await read('ben', `${P.ann.id}/thumb.jpg`), 200, 'and its thumbnail')
  assert.equal(await read('cat', path), 404)
  assert.equal(await read('vic', path), 404)

  assert.equal((await change('ann', p.id, { guide_board: 'business' })).status, 400, 'a photo is never a guide')
  assert.equal((await as('ann')('POST', T, { body: { kind: 'photo', photo: { path }, share: {}, guide_board: 'business' } })).status, 400)

  assert.equal((await as('ben')('PATCH', `${T}?id=eq.${p.id}`, { body: { caption: 'x' } })).status, 403, 'only the owner edits a photo')
  assert.equal((await as('ann')('DELETE', `${T}?id=eq.${p.id}`)).status, 200)
  assert.equal(await read('ann', path), 404, 'its file goes with it')
})
