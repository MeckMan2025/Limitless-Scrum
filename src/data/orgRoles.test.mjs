// Manufacturing is a Technical job: on the Org Chart and in the role pickers.
// (Task teams and attendance groups are built from DEPARTMENTS, so they follow.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEPARTMENTS, DRIVE_TEAM_ROLES, SAFETY_ROLES, LEADERSHIP_TAGS, PICKER_ROLES, ROLE_DESC, CATALOG_ROLES, roleLabel } from './orgRoles.js'
import { mergePatch } from '../lib/mergePatch.js'
import { newUnknownTags, newUnknownRoles } from '../lib/roleCatalog.js'
import {
  buildChart, flatGroups, hasOrder, ownPositions, ownPickerGroups, positionNameRefusal, tidyName,
  addPositionPatch, describePatch, removePositionPatch, movePatch, groupPatch, removeGroupPatch, orderPatch, resetOrderPatch,
  canProtect, isBuiltInPosition, protectedTags, protectPatch,
} from '../lib/orgChartRules.js'
import { positionsAbove, mayChangeProtected, protectedChanges, protectedMessage } from '../lib/protectedPositions.js'
import { LEAD_TAGS } from '../lib/leadTags.js'
import { RECORDING_TAGS, recordersText } from '../lib/attendanceRoles.js'
import {
  PERMISSIONS, PERMISSION_GROUPS, EVERYONE, BUILT_IN_POSITIONS, isEditablePermission, isDefault, positionHas, hasPermission,
  positionsWith, isCustomized, permissionsPatch, resetPermissionsPatch,
} from '../lib/permissionRules.js'

test('Manufacturing sits under Technical, and only there', () => {
  const homes = DEPARTMENTS.filter(d => d.roles.some(r => r.tag === 'Manufacturing')).map(d => d.label)
  assert.deepEqual(homes, ['Technical'])
  assert.equal(CATALOG_ROLES.filter(r => r.tag === 'Manufacturing').length, 1)
  assert.ok(PICKER_ROLES.includes('Manufacturing'))
  assert.match(ROLE_DESC.Manufacturing, /parts/)
  assert.equal(roleLabel('Manufacturing'), 'Manufacturing')
})

test('"Technical", not "Mechanical", for the department and its leads (1.8.0)', () => {
  assert.equal(DEPARTMENTS.find(d => d.key === 'hardware').label, 'Technical')
  assert.equal(roleLabel('Technical Lead'), 'Technical Lead')
  assert.equal(roleLabel('Co-Technical Lead'), 'Co-Technical Lead')
  assert.equal(roleLabel('Assembly/Building'), 'Building/Assembly')
  assert.match(ROLE_DESC['Co-Technical Lead'], /Technical Lead/)
})

// ---- the Org Chart with the Admins' changes (src/lib/orgChartRules.js) --------

const TRAVEL = 'group:00000000-0000-4000-8000-000000000001'
const AWARDS = 'group:00000000-0000-4000-8000-000000000002'
const HOTELS = 'group:00000000-0000-4000-8000-000000000003'
const USUAL = ['business', 'hardware', 'software', 'drive', 'safety']
const apply = (...patches) => patches.reduce(mergePatch, {})
const topIds = (saved) => buildChart(saved).map(g => g.id)
const group = (saved, id) => flatGroups(buildChart(saved)).find(g => g.id === id)
const tagsIn = (saved, id) => group(saved, id).roles.map(r => r.tag)

test('Org Chart: with nothing saved, it is the built-in one', () => {
  for (const nothing of [{}, undefined, null, [], 'x', { positions: 1, groups: [], placed: null, order: 'x' }]) {
    const chart = buildChart(nothing)
    assert.deepEqual(chart.map(g => g.id), USUAL)
    assert.deepEqual(chart.map(g => g.subs.map(s => s.id)), [['presentation'], [], [], [], []])
    for (const d of DEPARTMENTS) {
      const g = group(nothing, d.key)
      assert.deepEqual([g.name, g.color, g.leadTag, g.coLeadTag, g.roles], [d.label, d.color, d.leadTag, d.coLeadTag, d.roles])
    }
    assert.deepEqual(group(nothing, 'drive').roles, DRIVE_TEAM_ROLES)
    assert.deepEqual(group(nothing, 'safety').roles, SAFETY_ROLES)
    assert.deepEqual(ownPickerGroups(nothing), [])
    assert.equal(hasOrder(nothing), false)
  }
})

