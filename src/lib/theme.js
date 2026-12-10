import { useSyncExternalStore } from 'react'

// Dark or light, for this device.
//
// The choice ('dark', 'light' or 'system', which follows the device) is kept
// in this browser; the look itself is html[data-theme], which every colour in
// the app reads through CSS variables (tailwind.theme.js). Applied once before
// React mounts (main.jsx) so the page never flashes the other theme.

const KEY = 'scrum-theme'
export const THEME_CHOICES = [
  { key: 'system', label: 'Match device' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
]

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
const listeners = new Set()

export function getThemeChoice() {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === 'dark' || saved === 'light' ? saved : 'system'
  } catch { return 'system' }
}

// 'dark' or 'light': what is on screen.
export function getTheme() {
  const choice = getThemeChoice()
  if (choice !== 'system') return choice
  return media?.matches ? 'dark' : 'light'
}

function apply() {
  const theme = getTheme()
  document.documentElement.dataset.theme = theme
  // The phone's status bar and the browser's frame match the page.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0B0F1A' : '#EEF2FB')
  for (const fn of listeners) fn()
}

export function setThemeChoice(choice) {
  try {
    if (choice === 'dark' || choice === 'light') localStorage.setItem(KEY, choice)
    else localStorage.removeItem(KEY)
  } catch { /* private mode: the choice lasts until the page closes */ }
  apply()
}

export function installTheme() {
  apply()
  media?.addEventListener?.('change', apply)
  // Another tab of the app changed it.
  window.addEventListener('storage', (e) => { if (e.key === KEY) apply() })
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

// { theme: 'dark' | 'light', choice: 'dark' | 'light' | 'system' }
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme)
  const choice = useSyncExternalStore(subscribe, getThemeChoice)
  return { theme, choice }
}
