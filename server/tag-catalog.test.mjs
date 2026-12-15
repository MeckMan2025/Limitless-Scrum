// Roles come from the team's role list (src/lib/roleCatalog.js).
//
// A PM could store the tag "Admin": it granted nothing, but showed exactly
// like a Co-Founder (shown as Admin). Now any newly given tag outside the
// role list is refused with 400 naming it: on profiles, invitations,
// admin-create-user and `cli.js approve`. Tags held from before stay, and
// those profiles and invitations can still be edited.
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h, db
const P = {}

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = who
}
const tagsOf = async (who) => (await h.rest(P.pm.token, 'GET', `/profiles?id=eq.${who.id}`)).body[0].function_tags
const setTags = (who, tags) => h.rest(P.pm.token, 'PATCH', `/profiles?id=eq.${who.id}`, { body: { function_tags: tags } })
const invite = (body) => h.rest(P.pm.token, 'POST', '/approved_emails', { body })

before(async () => {
  h = await start('scrum-tag-catalog-test-')
  await person('pm', 'pm@example.org', 'Project Manager', 'Paula PM')
  await person('member', 'member@example.org', 'Programming', 'Mo Member')
  await person('legacy', 'legacy@example.org', 'Programming', 'Lee Legacy')
  // A tag from before the role list was enforced, written straight to the
  // database the way an old profile would hold it.
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  db = await import('./db.js')
  await db.pool.query(`update rows set data = jsonb_set(data, '{function_tags}', '["Programming","Business"]') where tbl = 'profiles' and id = $1`, [String(P.legacy.id)])
})
after(async () => { await db?.pool.end(); await h?.stop() })

test('a PM cannot give "Admin" or any tag outside the role list; 400 names it', async () => {
  for (const tags of [['Programming', 'Admin'], ['Programming', 'admin'], ['Programming', 'Captain', 'Admin']]) {
    const r = await setTags(P.member, tags)
    assert.equal(r.status, 400, JSON.stringify(tags))
    for (const t of tags.filter((x) => x !== 'Programming')) assert.match(r.body.message, new RegExp(`"${t}"`), `names ${t}`)
  }
  assert.deepEqual(await tagsOf(P.member), ['Programming'], 'nothing stored')
  // The upsert path too.
  const up = await h.rest(P.pm.token, 'POST', '/profiles?on_conflict=id', {
    body: { id: P.member.id, display_name: 'Mo Member', function_tags: ['Admin'] },
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
  })
  assert.equal(up.status, 400)
})

test('roles from the list are given as before', async () => {
  assert.equal((await setTags(P.member, ['Programming', 'CAD', 'Driver'])).status, 200)
  assert.deepEqual(await tagsOf(P.member), ['Programming', 'CAD', 'Driver'])
})

test('a profile holding an old tag stays editable: it keeps it, or loses it, but gains no new unknown one', async () => {
  assert.equal((await setTags(P.legacy, ['Programming', 'Business', 'CAD'])).status, 200, 'keeps Business, adds CAD')
  assert.equal((await h.rest(P.pm.token, 'PATCH', `/profiles?id=eq.${P.legacy.id}`, { body: { short_bio: 'hi' } })).status, 200, 'other fields')
  assert.equal((await setTags(P.legacy, ['Programming', 'Business', 'Admin'])).status, 400, 'no new unknown tag beside it')
  assert.equal((await setTags(P.legacy, ['CAD'])).status, 200, 'and it can be removed')
  assert.equal((await setTags(P.legacy, ['CAD', 'Business'])).status, 400, 'once removed, it is not given back')
})

test('invitations: only roles from the list; access words are fine; old invitations stay editable', async () => {
  const bad = await invite({ email: 'x1@example.org', role: 'Programming, Admin' })
  assert.equal(bad.status, 400)
  assert.match(bad.body.message, /"Admin"/)
  for (const [i, role] of ['Programming, CAD', 'teammate', 'member', 'guest', 'Guest', 'Programming,teammate'].entries()) {
    assert.equal((await invite({ email: `ok-${i}@example.org`, role })).status, 201, role)
  }
  // An invitation from before, holding an old role.
  const old = (await invite({ email: 'old@example.org', role: 'Programming' })).body[0]
  await db.pool.query(`update rows set data = jsonb_set(data, '{role}', '"Programming,Business"') where tbl = 'approved_emails' and id = $1`, [String(old.id)])
  const patch = (role) => h.rest(P.pm.token, 'PATCH', `/approved_emails?id=eq.${old.id}`, { body: { role } })
  assert.equal((await patch('Programming,Business,CAD')).status, 200, 'keeps Business')
  assert.equal((await patch('Programming,Business,Admin')).status, 400)
  // And signing up from it still works, Business and all.
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'old@example.org', password: 'test-password-1' } })
  assert.equal(s.status, 200)
  const p = await h.rest(s.body.access_token, 'POST', '/profiles', { body: { id: s.body.user.id, display_name: 'Old Invite' } })
  assert.equal(p.status, 201, JSON.stringify(p.body))
  assert.deepEqual(p.body[0].function_tags, ['Programming', 'Business', 'CAD'])
})

