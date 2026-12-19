// Office documents are rich text: HTML, but only a small, safe part of it.
// The server cleans every document before it is stored (server/officeRules.js)
// and the app cleans it again before showing it, with this same function. Plain
// functions, no browser imports, so the server and its tests use them too.
//
// Kept: paragraphs, headings, bold/italic/underline/strike, lists, quotes,
// code, line breaks, rules, links (http, https, mailto only) and text
// alignment. And photos, as <img data-office="<user id>/<file>" alt="">: a
// file in the private 'office' bucket, named but with no web address, which
// the app fetches with the sign-in and shows (src/lib/office.js
// showDocImages). Any other image (a src, a data: address, an outside link, a
// path that isn't one of ours) is dropped, so a document never makes a
// reader's browser load anything. Everything else (scripts, styles, event
// handlers, any other attribute) is dropped too; the words inside a dropped
// tag stay, except inside <script> and <style>, which go whole.

export const MAX_DOC_CHARS = 500_000

const BLOCK = ['p', 'div', 'h1', 'h2', 'h3', 'blockquote', 'li', 'pre']
const INLINE = ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'code', 'span', 'ul', 'ol', 'sub', 'sup']
const VOID = ['br', 'hr', 'img']
const ALLOWED = new Set([...BLOCK, ...INLINE, ...VOID, 'a'])
const ALIGN = /text-align\s*:\s*(left|center|right|justify)/i
// A user id, then a file name: the same paths as Office photos.
const IMAGE_PATH = /^[\w-]+\/[\w.-]+$/

const escapeText = (s) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s) => s.replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// An attribute's value out of a tag's attribute text, or ''.
function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : ''
}

// Undo the entities a browser would, so "jav&#x61;script:" can't slip by.
function decodeForCheck(s) {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 0))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d) || 0))
    .replace(/&colon;/gi, ':').replace(/&tab;/gi, '').replace(/&newline;/gi, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000- ]/g, '')
}

export function safeHref(href) {
  const raw = String(href ?? '').trim()
  if (!raw) return ''
  const plain = decodeForCheck(raw).toLowerCase()
  if (/^(https?:|mailto:)/.test(plain)) return raw
  // No scheme at all: a web address someone typed without https://.
  if (!/^[a-z][a-z0-9+.-]*:/.test(plain) && /^[\w-]+(\.[\w-]+)+/.test(plain)) return `https://${raw}`
  return ''
}

// The document's HTML, cleaned. Always a string. keepImage(path), if given,
// says whether a photo may stay (the server uses it so nobody can put someone
// else's private photo in front of a document's readers); without it, every
// photo with a valid path stays.
export function cleanDocHtml(input, { keepImage } = {}) {
  let html = typeof input === 'string' ? input : ''
  html = html.replace(/<(script|style|template|iframe|object|svg|math|noscript|textarea|title|head)\b[\s\S]*?<\/\1\s*>/gi, '')
  html = html.replace(/<!--[\s\S]*?-->/g, '')
  const out = []
  const re = /<[^>]*>/g
  let last = 0
  let m
  while ((m = re.exec(html))) {
    out.push(escapeText(html.slice(last, m.index)))
    last = re.lastIndex
    const tag = /^<\s*(\/)?\s*([a-zA-Z][a-zA-Z0-9]*)([\s\S]*?)\/?\s*>$/.exec(m[0])
    if (!tag) continue
    const closing = !!tag[1]
    const name = tag[2].toLowerCase()
    if (!ALLOWED.has(name)) continue
    if (closing) { if (!VOID.includes(name)) out.push(`</${name}>`); continue }
    if (name === 'img') {
      const path = attr(tag[3], 'data-office')
      if (IMAGE_PATH.test(path) && (!keepImage || keepImage(path))) out.push(`<img data-office="${path}" alt="">`)
      continue
    }
    if (VOID.includes(name)) { out.push(`<${name}>`); continue }
    if (name === 'a') {
      const href = safeHref(attr(tag[3], 'href'))
      out.push(href ? `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">` : '<a>')
      continue
    }
    const align = BLOCK.includes(name) ? ALIGN.exec(attr(tag[3], 'style')) : null
    out.push(align ? `<${name} style="text-align: ${align[1].toLowerCase()}">` : `<${name}>`)
  }
  out.push(escapeText(html.slice(last)))
  return out.join('')
}

// The words of a document, for previews and search.
export function docText(html) {
  return String(html ?? '')
    .replace(/<(br|\/p|\/div|\/h[1-3]|\/li|\/blockquote|\/pre)\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
}

// Is anything in it, words or photos? A guide that is only photos still shows.
export const docHasContent = (html) => !!docText(html) || /<img\b/i.test(String(html ?? ''))
