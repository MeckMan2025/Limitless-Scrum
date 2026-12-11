// Which calendar events the app shows.
//
// Birthdays used to be calendar events (category 'birthday') with a Birthdays
// This Week box and a confetti pop-up. Since 1.8.0 the team doesn't show them
// anywhere. The rows stay in calendar_events (and their reactions in
// calendar_birthday_reactions), untouched, so nothing is lost; every place that
// lists events just leaves them out. Filtered here, not in the query: a
// category=neq.birthday filter would also drop events with no category.
// Older events may carry the type in event_type instead (CalendarView reads
// either), so both are checked.
export const shownOnCalendar = (e) => e?.category !== 'birthday' && e?.event_type !== 'birthday'
