import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseAnnouncement, plainAnnouncement, parseLinks, plainLinks, officeLink, insertAt, wrapSelection, bulletLines,
} from './announcementText.js'

const ID = '3f2b8c1e-9d4a-4f6b-8e2c-1a2b3c4d5e6f'

const line = (text) => {
  const [block] = parseAnnouncement(text)
  return block.lines[0]
}

test('plain text stays one block, line breaks kept', () => {
  assert.deepEqual(parseAnnouncement('CAD review at 6\nBring laptops'), [{ lines: [[{ text: 'CAD review at 6' }], [{ text: 'Bring laptops' }]] }])
})

test('bold and italic', () => {
  assert.deepEqual(line('Meet at **6pm** today'), [{ text: 'Meet at ' }, { bold: [{ text: '6pm' }] }, { text: ' today' }])
  assert.deepEqual(line('Bring _safety glasses_.'), [{ text: 'Bring ' }, { italic: [{ text: 'safety glasses' }] }, { text: '.' }])
  assert.deepEqual(line('**_both_**'), [{ bold: [{ italic: [{ text: 'both' }] }] }])
})

test('lines starting "- " next to each other make one list', () => {
  assert.deepEqual(parseAnnouncement('Bring:\n- glasses\n- **gloves**\nThanks'), [
    { lines: [[{ text: 'Bring:' }]] },
    { list: [[{ text: 'glasses' }], [{ bold: [{ text: 'gloves' }] }]] },
    { lines: [[{ text: 'Thanks' }]] },
  ])
})

test('http and https addresses are links, without the full stop after them', () => {
  assert.deepEqual(line('Form: https://example.com/signup.'), [
    { text: 'Form: ' }, { link: 'https://example.com/signup', href: 'https://example.com/signup' }, { text: '.' },
  ])
  assert.deepEqual(line('**http://x.org**'), [{ bold: [{ link: 'http://x.org', href: 'http://x.org/' }] }])
  assert.deepEqual(line('see https://x.org/my_file_name'), [{ text: 'see ' }, { link: 'https://x.org/my_file_name', href: 'https://x.org/my_file_name' }])
})

test('other kinds of address are never linked', () => {
  for (const t of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.org', 'vbscript:x', 'https://']) {
    assert.deepEqual(line(t), [{ text: t }], t)
  }
})

test('a marker with no closing partner shows as typed', () => {
  assert.deepEqual(line('**not closed'), [{ text: '**not closed' }])
  assert.deepEqual(line('_half'), [{ text: '_half' }])
  assert.deepEqual(line('5 ** 2'), [{ text: '5 ** 2' }])
  assert.deepEqual(line('-not a bullet'), [{ text: '-not a bullet' }])
})

test('underscores inside words are not italic', () => {
  assert.deepEqual(line('Open file_name_v2.txt'), [{ text: 'Open file_name_v2.txt' }])
  assert.deepEqual(line('snake_case and _this_'), [{ text: 'snake_case and ' }, { italic: [{ text: 'this' }] }])
})

test('plainAnnouncement drops the markers and makes bullets "• "', () => {
  assert.equal(plainAnnouncement('**Build** day\n- bring _tools_\n- eat'), 'Build day\n• bring tools\n• eat')
  assert.equal(plainAnnouncement('file_name stays'), 'file_name stays')
  assert.equal(plainAnnouncement('**open'), '**open')
})

test('[title](office:ID) links an Office item', () => {
  const link = { office: ID, title: 'Pit layout' }
  assert.deepEqual(line(`See [Pit layout](office:${ID}).`), [{ text: 'See ' }, link, { text: '.' }])
  assert.deepEqual(line(`**[Pit layout](office:${ID})**`), [{ bold: [link] }])
  assert.deepEqual(parseAnnouncement(`- [Pit layout](office:${ID})`), [{ list: [[link]] }])
  // Underscores in a title are the title's, whatever is around it.
  assert.deepEqual(line(`_see [pit_ v2](office:${ID}) now_`), [
    { italic: [{ text: 'see ' }, { office: ID, title: 'pit_ v2' }, { text: ' now' }] },
  ])
  // Put straight after a web address, it isn't part of it.
  assert.deepEqual(line(`https://x.org/a[Pit layout](office:${ID})`), [{ link: 'https://x.org/a', href: 'https://x.org/a' }, link])
})

test('anything not exactly an Office link stays as typed', () => {
  for (const t of [
    '[Pit layout](office:123)', `[Pit layout](office:${ID}0)`, `[Pit layout](office:${ID}`, `[](office:${ID})`, `[ ](office:${ID})`,
    `[Pit layout] (office:${ID})`, `[Pit layout](${ID})`, `Pit layout(office:${ID})`,
    '[click](javascript:alert(1))', `[click](javascript:${ID})`, `[click](data:${ID})`,
  ]) {
    assert.deepEqual(line(t), [{ text: t }], t)
    assert.deepEqual(parseLinks(t), [{ text: t }], t)
  }
  assert.ok(!parseLinks(`[Pit\nlayout](office:${ID})`).some((p) => p.office), 'a title is on one line')
})