test('Org Chart: adding, describing, moving and deleting positions', () => {
  let saved = apply(
    groupPatch(TRAVEL, { name: ' Travel ', color: 'teal', parent: '' }),
    addPositionPatch('Travel Lead', { desc: ' Plans the buses. ', group: TRAVEL }),
  )
  assert.deepEqual(saved, { groups: { [TRAVEL]: { name: 'Travel', color: 'teal' } }, positions: { 'Travel Lead': { desc: 'Plans the buses.' } }, placed: { 'Travel Lead': TRAVEL } })
  assert.deepEqual(topIds(saved), [...USUAL, TRAVEL], 'a new group starts at the end')
  assert.equal(group(saved, TRAVEL).leadTag, undefined, 'and has no Lead line')
  assert.deepEqual(tagsIn(saved, TRAVEL), ['Travel Lead'])
  assert.deepEqual(ownPickerGroups(saved), [{ label: 'Added by your team', roles: ['Travel Lead'] }])
  saved = mergePatch(saved, describePatch('Travel Lead', 'Buses and hotels.'))
  assert.equal(ownPositions(saved)[0].desc, 'Buses and hotels.')

  // A built-in position moves, and starts at the end of its new group.
  saved = mergePatch(saved, movePatch('Finance', TRAVEL))
  assert.ok(!tagsIn(saved, 'business').includes('Finance'))
  assert.ok(tagsIn(saved, TRAVEL).includes('Finance'))
  saved = mergePatch(saved, movePatch('CAD', 'software'))
  assert.deepEqual(tagsIn(saved, 'software'), ['Programming', 'Scouting', 'CAD'])
  // Back home is the same as never moved.
  saved = mergePatch(saved, movePatch('Finance', 'business'))
  saved = mergePatch(saved, movePatch('CAD', 'hardware'))
  assert.deepEqual(saved.placed, { 'Travel Lead': TRAVEL })

  saved = mergePatch(saved, removePositionPatch('Travel Lead'))
  saved = mergePatch(saved, removeGroupPatch(TRAVEL))
  assert.deepEqual(buildChart(saved), buildChart({}))
})

test('Org Chart: order, for groups, sub-departments and positions', () => {
  let saved = apply(
    groupPatch(AWARDS, { name: 'Awards', color: 'red', parent: 'business' }),
    orderPatch(['safety', 'business', 'hardware', 'software', 'drive']),
    orderPatch([AWARDS, 'presentation']),
    orderPatch(['Media', 'Communications', 'Finance', 'Outreach']),
  )
  assert.deepEqual(topIds(saved), ['safety', 'business', 'hardware', 'software', 'drive'])
  assert.deepEqual(group(saved, 'business').subs.map(s => s.id), [AWARDS, 'presentation'])
  assert.deepEqual(tagsIn(saved, 'business'), ['Media', 'Communications', 'Finance', 'Outreach'])
  assert.equal(hasOrder(saved), true)
  // New things go after the ones with a place.
  saved = mergePatch(saved, groupPatch(TRAVEL, { name: 'A Travel group', color: 'blue', parent: '' }))
  assert.equal(topIds(saved).at(-1), TRAVEL)
  // Moving to another parent gives up its place in the old list.
  const moved = mergePatch(saved, groupPatch(AWARDS, { name: 'Awards', color: 'red', parent: TRAVEL }, { parent: 'business' }))
  assert.equal(moved.order[AWARDS], undefined)
  assert.deepEqual(group(moved, TRAVEL).subs.map(s => s.id), [AWARDS])
  // Only the order goes.
  saved = mergePatch(saved, resetOrderPatch())
  assert.deepEqual(topIds(saved), [...USUAL, TRAVEL])
  assert.deepEqual(group(saved, 'business').subs.map(s => s.id), ['presentation', AWARDS])
  assert.equal(hasOrder(saved), false)
})

