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