test('officeLink: a title that always makes a working link', () => {
  assert.equal(officeLink({ id: ID, kind: 'doc', title: 'Pit layout' }), `[Pit layout](office:${ID})`)
  assert.equal(officeLink({ id: ID, kind: 'doc', title: '[v2] **Pit**\nlayout' }), `[v2 Pit layout](office:${ID})`)
  assert.equal(officeLink({ id: ID, kind: 'photo', title: '' }), `[Photo](office:${ID})`)
  assert.equal(officeLink({ id: ID, kind: 'doc', title: '[]' }), `[Untitled document](office:${ID})`)
  const long = officeLink({ id: ID, kind: 'doc', title: 'a'.repeat(200) })
  assert.deepEqual(parseLinks(long), [{ office: ID, title: 'a'.repeat(80) }])
})

test('insertAt: at the cursor, over a selection, cursor after it', () => {
  assert.deepEqual(insertAt('see now', 4, 4, 'X '), { value: 'see X now', start: 6, end: 6 })
  assert.deepEqual(insertAt('see this', 4, 8, 'X'), { value: 'see X', start: 5, end: 5 })
  assert.deepEqual(insertAt('', 0, 0, 'X'), { value: 'X', start: 1, end: 1 })
})

test('parseLinks: a message keeps its markers as typed, and links only http(s) and Office', () => {
  const typed = '- **not bold** and _not italic_\n- 2 * 3'
  assert.deepEqual(parseLinks(typed), [{ text: typed }])
  assert.deepEqual(parseLinks(`Plan:\nhttps://x.org/a, or [Pit layout](office:${ID})`), [
    { text: 'Plan:\n' }, { link: 'https://x.org/a', href: 'https://x.org/a' }, { text: ', or ' }, { office: ID, title: 'Pit layout' },
  ])
  for (const t of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.org']) assert.deepEqual(parseLinks(t), [{ text: t }], t)
  assert.deepEqual(parseLinks(undefined), [])
})

test('plain previews show just the title of an Office link', () => {
  assert.equal(plainLinks(`**Look** at [Pit layout](office:${ID}) and https://x.org`), '**Look** at Pit layout and https://x.org')
  assert.equal(plainAnnouncement(`**Look** at [Pit_layout_](office:${ID})`), 'Look at Pit_layout_')
})

test('wrapSelection: around the selection, cursor kept on the words', () => {
  assert.deepEqual(wrapSelection('meet at 6', 8, 9, '**'), { value: 'meet at **6**', start: 10, end: 11 })
  // A space at the edge of the selection stays outside the markers.
  assert.deepEqual(wrapSelection('go now ', 3, 7, '**'), { value: 'go **now** ', start: 5, end: 8 })
  // Each line gets its own pair.
  assert.deepEqual(wrapSelection('a\nb', 0, 3, '_'), { value: '_a_\n_b_', start: 0, end: 7 })
})

test('wrapSelection: nothing selected gives an empty pair, cursor between', () => {
  assert.deepEqual(wrapSelection('ab', 1, 1, '_'), { value: 'a__b', start: 2, end: 2 })
  assert.deepEqual(wrapSelection('', 0, 0, '**'), { value: '****', start: 2, end: 2 })
})

test('wrapSelection: pressed again, the markers come off', () => {
  assert.deepEqual(wrapSelection('go **now**', 5, 8, '**'), { value: 'go now', start: 3, end: 6 })
})

test('bulletLines: makes the selected lines bullets, and back', () => {
  assert.deepEqual(bulletLines('a\nb', 0, 3), { value: '- a\n- b', start: 0, end: 7 })
  assert.deepEqual(bulletLines('- a\n- b', 0, 7), { value: 'a\nb', start: 0, end: 3 })
  // Blank lines in a longer selection are left alone.
  assert.deepEqual(bulletLines('a\n\nb', 0, 4), { value: '- a\n\n- b', start: 0, end: 8 })
})

test('bulletLines: nothing selected, the cursor line, cursor moved along', () => {
  assert.deepEqual(bulletLines('one\ntwo', 5, 5), { value: 'one\n- two', start: 7, end: 7 })
  assert.deepEqual(bulletLines('one\n- two', 7, 7), { value: 'one\ntwo', start: 5, end: 5 })
  assert.deepEqual(bulletLines('', 0, 0), { value: '- ', start: 2, end: 2 })
})
