// How a change to a team document (one row in scouting_schedule) is applied:
// here for the screen at once, and on the server for real (server/teamDocs.js).
// JSON Merge Patch (RFC 7386), plus lists of items that have ids.
//
//   mergePatch({ a: 1, hidden: { week: true } }, { hidden: { tasks: true } })
//     -> { a: 1, hidden: { week: true, tasks: true } }
//
// - A plain object in the patch merges into the value under the same key;
//   null removes the key; a key the patch doesn't name is left alone.
// - A list of items with ids ([{ id, ... }]) is changed one item at a time:
//     { bugs: { $items: { b7: { id: 'b7', text: 'x' }, b3: null } } }
//   puts item b7 in (replacing one with that id, or adding it at the end) and
//   takes b3 out. Nothing else in the list moves.
// - A whole list of items with ids, sent onto a list of items with ids (what a
//   browser still running the old code sends), is merged by id: its items go
//   in, and items it leaves out stay. An item only ever goes when a patch
//   says null for it, so an out-of-date copy can't wipe anyone's items.
// - A list of distinct strings or numbers (the comms board's promoted ids)
//   can be changed by what goes in and out:
//     { promoted: { $add: ['d4'], $remove: ['d1'] } }
//   so two people promoting at once both count. Order is kept; new ones go
//   at the end. A whole list still replaces it (the old code).
// - Any other value (true, 'x', a whole list) replaces what was there.
//
// diffPatch(before, after) is the other half: the patch that takes `before`
// to `after`, sending only what changed. The hooks use it, so a screen can
// keep building the whole next value and still send only its change.

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const hasId = (v) => isPlain(v) && (typeof v.id === 'string' || typeof v.id === 'number')
export const isItemList = (v) => Array.isArray(v) && v.every(hasId)
const isItemsPatch = (v) => isPlain(v) && Object.keys(v).length === 1 && isPlain(v.$items)
const isPrimitive = (v) => typeof v === 'string' || typeof v === 'number'
const isSet = (v) => Array.isArray(v) && v.every(isPrimitive) && new Set(v).size === v.length
const isSetPatch = (v) => isPlain(v) && Object.keys(v).length > 0
  && Object.keys(v).every((k) => (k === '$add' || k === '$remove') && Array.isArray(v[k]) && v[k].every(isPrimitive))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function putItems(list, entries) {
  const out = Array.isArray(list) ? list.filter(hasId) : []
  for (const [id, item] of entries) {
    const at = out.findIndex((x) => String(x.id) === String(id))
    if (item === null) { if (at >= 0) out.splice(at, 1); continue }
    if (!isPlain(item)) continue
    const next = { ...item, id: at >= 0 ? out[at].id : (item.id ?? id) }
    if (at >= 0) out[at] = next
    else out.push(next)
  }
  return out
}

function putSet(list, { $add = [], $remove = [] }) {
  const out = (Array.isArray(list) ? list : []).filter((x) => !$remove.includes(x))
  for (const x of $add) if (!out.includes(x)) out.push(x)
  return out
}

export function mergePatch(target, patch) {
  if (isItemsPatch(patch)) return putItems(target, Object.entries(patch.$items))
  if (isSetPatch(patch)) return putSet(target, patch)
  if (isItemList(patch) && isItemList(target)) return putItems(target, patch.map((x) => [x.id, x]))
  if (!isPlain(patch)) return patch
  const out = isPlain(target) ? { ...target } : {}
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else out[k] = isPlain(v) || isItemList(v) ? mergePatch(out[k], v) : v
  }
  return out
}

export function diffPatch(before, after) {
  const patch = {}
  const b = isPlain(before) ? before : {}
  for (const k of Object.keys(b)) if (!(k in after)) patch[k] = null
  for (const [k, v] of Object.entries(after)) {
    const old = b[k]
    if (same(old, v)) continue
    if (isItemList(v) && (old === undefined || isItemList(old))) {
      const items = {}
      const was = new Map((old || []).map((x) => [String(x.id), x]))
      for (const x of v) if (!same(was.get(String(x.id)), x)) items[x.id] = x
      for (const id of was.keys()) if (!v.some((x) => String(x.id) === id)) items[id] = null
      patch[k] = { $items: items }
    } else if (isSet(v) && isSet(old) && (v.length || old.length)) {
      const set = {}
      const add = v.filter((x) => !old.includes(x)), remove = old.filter((x) => !v.includes(x))
      if (add.length) set.$add = add
      if (remove.length) set.$remove = remove
      // Only a change of order: send the list.
      patch[k] = Object.keys(set).length ? set : v
    } else if (isPlain(v) && isPlain(old)) patch[k] = diffPatch(old, v)
    else patch[k] = v
  }
  return patch
}
