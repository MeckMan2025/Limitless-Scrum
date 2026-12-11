// supabase-js hands back the channel already open under a name, if there is
// one, instead of a new one. Removing a channel takes a round trip, so an
// effect that re-runs (its deps changed, the page was left and come back to,
// a second component using the same hook) asked for the name while the old
// channel was still being removed, got that one back, and never heard another
// change. Every subscription gets its own name instead. Only the names of
// presence and broadcast channels mean anything to the server; postgres
// changes go by table and filter.
let n = 0
export const channelName = (base) => `${base}#${++n}${Math.random().toString(36).slice(2, 7)}`

// A presence channel has to keep its shared name, so it waits instead: the
// next one is opened only once the last one with that name is fully gone.
const leaving = new Map()
export function namedChannel(supabase, topic, open) {
  let channel = null
  let done = false
  const prior = leaving.get(topic) || Promise.resolve()
  prior.then(() => { if (!done) channel = open() })
  return () => {
    done = true
    if (!channel) return
    const c = channel
    const gone = prior
      .then(() => supabase.removeChannel(c))
      .catch(() => {})
      .then(() => {
        // A refused leave keeps it in the list; drop it so the next open is new.
        const realtime = supabase.realtime
        if (realtime?.channels?.includes(c)) realtime.channels = realtime.channels.filter((x) => x !== c)
      })
    leaving.set(topic, gone)
  }
}
