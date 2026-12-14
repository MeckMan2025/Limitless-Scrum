import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAnnouncement, plainAnnouncement, wrapSelection, bulletLines } from './announcementText.js'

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
