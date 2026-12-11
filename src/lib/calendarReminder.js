// Calendar categories, and what an event's reminder says: shared by the
// calendar (CalendarView.jsx) and the server, which builds the reminder from
// the event itself when it fires (server/scheduled.js).

export const CATEGORIES = {
  meeting:     { label: 'Meeting',     emoji: '🔵', color: '#3b82f6', soft: '#dbeafe', text: '#1d4ed8', dept: ['team', 'business'] },
  competition: { label: 'Competition', emoji: '🏆', color: '#ef4444', soft: '#fee2e2', text: '#b91c1c', dept: ['team'] },
  outreach:    { label: 'Outreach',    emoji: '🌱', color: '#22c55e', soft: '#dcfce7', text: '#15803d', dept: ['business'] },
  workshop:    { label: 'Workshop',    emoji: '🛠️', color: '#a855f7', soft: '#f3e8ff', text: '#7e22ce', dept: ['programming', 'technical'] },
  birthday:    { label: 'Birthday',    emoji: '🎂', color: '#ec4899', soft: '#fce7f3', text: '#be185d', dept: ['team'] },
  fundraising: { label: 'Fundraising', emoji: '💰', color: '#f97316', soft: '#ffedd5', text: '#c2410c', dept: ['business'] },
  finance:     { label: 'Finance Deadline', emoji: '💸', color: '#eab308', soft: '#fef9c3', text: '#a16207', dept: ['business'] },
  // A deadline rather than something you turn up to. Teal so it doesn't read
  // as a Finance Deadline, which is yellow and means money specifically.
  due:         { label: 'Due Date',    emoji: '📋', color: '#06b6d4', soft: '#cffafe', text: '#0e7490', dept: ['team', 'business', 'programming', 'technical'] },
  // For anything that isn't one of the above — kept neutral so it doesn't
  // read as a category with its own meaning.
  other:       { label: 'Other',       emoji: '📌', color: '#6b7280', soft: '#f3f4f6', text: '#4b5563', dept: ['team'] },
}

const pad2 = (n) => String(n).padStart(2, '0')
export const formatTime = (t) => {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  if (Number.isNaN(h)) return t
  const period = h >= 12 ? 'PM' : 'AM'
  const hh = ((h + 11) % 12) + 1
  return `${hh}:${pad2(m || 0)} ${period}`
}

// { title, body } of an event's reminder: its own reminder message, or when
// and where it starts.
export function reminderText(event) {
  const cat = CATEGORIES[event?.category] || CATEGORIES[event?.event_type] || CATEGORIES.meeting
  const where = event?.location ? ' · ' + event.location : ''
  const message = event?.metadata?.reminder?.message
  return {
    title: `${cat.emoji} ${event?.name || 'Event'}`,
    body: message || (event?.start_time ? `Starts at ${formatTime(event.start_time)}${where}` : `Today${where}`),
  }
}
