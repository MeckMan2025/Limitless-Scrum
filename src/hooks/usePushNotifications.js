import { useState, useEffect, useCallback } from 'react'
import { restHeaders, ensureUserToken } from '../lib/restHeaders'
import { supabase } from '../supabase'
import { useUser } from '../contexts/UserContext'

// Raw REST upsert/delete — supabase JS client hangs silently in some cases.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

async function restUpsertSubscription(row) {
  const res = await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?on_conflict=user_id,endpoint`, {
    method: 'POST',
    headers: {
      ...restHeaders(),
      'Content-Type': 'application/json',
      Prefer: 'return=minimal,resolution=merge-duplicates',
    },
    body: JSON.stringify(row),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error('upsert failed: ' + res.status + ' ' + body)
  }
}

async function restDeleteSubscription(userId, endpoint) {
  const res = await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&endpoint=eq.${encodeURIComponent(endpoint)}`, {
    method: 'DELETE',
    headers: restHeaders(),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error('delete failed: ' + res.status + ' ' + body)
  }
}

// The public key this site's server signs its alerts with (server/push.js).
// Asked for rather than built in: the preview and the live site have their own.
async function fetchPushKey() {
  const res = await fetch(`${supabaseUrl}/push-key`)
  const key = res.ok ? (await res.json().catch(() => null))?.key : null
  if (typeof key !== 'string' || !key) throw new Error('no push key from the server')
  return key
}

// Whose this device's subscription is. A browser has one push subscription,
// whoever is signed in: on a shared computer (the kiosk laptop) it must stay
// the person's who turned alerts on, and never pass to the next person to sign
// in, who never asked for them (1.9.0).
const OWNER_KEY = 'scrum-push-owner'
const ownerOf = () => { try { return localStorage.getItem(OWNER_KEY) } catch { return null } }
const setOwner = (id) => { try { if (id) localStorage.setItem(OWNER_KEY, String(id)); else localStorage.removeItem(OWNER_KEY) } catch { /* private window */ } }

// On signing out: this device stops getting that person's alerts. Never takes
// more than a couple of seconds, and never fails the sign-out.
export async function dropPushOnSignOut(userId) {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    await Promise.race([
      (async () => {
        const reg = await navigator.serviceWorker.getRegistration()
        const sub = await reg?.pushManager?.getSubscription()
        if (!sub) return
        const endpoint = sub.endpoint
        await sub.unsubscribe().catch(() => {})
        if (userId) await restDeleteSubscription(userId, endpoint).catch(() => {})
      })(),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ])
  } catch { /* signing out goes ahead */ } finally {
    setOwner(null)
  }
}

