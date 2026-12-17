import { teamDoc } from './teamDoc'
import { ownPositions } from './orgChartRules'

// The Admins' changes to the Org Chart (Settings › Org chart), the team's
// document 'org_chart' (teamDoc.js): every open screen follows it live, and
// each team has its own copy. Only holders of Co-Founder write it
// (server/teamDocs.js). What it holds, and how the chart comes out of it, is
// in orgChartRules.js.

const doc = teamDoc('org_chart', 'scrum-org-chart')

export const newGroupId = () => `group:${crypto.randomUUID()}`

// The description of a position an Admin added, or undefined for any other.
export const ownPositionDesc = (tag) => ownPositions(doc.get()).find((p) => p.tag === tag)?.desc

// { saved, loaded, error, retry, save }. save takes one of orgChartRules.js's
// patches, and rejects with the reason if the server didn't take it.
export function useOrgChart() {
  const saved = doc.use()
  const { loaded, error, retry } = doc.useStatus()
  return { saved, loaded, error, retry, save: doc.set }
}
