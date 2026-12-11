import { useState, useEffect, useRef, useCallback } from 'react'
import { storedTeamScope, storedDocId } from '../lib/teamScope'
import { saveTeamDocChange } from '../lib/teamDocSave'
import { restHeaders } from '../lib/restHeaders'
import { supabase } from '../supabase'
import { channelName } from '../lib/realtimeChannel'

// Robot build status — one JSON doc (scouting_schedule row id='robot_status'),
// shared by every hardware role (CAD, Assembly/Building, Wiring). One robot,
// one board.
//
// Shape:
//   priority    string                          — what we're building right now
//   deadline    { label, date:'YYYY-MM-DD' }    — next hard deadline
//   blocked     [{ id, text, by, at }]          — what's stuck and why
//   subsystems  [{ id, name, emoji, status }]   — status: 'todo' | 'building' | 'testing' | 'redesign' | 'ready'
const DOC_ID = 'robot_status'

const EMPTY = {
  priority: '',
  deadline: { label: '', date: '' },
  blocked: [],
  subsystems: [
    { id: 'sub-drive', name: 'Drivetrain', emoji: '🛞', status: 'todo' },
    { id: 'sub-intake', name: 'Intake', emoji: '🦾', status: 'todo' },
    { id: 'sub-climb', name: 'Climber', emoji: '🧗', status: 'todo' },
    { id: 'sub-elec', name: 'Electronics', emoji: '⚡', status: 'todo' },
  ],
}

export function useRobotStatus() {
  const [doc, setDoc] = useState(null) // null = loading
  const ref = useRef(EMPTY)
  const stored = useRef({}) // the server's copy, without this screen's defaults
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  const headers = restHeaders({ 'Content-Type': 'application/json' })

  const apply = (d) => { ref.current = d; setDoc(d) }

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
      .channel(channelName('robot-status'))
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

  return { robot: doc || EMPTY, loading: doc === null, update }
}