test('Org Chart: bad references fall back, and nothing is lost', () => {
  const saved = {
    positions: { 'Bus Captain': {}, Cook: { desc: 5 }, FullAccess: { desc: 'x' }, admin: {}, Packer: 'x' },
    groups: {
      [TRAVEL]: { name: 5, color: 'pink', parent: 'drive' }, [AWARDS]: { name: 'Awards', color: 'red', parent: TRAVEL },
      [HOTELS]: { name: 'Hotels', color: 'red', parent: 'group:gone' }, other: { name: 'x' }, business: { name: 'Hijacked' },
    },
    placed: { CAD: 'nowhere', Cook: 'group:gone', Driver: 7, 'Team Lead': 'software' },
    order: { business: 'first', CAD: 1.5 },
  }
  assert.deepEqual(flatGroups(buildChart(saved)).map(g => g.id).sort(), [...USUAL, 'presentation', TRAVEL, AWARDS, HOTELS].sort())
  assert.equal(group(saved, 'business').name, 'Business')
  assert.deepEqual([group(saved, TRAVEL).name, group(saved, TRAVEL).color, group(saved, TRAVEL).parent], ['Unnamed group', 'blue', null])
  assert.ok(flatGroups(buildChart(saved)).every(g => g.parent === null || topIds(saved).includes(g.parent)), 'one level deep')
  assert.ok(tagsIn(saved, 'hardware').includes('CAD') && tagsIn(saved, 'drive').includes('Driver'))
  assert.deepEqual(tagsIn(saved, 'software'), ['Programming', 'Scouting', 'Bus Captain', 'Cook'], 'own ones without a group; no reserved names, no leadership')
  // Groups naming each other as parent still show.
  const loop = { groups: { [TRAVEL]: { name: 'A', parent: AWARDS }, [AWARDS]: { name: 'B', parent: TRAVEL } } }
  assert.deepEqual(topIds(loop), [...USUAL, TRAVEL, AWARDS])
})

test("a position's name: what is allowed, and what is reserved", () => {
  for (const ok of ['Travel Lead', '3D Printing', "Pit Boss (Nights)", "Team's Cook", 'R&D', 'A/V - Sound', 'St. Louis', 'X', 'X'.repeat(40)]) {
    assert.equal(positionNameRefusal(ok), null, ok)
  }
  for (const bad of ['', ' ', 'travel', 'X'.repeat(41), 'Food, Drinks', 'A<b>', 'Аdmin', ' Cook', 'Cook ', 'Team  Cook', 'A\nB', '-Cook', '__proto__', 5, null, undefined]) {
    assert.ok(positionNameRefusal(bad), JSON.stringify(bad))
  }
  for (const tag of [...PICKER_ROLES, ...LEADERSHIP_TAGS, 'Admin', 'FullAccess', 'Team', 'Guest', 'Lead', 'Member', 'Teammate']) {
    for (const name of [tag, roleLabel(tag), tag.toUpperCase()]) assert.ok(positionNameRefusal(name), name)
  }
  assert.equal(tidyName('  Team   Cook '), 'Team Cook')
})

// ---- protected positions (src/lib/protectedPositions.js) ----------------------

test('protected positions: who is above whom', () => {
  const TEAM = ['Co-Founder', 'Mentor', 'Coach', 'Team Lead', 'Project Manager', 'Co-Project Manager']
  const BUSINESS = ['Business Lead', 'Co-Business Lead', 'Presentation Lead']
  const TECHNICAL = ['Technical Lead', 'Co-Technical Lead']
  const SOFTWARE = ['Programming Lead', 'Co-Programming Lead']
  const order = {
    'Co-Founder': [],
    'Mentor': ['Co-Founder'],
    'Coach': ['Co-Founder'],
    'Team Lead': TEAM.slice(0, 3),
    'Project Manager': TEAM.slice(0, 4),
    'Co-Project Manager': TEAM.slice(0, 5),
    'Business Lead': TEAM,
    'Technical Lead': TEAM,
    'Programming Lead': TEAM,
    'Co-Business Lead': [...TEAM, 'Business Lead'],
    'Co-Technical Lead': [...TEAM, 'Technical Lead'],
    'Co-Programming Lead': [...TEAM, 'Programming Lead'],
    'Presentation Lead': [...TEAM, 'Business Lead'],
    'Co-Presentation Lead': [...TEAM, ...BUSINESS],
    'Presentation Member': [...TEAM, ...BUSINESS],
  }
  for (const t of ['Communications', 'Finance', 'Outreach', 'Media']) order[t] = [...TEAM, ...BUSINESS]
  for (const t of ['Assembly/Building', 'Wiring', 'CAD', 'Manufacturing', 'Pit Crew']) order[t] = [...TEAM, ...TECHNICAL]
  for (const t of ['Programming', 'Scouting']) order[t] = [...TEAM, ...SOFTWARE]
  for (const t of ['Driver', 'Operator', 'Drive Coach', 'Human Player', 'Technician', 'Safety Captain']) order[t] = TEAM
  assert.deepEqual(Object.keys(order).sort(), PICKER_ROLES.filter(t => t !== 'Guest').sort(), 'every position is covered')
  order['Travel Lead'] = TEAM // one a team added

  for (const [tag, above] of Object.entries(order)) {
    assert.deepEqual([...positionsAbove(tag)].sort(), [...above].sort(), tag)
    // Admins always, holders, and those above; nobody else.
    for (const holder of Object.keys(order)) {
      assert.equal(mayChangeProtected({ tags: [holder], fullLead: false }, tag), holder === tag || above.includes(holder), `${holder} on ${tag}`)
    }
    assert.equal(mayChangeProtected({ tags: [], fullLead: false }, tag), false)
    assert.equal(mayChangeProtected({ tags: [], fullLead: true }, tag), tag === 'Mentor' || above.includes('Mentor'), `the old full-lead flag on ${tag}`)
  }
})

