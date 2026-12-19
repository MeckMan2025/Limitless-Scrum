import { useSyncExternalStore } from 'react'

// "Suggest text changes on screen": an Admin points at wording anywhere in the
// app, types what it should say, and sends all of it as one suggestion
// (components/TextChangeMode.jsx).
//
// Whether it is on is kept here, not in a component: the Suggestions page
// starts it, and App shows it over every screen. In memory only, so a reload
// always starts with it off.

// `picking` is the bar's "Pick text" setting; off is "Move around".
const OFF = { on: false, picking: false }
let state = OFF
const listeners = new Set()

function set(next) {
  state = next
  for (const fn of listeners) fn()
}

export const startTextChanges = () => { if (!state.on) set({ on: true, picking: false }) }
export const stopTextChanges = () => { if (state.on) set(OFF) }
export const setPicking = (picking) => {
  if (state.on && state.picking !== picking) set({ on: true, picking })
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const getState = () => state

// { on, picking }
export function useTextChangeMode() {
  return useSyncExternalStore(subscribe, getState)
}

// The longest old or new wording, and the longest suggestion. The second is
// the server's own limit (MAX_SUGGESTION in server/suggestionRules.js).
export const MAX_WORDS = 300
export const MAX_TEXT = 5000

// Wording as it reads on screen: line breaks and runs of spaces are one space.
export const tidy = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

// The suggestion's text. `changes` is [{ screen, oldText, newText }].
export function textChangesSuggestion(changes) {
  return [
    `Text changes (${changes.length})`,
    ...changes.map((c, i) => `${i + 1}. Screen: ${c.screen}. Now: "${c.oldText}". Change to: "${c.newText}".`),
  ].join('\n')
}
