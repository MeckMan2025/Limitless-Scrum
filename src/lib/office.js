import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { restHeaders, jsonHeaders, ensureUserToken } from './restHeaders'
import { storedTeamScope, rowIsMine } from './teamScope'
import { canReceive } from './messagePeople'
import { channelName } from './realtimeChannel'
import { resizeToBlob, loadImageFile, uploadPhotoBlob, newPhotoName } from './photos'
import { useMessageGroups } from './messageGroups'
import { buildGroups } from './messageGroupRules'
import { taskLabel } from './taskProject'

// The Office tab's photos and documents (server/officeRules.js). The server
// hands this browser only what is shared with it, for reads and live updates
// alike, so everything here is ours to show.

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY
export const OFFICE_TABLE = 'office_items'
export const OFFICE_BUCKET = 'office'
// Bigger than the notebook's photos: these are for looking at.
const PHOTO_FULL = { max: 2400, quality: 0.85 }
const PHOTO_THUMB = { max: 480, quality: 0.75 }

async function rest(path, opts = {}) {
  await ensureUserToken()
  return fetch(`${url}/rest/v1/${path}`, { ...opts, headers: jsonHeaders({ Prefer: 'return=representation', ...(opts.headers || {}) }) })
}
async function why(res, fallback) {
  try { return (await res.json())?.message || fallback } catch { return fallback }
}

// ---- sharing ------------------------------------------------------------------

export const ONLY_ME = { everyone: false, people: [], groups: [], edit: false }

// Who it reaches, in words: "Only you", "Everyone", "Ana, Ben and CAD".
export function shareSummary(share, { people, groups }) {
  if (!share) return 'Only you'
  if (share.everyone) return 'Everyone on the team'
  const names = [
    ...(share.groups || []).map(id => groups.find(g => g.id === id)?.name).filter(Boolean),
    ...(share.people || []).map(id => people.find(p => String(p.id) === String(id))?.display_name).filter(Boolean),
  ]
  if (!names.length) return 'Only you'
  if (names.length <= 3) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`
}

// The same for an item. A task's work document follows the task's people, not a share.
export const sharedWith = (item, office) => (item.task_id ? 'Everyone on the task' : shareSummary(item.share, office))

// ---- a task's work document -------------------------------------------------------

// { id, title, updated_at, updated_by }, or null when there is none you can open.
export async function findTaskDoc(taskId) {
  const res = await rest(`${OFFICE_TABLE}?task_id=eq.${encodeURIComponent(taskId)}&select=id,title,updated_at,updated_by`)
  if (!res.ok) throw new Error(await why(res, "The work document couldn't be loaded"))
  const [row] = await res.json()
  return row || null
}

// Start one, named after the task. Rejects with the server's reason, and with
// .conflict set when the task already has one.
export async function startTaskDoc(task) {
  const res = await rest(OFFICE_TABLE, { method: 'POST', body: JSON.stringify([{ kind: 'doc', task_id: task.id, title: taskLabel(task), html: '<p></p>' }]) })
  if (!res.ok) {
    const e = new Error(await why(res, "The work document couldn't be started"))
    e.conflict = res.status === 409
    throw e
  }
  const [row] = await res.json()
  return row
}

// ---- linking an item in a message or announcement (OfficeLinks.jsx) ----------------

// Everything you can see, newest first, without the documents' text: what the
// picker's rows show and no more.
export async function listOfficeItems() {
  const res = await rest(`${OFFICE_TABLE}?select=id,kind,title,owner_id,owner_name,share,task_id&order=updated_at.desc`)
  if (!res.ok) throw new Error(await why(res, 'Office could not be loaded'))
  return res.json()
}

// One whole item, or null if it was deleted or isn't shared with you.
export async function loadOfficeItem(id) {
  const res = await rest(`${OFFICE_TABLE}?id=eq.${encodeURIComponent(id)}&select=*`)
  if (!res.ok) throw new Error(await why(res, "That couldn't be loaded"))
  const [row] = await res.json()
  return row || null
}

// ---- photo files ----------------------------------------------------------------

// The bucket is private: a photo is fetched with the sign-in and shown from a
// blob: address. Each file once per page load.
const blobs = new Map() // path -> Promise<string|null>
export function officeFileUrl(path) {
  if (!path) return Promise.resolve(null)
  if (!blobs.has(path)) {
    blobs.set(path, (async () => {
      await ensureUserToken()
      const res = await fetch(`${url}/storage/v1/object/authenticated/${OFFICE_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: restHeaders() })
      if (!res.ok) { blobs.delete(path); return null }
      return URL.createObjectURL(await res.blob())
    })().catch(() => { blobs.delete(path); return null }))
  }
  return blobs.get(path)
}

