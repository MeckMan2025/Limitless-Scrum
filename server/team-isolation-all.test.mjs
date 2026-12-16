// Every team-owned table belongs to its team (server/teamScope.js), over REST
// and realtime, with the special cases Andrew chose for 1.8.0:
//   - alliance hubs and their chats: both teams in the hub;
//   - daily pulse: the person and their team's leads;
//   - visiting teams' survey answers and the "interested teams" list: our
//     Co-Founders;
//   - shared logins (team_accounts): your own team's; all for our admins;
//   - push and APNs tokens: their owner's (our admins may remove them);
//   - profiles: another team's show only id, name, team and avatar;
//   - polls and announcements: "your team" is the same one everywhere.
// (tasks, suggestions, requests and attendance: team-isolation.test,
// attendance-team.test.)
//
// Needs Postgres (see test-harness.mjs): npm run test:server:db

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './test-harness.mjs'

let h
const P = {}
const as = (k) => (method, path, opts) => h.rest(P[k].token, method, path, opts)
const ids = (r) => (Array.isArray(r.body) ? r.body.map((x) => x.id).sort() : r.body)

async function visitor(key, email, role, team, name) {
  assert.equal((await as('lead')('POST', '/approved_emails', { body: { email, role, team_number: team } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email, password: 'test-password-1' } })
  assert.ok(s.body.access_token, JSON.stringify(s.body))
  P[key] = { token: s.body.access_token, id: s.body.user.id, name }
  assert.equal((await as(key)('POST', '/profiles', { body: { id: P[key].id, display_name: name } })).status, 201)
}

before(async () => {
  h = await start('scrum-team-isolation-all-test-')
  for (const [k, roles, name] of [['lead', 'Co-Founder', 'Lena Lead'], ['ben', 'Programming', 'Ben Member'], ['cara', 'CAD', 'Cara Member']]) {
    P[k] = { ...(await h.signup(`${k}@example.org`, roles)), name }
    assert.equal((await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: name } })).status, 201)
  }
  await visitor('vic', 'vic@example.org', 'Team Lead', '1234', 'Vic Visitor')
  await visitor('zed', 'zed@example.org', 'Team Lead', '5555', 'Zed Stranger')
})
after(async () => { await h?.stop() })

// Their own team's, and nobody else's.
// scheduled_notifications too, but a row needs its team's event (scheduledRule.js):
// notify.test.mjs, "reminder rows: each team's own".
const OWN_TEAM = {
  boards: 'owner_team', considered_teams: 'owner_team', request_reminders: 'team_number',
  absence_notices: 'team_number', standing_notices: 'team_number', cleanup_assignments: 'team_number',
  calendar_events: 'team_number', calendar_birthday_reactions: 'team_number',
  design_matrices: 'team_number', announcements: 'team_number', announcement_votes: 'team_number',
  fun_quotes: 'team_number', season_photos: 'team_number', expense_log: 'team_number',
  outreach_log: 'team_number', past_members: 'team_number', messages: 'team_number',
}

