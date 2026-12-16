import { teamDoc } from './teamDoc'

// The leaderboard's sizes, and the one to use for what is saved.
export { LEADERBOARD_SIZES, leaderboardSize } from './checkLeaderboard'

// How the home screen looks, for the whole team: which widgets are hidden and
// what is behind them. Leads change it from the home screen itself ("Edit home
// screen"); it is the team's (teamDoc.js), so it is the same for everyone on
// every computer and changes on all of them at once.

export const HOME_WIDGETS = [
  { key: 'week', label: 'This Week' },
  { key: 'shortcuts', label: 'Shortcut tiles' },
  { key: 'tasks', label: 'My Tasks' },
  { key: 'goals', label: 'Our Goals' },
  { key: 'quote', label: 'Quote' },
]

// The home screen's original background.
//
// Honeycomb, after the BioBuzz comb: flat-top cells in mixed honey tones. The
// logo's black walls are what make it read as a badge; behind a page of text
// that would fight everything on top of it, so the walls here are soft amber
// and the whole thing is faint. Generated flat-top hexagons on a 3r x sqrt(3)r
// tile, which is the smallest patch of a honeycomb that repeats seamlessly.
export const HONEYCOMB_CELLS = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='90' height='52' viewBox='0 0 90.00 51.96'%3E%3Cpolygon points='30.00,25.98 15.00,51.96 -15.00,51.96 -30.00,25.98 -15.00,0.00 15.00,0.00' fill='%23fde68a' fill-opacity='0.55'/%3E%3Cpolygon points='75.00,0.00 60.00,25.98 30.00,25.98 15.00,0.00 30.00,-25.98 60.00,-25.98' fill='%23fef3c7' fill-opacity='0.55'/%3E%3Cpolygon points='75.00,51.96 60.00,77.94 30.00,77.94 15.00,51.96 30.00,25.98 60.00,25.98' fill='%23fef3c7' fill-opacity='0.55'/%3E%3Cpolygon points='120.00,25.98 105.00,51.96 75.00,51.96 60.00,25.98 75.00,0.00 105.00,0.00' fill='%23f8d77a' fill-opacity='0.55'/%3E%3Cpolygon points='30.00,25.98 15.00,51.96 -15.00,51.96 -30.00,25.98 -15.00,0.00 15.00,0.00' fill='none' stroke='%23e0a92e' stroke-opacity='0.45' stroke-width='2.5'/%3E%3Cpolygon points='75.00,0.00 60.00,25.98 30.00,25.98 15.00,0.00 30.00,-25.98 60.00,-25.98' fill='none' stroke='%23e0a92e' stroke-opacity='0.45' stroke-width='2.5'/%3E%3Cpolygon points='75.00,51.96 60.00,77.94 30.00,77.94 15.00,51.96 30.00,25.98 60.00,25.98' fill='none' stroke='%23e0a92e' stroke-opacity='0.45' stroke-width='2.5'/%3E%3Cpolygon points='120.00,25.98 105.00,51.96 75.00,51.96 60.00,25.98 75.00,0.00 105.00,0.00' fill='none' stroke='%23e0a92e' stroke-opacity='0.45' stroke-width='2.5'/%3E%3C/svg%3E\")"

// The honey the comb sits in.
export const HONEY_WASH = 'linear-gradient(160deg, #fffdf5 0%, #fff8e7 45%, #fdf0d5 100%)'

// `dark` is the same preset in the dark theme: a pale background behind dark
// cards would undo the theme, so each light preset has a night-time version.
export const BACKGROUND_PRESETS = [
  { key: 'honeycomb', label: 'Honeycomb', css: { backgroundImage: `${HONEYCOMB_CELLS}, ${HONEY_WASH}` },
    dark: { backgroundImage: 'linear-gradient(160deg, #0F1422 0%, #221D0E 55%, #0F1422 100%)' } },
  { key: 'night', label: 'Night', css: { backgroundImage: 'linear-gradient(160deg, #0B0F1A 0%, #101B3A 50%, #0B0F1A 100%)' } },
  { key: 'sky', label: 'Sky', css: { backgroundImage: 'linear-gradient(160deg, #f7faff 0%, #e8efff 55%, #dbe6ff 100%)' },
    dark: { backgroundImage: 'linear-gradient(160deg, #0B0F1A 0%, #13234D 55%, #0B0F1A 100%)' } },
  { key: 'silver', label: 'Silver', css: { backgroundImage: 'linear-gradient(160deg, #fafafa 0%, #eceef2 55%, #dfe3ea 100%)' },
    dark: { backgroundImage: 'linear-gradient(160deg, #0E1118 0%, #1C212B 55%, #0E1118 100%)' } },
]

const doc = teamDoc('home_screen', 'scrum-home-screen')

// { hidden: { week: true, ... }, background: { kind, ... }, checkLeaderboardSize: 10 }
export const useHomeScreen = () => doc.use()

// How many people the app check leaderboard lists (Settings › Home screen).
export function setLeaderboardSize(size) {
  return doc.set({ checkLeaderboardSize: size })
}

// Only the change is written, onto the server's copy (teamDoc.js).
export function setWidgetHidden(key, hidden) {
  return doc.set({ hidden: { [key]: !!hidden } })
}

// { kind: 'preset', preset: 'night' } | { kind: 'color', color: '#123456' }
// | { kind: 'image', url }
// A change merges (mergePatch.js), so the fields of the other kinds are cleared.
export function setBackground(background) {
  return doc.set({ background: { kind: null, preset: null, color: null, url: null, ...background } })
}

// The style for the home screen's scrolling area, in this theme ('dark' or 'light').
export function backgroundStyle(bg, theme) {
  if (bg?.kind === 'color' && /^#[0-9a-f]{6}$/i.test(bg.color || '')) return { backgroundColor: bg.color }
  if (bg?.kind === 'image' && bg.url) {
    return { backgroundImage: `url("${String(bg.url).replace(/"/g, '%22')}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
  }
  const preset = BACKGROUND_PRESETS.find(p => p.key === bg?.preset) || BACKGROUND_PRESETS[0]
  return { ...((theme === 'dark' && preset.dark) || preset.css), backgroundAttachment: 'local' }
}

// Settings' "Edit home screen" button: leaves a note, then opens Home, which
// starts in edit mode once and clears the note.
const EDIT_KEY = 'scrum-home-edit'
export function requestHomeEdit() {
  try { sessionStorage.setItem(EDIT_KEY, '1') } catch { /* ignore */ }
}
export function homeEditRequested() {
  try { return sessionStorage.getItem(EDIT_KEY) === '1' } catch { return false }
}
export function clearHomeEditRequest() {
  try { sessionStorage.removeItem(EDIT_KEY) } catch { /* ignore */ }
}
