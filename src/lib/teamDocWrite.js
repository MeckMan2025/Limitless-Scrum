// Changing a team document (teamDoc.js) without losing anyone else's changes.
//
// The document is one row in scouting_schedule: { id, data, rev }. A change is
// never written from what this browser happens to have cached, which may be
// nothing yet (a fresh browser before the first load) or out of date (another
// lead changed something since). Instead:
//
//   1. read the row as the server has it now, with its revision number;
//   2. apply only this change to it;
//   3. write it back on the condition that the revision is still the same
//      (PATCH ...&rev=eq.N, which the server checks under its table lock);
//   4. if someone else wrote in between, nothing matched: read again, re-apply.
//
// So two leads saving at nearly the same moment both keep their change.
//
// `change` is either an object of the keys to set ({ whatsNew: false }) or a
// function from the current document to the next one, for nested values.
// Resolves to the document as written. Throws if the server can't be read or
// written, and never writes anything it didn't read first.
//
// Plain fetch, no browser APIs, so the server tests can run it too.

export async function writeTeamDoc({ url, headers, docId, change, fetchImpl = fetch, attempts = 8 }) {
  const id = encodeURIComponent(docId)
  for (let i = 0; i < attempts; i++) {
    const res = await fetchImpl(`${url}/rest/v1/scouting_schedule?id=eq.${id}&select=data,rev`, { headers: headers() })
    if (!res.ok) throw new Error(`Could not read the team settings (${res.status})`)
    const row = (await res.json())[0]
    const current = row?.data && typeof row.data === 'object' ? row.data : {}
    const next = typeof change === 'function' ? change(current) : { ...current, ...change }

    if (!row) {
      // Nobody has saved this document yet.
      const ins = await fetchImpl(`${url}/rest/v1/scouting_schedule`, {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
        body: JSON.stringify({ id: docId, data: next, rev: 1 }),
      })
      if (ins.ok) return next
      if (ins.status === 409) continue // someone created it first: start again from theirs
      throw new Error(`Could not save the team settings (${ins.status})`)
    }

    const rev = Number(row.rev) || 0
    // Rows saved before revisions existed have none.
    const same = row.rev == null ? 'rev=is.null' : `rev=eq.${rev}`
    const up = await fetchImpl(`${url}/rest/v1/scouting_schedule?id=eq.${id}&${same}`, {
      method: 'PATCH',
      headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ data: next, rev: rev + 1 }),
    })
    if (!up.ok) throw new Error(`Could not save the team settings (${up.status})`)
    const written = await up.json()
    if (Array.isArray(written) && written.length === 1) return written[0].data ?? next
    // Changed under us: go round again.
  }
  throw new Error('The team settings kept changing while saving. Try again.')
}
