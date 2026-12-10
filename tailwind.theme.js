// Dark and light themes, for the whole app at once.
//
// The app's classes were written for one look: a navy page with white cards.
// Rather than touch every class, the colours themselves follow the theme:
// white, the greys, the pastel tints and the dark "ink" text colours are CSS
// variables, set once for light and once for dark (html[data-theme], put there
// by src/lib/theme.js). So `bg-white` is a card in either theme, and
// `text-gray-700` is body text in either theme.
//
// Backgrounds and text need different answers (in the dark theme a grey
// background gets darker while grey text gets lighter), so text colours have
// their own variables (--t-*) beside the surface ones (--s-*).
//
// A solid brand fill (yellow, blue, silver, gold) is light in both themes, so
// text on it must stay dark: those elements set the text variables back to
// the light theme's, for themselves and everything inside them.

import colors from 'tailwindcss/colors'
import plugin from 'tailwindcss/plugin'

const rgb = (hex) => {
  const h = hex.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}
const triple = (hex) => rgb(hex).join(' ')
// a mixed into b: 0 is all b, 1 is all a.
const mix = (a, b, t) => rgb(a).map((v, i) => Math.round(v * t + rgb(b)[i] * (1 - t))).join(' ')
const ref = (name) => `rgb(var(${name}) / <alpha-value>)`

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]
const TINTS = ['red', 'green', 'amber', 'yellow', 'orange', 'blue', 'purple', 'pink', 'teal']

const CARD = '#141A2B' // a card on the navy page (brand black-soft)

// ---- surfaces: backgrounds, borders, rings, dividers --------------------------
const lightSurface = { '--s-white': '255 255 255', '--s-page-from': '238 242 251', '--s-page-via': '226 233 248', '--s-header': '255 255 255', '--s-soft': '241 244 250', '--s-line': '209 216 230' }
const darkSurface = { '--s-white': triple(CARD), '--s-page-from': '11 15 26', '--s-page-via': '16 27 58', '--s-header': '11 15 26', '--s-soft': triple(CARD), '--s-line': '42 52 82' }
const darkGrey = { 50: '#19213a', 100: '#1F2944', 200: '#2A3452', 300: '#3A4668', 400: '#5B6788', 500: '#7C87A6', 600: '#9AA4BD', 700: '#1B2338', 800: '#0F1524', 900: '#080B14' }
for (const s of SHADES) {
  lightSurface[`--s-gray-${s}`] = triple(colors.gray[s])
  darkSurface[`--s-gray-${s}`] = triple(darkGrey[s])
}
for (const c of TINTS) {
  for (const s of SHADES) {
    lightSurface[`--s-${c}-${s}`] = triple(colors[c][s])
    // Pastel fills become a dark wash of the same colour; strong fills stay.
    const wash = { 50: 0.1, 100: 0.17, 200: 0.26, 300: 0.4 }[s]
    darkSurface[`--s-${c}-${s}`] = wash ? mix(colors[c][500], CARD, wash) : triple(colors[c][s])
  }
}

// ---- text --------------------------------------------------------------------------
// Light: the pale greys were written for the navy page, which is now light.
const lightText = { '--t-gray-50': triple(colors.gray[900]), '--t-gray-100': triple(colors.gray[900]), '--t-gray-200': triple(colors.gray[700]), '--t-gray-300': triple(colors.gray[600]), '--t-gray-400': triple(colors.gray[500]),
  '--t-blue-ink': '29 78 216', '--t-gold-ink': '138 97 0', '--t-brand-blue-dark': '47 111 228', '--t-brand-yellow-dark': '176 137 0', '--t-brand-silver-dark': '100 112 133', '--t-brand-gold-dark': '176 137 0' }