test('protected positions: which ones a change gives or takes away', () => {
  const list = ['CAD', 'Safety Captain']
  assert.deepEqual(protectedChanges(list, ['CAD'], ['CAD', 'Finance']), [])
  assert.deepEqual(protectedChanges(list, ['CAD', 'Finance'], ['Guest']), ['CAD'])
  assert.deepEqual(protectedChanges(list, ['CAD'], ['Safety Captain']), ['CAD', 'Safety Captain'])
  assert.match(protectedMessage(['Wiring']), /^Electrical is a protected position/)
  assert.match(protectedMessage(list), /^CAD, Safety Captain are protected positions/)
})

test('protected positions: what can be protected, and reading and saving the marks', () => {
  for (const ok of ['CAD', 'Co-Founder', 'Co-Presentation Lead', 'Safety Captain', 'Travel Lead']) assert.equal(canProtect(ok), true, ok)
  for (const bad of ['Guest', 'Team', 'FullAccess', 'Admin', 'travel', 'Food, Drinks', '', null]) assert.equal(canProtect(bad), false, String(bad))
  for (const guideOnly of ['Financial', 'Scrummers', 'Guest']) assert.equal(isBuiltInPosition(guideOnly), false, guideOnly)

  for (const nothing of [{}, undefined, null, [], { protected: null }, { protected: ['CAD'] }]) assert.deepEqual(protectedTags(nothing), [])
  assert.deepEqual(protectedTags({ protected: { CAD: true, Wiring: 'yes', Guest: true, FullAccess: true, 'Travel Lead': true } }), ['CAD'], 'a position that is gone counts for nothing')

  let saved = apply(addPositionPatch('Travel Lead', { desc: '', group: 'software', protect: true }), protectPatch('CAD', true))
  assert.deepEqual(protectedTags(saved).sort(), ['CAD', 'Travel Lead'])
  saved = mergePatch(saved, describePatch('Travel Lead', 'Buses.'))
  assert.ok(protectedTags(saved).includes('Travel Lead'), 'a new description leaves it protected')
  assert.deepEqual(protectedTags(mergePatch(saved, describePatch('Travel Lead', 'Buses.', false))), ['CAD'])
  // Deleting it clears the mark; so does adding one again under its name.
  saved = mergePatch(saved, removePositionPatch('Travel Lead'))
  assert.deepEqual(saved.protected, { CAD: true })
  assert.deepEqual(mergePatch({ protected: { Cook: true } }, addPositionPatch('Cook', { desc: '', group: 'software', protect: false })).protected, {})
  assert.deepEqual(mergePatch(saved, protectPatch('CAD', false)).protected, {})
})

// ---- position permissions (src/lib/permissionRules.js) -------------------------

// usePermissions.js itself, run outside the browser: its imports are given here.
const HOOK = readFileSync(new URL('../hooks/usePermissions.js', import.meta.url), 'utf8')
function permissionsOf(user, saved = {}) {
  const source = HOOK.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const load = new Function('useUser', 'isHomeTeamNumber', 'LEAD_TAGS', 'hasPermission', 'useSavedPermissions', `${source}\nreturn usePermissions`)
  const person = { role: 'member', authorityTier: 'teammate', functionTags: [], isTeam: false, isTeamController: false, teamFullAccess: false, teamNumber: '9082', ...user }
  return load(() => person, (n) => String(n) === '9082', LEAD_TAGS, hasPermission, () => saved)()
}
const cans = (flags) => Object.keys(flags).filter(k => /^can[A-Z]/.test(k)).sort()
const EDITABLE = ['announcements', 'attendance', 'calendarEvents', 'messageGroups', 'polls', 'roleDescriptions', 'teamSettings']

