import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { restHeaders } from './restHeaders'
import { mergePatch } from './mergePatch'
import { storedDocId } from './teamScope'
import { channelName } from './realtimeChannel'

// A small settings document that belongs to the whole team: one row in
// scouting_schedule (the same place the team-wide app settings live), read by
// every account on every computer, and pushed to all of them the moment it
// changes. This device keeps a copy in localStorage so the screen is right
// before the first answer arrives.
//
//   const doc = teamDoc('feature_switches', 'scrum-features')
//   doc.get()            the current value (an object; {} until known)
//   doc.set(change)      change it, here and for everyone: an object of only
//                        the keys to change ({ whatsNew: false }; nested
//                        objects merge, null removes: mergePatch.js). Only
//                        the change is sent, and the server merges it into its
//                        copy (server/teamDocs.js), never this device's cache,
//                        so nothing anyone else set is lost. Rejects if it
//                        couldn't be saved.
//   doc.use()            the value, in a component, kept current
//   doc.known()          has this device ever had the team's answer? (false on a
//                        fresh browser until the first read after signing in)
//   doc.useStatus()      { loaded, error, retry }: loaded once the server has
//                        answered on this device; error if it couldn't
//
// Used by the feature switches (features.js), the menu order (navOrder.js) and the home screen
// (homeScreen.js).

const url = import.meta.env.VITE_SUPABASE_URL

export function teamDoc(docId, cacheKey) {
  const listeners = new Set()
  let status = { loaded: false, error: null }

  const get = () => {
    try { return JSON.parse(localStorage.getItem(cacheKey) || '{}') || {} } catch { return {} }
  }

  const notify = () => listeners.forEach(l => l())

  const apply = (value) => {
    try { localStorage.setItem(cacheKey, JSON.stringify(value || {})) } catch { /* ignore */ }
    notify()
  }

  const setStatus = (next) => { status = { ...status, ...next }; notify() }

  // Read it once and keep listening, for as long as the app is open. Started by
  // the first screen that asks; again after signing in, since before that the
  // database answers nobody.
  let syncing = null
  let channel = null
  const startSync = () => {
    if (syncing) return syncing
    syncing = (async () => {
      try {
        const res = await fetch(`${url}/rest/v1/scouting_schedule?id=eq.${storedDocId(docId)}&select=data`, { headers: restHeaders() })
        if (!res.ok) {
          syncing = null
          setStatus({ error: res.status === 401 ? null : `The server said ${res.status}` })
          return
        }
        const rows = await res.json()
        // No row is an answer too: nobody has changed anything yet.
        apply(rows[0]?.data || {})
        setStatus({ loaded: true, error: null })
      } catch {
        syncing = null
        setStatus({ error: 'Could not reach the server' })
        return
      }
      if (!channel) {
        channel = supabase
          .channel(channelName(`team-doc-${storedDocId(docId)}`))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'scouting_schedule', filter: `id=eq.${storedDocId(docId)}` }, (p) => {
            if (p.new?.data) apply(p.new.data)
          })
          .subscribe()
      }
    })()
    return syncing
  }
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') { syncing = null; startSync() }
  })

  const retry = () => { syncing = null; setStatus({ error: null }); return startSync() }

  const set = async (change) => {
    // Shown here at once; then replaced by what the server ends up holding.
    const mine = get()
    apply(mergePatch(mine, change))
    try {
      const res = await fetch(`${url}/rest/v1/scouting_schedule`, {
        method: 'POST',
        headers: restHeaders({ 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates, return=representation' }),
        body: JSON.stringify({ id: storedDocId(docId), data: change }),
      })
      if (!res.ok) {
        const why = await res.json().then((b) => b?.message, () => null)
        throw new Error(why || `Could not save the team settings (${res.status})`)
      }
      const written = (await res.json())[0]?.data
      if (written) apply(written)
      setStatus({ loaded: true, error: null })
      return written
    } catch (err) {
      // Put back what this device had, look again at the server's copy, and
      // let the screen say so.
      apply(mine)
      retry()
      throw err
    }
  }

  const use = () => {
    const [value, setValue] = useState(get)
    useEffect(() => {
      const update = () => setValue(get())
      listeners.add(update)
      const onStorage = (e) => { if (e.key === cacheKey || e.key === null) update() }
      window.addEventListener('storage', onStorage)
      // The answer may have come between the first render and now, with no
      // one listening yet: take it.
      update()
      startSync()
      return () => { listeners.delete(update); window.removeEventListener('storage', onStorage) }
    }, [])
    return value
  }

  // A cached copy from an earlier answer, or an answer on this page (a row,
  // or no row: nobody has changed anything). So once useStatus() says
  // loaded, known() is true too.
  const known = () => {
    if (status.loaded) return true
    try { return localStorage.getItem(cacheKey) !== null } catch { return false }
  }

  const useStatus = () => {
    const [s, setS] = useState(status)
    useEffect(() => {
      const update = () => setS(status)
      listeners.add(update)
      update()
      startSync()
      return () => { listeners.delete(update) }
    }, [])
    return { ...s, retry }
  }

  return { get, set, use, useStatus, known }
}
