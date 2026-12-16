import { useCallback, useEffect, useRef, useState } from 'react'
import { restHeaders, ensureUserToken } from './restHeaders'
import { OFFICE_TABLE } from './office'

// Guides: Office documents their owner marked as the how-to for a board
// (guide_board, server/officeRules.js). Boards list theirs, and a task names
// the ones that explain it (tasks.guides, a list of document ids).

const url = import.meta.env.VITE_SUPABASE_URL
// Not the text: a list needs only what it shows. loadGuide gets one whole.
const LIST_COLUMNS = 'id,title,guide_board,owner_name,updated_at'

async function get(query) {
  await ensureUserToken()
  const res = await fetch(`${url}/rest/v1/${OFFICE_TABLE}?kind=eq.doc&guide_board=not.is.null&${query}`, { headers: restHeaders() })
  if (!res.ok) throw new Error('Guides could not be loaded')
  return res.json()
}

// What a guide's board is called. Its board may have been deleted since.
export const guideBoardName = (boards, id) => (boards || []).find(b => b.id === id)?.name || 'deleted board'

// One whole guide, or null if it was deleted or is no longer a guide.
export async function loadGuide(id) {
  const [row] = await get(`id=eq.${encodeURIComponent(id)}&select=*`)
  return row || null
}

// The team's guides, loaded when whatever shows them opens.
//   guides   [{ id, title, guide_board, owner_name, updated_at }] by title; null until they arrive
//   loading  still waiting for the first answer
//   error    why they couldn't be loaded, or null
export function useGuides() {
  const [guides, setGuides] = useState(null)
  const [error, setError] = useState(null)
  const turn = useRef(0)

  const reload = useCallback(async () => {
    const t = ++turn.current
    setError(null)
    try {
      const rows = await get(`select=${LIST_COLUMNS}`)
      if (t === turn.current) setGuides(rows.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''))))
    } catch {
      if (t === turn.current) setError("Guides couldn't be loaded.")
    }
  }, [])
  useEffect(() => {
    reload()
    return () => { turn.current++ } // closed before the answer came
  }, [reload])

  return { guides, loading: !guides && !error, error, reload }
}