test('position permissions: every "can..." flag is in the list, and every entry is complete', () => {
  const listed = PERMISSIONS.flatMap(p => p.flags || [])
  assert.deepEqual([...listed].sort(), cans(permissionsOf({})), 'a flag in usePermissions.js that is not in permissionRules.js, or the other way round')
  assert.equal(new Set(PERMISSIONS.map(p => p.key)).size, PERMISSIONS.length, 'no key repeats')
  for (const p of PERMISSIONS) {
    assert.match(p.key, /^[a-z][A-Za-z]*$/)
    assert.ok(p.name?.trim() && p.desc?.trim(), `${p.key}: a name and a description`)
    assert.ok(PERMISSION_GROUPS.includes(p.group), `${p.key}: a group`)
    assert.ok(p.positions === EVERYONE || p.positions.every(t => BUILT_IN_POSITIONS.includes(t)), `${p.key}: real positions`)
    assert.ok((p.except || []).every(t => BUILT_IN_POSITIONS.includes(t)), `${p.key}: real exceptions`)
    assert.ok(!(p.editable && p.fixed), `${p.key}: changed or fixed, not both`)
  }
  for (const g of PERMISSION_GROUPS) assert.ok(PERMISSIONS.some(p => p.group === g), `${g} has something in it`)
  assert.deepEqual(PERMISSIONS.filter(p => p.editable).map(p => p.key).sort(), EDITABLE)
})

test("position permissions: for every position, the defaults are today's rules", () => {
  for (const tag of [...BUILT_IN_POSITIONS, 'Travel Lead']) {
    const flags = permissionsOf({ functionTags: [tag] })
    for (const p of PERMISSIONS) {
      for (const flag of p.flags || []) assert.equal(!!flags[flag], isDefault(tag, p.key), `${tag}: ${flag}`)
    }
  }
  // The seven, as they were before they could be changed.
  const who = (key) => positionsWith(key, {}).sort()
  for (const key of ['announcements', 'polls', 'teamSettings', 'roleDescriptions']) assert.deepEqual(who(key), [...LEAD_TAGS].sort(), key)
  assert.deepEqual(who('calendarEvents'), [...LEAD_TAGS, 'Outreach', 'Finance'].sort())
  assert.deepEqual(who('attendance'), [...RECORDING_TAGS].sort())
  assert.ok(!who('attendance').includes('Co-Founder'))
  assert.deepEqual(who('messageGroups'), ['Co-Founder'])
})

test('position permissions: ticking, unticking, several positions at once', () => {
  const saved = { CAD: { polls: true }, 'Project Manager': { polls: false }, 'Travel Lead': { calendarEvents: true } }
  assert.equal(hasPermission(['CAD'], 'polls', saved), true)
  assert.equal(hasPermission(['Project Manager'], 'polls', saved), false)
  assert.equal(hasPermission(['Project Manager'], 'announcements', saved), true, 'only what was changed')
  assert.equal(hasPermission(['Project Manager', 'CAD'], 'polls', saved), true, 'any one of them')
  assert.equal(hasPermission(['Project Manager', 'Mentor'], 'polls', saved), true, 'a default one too')
  assert.equal(hasPermission(['Travel Lead'], 'calendarEvents', saved), true)
  assert.equal(hasPermission([], 'polls', saved), false)
  assert.equal(hasPermission(['CAD'], 'no such thing', { CAD: { 'no such thing': true } }), false)
  assert.ok(positionsWith('calendarEvents', saved).includes('Travel Lead'))
  assert.ok(!positionsWith('polls', saved).includes('Project Manager'))

  // In the app: our own people only, and nothing an old full lead has is taken.
  const all = (tags, on) => Object.fromEntries(tags.map(t => [t, Object.fromEntries(EDITABLE.map(k => [k, on]))]))
  const seven = PERMISSIONS.filter(p => p.editable).flatMap(p => p.flags)
  const given = permissionsOf({ functionTags: ['CAD'] }, all(['CAD'], true))
  const taken = permissionsOf({ functionTags: ['Co-Founder'] }, all(['Co-Founder'], false))
  for (const flag of seven) assert.deepEqual([given[flag], taken[flag]], [true, false], flag)
  assert.equal(taken.canEditPermissions, true, "Admins can't lock themselves out")
  assert.equal(given.canEditContent, false, 'and nothing else comes with them')
  for (const other of [{ teamNumber: '1234' }, { authorityTier: 'guest' }, { isTeam: true }, { functionTags: ['CAD', 'Guest'] }]) {
    const person = { functionTags: ['CAD'], ...other }
    assert.deepEqual(permissionsOf(person, all(['CAD'], true)), permissionsOf(person), JSON.stringify(other))
  }
  assert.equal(permissionsOf({ role: 'lead', functionTags: ['Mentor'] }, all(['Mentor'], false)).canEditTeamSettings, true, 'an older full lead')
})

