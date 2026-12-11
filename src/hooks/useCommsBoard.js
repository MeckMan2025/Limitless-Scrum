import { useState, useEffect, useRef, useCallback } from 'react'
import { storedTeamScope, storedDocId } from '../lib/teamScope'
import { saveTeamDocChange } from '../lib/teamDocSave'
import { restHeaders } from '../lib/restHeaders'
import { supabase } from '../supabase'
import { channelName } from '../lib/realtimeChannel'

// Communications board — one JSON doc (scouting_schedule row id='comms_board'),
// same no-table pattern as the finance ledger. Anon REST + realtime.
//
// Shape:
//   queue      [{ id, text, by, at, done }]                     — things that still need communicating
//   drafts     [{ id, title, text, by, at, status, reviewed_by }] — status: 'pending' | 'approved' | 'denied'
//   published  [{ id, text, by, at }]                           — recently published / sent
//   promoted   [event ids]                                       — calendar events already promoted
const DOC_ID = 'comms_board'

const EMPTY = { queue: [], drafts: [], published: [], promoted: [] }

export function useCommsBoard() {
  const [board, setBoard] = useState(null) // null = loading
  const ref = useRef(EMPTY)
  const stored = useRef({}) // the server's copy, without this screen's defaults
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  const headers = restHeaders({ 'Content-Type': 'application/json' })

  const apply = (doc) => { ref.current = doc; setBoard(doc) }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${url}/rest/v1/scouting_schedule?${storedTeamScope()}&id=eq.${storedDocId(DOC_ID)}&select=data`, { headers })
        if (res.ok) {
          const rows = await res.json()
          const d = rows?.[0]?.data
          stored.current = d && typeof d === 'object' ? d : {}
          apply({ ...EMPTY, ...stored.current })
        } else apply(EMPTY)
      } catch { apply(EMPTY) }
    })()
    const ch = supabase
      .channel(channelName('comms-board'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'scouting_schedule' }, (p) => {
        if (p.new?.id === storedDocId(DOC_ID) && p.new?.data) { stored.current = p.new.data; apply({ ...EMPTY, ...p.new.data }) }
      })
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const persist = useCallback(async (next) => {
    const before = ref.current
    apply(next)
    try {
      // Only the change goes, onto the server's copy (lib/teamDocSave.js).
      stored.current = await saveTeamDocChange(DOC_ID, { stored: stored.current, before, next })
      apply({ ...EMPTY, ...stored.current })
    } catch (e) {
      apply(before) // not saved: show what is really there
      console.warn(`${DOC_ID}: ${e.message}`)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback((patch) => persist({ ...ref.current, ...patch }), [persist])

  return { board: board || EMPTY, loading: board === null, update }
}
