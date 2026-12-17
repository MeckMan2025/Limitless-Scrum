// The few text markers an announcement can use, the way chat apps do it:
// **bold**, _italic_, a line starting "- " for a bullet, and http(s) addresses
// as links. The body is stored as typed; this only reads it. Plain JS (no JSX)
// so Node can test it (announcementText.test.mjs).
//
// Nothing here makes HTML: the card draws these pieces as React elements, so a
// post can't run a script. A marker with no closing partner stays as typed.
//
// parseAnnouncement(text) -> blocks:
//   { lines: [pieces, ...] }   lines of ordinary text, line breaks kept
//   { list: [pieces, ...] }    bullet items, one per "- " line next to each other
// pieces: { text } | { bold: pieces } | { italic: pieces } | { link, href }

const WORD = /[\p{L}\p{N}_]/u
const isWord = (c) => !!c && WORD.test(c)
const isSpace = (c) => !c || /\s/.test(c)
const URL_AT = /https?:\/\/[^\s<>"]+/iy
// Punctuation that ends a sentence, not the address ("see https://x.org.").
const URL_TAIL = /[.,;:!?'"*)\]]+$/

// The web address starting at i, or null. Only http and https are ever linked.
function linkAt(line, i) {
  URL_AT.lastIndex = i
  const m = URL_AT.exec(line)
  if (!m) return null
  let link = m[0]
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

function parseLine(line) {
  const out = []
  let text = ''
  const flush = () => { if (text) out.push({ text }); text = '' }
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === 'h' || c === 'H') {
      const l = (!isWord(line[i - 1]) && linkAt(line, i)) || null
      if (l) { flush(); out.push(l); i += l.link.length; continue }
    }
    if (c === '*' && line[i + 1] === '*') {
      const j = boldEnd(line, i)
      if (j !== -1) { flush(); out.push({ bold: parseLine(line.slice(i + 2, j)) }); i = j + 2; continue }
    }
    if (c === '_') {
      const j = italicEnd(line, i)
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

const plainPieces = (pieces) => pieces.map((p) => (
  p.bold ? plainPieces(p.bold) : p.italic ? plainPieces(p.italic) : p.link ?? p.text
)).join('')

// The same text without the markers, bullets as "• ": for places that only
// show plain text.
export function plainAnnouncement(text) {
  return parseAnnouncement(text).flatMap((b) => (b.list
    ? b.list.map((item) => `• ${plainPieces(item)}`)
    : b.lines.map(plainPieces))).join('\n')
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
