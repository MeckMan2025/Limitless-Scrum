import { restHeaders, ensureUserToken } from './restHeaders'

// Tell people about something that happened. The browser only names the
// event: what kind, and the id of the row it happened to. The server reads
// that row and decides who hears about it and what it says
// (server/notify.js); `extra` can only narrow it (e.g. `to`: the assignees
// just added) or name the role for a role change.
//
//   notify('task_assigned', task.id, { to: ['Ana Ortiz'] })
//   notify('task_completed', task.id)
//   notify('role_change', userId, { role: 'CAD' })
//
// Never throws: a notification that can't be sent doesn't undo the change.
export async function notify(kind, ref, extra = {}) {
  if (!kind || ref == null) return
  try {
    await ensureUserToken()
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/notify`, {
      method: 'POST',
      headers: restHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ kind, ref, ...extra }),
    })
    if (!res.ok) console.warn(`[notify] ${kind}:`, res.status, await res.text())
  } catch (err) {
    console.warn(`[notify] ${kind}:`, err)
  }
}
