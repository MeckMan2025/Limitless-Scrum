import { useState, useEffect, useRef, useCallback } from 'react'
import { storedTeamScope, storedDocId } from '../lib/teamScope'
import { restHeaders } from '../lib/restHeaders'
import { saveTeamDocChange } from '../lib/teamDocSave'
import { supabase } from '../supabase'
import { channelName } from '../lib/realtimeChannel'

// Global, team-wide app settings (one JSON doc, no new table needed).
const DOC_ID = 'app_settings'
const DEFAULTS = { teamPulseEnabled: true }

export function useAppSettings() {
  const [settings, setSettings] = useState(DEFAULTS)
  const ref = useRef(DEFAULTS)
  const stored = useRef({}) // the server's copy, without the defaults
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  const headers = restHeaders({ 'Content-Type': 'application/json' })

  const apply = (data) => { stored.current = data || {}; const merged = { ...DEFAULTS, ...(data || {}) }; ref.current = merged; setSettings(merged) }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${url}/rest/v1/scouting_schedule?${storedTeamScope()}&id=eq.${storedDocId(DOC_ID)}&select=data`, { headers })
        if (res.ok) { const rows = await res.json(); apply(rows?.[0]?.data) }
      } catch { /* ignore */ }
    })()
    const ch = supabase
      .channel(channelName('app-settings'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'scouting_schedule' }, (p) => {
        if (p.new?.id === storedDocId(DOC_ID)) apply(p.new.data)
      })
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const updateSettings = useCallback(async (patch) => {
    const before = ref.current
    const was = stored.current
    const next = { ...before, ...patch }
    apply(next)
    stored.current = was
    try {
      // Only the change goes, onto the server's copy (lib/teamDocSave.js).
      apply(await saveTeamDocChange(DOC_ID, { stored: was, before, next }))
    } catch (e) {
      apply(was) // not saved: show what is really there
      console.warn(`${DOC_ID}: ${e.message}`)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return { settings, updateSettings }
}
