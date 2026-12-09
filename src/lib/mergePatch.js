// JSON Merge Patch (RFC 7386): how a change to a team document (teamDoc.js)
// is applied, here for the screen at once and on the server for real.
//
//   mergePatch({ a: 1, hidden: { week: true } }, { hidden: { tasks: true } })
//     -> { a: 1, hidden: { week: true, tasks: true } }
//
// A plain object in the patch merges into the value under the same key; null
// removes the key; anything else (true, 'x', an array) replaces it. A key the
// patch doesn't name is left alone, so writing one switch can never undo
// another.

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export function mergePatch(target, patch) {
  if (!isPlain(patch)) return patch
  const out = isPlain(target) ? { ...target } : {}
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else out[k] = isPlain(v) ? mergePatch(out[k], v) : v
  }
  return out
}
