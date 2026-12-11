// "Copy suggestions": one suggestion per line, with its priority, status,
// author, team and reply, for pasting into a chat or a doc. Line breaks inside
// a suggestion become " / " so each stays on one line.

const oneLine = (t) => String(t ?? '').replace(/\s*\n+\s*/g, ' / ').trim()

export const statusLabel = (s) => (s === 'approved' ? 'Approved' : s === 'denied' ? 'Denied' : 'Pending')

// Most important first: priority 1 to 5, then those with none.
export const byPriority = (a, b) => (a.priority ?? 99) - (b.priority ?? 99)

export function suggestionLine(s) {
  const head = [s.priority ? `[P${s.priority}]` : null, statusLabel(s.status)].filter(Boolean).join(' ')
  const who = [s.author || 'Someone', s.team_number ? `(Team ${s.team_number})` : null].filter(Boolean).join(' ')
  const reply = s.reply ? ` — reply from ${s.replied_by || 'a reviewer'}: ${oneLine(s.reply)}` : ''
  return `${head} · ${who}: ${oneLine(s.text)}${s.edited_at ? ' (edited)' : ''}${reply}`
}

// Pending, then approved by priority, then denied.
export function suggestionsText(list) {
  const rank = (s) => (s.status === 'approved' ? 1 : s.status === 'denied' ? 2 : 0)
  return [...list].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? byPriority(a, b) : 0)).map(suggestionLine).join('\n')
}
