// Not in package.json's list of tests: node --test src/lib/scoutingName.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillScouterName } from './scoutingName.js'

const SETTINGS = 'frcs.settings'
const PIT_DRAFT = 'frcs.pitDraft'

// Objects are saved as JSON; strings go in as they are, to allow bad data.
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)) },
    json: (key) => JSON.parse(data.get(key) ?? 'null'),
    all: () => Object.fromEntries(data),
  }
}

// Runs the fill and checks that it changed nothing.
function assertUntouched(name, initial) {
  const storage = fakeStorage(initial)
  const before = storage.all()
  fillScouterName(name, storage)
  assert.deepEqual(storage.all(), before)
}

test('no settings yet: saves the trimmed name, and makes no pit draft', () => {
  const storage = fakeStorage()
  fillScouterName('  Jane Doe ', storage)
  assert.deepEqual(storage.all(), { [SETTINGS]: '{"scouter":"Jane Doe"}' })
})

test('a blank name is filled and the other settings are kept', () => {
  for (const scouter of ['', '   ', null]) {
    const storage = fakeStorage({ [SETTINGS]: { scouter, event: '2026test', qrAfterSave: false, lineup: ['1', ''] } })
    fillScouterName('Jane Doe', storage)
    assert.deepEqual(storage.json(SETTINGS), { scouter: 'Jane Doe', event: '2026test', qrAfterSave: false, lineup: ['1', ''] })
  }
})

test('a name already there is left alone, and so is the pit draft', () => {
  assertUntouched('Jane Doe', { [SETTINGS]: { scouter: 'JD' }, [PIT_DRAFT]: { id: '', scouter: '' } })
})

test('no Scrum name: nothing is saved', () => {
  for (const name of ['', '   ', null, undefined]) {
    assertUntouched(name, {})
    assertUntouched(name, { [SETTINGS]: { scouter: '' }, [PIT_DRAFT]: { id: '', scouter: '' } })
  }
})

test('a new pit draft with no name gets it, and keeps its answers', () => {
  const storage = fakeStorage({ [PIT_DRAFT]: { kind: 'pit', id: '', scouter: '', team: '9082' } })
  fillScouterName('Jane Doe', storage)
  assert.deepEqual(storage.json(PIT_DRAFT), { kind: 'pit', id: '', scouter: 'Jane Doe', team: '9082' })
})

test('a pit draft that has an id or a name is left alone', () => {
  for (const draft of [{ id: 'abc123', scouter: '' }, { id: '', scouter: 'Sam' }]) {
    const storage = fakeStorage({ [PIT_DRAFT]: draft })
    fillScouterName('Jane Doe', storage)
    assert.deepEqual(storage.json(PIT_DRAFT), draft)
    assert.equal(storage.json(SETTINGS).scouter, 'Jane Doe')
  }
})

test('unreadable data is left as it was', () => {
  assertUntouched('Jane Doe', { [SETTINGS]: '{not json', [PIT_DRAFT]: { id: '', scouter: '' } })
  assertUntouched('Jane Doe', { [SETTINGS]: 'null' })

  const storage = fakeStorage({ [PIT_DRAFT]: '{not json' })
  fillScouterName('Jane Doe', storage)
  assert.equal(storage.getItem(PIT_DRAFT), '{not json')
})

test('storage that throws does not stop Scouting opening', () => {
  const fail = () => { throw new Error('blocked') }
  assert.doesNotThrow(() => fillScouterName('Jane Doe', { getItem: fail, setItem: fail }))
  assert.doesNotThrow(() => fillScouterName('Jane Doe', { getItem: () => null, setItem: fail }))
  // No storage at all, as when the browser refuses window.localStorage.
  assert.doesNotThrow(() => fillScouterName('Jane Doe'))
})
