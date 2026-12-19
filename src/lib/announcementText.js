// The few text markers an announcement can use, the way chat apps do it:
// **bold**, _italic_, a line starting "- " for a bullet, http(s) addresses as
// links, and [title](office:ID) for a photo or document in Office. The body is
// stored as typed; this only reads it. Plain JS (no JSX) so Node can test it
// (announcementText.test.mjs), and the server uses it too (server/notify.js).
//
// Messages use only the links (parseLinks): their asterisks, underscores and
// dashes show as typed.
//
// Nothing here makes HTML: the card draws these pieces as React elements, so a
// post can't run a script. A marker with no closing partner stays as typed.
//
// parseAnnouncement(text) -> blocks:
//   { lines: [pieces, ...] }   lines of ordinary text, line breaks kept
//   { list: [pieces, ...] }    bullet items, one per "- " line next to each other
// pieces: { text } | { bold: pieces } | { italic: pieces } | { link, href }
//   | { office: id, title }

const WORD = /[\p{L}\p{N}_]/u
const isWord = (c) => !!c && WORD.test(c)
const isSpace = (c) => !c || /\s/.test(c)
const URL_AT = /https?:\/\/[^\s<>"]+/iy
// Punctuation that ends a sentence, not the address ("see https://x.org.").
const URL_TAIL = /[.,;:!?'"*)\]]+$/
// A link to an Office item. The id is a whole one, as the server makes them
// (randomUUID in server/officeRules.js); anything else stays as typed.
const OFFICE = /\[([^[\]\n]+)\]\(office:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)/
const OFFICE_AT = new RegExp(OFFICE.source, 'y')
const OFFICE_ALL = new RegExp(OFFICE.source, 'g')

// The Office link starting at i, as { piece, length }, or null.
function officeAt(line, i) {
  OFFICE_AT.lastIndex = i
  const m = OFFICE_AT.exec(line)
  return m && m[1].trim() ? { piece: { office: m[2], title: m[1] }, length: m[0].length } : null
}

// The line with its Office links blanked out, every character still in its
// place, so a marker inside a title can't close one opened before the link.
const hideOffice = (line) => line.replace(OFFICE_ALL, (m) => `[${'x'.repeat(m.length - 2)})`)

// The web address starting at i, or null. Only http and https are ever linked.
function linkAt(line, i) {
  URL_AT.lastIndex = i
  const m = URL_AT.exec(line)
  if (!m) return null
  let link = m[0]
  // An Office link put straight after the address isn't part of it.
  const office = line.slice(i).search(OFFICE)
  if (office > 0 && office < link.length) link = link.slice(0, office)
  const tail = URL_TAIL.exec(link)
  if (tail) {
    link = link.slice(0, tail.index)
    // Keep a closing bracket the address itself opened (a Wikipedia page).
    if (tail[0].startsWith(')') && link.includes('(') && !link.includes(')')) link += ')'
  }
  try {
    const u = new URL(link)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return { link, href: u.href }
  } catch { return null }
}

// Where the "**" closing one opened at i is, or -1.
function boldEnd(line, i) {
  if (isSpace(line[i + 2]) || line[i + 2] === '*') return -1
  for (let j = line.indexOf('**', i + 3); j !== -1; j = line.indexOf('**', j + 1)) {
    if (!isSpace(line[j - 1]) && line[j - 1] !== '*') return j
  }
  return -1
}

// Where the "_" closing one opened at i is, or -1. Both sit at a word's edge,
// so file_name and snake_case stay as typed.
function italicEnd(line, i) {
  if (isWord(line[i - 1]) || isSpace(line[i + 1]) || line[i + 1] === '_') return -1
  for (let j = line.indexOf('_', i + 2); j !== -1; j = line.indexOf('_', j + 1)) {
    if (!isSpace(line[j - 1]) && line[j - 1] !== '_' && !isWord(line[j + 1])) return j
  }
  return -1
}

// The pieces of some text. Without `markers`, only its links are looked for.
function parseLine(line, markers = true) {
  const out = []
  let text = ''
  const flush = () => { if (text) out.push({ text }); text = '' }
  const bare = markers ? hideOffice(line) : line
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === 'h' || c === 'H') {
      const l = (!isWord(line[i - 1]) && linkAt(line, i)) || null
      if (l) { flush(); out.push(l); i += l.link.length; continue }
    }
    if (c === '[') {
      const o = officeAt(line, i)
      if (o) { flush(); out.push(o.piece); i += o.length; continue }
    }
    if (markers && c === '*' && line[i + 1] === '*') {
      const j = boldEnd(bare, i)
      if (j !== -1) { flush(); out.push({ bold: parseLine(line.slice(i + 2, j)) }); i = j + 2; continue }
    }
    if (markers && c === '_') {
      const j = italicEnd(bare, i)
      if (j !== -1) { flush(); out.push({ italic: parseLine(line.slice(i + 1, j)) }); i = j + 1; continue }
    }
    text += c
    i += 1
  }
  flush()
  return out
}

