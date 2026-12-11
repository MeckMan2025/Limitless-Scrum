import { restHeaders } from './restHeaders'
import { diffPatch, mergePatch } from './mergePatch'
import { storedDocId } from './teamScope'

// Saving a change to one of the team's shared documents (a scouting_schedule
// row: the role dashboards, the meeting log, ...). Only what changed is sent,
// and the server merges it into its copy (server/teamDocs.js), so nothing
// anyone else saved is lost, even if this screen was out of date.
//
//   stored  what the server last said the document is (its data, or {})
//   before  what the screen showed (stored plus the screen's defaults)
//   next    what the screen wants it to be
//
// A key the server doesn't have yet (a default the screen filled in) goes
// whole, so the server gets all of it, not just the changed piece.
// Resolves to the document the server now holds; rejects if it couldn't save.
export async function saveTeamDocChange(docId, { stored = {}, before, next }) {
  const change = diffPatch(before ?? stored, next)
  for (const k of Object.keys(change)) if (!(k in (stored || {})) && next[k] !== undefined) change[k] = next[k]
  if (!Object.keys(change).length) return stored
  const url = import.meta.env.VITE_SUPABASE_URL
  const res = await fetch(`${url}/rest/v1/scouting_schedule`, {
    method: 'POST',
    headers: restHeaders({ 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates, return=representation' }),
    // The caller's team's own copy (storedDocId).
    body: JSON.stringify({ id: storedDocId(docId), data: change }),
  })
  if (!res.ok) {
    const why = await res.json().then((b) => b?.message, () => null)
    throw new Error(why || `Could not save (${res.status})`)
  }
  return (await res.json())[0]?.data ?? mergePatch(stored, change)
}