// Dark: the deep greys were written for white cards, which are now dark.
const darkText = { '--t-gray-50': triple(colors.gray[50]), '--t-gray-100': triple(colors.gray[100]), '--t-gray-200': triple(colors.gray[200]), '--t-gray-300': triple(colors.gray[300]), '--t-gray-400': '156 165 185',
  '--t-gray-500': '166 175 194', '--t-gray-600': '186 194 210', '--t-gray-700': '214 220 232', '--t-gray-800': '230 234 242', '--t-gray-900': '243 245 249',
  '--t-blue-ink': '143 184 255', '--t-gold-ink': '245 196 0', '--t-brand-blue-dark': '110 160 255', '--t-brand-yellow-dark': '245 196 0', '--t-brand-silver-dark': '169 178 191', '--t-brand-gold-dark': '230 184 0' }
for (const s of [500, 600, 700, 800, 900]) lightText[`--t-gray-${s}`] = triple(colors.gray[s])
for (const c of TINTS) {
  for (const s of SHADES) {
    lightText[`--t-${c}-${s}`] = triple(colors[c][s])
    const lighter = { 500: 400, 600: 400, 700: 300, 800: 200, 900: 200 }[s]
    darkText[`--t-${c}-${s}`] = triple(colors[c][lighter || s])
  }
}

const scale = (prefix, name) => Object.fromEntries(SHADES.map((s) => [s, ref(`--${prefix}-${name}-${s}`)]))
const surfaceColors = { white: ref('--s-white'), gray: scale('s', 'gray'), ...Object.fromEntries(TINTS.map((c) => [c, scale('s', c)])) }
const textColors = { white: '#ffffff', gray: scale('t', 'gray'), ...Object.fromEntries(TINTS.map((c) => [c, scale('t', c)])) }

export const themeColors = surfaceColors
export const themeTextColors = textColors
export const themeBrandText = {
  'blue-ink': ref('--t-blue-ink'), 'gold-ink': ref('--t-gold-ink'), 'blue-dark': ref('--t-brand-blue-dark'),
  'yellow-dark': ref('--t-brand-yellow-dark'), 'silver-dark': ref('--t-brand-silver-dark'), 'gold-dark': ref('--t-brand-gold-dark'),
}
export const themeBrandSurface = { black: ref('--s-header'), 'black-soft': ref('--s-soft'), 'black-line': ref('--s-line') }

// Light fills whose text is always dark, and dark fills whose text is always light.
const LIGHT_FILLS = ['bg-brand-yellow', 'bg-brand-yellow-dark', 'bg-brand-blue', 'bg-brand-silver', 'bg-brand-silver-dark', 'bg-brand-gold', 'bg-brand-gold-dark']
const DARK_FILLS = ['bg-gray-800', 'bg-gray-900', 'bg-gray-900\\/95', 'bg-gray-900\\/80', 'bg-black\\/80', 'bg-black\\/70', 'bg-\\[\\#0f1216\\]']

export const themePlugin = plugin(({ addBase }) => {
  const lightFillText = { ...lightText, '--t-gray-50': triple(colors.gray[900]), '--t-gray-100': triple(colors.gray[900]), '--t-gray-200': triple(colors.gray[800]), '--t-gray-300': triple(colors.gray[700]), '--t-gray-400': triple(colors.gray[600]),
    // On a light fill the yellows and silvers would vanish: use the inks.
    '--t-brand-yellow-dark': '138 97 0', '--t-brand-gold-dark': '138 97 0', '--t-brand-silver-dark': '75 85 99', '--t-brand-blue-dark': '29 78 216' }
  addBase({
    ':root, html[data-theme="light"]': { ...lightSurface, ...lightText, 'color-scheme': 'light' },
    'html[data-theme="dark"]': { ...darkSurface, ...darkText, 'color-scheme': 'dark' },
    [LIGHT_FILLS.map((c) => `html[data-theme="dark"] .${c}`).join(', ')]: lightFillText,
    // Always-dark things (tooltips, the scouting frame, full-screen overlays) keep light text and their own greys.
    [DARK_FILLS.map((c) => `html[data-theme="light"] .${c}`).join(', ')]: {
      ...Object.fromEntries(Object.entries(darkText).filter(([k]) => k.startsWith('--t-gray-'))),
    },
  })
})