// Whether this person wants computer notifications on this device, for the ones
// the open app makes itself (NotificationBell). The browser's permission alone
// doesn't say so: it stays granted after the switch in Settings is turned off.
// Anything unsure counts as off: a missed pop-up is better than an unwanted
// one, and the notice is still in the app.
export async function deviceAlertsOn(userId) {
  try {
    if (!userId || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
    if (!('serviceWorker' in navigator) || ownerOf() !== String(userId)) return false
    // Not serviceWorker.ready, which waits forever when there is no worker.
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager?.getSubscription()
    if (!sub) return false
    // Read each time: the switch may have been flipped on another device.
    if (!(await ensureUserToken())) return false
    const res = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=notification_prefs`, {
      headers: restHeaders(),
      cache: 'no-store',
    })
    if (!res.ok) return false
    const profile = (await res.json())[0]
    // No prefs saved yet counts as on, as on the server (server/push.js).
    return !!profile && profile.notification_prefs?.enabled !== false
  } catch {
    return false
  }
}

function urlBase64ToUint8Array(base64String) {
  const cleaned = base64String.trim().replace(/\s/g, '')
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4)
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export function usePushNotifications() {
  const { user } = useUser()
  const [isSubscribed, setIsSubscribed] = useState(false)
  const [permission, setPermission] = useState('default')

  const isSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window

  // Check current state on mount and sync browser subscription to DB.
  // Self-heal: if iOS evicted the subscription but permission is still granted,
  // silently re-subscribe so we don't go quiet over time.
  useEffect(() => {
    if (!isSupported) return
    setPermission(Notification.permission)

    // Convert a subscription's applicationServerKey (ArrayBuffer) to base64url
    // so we can compare it against the server's current public key.
    const subKeyToBase64Url = (sub) => {
      try {
        const buf = sub.options?.applicationServerKey
        if (!buf) return null
        const bytes = new Uint8Array(buf)
        let bin = ''
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      } catch { return null }
    }

    navigator.serviceWorker.ready.then(async (reg) => {
      let sub = await reg.pushManager.getSubscription()
      // Someone else's (or nobody's on record, from before 1.9.0 or a sign-out
      // that couldn't finish): not this person's alerts to adopt. They turn
      // alerts on themselves in Settings if they want them here.
      const mine = !!user && ownerOf() === String(user.id)
      if (!mine) { setIsSubscribed(false); return }

      // Offline, or an older server: leave everything as it is.
      let publicKey
      try { publicKey = await fetchPushKey() } catch { setIsSubscribed(!!sub); return }

      // If the existing subscription was made with a stale VAPID key, nuke it
      // so we can re-subscribe with the current one.
      if (sub) {
        const subKey = subKeyToBase64Url(sub)
        if (subKey && subKey !== publicKey) {
          console.warn('[Push] VAPID key mismatch — unsubscribing and re-subscribing')
          const oldEndpoint = sub.endpoint
          try { await sub.unsubscribe() } catch {}
          if (user) {
            await restDeleteSubscription(user.id, oldEndpoint).catch(() => {})
          }
          sub = null
        }
      }

      if (!sub && Notification.permission === 'granted' && user) {
        try {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          })
          console.log('[Push] auto-resubscribed')
        } catch (err) {
          console.warn('[Push] auto-resubscribe failed:', err)
        }
      }

      setIsSubscribed(!!sub)

      if (sub && user) {
        const subJson = sub.toJSON()
        restUpsertSubscription({
          user_id: user.id,
          endpoint: subJson.endpoint,
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        }).catch((err) => console.warn('Failed to sync push subscription to DB:', err))
      }
    })
  }, [isSupported, user])

  const subscribe = useCallback(async () => {
    console.log('[Push] subscribe called, isSupported:', isSupported, 'user:', !!user)
    if (!isSupported) { console.warn('[Push] Not supported'); return false }
    if (!user) { console.warn('[Push] No user'); return false }

    try {
      const perm = await Notification.requestPermission()
      console.log('[Push] Permission result:', perm)
      setPermission(perm)
      if (perm !== 'granted') return false

      const reg = await navigator.serviceWorker.ready
      console.log('[Push] Service worker ready')
      const publicKey = await fetchPushKey()

      // One made with another key would block this one: let it go first.
      const old = await reg.pushManager.getSubscription()
      if (old) {
        await old.unsubscribe().catch(() => {})
        await restDeleteSubscription(user.id, old.endpoint).catch(() => {})
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      })
      console.log('[Push] Browser subscription created')

      const subJson = sub.toJSON()
      try {
        setOwner(user.id)
        await restUpsertSubscription({
          user_id: user.id,
          endpoint: subJson.endpoint,
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        })
      } catch (err) {
        console.error('[Push] DB save failed:', err)
        return false
      }

      console.log('[Push] Subscription saved to DB')
      setIsSubscribed(true)
      return true
    } catch (err) {
      console.error('[Push] Subscribe error:', err)
      return false
    }
  }, [isSupported, user])

  const unsubscribe = useCallback(async () => {
    if (!isSupported || !user) return false

    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        const endpoint = sub.endpoint
        await sub.unsubscribe()
        await restDeleteSubscription(user.id, endpoint).catch((err) => console.warn('DB delete failed:', err))
      }
      setOwner(null)
      setIsSubscribed(false)
      return true
    } catch (err) {
      console.error('Push unsubscribe failed:', err)
      return false
    }
  }, [isSupported, user])

  return { isSupported, isSubscribed, permission, subscribe, unsubscribe }
}