const BULLET = /^- /

export function parseAnnouncement(text) {
  const blocks = []
  for (const line of String(text ?? '').split('\n')) {
    const last = blocks[blocks.length - 1]
    if (BULLET.test(line)) {
      const item = parseLine(line.slice(2))
      if (last?.list) last.list.push(item); else blocks.push({ list: [item] })
    } else {
      const pieces = parseLine(line)
      if (last?.lines) last.lines.push(pieces); else blocks.push({ lines: [pieces] })
    }
  }
  return blocks
}

// A message's pieces: { text } | { link, href } | { office: id, title }, its
// line breaks left in the text.
export const parseLinks = (text) => parseLine(String(text ?? ''), false)

const plainPieces = (pieces) => pieces.map((p) => (
  p.bold ? plainPieces(p.bold) : p.italic ? plainPieces(p.italic) : p.office ? p.title : p.link ?? p.text
)).join('')

// A message for a preview: as typed, an Office link as just its title.
export const plainLinks = (text) => plainPieces(parseLinks(text))

// The same text without the markers, bullets as "• ", an Office link as just
// its title: for places that only show plain text.
export function plainAnnouncement(text) {
  return parseAnnouncement(text).flatMap((b) => (b.list
    ? b.list.map((item) => `• ${plainPieces(item)}`)
    : b.lines.map(plainPieces))).join('\n')
}

// ---- linking an Office item --------------------------------------------------

const MAX_LINK_TITLE = 80

// The text that links an Office item ({ id, kind, title }). Its title is copied
// in without what would break the link or read as a marker.
export function officeLink(item) {
  const clean = String(item.title ?? '').replace(/[[\]*]/g, '').replace(/\s+/g, ' ').trim()
  // By whole characters, so an emoji isn't cut in half.
  const title = [...clean].slice(0, MAX_LINK_TITLE).join('').trim()
  return `[${title || (item.kind === 'photo' ? 'Photo' : 'Untitled document')}](office:${item.id})`
}

// Puts text at the cursor, in place of anything selected, with the cursor
// after it. Returns { value, start, end }, like the toolbar's below.
export function insertAt(value, start, end, text) {
  const at = start + text.length
  return { value: value.slice(0, start) + text + value.slice(end), start: at, end: at }
}

// ---- the form's toolbar ----------------------------------------------------
// Each takes the textarea's value and selection and returns the new
// { value, start, end }.

// Puts marker ("**" or "_") around the selected text, or takes it off if it is
// already there. Spaces at the selection's edges stay outside (a marker next
// to a space doesn't count), and each line gets its own pair. With nothing
// selected, an empty pair with the cursor between.
export function wrapSelection(value, start, end, marker) {
  const m = marker.length
  if (start === end) {
    return { value: value.slice(0, start) + marker + marker + value.slice(end), start: start + m, end: start + m }
  }
  if (start >= m && value.slice(start - m, start) === marker && value.slice(end, end + m) === marker) {
    return { value: value.slice(0, start - m) + value.slice(start, end) + value.slice(end + m), start: start - m, end: end - m }
  }
  const picked = value.slice(start, end)
  const wrapped = picked.split('\n').map((line) => {
    const lead = /^\s*/.exec(line)[0]
    const core = line.slice(lead.length).trimEnd()
    if (!core) return line
    return lead + marker + core + marker + line.slice(lead.length + core.length)
  }).join('\n')
  // One line: keep just the words selected, inside the markers.
  const lead = /^\s*/.exec(picked)[0].length
  const core = picked.trim().length
  const single = !picked.includes('\n') && core > 0
  return {
    value: value.slice(0, start) + wrapped + value.slice(end),
    start: single ? start + lead + m : start,
    end: single ? start + lead + m + core : start + wrapped.length,
  }
}

// Makes the lines the selection touches bullets ("- "), or plain again if
// they all are already. Blank lines in a longer selection are left alone.
export function bulletLines(value, start, end) {
  const from = start > 0 ? value.lastIndexOf('\n', start - 1) + 1 : 0
  // A selection ending just after a line break doesn't take in the next line.
  const stop = end > start && value[end - 1] === '\n' ? end - 1 : end
  let to = value.indexOf('\n', stop)
  if (to === -1) to = value.length
  const lines = value.slice(from, to).split('\n')
  const used = lines.length === 1 ? lines : lines.filter((l) => l.trim())
  const undo = used.length > 0 && used.every((l) => BULLET.test(l))
  const changed = lines.map((l) => {
    if (lines.length > 1 && !l.trim()) return l
    if (undo) return l.slice(2)
    return BULLET.test(l) ? l : `- ${l}`
  }).join('\n')
  const next = value.slice(0, from) + changed + value.slice(to)
  if (start === end) {
    const at = Math.max(from, start + (undo ? -2 : changed.length - (to - from)))
    return { value: next, start: at, end: at }
  }
  return { value: next, start: from, end: from + changed.length }
}