for (const [table, col] of Object.entries(OWN_TEAM)) {
  test(`${table}: each team reads, changes and deletes only its own`, async () => {
    const ours = `${table}-ours`
    const made = await as('lead')('POST', `/${table}`, { body: { id: ours, note: 'ours' } })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    // The visitor: ours is as good as not there.
    assert.deepEqual(ids(await as('vic')('GET', `/${table}?id=eq.${ours}`)), [], 'by id')
    assert.deepEqual(ids(await as('vic')('GET', `/${table}?${col}=is.null`)), [], 'filtered to ours')
    assert.deepEqual(ids(await as('vic')('PATCH', `/${table}?id=eq.${ours}`, { body: { note: 'theirs now' } })), [], 'patch')
    assert.deepEqual(ids(await as('vic')('DELETE', `/${table}?id=eq.${ours}`)), [], 'delete')
    assert.equal((await as('vic')('POST', `/${table}`, { body: { id: `${table}-x`, [col]: '9082' } })).status, 403, 'into ours')
    assert.equal((await as('vic')('POST', `/${table}`, { body: { id: ours, note: 'over' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403, 'upsert onto ours')
    // Theirs: stamped with their team, theirs alone.
    const theirs = await as('vic')('POST', `/${table}`, { body: { id: `${table}-theirs`, note: 'theirs' } })
    assert.equal(theirs.status, 201, JSON.stringify(theirs.body))
    assert.equal(theirs.body[0][col], '1234', 'stamped')
    assert.deepEqual(ids(await as('ben')('GET', `/${table}?id=eq.${table}-theirs`)), [], 'home does not see theirs')
    assert.deepEqual(ids(await as('zed')('GET', `/${table}?id=eq.${table}-theirs`)), [], 'nor a third team')
    assert.equal((await as('vic')('PATCH', `/${table}?id=eq.${table}-theirs`, { body: { [col]: null } })).status, 403, 'not moved to us')
    // Ours, still ours, still whole.
    assert.equal((await as('ben')('GET', `/${table}?id=eq.${ours}`)).body[0]?.note, 'ours')
    assert.deepEqual(ids(await as('vic')('DELETE', `/${table}?id=eq.${table}-theirs`)), [`${table}-theirs`])
  })
}

test('alliance hubs and their chats: both teams in the hub, nobody else', async () => {
  const hub = await as('lead')('POST', '/alliance_hubs', { body: { id: 'hub-1', team1: '1234', team2: '9082' } })
  assert.equal(hub.status, 201, JSON.stringify(hub.body))
  assert.deepEqual(ids(await as('vic')('GET', '/alliance_hubs?id=eq.hub-1')), ['hub-1'], 'the partner team sees it')
  assert.deepEqual(ids(await as('zed')('GET', '/alliance_hubs?id=eq.hub-1')), [], 'a third team does not')
  assert.deepEqual(ids(await as('vic')('PATCH', '/alliance_hubs?id=eq.hub-1', { body: { team2: '5555' } })), [], 'only its maker changes it')
  // Its chat: both teams post and read; a third team neither.
  const ourMsg = await as('ben')('POST', '/messages', { body: { id: 'h-ours', channel: 'alliance-hub-1', content: 'from us' } })
  assert.equal(ourMsg.status, 201, JSON.stringify(ourMsg.body))
  assert.equal((await as('vic')('POST', '/messages', { body: { id: 'h-theirs', channel: 'alliance-hub-1', content: 'from them' } })).status, 201)
  assert.deepEqual(ids(await as('vic')('GET', '/messages?channel=eq.alliance-hub-1')), ['h-ours', 'h-theirs'])
  assert.deepEqual(ids(await as('ben')('GET', '/messages?channel=eq.alliance-hub-1')), ['h-ours', 'h-theirs'])
  assert.deepEqual(ids(await as('zed')('GET', '/messages?channel=eq.alliance-hub-1')), [])
  assert.equal((await as('zed')('POST', '/messages', { body: { id: 'h-zed', channel: 'alliance-hub-1', content: 'let me in' } })).status, 403)
  // Who reads a message is the server's to say: a forged hub_teams goes.
  const forged = await as('zed')('POST', '/messages', { body: { id: 'z-forged', channel: 'all', content: 'hi', hub_teams: ['9082'] } })
  assert.equal(forged.status, 201)
  assert.deepEqual(ids(await as('ben')('GET', '/messages?id=eq.z-forged')), [], 'not delivered to us')
  assert.equal((await as('vic')('PATCH', '/messages?id=eq.h-theirs', { body: { hub_teams: ['5555'] } })).status, 403)
  // Our team chat stays ours.
  assert.equal((await as('ben')('POST', '/messages', { body: { id: 'chat-ours', channel: 'all', content: 'team only' } })).status, 201)
  assert.deepEqual(ids(await as('vic')('GET', '/messages?id=eq.chat-ours')), [])
})

test('daily pulse: the person and their own team\'s leads', async () => {
  const mine = await as('ben')('POST', '/daily_pulse', { body: { id: 'pulse-ben', mood: 3, pulse_date: '2026-12-10' } })
  assert.equal(mine.status, 201, JSON.stringify(mine.body))
  assert.equal(mine.body[0].user_id, P.ben.id, 'stamped with its owner')
  assert.deepEqual(ids(await as('ben')('GET', '/daily_pulse')), ['pulse-ben'])
  assert.deepEqual(ids(await as('cara')('GET', '/daily_pulse')), [], 'another member: no')
  assert.deepEqual(ids(await as('lead')('GET', '/daily_pulse')), ['pulse-ben'], 'a lead: yes')
  assert.deepEqual(ids(await as('vic')('GET', '/daily_pulse')), [], "another team's lead: no")
  assert.deepEqual(ids(await as('lead')('PATCH', '/daily_pulse?id=eq.pulse-ben', { body: { mood: 1 } })), [], 'a lead reads, not rewrites')
  assert.equal((await as('cara')('POST', '/daily_pulse', { body: { id: 'pulse-fake', user_id: P.ben.id, mood: 1 } })).status, 403, 'not as someone else')
})

test("visiting teams' survey answers and the interested-teams list: our Co-Founders read them", async () => {
  assert.equal((await as('vic')('POST', '/team_survey_responses', { body: { id: 'survey-v', answer: 'great' } })).status, 201)
  assert.deepEqual(ids(await as('lead')('GET', '/team_survey_responses')), ['survey-v'], 'a home Co-Founder')
  assert.deepEqual(ids(await as('ben')('GET', '/team_survey_responses')), [], 'a home member')
  assert.deepEqual(ids(await as('zed')('GET', '/team_survey_responses')), [], 'another team')
  assert.deepEqual(ids(await as('vic')('GET', '/team_survey_responses')), ['survey-v'], 'their own')
  assert.equal((await as('ben')('POST', '/interested_teams', { body: { id: 'int-1', team_number: '' , name: 'Team 7777' } })).status, 201, 'anyone may add')
  assert.deepEqual(ids(await as('ben')('GET', '/interested_teams')), [], 'but not read')
  assert.deepEqual(ids(await as('lead')('GET', '/interested_teams')), ['int-1'])
})

test("shared logins: your own team's; all for our account admins", async () => {
  assert.equal((await as('lead')('POST', '/team_accounts', { body: { id: 'ta-1234', user_id: P.vic.id, team_number: '1234', full_access: true } })).status, 201)
  assert.deepEqual(ids(await as('vic')('GET', '/team_accounts')), ['ta-1234'])
  assert.deepEqual(ids(await as('zed')('GET', '/team_accounts')), [], 'another team')
  assert.deepEqual(ids(await as('ben')('GET', '/team_accounts')), [], 'a home member')
  assert.deepEqual(ids(await as('lead')('GET', '/team_accounts')), ['ta-1234'], 'our admin')
})

test('push and APNs tokens: their owner\'s; our admins may remove them', async () => {
  for (const table of ['push_subscriptions', 'apns_tokens']) {
    const made = await as('ben')('POST', `/${table}`, { body: { id: `${table}-ben`, token: 'secret-endpoint' } })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    assert.equal(made.body[0].user_id, P.ben.id)
    assert.deepEqual(ids(await as('cara')('GET', `/${table}`)), [], `${table}: another member`)
    assert.deepEqual(ids(await as('lead')('GET', `/${table}`)), [], `${table}: not even an admin reads it`)
    assert.equal((await as('cara')('POST', `/${table}`, { body: { id: `${table}-fake`, user_id: P.ben.id } })).status, 403)
    assert.deepEqual(ids(await as('cara')('DELETE', `/${table}?user_id=eq.${P.ben.id}`)), [])
    assert.deepEqual(ids(await as('lead')('DELETE', `/${table}?user_id=eq.${P.ben.id}`)), [`${table}-ben`], 'our admin removes a member\'s')
  }
})

test("profiles: another team's show only who and which team, and no filter can probe the rest", async () => {
  const seen = (await as('vic')('GET', `/profiles?id=eq.${P.lead.id}`)).body[0]
  assert.deepEqual(Object.keys(seen).sort(), ['display_name', 'id', 'team_number'].filter((k) => k in seen).sort())
  assert.equal(seen.display_name, 'Lena Lead')
  assert.equal(seen.function_tags, undefined)
  assert.deepEqual(ids(await as('vic')('GET', `/profiles?function_tags=cs.{Co-Founder}`)), [], 'a filter on a hidden column finds nothing')
  assert.deepEqual(ids(await as('vic')('GET', `/profiles?select=email&id=eq.${P.ben.id}`)).length, 1)
  assert.equal((await as('vic')('GET', `/profiles?select=email&id=eq.${P.ben.id}`)).body[0].email, undefined, 'no email')
  // Their own team, and ours to us: whole.
  assert.ok((await as('vic')('GET', `/profiles?id=eq.${P.vic.id}`)).body[0].function_tags)
  assert.ok((await as('ben')('GET', `/profiles?id=eq.${P.lead.id}`)).body[0].function_tags)
})

test('realtime: a visitor hears their own team and their hub, and only the public part of our profiles', async () => {
  const { RealtimeClient } = await import('../node_modules/@supabase/realtime-js/dist/main/index.js')
  const client = new RealtimeClient(`${h.base.replace(/^http/, 'ws')}/api/realtime/v1`, { params: { apikey: 'anon' } })
  await client.setAuth(P.vic.token)
  const got = []
  let wake = () => {}
  const ch = client.channel(`iso-all-${Math.random()}`)
  for (const table of ['messages', 'daily_pulse', 'fun_quotes', 'profiles']) ch.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => { got.push(p); wake() })
  await new Promise((ok, fail) => ch.subscribe((s) => (s === 'SUBSCRIBED' ? ok() : (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') && fail(new Error(s)))))
  try {
    await as('ben')('POST', '/messages', { body: { id: 'rt-chat-ours', channel: 'all', content: 'ours' } })
    await as('ben')('POST', '/fun_quotes', { body: { id: 'rt-quote-ours', text: 'ours' } })
    await as('ben')('POST', '/daily_pulse', { body: { id: 'rt-pulse-ben', mood: 4 } })
    await as('ben')('POST', '/messages', { body: { id: 'rt-hub', channel: 'alliance-hub-1', content: 'to the hub' } })
    await as('ben')('PATCH', `/profiles?id=eq.${P.ben.id}`, { body: { short_bio: 'secret bio' } })
    await as('vic')('POST', '/fun_quotes', { body: { id: 'rt-quote-theirs', text: 'theirs' } })
    await new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('the last event never came')), 10000)
      const check = () => { if (got.some((p) => p.new?.id === 'rt-quote-theirs')) { clearTimeout(t); ok() } }
      wake = check; check()
    })
    const heard = got.map((p) => p.new?.id ?? p.old?.id)
    assert.ok(heard.includes('rt-hub'), 'the hub chat')
    for (const id of ['rt-chat-ours', 'rt-quote-ours', 'rt-pulse-ben']) assert.ok(!heard.includes(id), `not ${id}`)
    const prof = got.find((p) => p.table === 'profiles' && p.new?.id === P.ben.id)
    assert.ok(prof, 'our profile change is heard')
    assert.equal(JSON.stringify(prof).includes('secret bio'), false, 'but only its public part')
  } finally {
    client.disconnect()
  }
})

test('a team login whose profile lacks its team still sees only its own polls and announcements', async () => {
  const email = 'team1234@teams.radical'
  await visitor('tl', email, 'Team', '1234', 'Team 1234')
  Object.assign(process.env, { PGHOST: h.env.PGHOST, PGPORT: h.env.PGPORT, PGUSER: h.env.PGUSER, PGDATABASE: h.env.PGDATABASE })
  const db = await import('./db.js')
  await db.pool.query("update rows set data = data - 'team_number' where tbl = 'profiles' and id = $1", [String(P.tl.id)])
  assert.equal((await as('lead')('POST', '/polls', { body: { question: 'Ours?', options: ['Yes', 'No'] } })).status, 201)
  assert.equal((await as('lead')('POST', '/home_announcements', { body: { body: 'Ours only', audience: { everyone: true } } })).status, 201)
  assert.deepEqual((await as('tl')('GET', '/polls')).body, [], 'no home polls')
  assert.deepEqual((await as('tl')('GET', '/home_announcements')).body, [], 'no home announcements')
  await db.pool.end()
})

test('an upsert may only be keyed on the columns the app uses (defence in depth)', async () => {
  for (const [path, body] of [
    ['/scouting_schedule?on_conflict=created_at', { created_at: '2026-01-01', data: {} }],
    ['/profiles?on_conflict=display_name', { display_name: 'Lena Lead', short_bio: 'x' }],
    ['/tasks?on_conflict=title', { title: 'x' }],
    ['/absence_notices?on_conflict=username', { username: 'Ben Member' }],
  ]) {
    const r = await as('ben')('POST', path, { body, headers: { Prefer: 'resolution=merge-duplicates' } })
    assert.equal(r.status, 400, `${path}: ${r.status}`)
  }
  // The app's own keys still work.
  const ok = await as('ben')('POST', '/absence_notices?on_conflict=username,meeting_date,team_number', {
    body: { username: 'Ben Member', meeting_date: '2026-12-20', reason: 'x' }, headers: { Prefer: 'resolution=merge-duplicates' } })
  assert.equal(ok.status, 201)
  assert.equal((await as('ben')('POST', '/fun_quotes?on_conflict=id', { body: { id: 'q-by-id', text: 'x' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 201, 'id always')
})

test("shared documents: each team its own copy, ours under the plain ids", async () => {
  const save = (who, id, data) => as(who)('POST', '/scouting_schedule', { body: { id, data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' } })
  assert.equal((await save('lead', 'feature_switches', { calendar: true })).status, 201, 'ours')
  const theirs = await save('vic', 'feature_switches@1234', { calendar: false })
  assert.equal(theirs.status, 201, JSON.stringify(theirs.body))
  assert.equal(theirs.body[0].team_number, '1234', 'their copy carries their team')
  // Nobody writes another team's copy, nor ours from outside.
  assert.equal((await save('vic', 'feature_switches', { calendar: false })).status, 403, 'a visitor and ours')
  assert.equal((await save('lead', 'feature_switches@1234', { x: 1 })).status, 403, 'us and theirs')
  assert.equal((await save('zed', 'feature_switches@1234', { x: 1 })).status, 403, 'a third team and theirs')
  assert.equal((await save('lead', 'feature_switches@9082', { x: 1 })).status, 403, 'ours have one spelling, the plain id')
  // Each reads its own; ours keeps its value.
  assert.deepEqual(ids(await as('vic')('GET', '/scouting_schedule?id=eq.feature_switches')), [], 'they do not read ours')
  assert.deepEqual(ids(await as('ben')('GET', '/scouting_schedule?id=eq.feature_switches@1234')), [], 'we do not read theirs')
  assert.equal((await as('vic')('GET', '/scouting_schedule?id=eq.feature_switches@1234&team_number=eq.1234')).body[0]?.data?.calendar, false)
  assert.equal((await as('ben')('GET', '/scouting_schedule?id=eq.feature_switches&team_number=is.null')).body[0]?.data?.calendar, true)
  // Within their team, the same rules: a lead's settings, a member's own contract.
  assert.equal((await as('lead')('POST', '/approved_emails', { body: { email: 'val@example.org', role: 'Programming', team_number: '1234' } })).status, 201)
  const s = await h.api('POST', '/auth/v1/signup', { body: { email: 'val@example.org', password: 'test-password-1' } })
  P.val = { token: s.body.access_token, id: s.body.user.id }
  assert.equal((await as('val')('POST', '/profiles', { body: { id: P.val.id, display_name: 'Val Visitor' } })).status, 201)
  assert.equal((await save('val', 'feature_switches@1234', { x: 1 })).status, 403, "their member isn't their lead")
  assert.equal((await save('val', `team_contract_v1::${P.val.id}@1234`, { answers: {} })).status, 201, 'their own contract')
  assert.equal((await save('val', `team_contract_v1::${P.vic.id}@1234`, { answers: {} })).status, 403, "not someone else's")
})

test("a change's filters can't test what another team's profile hides (review: Security-2)", async () => {
  const same = async (who, a, b, what) => {
    const [x, y] = [await as(who)('PATCH', a, { body: { short_bio: 'x' } }), await as(who)('PATCH', b, { body: { short_bio: 'x' } })]
    assert.deepEqual([x.status, x.body], [y.status, y.body], what)
  }
  const lead = `/profiles?id=eq.${P.lead.id}`
  // A visitor: roles and email of ours answer alike, true or not.
  await same('vic', `${lead}&function_tags=cs.{Co-Founder}`, `${lead}&function_tags=cs.{Programming}`, 'roles')
  await same('vic', `${lead}&email=like.lea*`, `${lead}&email=like.zzz*`, 'email')
  await same('vic', `${lead}&or=(email.like.lea*,id.eq.x)`, `${lead}&or=(email.like.zzz*,id.eq.x)`, 'inside or=()')
  // Ours the other way round: a member of ours, a visitor's hidden fields.
  const vic = `/profiles?id=eq.${P.vic.id}`
  await same('ben', `${vic}&function_tags=cs.{Team Lead}`, `${vic}&function_tags=cs.{Programming}`, "a visitor's roles, from ours")
  await same('lead', `${vic}&email=like.vic*`, `${vic}&email=like.zzz*`, "a visitor's email, even from our admin")
  // Within a team the filters still work as before.
  const mine = await as('ben')('PATCH', `/profiles?id=eq.${P.ben.id}&function_tags=cs.{Programming}`, { body: { short_bio: 'mine' } })
  assert.equal(mine.status, 200)
  assert.equal(mine.body[0]?.short_bio, 'mine')
  assert.equal((await as('lead')('GET', `/profiles?id=eq.${P.lead.id}`)).body[0].short_bio ?? null, null, 'ours untouched')
})

test("a hub message is its author's to change; the author or their team's leads delete it (review: Security-2)", async () => {
  await visitor('vim', 'vim@example.org', 'Programming', '1234', 'Vim Visitor')
  const post = (who, id, content) => as(who)('POST', '/messages', { body: { id, channel: 'alliance-hub-1', content, sender: P[who].name, user_id: P.lead.id } })
  for (const [who, id] of [['ben', 'hx-ben'], ['vim', 'hx-vim'], ['vim', 'hx-vim2'], ['ben', 'hx-ben2']]) {
    const r = await post(who, id, `from ${who}`)
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body[0].user_id, P[who].id, 'the author is stamped, whatever the body says')
  }
  const content = async (id) => (await as('lead')('GET', `/messages?id=eq.${id}`)).body[0]?.content
  // Another team in the hub can't rewrite or delete ours, nor we theirs.
  assert.deepEqual((await as('vic')('PATCH', '/messages?id=eq.hx-ben', { body: { content: 'rewritten', sender: 'Ben Member' } })).body, [], 'their lead, our message')
  assert.deepEqual((await as('vic')('DELETE', '/messages?id=eq.hx-ben')).body, [], 'nor delete it')
  assert.deepEqual((await as('lead')('PATCH', '/messages?id=eq.hx-vim', { body: { content: 'rewritten' } })).body, [], 'our lead, their message')
  assert.deepEqual((await as('lead')('DELETE', '/messages?id=eq.hx-vim')).body, [], 'nor delete it')
  assert.equal(await content('hx-ben'), 'from ben')
  assert.equal(await content('hx-vim'), 'from vim')
  // Within a team: not another member's to change; the team's lead deletes it.
  assert.deepEqual((await as('cara')('PATCH', '/messages?id=eq.hx-ben', { body: { content: 'cara was here' } })).body, [], "a teammate can't change it")
  assert.deepEqual((await as('cara')('DELETE', '/messages?id=eq.hx-ben')).body, [], "nor delete it")
  assert.deepEqual((await as('vic')('PATCH', '/messages?id=eq.hx-vim', { body: { content: 'lead edit' } })).body, [], "their lead can't change it either")
  assert.equal((await as('vic')('DELETE', '/messages?id=eq.hx-vim2')).body.length, 1, 'their lead deletes their own team\'s')
  assert.equal((await as('lead')('DELETE', '/messages?id=eq.hx-ben2')).body.length, 1, 'our lead deletes ours')
  // The author changes and deletes their own, but can't hand it to someone else.
  assert.equal((await as('ben')('PATCH', '/messages?id=eq.hx-ben', { body: { content: 'edited' } })).body[0]?.content, 'edited')
  assert.equal((await as('ben')('PATCH', '/messages?id=eq.hx-ben', { body: { user_id: P.vim.id } })).status, 403)
  assert.equal((await as('vim')('DELETE', '/messages?id=eq.hx-vim')).body.length, 1)
})

test("a message's sender is the poster's own name, kept on every change; the team's chat is its author's (PM)", async () => {
  const say = (who, id, body = {}) => as(who)('POST', '/messages', { body: { id, channel: 'all', content: `from ${who}`, ...body }, headers: { Prefer: 'return=representation' } })
  const get = async (id) => (await as('lead')('GET', `/messages?id=eq.${id}`)).body[0]
  // Posted under your own name, whatever the body says: team chat and hub chat alike.
  assert.equal((await say('ben', 'tc-ben', { sender: 'Lena Lead' })).body[0].sender, 'Ben Member')
  assert.equal((await say('cara', 'tc-cara')).body[0].sender, 'Cara Member')
  assert.equal((await as('vic')('POST', '/messages', { body: { id: 'hs-vic', channel: 'alliance-hub-1', content: 'hi', sender: 'Lena Lead' }, headers: { Prefer: 'return=representation' } })).body[0].sender, 'Vic Visitor')
  // Not renamed later, by its author or anyone, nor by an upsert onto it.
  assert.equal((await as('ben')('PATCH', '/messages?id=eq.tc-ben', { body: { sender: 'Lena Lead' } })).status, 403)
  assert.equal((await as('vic')('PATCH', '/messages?id=eq.hs-vic', { body: { sender: 'Lena Lead', content: 'x' } })).status, 403)
  assert.equal((await as('lead')('POST', '/messages', { body: { id: 'tc-ben', channel: 'all', content: 'mine now' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403)
  assert.equal((await get('tc-ben')).sender, 'Ben Member')
  assert.equal((await as('ben')('PATCH', '/messages?id=eq.tc-ben', { body: { sender: 'Ben Member', content: 'edited' } })).status, 200, 'its own name is no change')
  // The team's chat: only the author edits.
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { content: 'cara was here' } })).status, 403, 'a teammate')
  assert.equal((await as('lead')('PATCH', '/messages?id=eq.tc-ben', { body: { content: 'lead edit' } })).status, 403, 'a lead')
  assert.equal((await get('tc-ben')).content, 'edited')
  // ...but a teammate may mark it seen, as themselves only (QuickChat's read receipts).
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member'] } })).status, 200)
  assert.equal((await as('lead')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member', 'Lena Lead'] } })).status, 200)
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member', 'Lena Lead', 'Zed Stranger'] } })).status, 403, 'not for someone else')
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member'] } })).status, 403, 'nor taking anyone off')
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member', 'Lena Lead', 'Cara Member'], content: 'sneaky' } })).status, 403, 'nor anything else with it')
  assert.deepEqual((await get('tc-ben')).seen_by, ['Cara Member', 'Lena Lead'])
  // Its updated_at is the server's, whatever a read receipt sends (Security-2).
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-ben', { body: { seen_by: ['Cara Member', 'Lena Lead', 'Cara Member'], updated_at: '1999-01-01T00:00:00Z' } })).status, 403, 'not with a date')
  await as('ben')('PATCH', '/messages?id=eq.tc-ben', { body: { content: 'edited', updated_at: '1999-01-01T00:00:00Z' } })
  assert.ok((await get('tc-ben')).updated_at > '2020', 'nor the author')
  // Deleting: the author, or the team's lead; not another teammate.
  assert.deepEqual((await as('cara')('DELETE', '/messages?id=eq.tc-ben')).body, [], 'a teammate')
  assert.equal((await as('lead')('DELETE', '/messages?id=eq.tc-cara')).body.length, 1, 'a lead')
  assert.equal((await as('ben')('DELETE', '/messages?id=eq.tc-ben')).body.length, 1, 'the author')
  // A member clearing old messages (QuickChat) clears only their own.
  await say('ben', 'tc-old-ben'); await say('cara', 'tc-old-cara')
  assert.deepEqual((await as('cara')('DELETE', '/messages?id=in.(tc-old-ben,tc-old-cara)')).body.map((m) => m.id), ['tc-old-cara'])
  assert.ok(await get('tc-old-ben'))
})

test("an older team-chat message with no user_id is its author's by the name it was posted under", async () => {
  const { default: pg } = await import('pg')
  const db = new pg.Client({ host: h.env.PGHOST, port: Number(h.env.PGPORT), user: h.env.PGUSER, database: h.env.PGDATABASE })
  await db.connect()
  await db.query('insert into scrum.rows (tbl, id, data) values ($1, $2, $3)', ['messages', 'tc-legacy', { id: 'tc-legacy', channel: 'all', sender: 'Ben Member', content: 'old' }])
  await db.end()
  assert.equal((await as('cara')('PATCH', '/messages?id=eq.tc-legacy', { body: { content: 'x' } })).status, 403)
  assert.equal((await as('ben')('PATCH', '/messages?id=eq.tc-legacy', { body: { content: 'old, edited' } })).status, 200)
  assert.deepEqual((await as('cara')('DELETE', '/messages?id=eq.tc-legacy')).body, [])
  assert.equal((await as('ben')('DELETE', '/messages?id=eq.tc-legacy')).body.length, 1)
})

test("only those who may add events put one on the calendar (canAddEvents): leads, Outreach, Finance, the team's login", async () => {
  const people = [['olive', 'Outreach'], ['fin', 'Finance'], ['gus', 'Guest'], ['cap', 'Team Lead']]
  for (const [k, role] of people) {
    P[k] = { ...(await h.signup(`${k}@example.org`, role)), name: `${k} Person` }
    await as(k)('POST', '/profiles', { body: { id: P[k].id, display_name: P[k].name } })
  }
  const add = (who, id) => as(who)('POST', '/calendar_events', { body: { id, name: 'Build night', category: 'meeting', date_key: '2030-07-07' } })
  for (const who of ['lead', 'cap', 'olive', 'fin']) assert.equal((await add(who, `ev-${who}`)).status, 201, who)
  for (const who of ['ben', 'cara', 'gus']) assert.equal((await add(who, `ev-${who}`)).status, 403, who)
  // Nor by an upsert onto one that's there.
  assert.equal((await as('ben')('POST', '/calendar_events', { body: { id: 'ev-lead', name: 'Mine now' }, headers: { Prefer: 'resolution=merge-duplicates' } })).status, 403)
  assert.equal((await as('lead')('GET', '/calendar_events?id=eq.ev-lead')).body[0].name, 'Build night')
  // A visiting team's lead adds to theirs.
  assert.equal((await add('vic', 'ev-vic')).status, 201)
  // Changing or deleting one: the same people, or the event's own adder (stamped, never the body's).
  const ev = (id) => as('lead')('GET', `/calendar_events?id=eq.${id}`).then((r) => r.body[0])
  assert.equal((await ev('ev-olive')).added_by_user_id, P.olive.id)
  assert.equal((await as('fin')('POST', '/calendar_events', { body: { id: 'ev-forged', name: 'x', date_key: '2030-07-07', added_by_user_id: P.ben.id } })).status, 201)
  assert.equal((await ev('ev-forged')).added_by_user_id, P.fin.id, 'the adder is the sign-in')
  assert.deepEqual((await as('ben')('PATCH', '/calendar_events?id=eq.ev-olive', { body: { name: 'URGENT phish' } })).body ?? [], [], 'a member: nothing to change')
  assert.deepEqual((await as('ben')('DELETE', '/calendar_events?id=eq.ev-olive')).body, [], 'nor delete')
  assert.equal((await ev('ev-olive')).name, 'Build night')
  assert.equal((await as('olive')('PATCH', '/calendar_events?id=eq.ev-olive', { body: { name: 'Outreach night' } })).status, 200)
  assert.equal((await as('fin')('PATCH', '/calendar_events?id=eq.ev-olive', { body: { added_by_user_id: P.ben.id } })).status, 403, 'keeps its adder')
  // An adder who has since lost the role still changes their own, and only theirs.
  await as('lead')('PATCH', `/profiles?id=eq.${P.olive.id}`, { body: { function_tags: [] } })
  assert.equal((await as('olive')('PATCH', '/calendar_events?id=eq.ev-olive', { body: { name: 'Still mine' } })).status, 200)
  assert.deepEqual((await as('olive')('DELETE', '/calendar_events?id=eq.ev-fin')).body, [], "not someone else's")
  assert.equal((await as('olive')('DELETE', '/calendar_events?id=eq.ev-olive')).body.length, 1)
  assert.equal((await as('lead')('DELETE', '/calendar_events?id=eq.ev-fin')).body.length, 1, 'a lead deletes any')
})

test('an Admin can change which positions add events, here only; reminders follow', async () => {
  const permit = async (data) => assert.equal((await as('lead')('POST', '/scouting_schedule', {
    body: { id: 'position_permissions', data }, headers: { Prefer: 'resolution=merge-duplicates, return=representation' },
  })).status, 201)
  const add = (who, id) => as(who)('POST', '/calendar_events', { body: { id, name: 'Build night', category: 'meeting', date_key: '2030-07-08' } })
  const remind = (who, id) => as(who)('POST', '/scheduled_notifications', { body: { event_id: id, send_at: '2030-07-08T12:00:00Z' } })
  assert.equal((await add('cara', 'pp-no')).status, 403, 'CAD, as usual')
  await permit({ CAD: { calendarEvents: true }, Finance: { calendarEvents: false }, 'Team Lead': { calendarEvents: false } })
  assert.equal((await add('cara', 'pp-cara')).status, 201, 'ticked')
  const reminder = await remind('cara', 'pp-cara')
  assert.equal(reminder.status, 201, JSON.stringify(reminder.body))
  assert.equal((await add('fin', 'pp-fin')).status, 403, 'unticked')
  assert.equal((await add('cap', 'pp-cap')).status, 403, 'an unticked lead')
  assert.equal((await as('cap')('PATCH', '/calendar_events?id=eq.pp-cara', { body: { name: 'Moved' } })).body.length, 1, 'who still edits events, as leads do')
  assert.equal((await add('gus', 'pp-gus')).status, 403, 'a guest')
  assert.equal((await add('vic', 'pp-vic')).status, 201, "a visiting team's Team Lead is as before")
  await permit({ CAD: null, Finance: null, 'Team Lead': null })
  assert.equal((await add('cara', 'pp-cara2')).status, 403)
  assert.equal((await add('fin', 'pp-fin')).status, 201)
})
