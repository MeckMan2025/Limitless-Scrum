import { teamDoc } from './teamDoc'
import { savePatch, removePatch, resetPatch } from './messageGroupRules'

// The Admins' changes to the message groups (Settings › Message groups), the
// team's document 'message_groups' (teamDoc.js): every open screen follows it
// live, and each team has its own copy. Only holders of Co-Founder write it
// (server/teamDocs.js). What it holds, and how the groups come out of it and
// the people, is in messageGroupRules.js.

const doc = teamDoc('message_groups', 'scrum-message-groups')

export const newGroupId = () => `group:${crypto.randomUUID()}`

const save = (id, group) => doc.set(savePatch(id, group))
const remove = (id) => doc.set(removePatch(id))
const reset = (id) => doc.set(resetPatch(id))

// { saved, loaded, error, retry, save, remove, reset }; the last three reject
// with the reason if the server didn't take the change.
export function useMessageGroups() {
  const saved = doc.use()
  const { loaded, error, retry } = doc.useStatus()
  return { saved, loaded, error, retry, save, remove, reset }
}