test('admin-create-user and cli approve refuse unknown roles too', async () => {
  const make = (email, role) => h.api('POST', '/functions/v1/admin-create-user', { auth: P.pm.token, body: { email, password: 'test-password-1', displayName: 'New Person', role } })
  const r = await make('acu1@example.org', 'Admin')
  assert.equal(r.status, 400)
  assert.match(r.body.error, /"Admin"/)
  assert.equal((await h.api('POST', '/auth/v1/token?grant_type=password', { body: { email: 'acu1@example.org', password: 'test-password-1' } })).status === 200, false, 'no account made')
  assert.equal((await make('acu2@example.org', 'guest')).status, 200)

  assert.throws(() => h.cli('approve', 'cli-bad@example.org', 'Admin'), 'cli approve exits with an error')
  assert.equal((await h.rest(P.pm.token, 'GET', '/approved_emails?email=eq.cli-bad@example.org')).body.length, 0, 'no invitation')
  h.cli('approve', 'cli-ok@example.org', 'Programming')
  assert.equal((await h.rest(P.pm.token, 'GET', '/approved_emails?email=eq.cli-ok@example.org')).body.length, 1)
})

test("positions an Admin added (Settings > Org chart) can be given, on that team only, while they are there", async () => {
  await person('admin', 'admin@example.org', 'Co-Founder', 'Ada Admin')
  await person('visitor', 'visitor@example.org', 'Programming', 'Vee Visitor')
  assert.equal((await h.rest(P.pm.token, 'PATCH', `/profiles?id=eq.${P.visitor.id}`, { body: { team_number: '1234' } })).status, 200)
  const orgChart = async (change) => {
    const r = await h.rest(P.admin.token, 'POST', '/scouting_schedule', {
      body: { id: 'org_chart', data: change }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
    })
    assert.equal(r.status, 201, JSON.stringify(r.body))
  }
  let n = 0
  const account = (role) => h.api('POST', '/functions/v1/admin-create-user', { auth: P.pm.token, body: { email: `own-${++n}@example.org`, password: 'test-password-1', displayName: `Own ${n}`, role } })
  const inviteAs = (role, extra = {}) => invite({ email: `own-inv-${++n}@example.org`, role, ...extra })

  // Not before it is added.
  assert.equal((await setTags(P.member, ['Programming', 'Travel Lead'])).status, 400)
  assert.equal((await inviteAs('Travel Lead')).status, 400)
  assert.equal((await account('Travel Lead')).status, 400)

  await orgChart({ positions: { 'Travel Lead': { desc: 'Buses.' } } })
  assert.equal((await setTags(P.member, ['Programming', 'Travel Lead'])).status, 200)
  assert.deepEqual(await tagsOf(P.member), ['Programming', 'Travel Lead'])
  assert.equal((await inviteAs('Programming, Travel Lead')).status, 201)
  const made = await account('Travel Lead')
  assert.equal(made.status, 200, JSON.stringify(made.body))
  assert.deepEqual(await tagsOf({ id: made.body.userId }), ['Travel Lead'])
  // Who may give roles is as before.
  assert.equal((await h.rest(P.member.token, 'PATCH', `/profiles?id=eq.${P.member.id}`, { body: { function_tags: ['Travel Lead'] } })).status, 403)

  // Another team's people don't get ours.
  assert.equal((await setTags(P.visitor, ['Travel Lead'])).status, 400)
  assert.equal((await inviteAs('Travel Lead', { team_number: '1234' })).status, 400)

  // Reserved names stay refused, even written straight into the document.
  await db.pool.query(`update rows set data = jsonb_set(jsonb_set(data, '{data,positions,FullAccess}', '{}'), '{data,positions,Admin}', '{}') where tbl = 'scouting_schedule' and id = 'org_chart'`)
  for (const name of ['FullAccess', 'Admin']) {
    assert.equal((await setTags(P.member, ['Programming', 'Travel Lead', name])).status, 400, `${name}: profile`)
    assert.equal((await inviteAs(name)).status, 400, `${name}: invitation`)
    assert.equal((await account(name)).status, 400, `${name}: new account`)
  }

  // Once deleted it isn't given any more; someone who has it keeps it until it is removed.
  await orgChart({ positions: { 'Travel Lead': null } })
  assert.equal((await setTags(P.member, ['Programming', 'Travel Lead', 'CAD'])).status, 200, 'already held')
  assert.equal((await setTags(P.legacy, ['CAD', 'Travel Lead'])).status, 400)
  assert.equal((await inviteAs('Travel Lead')).status, 400)
  assert.equal((await account('Travel Lead')).status, 400)
})
