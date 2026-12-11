import { useState, useEffect, useRef, useCallback } from 'react'
import { storedTeamScope, storedDocId } from '../lib/teamScope'
import { lazyHeadersWith } from '../lib/restHeaders'
import { saveTeamDocChange } from '../lib/teamDocSave'
import { supabase } from '../supabase'
import { channelName } from './realtimeChannel'

// Season goals + which entry/task maps to which goal. One JSON doc, no schema change.
//   data = { goals: [{ id, name }], entryGoal: { [entryId]: goalId }, taskGoal: { [taskId]: goalId } }
const DOC_ID = 'season_goals'
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY
const headers = lazyHeadersWith({ 'Content-Type': 'application/json' })
const uid = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

export function useGoals() {
  const [data, setData] = useState({ goals: [], entryGoal: {}, taskGoal: {} })
  const ref = useRef({ goals: [], entryGoal: {}, taskGoal: {} })
  const stored = useRef({}) // the server's copy
  const apply = (d) => {
    const merged = { goals: (d && d.goals) || [], entryGoal: (d && d.entryGoal) || {}, taskGoal: (d && d.taskGoal) || {} }
    ref.current = merged
    setData(merged)
  }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${url}/rest/v1/scouting_schedule?${storedTeamScope()}&id=eq.${storedDocId(DOC_ID)}&select=data`, { headers })
        if (res.ok) { const rows = await res.json(); stored.current = rows?.[0]?.data || {}; apply(stored.current) }
      } catch { /* ignore */ }
    })()
    const ch = supabase
      .channel(channelName('season-goals'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'scouting_schedule' }, (p) => {
        if (p.new?.id === storedDocId(DOC_ID)) { stored.current = p.new.data || {}; apply(stored.current) }
      })
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [])

  const persist = useCallback(async (next) => {
    const before = ref.current
    apply(next)
    try {
      // Only the change goes, onto the server's copy (lib/teamDocSave.js).
      stored.current = await saveTeamDocChange(DOC_ID, { stored: stored.current, before, next })
      apply(stored.current)
    } catch (e) {
      apply(before) // not saved: show what is really there
      console.warn(`${DOC_ID}: ${e.message}`)
    }
  }, [])

  const addGoal = useCallback((name) => {
    const n = (name || '').trim()
    if (!n) return null
    const g = { id: uid(), name: n }
    persist({ ...ref.current, goals: [...ref.current.goals, g] })
    return g.id
  }, [persist])

  const removeGoal = useCallback((id) => {
    persist({ ...ref.current, goals: ref.current.goals.filter(g => g.id !== id) })
  }, [persist])

  const setEntryGoal = useCallback((entryId, goalId) => {
    const eg = { ...ref.current.entryGoal }
    if (goalId) eg[entryId] = goalId; else delete eg[entryId]
    persist({ ...ref.current, entryGoal: eg })
  }, [persist])

  const setTaskGoal = useCallback((taskId, goalId) => {
    const tg = { ...ref.current.taskGoal }
    if (goalId) tg[taskId] = goalId; else delete tg[taskId]
    persist({ ...ref.current, taskGoal: tg })
  }, [persist])

  return { goals: data.goals, entryGoal: data.entryGoal, taskGoal: data.taskGoal, addGoal, removeGoal, setEntryGoal, setTaskGoal }
}
