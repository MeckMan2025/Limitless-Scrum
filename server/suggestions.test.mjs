// Suggestions (suggestionRules.js): priority is an approver's, the text is
// its author's (while pending or approved) or an approver's, and an edit is
// stamped. Against a real server and a throwaway PostgreSQL.
//   npm run test:server:db

import { test, before, after } from 'node:test'
import pg from 'pg'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const T = '/suggestions'

async function person(key, email, roles, name) {
  const who = await h.signup(email, roles)
  const r = await h.rest(who.token, 'POST', '/profiles', { body: { id: who.id, display_name: name } })
  assert.equal(r.status, 201, `profile ${key}`)
  P[key] = { ...who, name }
}
const suggest = async (who, text, extra = {}) => {
  const r = await h.rest(P[who].token, 'POST', T, { body: { id: `s-${Math.random().toString(36).slice(2)}`, author: P[who].name, text, ...extra } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  return r.body[0]
}
const patch = (who, id, body, headers) => h.rest(P[who].token, 'PATCH', `${T}?id=eq.${id}`, { body, headers })
const row = async (id) => (await h.rest(P.cof.token, 'GET', `${T}?id=eq.${id}`)).body[0]

before(async () => {
  h = await start('scrum-suggest-test-')
  await person('cof', 'cof@example.org', 'Co-Founder', 'Cy Founder')
  await person('pm', 'pm@example.org', 'Project Manager', 'Paula PM')
  await person('ana', 'ana@example.org', 'Programming', 'Ana Author')
  await person('ben', 'ben@example.org', 'Programming', 'Ben Other')
})
after(async () => { await h?.stop() })

test('a new suggestion: author_id from the sign-in, no priority or edit stamps from a member', async () => {
  const s = await suggest('ana', 'Dark mode', { author_id: P.ben.id, edited_at: '2020-01-01', edited_by: 'Forged' })
  assert.equal(s.author_id, P.ana.id)
  assert.equal(s.edited_at, undefined)
  assert.equal(s.edited_by, undefined)
  const r = await h.rest(P.ana.token, 'POST', T, { body: { id: 's-prio', author: 'Ana Author', text: 'Me first', priority: 1 } })
  assert.equal(r.status, 403, 'a member cannot give their own idea a priority')
})

test('only an approver sets priority, 1 to 5, on approval and later (S15)', async () => {
  const s = await suggest('ana', 'Bigger buttons')
  assert.equal((await patch('pm', s.id, { priority: 1 })).status, 403, 'a lead who is not an approver')
  assert.equal((await patch('ana', s.id, { priority: 1 })).status, 403, 'the author')
  for (const bad of [0, 6, 2.5, 'high']) assert.equal((await patch('cof', s.id, { priority: bad })).status, 400, String(bad))
  const ok = await patch('cof', s.id, { status: 'approved', priority: 2 })
  assert.equal(ok.status, 200)
  assert.equal((await row(s.id)).priority, 2)
  assert.equal((await patch('cof', s.id, { priority: '4' })).status, 200, 'editable later')
  assert.equal((await row(s.id)).priority, 4)
  assert.equal((await patch('cof', s.id, { priority: null })).status, 200, 'and can be cleared')
  assert.equal((await row(s.id)).priority, null)
  // The Prefer trick and an upsert onto it get the same check.
  const up = await h.rest(P.ana.token, 'POST', T, { body: { id: s.id, priority: 1 }, headers: { Prefer: 'return=representation,resolution=merge-duplicates,x-ignore-duplicates' } })
  assert.equal(up.status, 403)
  assert.equal((await row(s.id)).priority, null)
})

test('the author edits while pending or approved; an approver edits any; marked edited (S16)', async () => {
  const s = await suggest('ana', 'Calendar sync')
  assert.equal((await patch('ben', s.id, { text: 'Hijacked' })).status, 403, 'not someone else')
  assert.equal((await patch('pm', s.id, { text: 'Lead rewrite' })).status, 403, 'not a lead who is not an approver')
  const e = await patch('ana', s.id, { text: '  Calendar sync with Google  ', edited_by: 'Forged' })
  assert.equal(e.status, 200)
  let now = await row(s.id)
  assert.equal(now.text, 'Calendar sync with Google')
  assert.equal(now.edited_by, 'Ana Author')
  assert.ok(now.edited_at)
  assert.equal((await patch('cof', s.id, { status: 'approved', priority: 3 })).status, 200)
  assert.equal((await patch('ana', s.id, { text: 'Calendar sync with Google and Outlook' })).status, 200, 'approved: still the author\'s')
  assert.equal((await patch('ana', s.id, { text: '   ' })).status, 400, 'not empty')
  assert.equal((await patch('ana', s.id, { text: 'x'.repeat(5001) })).status, 400, 'not too long')
  assert.equal((await patch('cof', s.id, { status: 'denied' })).status, 200)
  assert.equal((await patch('ana', s.id, { text: 'Please reconsider' })).status, 403, 'denied: no longer')
  assert.equal((await patch('cof', s.id, { text: 'Calendar sync (Google only)' })).status, 200, 'an approver edits any')
  now = await row(s.id)
  assert.equal(now.text, 'Calendar sync (Google only)')
  assert.equal(now.edited_by, 'Cy Founder')
  // Status changes and replies are not edits.
  const t = await suggest('ana', 'Plain one')
  await patch('cof', t.id, { status: 'approved', reply: 'Nice' })
  assert.equal((await row(t.id)).edited_at, undefined)
})

test('an older suggestion with no author_id: its author is the name on its team', async () => {
  // A row from before author_id was stamped, written straight to the store.
  const { default: pg } = await import('pg')
  const db = new pg.Client({ host: h.env.PGHOST, port: Number(h.env.PGPORT), user: h.env.PGUSER, database: h.env.PGDATABASE })
  await db.connect()
  await db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)', ['suggestions', 's-old', { id: 's-old', author: 'Ana Author', text: 'Old idea', status: 'pending' }])
  await db.end()
  assert.equal((await h.rest(P.cof.token, 'PATCH', `${T}?id=eq.s-old`, { body: { author_id: P.ben.id } })).status, 200)
  assert.equal((await row('s-old')).author_id, undefined, 'author_id is never taken from a request')
  assert.equal((await patch('ben', 's-old', { text: 'Ben was here' })).status, 403)
  assert.equal((await patch('ana', 's-old', { text: 'Old idea, clearer' })).status, 200, 'Ana, by her name on her team')
  assert.equal((await row('s-old')).text, 'Old idea, clearer')
})

test('a filter reaching someone else\'s suggestion refuses the whole edit', async () => {
  const mine = await suggest('ana', 'Mine A')
  const theirs = await suggest('ben', 'Theirs B')
  const r = await h.rest(P.ana.token, 'PATCH', `${T}?id=in.(${mine.id},${theirs.id})`, { body: { text: 'Both' } })
  assert.equal(r.status, 403)
  assert.equal((await row(mine.id)).text, 'Mine A')
  assert.equal((await row(theirs.id)).text, 'Theirs B')
})

test('a suggestion sent as the page sends it (no status) starts pending, and the Ideas panel lists it and older ones with none', async () => {
  // SuggestionsView posts { id, author, text, team_number } with no status.
  const s = await suggest('ana', 'Bring spare bumpers')
  assert.equal(s.status, 'pending')
  assert.equal((await row(s.id)).status, 'pending')
  // A row from before, stored with no status, still counts as waiting.
  const old = `s-old-${Date.now()}`
  const db = new pg.Client({ host: '127.0.0.1', port: Number(h.env.PGPORT), user: 'scrum', database: 'postgres' })
  await db.connect()
  await db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)', ['suggestions', old, { id: old, author: P.ana.name, text: 'From before', created_at: new Date().toISOString() }])
  await db.end()
  // The Ideas panel's own query (useIdeasPanel.jsx), as the Co-Founder.
  const panel = (await h.rest(P.cof.token, 'GET', `${T}?team_number=is.null&or=(status.is.null,status.eq.pending)&order=created_at.desc&limit=20&select=id,author,text,created_at`)).body
  const ids = panel.map((x) => x.id)
  assert.ok(ids.includes(s.id), 'the new one')
  assert.ok(ids.includes(old), 'the one with no status')
  // Reviewed from the bell: it leaves the panel.
  assert.equal((await patch('cof', s.id, { status: 'approved' })).status, 200)
  const after = (await h.rest(P.cof.token, 'GET', `${T}?team_number=is.null&or=(status.is.null,status.eq.pending)&select=id`)).body.map((x) => x.id)
  assert.ok(!after.includes(s.id))
})
