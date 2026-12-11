// When someone's display name changes, the rows that record them by name move
// to the new name in the same transaction as the profile, so nothing is left
// under the old one (attendance, tasks, notices, votes...). This was a
// trigger in the Supabase database (profiles_name_cascade); this server
// never had it, so a rename orphaned those rows.
//
// Only rows of that person's own team change: names are unique within a
// team (profiles-rule.js), not across teams, so a visiting team's member with
// the same name keeps theirs. A field changes only where it is exactly the old
// name (a list: where an entry is).

import { readTable, lockTable, putRow } from './db.js'
import { HOME_TEAM_NUMBER } from '../src/data/team.js'

// table -> the fields holding a person's name, and the column with its team.
export const NAME_FIELDS = {
  attendance_records: { fields: ['username', 'marked_by'], team: 'team_number' },
  attendance_sessions: { fields: ['created_by'], team: 'team_number' },
  absence_notices: { fields: ['username'], team: 'team_number' },
  standing_notices: { fields: ['username'], team: 'team_number' },
  cleanup_assignments: { fields: ['username'], team: 'team_number' },
  tasks: { fields: ['assignee', 'lead'], lists: ['assignees'], team: 'owner_team' },
  requests: { fields: ['requested_by'], team: 'team_number' },
  suggestions: { fields: ['author'], team: 'team_number' },
  // An anonymous poll's vote records no name, and is never touched here: a
  // rename must not publish it (pollRules.js).
  poll_votes: { fields: ['voter_name'], team: 'team_number', skip: (r) => r.anonymous === true },
}

const teamOf = (v) => {
  const s = String(v ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? null : s
}

// Inside the transaction that writes the profile, which already holds the
// profiles lock. Pushes one UPDATE per changed row onto `changes`.
export async function cascadeRename(db, before, after, changes) {
  const from = String(before?.display_name ?? '').trim()
  const to = String(after?.display_name ?? '').trim()
  if (!from || !to || from === to) return
  const team = teamOf(after.team_number ?? before.team_number)
  for (const tbl of Object.keys(NAME_FIELDS).sort()) {
    const { fields = [], lists = [], team: teamCol, skip } = NAME_FIELDS[tbl]
    await lockTable(db, tbl)
    for (const r of await readTable(db, tbl)) {
      if (teamOf(r[teamCol]) !== team || skip?.(r)) continue
      const u = { ...r }
      let moved = false
      for (const f of fields) if (u[f] === from) { u[f] = to; moved = true }
      for (const f of lists) {
        if (Array.isArray(u[f]) && u[f].includes(from)) { u[f] = u[f].map((n) => (n === from ? to : n)); moved = true }
      }
      if (!moved) continue
      await putRow(db, tbl, u)
      changes.push({ table: tbl, type: 'UPDATE', record: u, old_record: r })
    }
  }
}
