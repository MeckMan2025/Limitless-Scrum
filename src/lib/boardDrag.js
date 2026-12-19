import { useSyncExternalStore } from 'react'

// Dragging task cards between columns, for this device.
//
// A drop saves at once, with nothing to confirm and no undo, so a slip while
// scrolling (above all on a phone) used to change a task's progress quietly.
// Dragging is off unless someone switches it on in Settings; "Move to" in the
// task window always works. Kept in this browser like the theme (theme.js).

const KEY = 'scrum-drag-tasks'
const listeners = new Set()
// Private mode can block storage: the choice then lasts until the page closes.
let fallback = null

export function getBoardDrag() {
  try {
    return localStorage.getItem(KEY) === 'on'
  } catch { return fallback === true }
}

function notify() { for (const fn of listeners) fn() }

export function setBoardDrag(on) {
  fallback = !!on
  try {
    if (on) localStorage.setItem(KEY, 'on')
    else localStorage.removeItem(KEY)
  } catch { /* private mode: kept in memory above */ }
  notify()
}

// Another tab of the app changed it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) notify() })
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

// true when cards can be dragged on this device.
export function useBoardDrag() {
  return useSyncExternalStore(subscribe, getBoardDrag)
}
