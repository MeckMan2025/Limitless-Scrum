// The left menu's order (navOrder.js), without the app around it, so it can
// be tested on its own.

// ids in the team's order: placed ones by their place, then the rest in the
// order given (an item new since the order was saved goes at the end).
export function arrange(ids, positions = {}) {
  const at = (id) => (Number.isInteger(positions?.[id]) ? positions[id] : Infinity)
  return ids
    .map((id, i) => ({ id, i }))
    .sort((a, b) => (at(a.id) - at(b.id)) || (a.i - b.i))
    .map((x) => x.id)
}
