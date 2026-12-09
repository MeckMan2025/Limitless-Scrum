// Who every idea goes to.
//
// In ETS the app's two owners reviewed every team's ideas, matched by name.
// Limitless Scrum belongs to one team, so its reviewers are the people with
// the Co-Founder tag. An idea they approve goes to the suggestion agent
// (tools/suggestion-agent/), which writes a proposal for the app's maintainer.
//
// Co-Founder comes only from the tag: no name or address makes anyone one.
export const REVIEWER_TAG = 'Co-Founder'

export const isIdeaReviewer = (functionTags) =>
  Array.isArray(functionTags) && functionTags.includes(REVIEWER_TAG)

// Profile ids to notify about a new idea, from every team. Nothing on
// failure: a missed ping is better than a thrown submit.
export async function ideaReviewerIds(supabaseUrl, headers) {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/profiles?select=id,function_tags`, { headers })
    if (!res.ok) return []
    const rows = await res.json()
    return (Array.isArray(rows) ? rows : [])
      .filter(p => isIdeaReviewer(p.function_tags))
      .map(p => p.id)
  } catch { return [] }
}
