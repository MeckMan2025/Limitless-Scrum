// What kind of device the app is open on, for Analytics (server/appSessions.js):
// worked out from the browser, so it is a good guess, not a certainty.
//
// Shared with the server, which refuses any other value, so it imports nothing.

export const DEVICES = ['phone', 'tablet', 'chromebook', 'computer']

export const DEVICE_LABELS = { phone: 'Phone', tablet: 'Tablet', chromebook: 'Chromebook', computer: 'Other computer' }

// nav: the browser's navigator (passed in only to try it out).
export function deviceKind(nav = typeof navigator === 'undefined' ? null : navigator) {
  const ua = String(nav?.userAgent || '')
  if (/CrOS/.test(ua)) return 'chromebook'
  // An iPad asks for the desktop site, so it says it is a Mac; only its touch
  // screen gives it away.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1)) return 'tablet'
  // Android phones say "Mobile"; Android tablets don't.
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet'
  if (/iPhone/.test(ua)) return 'phone'
  return 'computer'
}