export function useOfficeFile(path) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    let live = true
    setSrc(null)
    officeFileUrl(path).then(s => { if (live) setSrc(s) })
    return () => { live = false }
  }, [path])
  return src
}

// Upload one picked file: a full-size photo and a thumbnail, under your own id.
// Returns what a new photo item names: { path, thumb_path, width, height }.
export async function uploadOfficePhoto(file, me) {
  const img = await loadImageFile(file)
  const [full, thumb] = await Promise.all([resizeToBlob(img, PHOTO_FULL), resizeToBlob(img, PHOTO_THUMB)])
  if (!full) throw new Error("That photo couldn't be read. Try a JPEG or PNG.")
  await ensureUserToken()
  const name = `${me}/${newPhotoName()}`
  await uploadPhotoBlob(url, key, OFFICE_BUCKET, `${name}.jpg`, full)
  const thumbOk = thumb ? await uploadPhotoBlob(url, key, OFFICE_BUCKET, `${name}_thumb.jpg`, thumb).then(() => true, () => false) : false
  const scale = Math.min(1, PHOTO_FULL.max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
  return {
    path: `${name}.jpg`, thumb_path: thumbOk ? `${name}_thumb.jpg` : null,
    width: Math.round((img.naturalWidth || 0) * scale) || null, height: Math.round((img.naturalHeight || 0) * scale) || null,
  }
}

// A photo for a document: one file, smaller than a photo item's (it sits in
// the text), under your own id. Returns its path, for <img data-office>.
const DOC_PHOTO = { max: 1600, quality: 0.8 }
export async function uploadOfficeDocImage(file, me) {
  const unreadable = "That photo couldn't be read. Try a JPEG or PNG."
  const img = await loadImageFile(file).catch(() => { throw new Error(unreadable) })
  const blob = await resizeToBlob(img, DOC_PHOTO)
  if (!blob) throw new Error(unreadable)
  await ensureUserToken()
  const path = `${me}/${newPhotoName()}.jpg`
  await uploadPhotoBlob(url, key, OFFICE_BUCKET, path, blob)
    .catch(() => { throw new Error("The photo couldn't be uploaded. Check your connection and try again.") })
  return path
}

// Show a document's photos: each <img data-office> inside root gets its file
// from the private bucket, fetched with the sign-in. One that can't be loaded
// (deleted, or not ours to see) is marked "missing" instead.
export function showDocImages(root) {
  if (!root) return
  root.querySelectorAll('img[data-office]').forEach(img => {
    officeFileUrl(img.getAttribute('data-office')).then(src => {
      if (src) { img.src = src; img.classList.remove('missing') } else img.classList.add('missing')
    })
  })
}

// Save a photo you can see to this device.
export async function downloadOfficePhoto(item) {
  const src = await officeFileUrl(item.photo?.path)
  if (!src) throw new Error('download')
  const a = document.createElement('a')
  a.href = src
  a.download = `${(item.title || item.caption || 'photo').replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'photo'}.jpg`
  document.body.appendChild(a); a.click(); a.remove()
}

// ---- the items ------------------------------------------------------------------

// { me, items, loaded, error, reload, add, change, remove, people, groups }
//   people  teammates who can use Office (for the share picker), you included
//   groups  the message groups, with who is in them now
export function useOffice(me) {
  const [byId, setById] = useState({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(null)
  const [people, setPeople] = useState([])
  const { saved } = useMessageGroups()
  const turn = useRef(0)

  const load = useCallback(async () => {
    const t = ++turn.current
    try {
      const res = await rest(`${OFFICE_TABLE}?select=*&order=updated_at.desc`)
      if (!res.ok) throw new Error(await why(res, 'Office could not be loaded'))
      const rows = await res.json()
      if (t !== turn.current) return
      setById(Object.fromEntries(rows.map(r => [r.id, r])))
      setError(null)
    } catch (e) {
      if (t === turn.current) setError(e.message || 'Office could not be loaded')
    } finally {
      if (t === turn.current) setLoaded(true)
    }
  }, [])

  const loadPeople = useCallback(async () => {
    try {
      const res = await rest(`profiles?${storedTeamScope()}&select=id,display_name,avatar_url,authority_tier,function_tags,team_number`)
      if (!res.ok) return
      const rows = await res.json()
      setPeople(rows.filter(p => p.id && p.display_name && canReceive(p))
        .map(p => ({ ...p, function_tags: Array.isArray(p.function_tags) ? p.function_tags : [] }))
        .sort((a, b) => a.display_name.localeCompare(b.display_name)))
    } catch { /* offline: keep who we have */ }
  }, [])

  useEffect(() => {
    if (!me) return
    load(); loadPeople()
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', load)
    const channel = supabase
      .channel(channelName(`office-${me}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: OFFICE_TABLE }, (p) => {
        if (p.eventType === 'DELETE') {
          const gone = p.old?.id
          if (gone) setById(prev => { if (!prev[gone]) return prev; const next = { ...prev }; delete next[gone]; return next })
          return
        }
        if (p.new?.id) setById(prev => ({ ...prev, [p.new.id]: p.new }))
      })
      // Groups follow positions: someone's new position can change what they see.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, (p) => {
        if (rowIsMine(p.new || p.old)) { loadPeople(); if (String((p.new || p.old)?.id) === String(me)) load() }
      })
      .subscribe((status) => { if (status === 'SUBSCRIBED') load() })
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', load)
      supabase.removeChannel(channel)
    }
  }, [me, load, loadPeople])

  // A change to the message groups can change what is shared with you.
  const firstGroups = useRef(true)
  useEffect(() => { if (firstGroups.current) { firstGroups.current = false; return } if (me) load() }, [saved, me, load])

  const groups = useMemo(() => buildGroups(saved, people), [saved, people])
  const items = useMemo(() => Object.values(byId).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))), [byId])

  const put = (row) => setById(prev => ({ ...prev, [row.id]: row }))

  // Each rejects with the server's reason. change() rejects with .conflict set
  // when someone saved since `rev`.
  const add = useCallback(async (rows) => {
    const res = await rest(OFFICE_TABLE, { method: 'POST', body: JSON.stringify(rows) })
    if (!res.ok) throw new Error(await why(res, "Couldn't save that"))
    const saved = await res.json()
    saved.forEach(put)
    return saved
  }, [])

  const change = useCallback(async (id, patch) => {
    const res = await rest(`${OFFICE_TABLE}?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) })
    if (!res.ok) {
      const e = new Error(await why(res, "Couldn't save that"))
      e.conflict = res.status === 409
      throw e
    }
    const [row] = await res.json()
    // Nothing matched: it was deleted, or you lost access (taken off the task)
    // while it was on screen. Saying "saved" here would lose what was typed.
    if (!row) throw new Error("You no longer have access to this, so your change wasn't saved")
    put(row)
    return row
  }, [])

  const remove = useCallback(async (id) => {
    const res = await rest(`${OFFICE_TABLE}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.ok) throw new Error(await why(res, "Couldn't delete that"))
    setById(prev => { const next = { ...prev }; delete next[id]; return next })
  }, [])

  // The newest copy of one item from the server (for a document whose save was refused).
  const fetchOne = useCallback(async (id) => {
    const res = await rest(`${OFFICE_TABLE}?id=eq.${encodeURIComponent(id)}&select=*`)
    if (!res.ok) return null
    const [row] = await res.json()
    if (row) put(row)
    return row || null
  }, [])

  return { items, loaded, error, reload: load, add, change, remove, fetchOne, people, groups }
}