test('position permissions: invalid saved data counts for nothing', () => {
  for (const bad of [undefined, null, 'x', 5, [], { CAD: null }, { CAD: 'x' }, { CAD: ['polls'] }, { CAD: { polls: 'yes' } }, { CAD: { polls: 1 } }, { CAD: { polls: null } }]) {
    for (const p of PERMISSIONS) assert.equal(positionHas('CAD', p.key, bad), isDefault('CAD', p.key), `${p.key} with ${JSON.stringify(bad)}`)
    assert.equal(isCustomized('CAD', bad), false)
    assert.equal(hasPermission(['Mentor'], 'polls', bad), true)
  }
  // A locked one, whatever was saved.
  const locked = PERMISSIONS.filter(p => !p.editable)
  const forced = { CAD: Object.fromEntries(locked.map(p => [p.key, true])), 'Co-Founder': Object.fromEntries(locked.map(p => [p.key, false])) }
  for (const p of locked) {
    assert.equal(isEditablePermission(p.key), false)
    for (const tag of ['CAD', 'Co-Founder']) assert.equal(positionHas(tag, p.key, forced), isDefault(tag, p.key), `${tag}: ${p.key}`)
  }
  // Names that aren't positions, and tags that aren't a list.
  assert.deepEqual(positionsWith('polls', { Guest: { polls: true }, Team: { polls: true }, cook: { polls: true } }).sort(), [...LEAD_TAGS].sort())
  for (const tags of [undefined, null, 'Mentor', { 0: 'Mentor' }]) assert.equal(hasPermission(tags, 'polls', {}), false)
  for (const name of ['constructor', '__proto__', 'toString']) assert.equal(hasPermission([name], 'polls', {}), false)
})

test('position permissions: only differences are saved, and they can be cleared', () => {
  let saved = mergePatch({}, permissionsPatch('CAD', { polls: true, announcements: true }))
  assert.deepEqual(saved, { CAD: { polls: true, announcements: true } })
  assert.equal(isCustomized('CAD', saved), true)
  saved = mergePatch(saved, permissionsPatch('CAD', { polls: false }))
  assert.deepEqual(saved, { CAD: { announcements: true } }, 'the same as the default: not kept')
  saved = mergePatch(saved, permissionsPatch('Mentor', { polls: false }))
  assert.deepEqual(saved.Mentor, { polls: false })
  saved = mergePatch(saved, resetPermissionsPatch('CAD'))
  assert.deepEqual(saved, { Mentor: { polls: false } })
  assert.equal(isCustomized('CAD', saved), false)
})

test('who takes attendance, in words', () => {
  const usual = 'the Team Lead, the Project Manager, the Business Lead and the Presentation Lead (and their co-leads)'
  assert.equal(recordersText(positionsWith('attendance', {})), usual)
  assert.equal(recordersText(RECORDING_TAGS), usual)
  assert.equal(recordersText(positionsWith('attendance', { 'Co-Founder': { attendance: true } })),
    'the Admin, the Team Lead, the Project Manager, the Business Lead, the Presentation Lead, the Co-Project Manager and the Co-Business Lead')
  assert.equal(recordersText(['CAD']), 'the CAD')
  assert.equal(recordersText([]), 'people in a position an Admin picks')
})

test('unknown roles: extra positions count only when they are given', () => {
  assert.deepEqual(newUnknownTags([], ['CAD', 'Cook']), ['Cook'])
  assert.deepEqual(newUnknownTags([], ['CAD', 'Cook', 'Admin'], ['Cook']), ['Admin'])
  assert.deepEqual(newUnknownRoles('', 'CAD, Cook'), ['Cook'])
  assert.deepEqual(newUnknownRoles('', 'CAD, Cook', ['Cook']), [])
})
