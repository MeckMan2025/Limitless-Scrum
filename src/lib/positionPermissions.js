import { teamDoc } from './teamDoc'

// What the Admins changed about what each position can do (Settings › Position
// permissions), the team's document 'position_permissions' (teamDoc.js): every
// open screen follows it live. Only our own team's Admins write it
// (server/teamDocs.js); a visiting team never has one, so it reads as nothing
// changed. What it holds, and the rule it feeds, is in permissionRules.js.

const doc = teamDoc('position_permissions', 'scrum-position-permissions')

// The document alone, for usePermissions and the screens that name who can.
export const useSavedPermissions = () => doc.use()

// { saved, loaded, error, retry, save }. save takes one of permissionRules.js's
// patches, and rejects with the reason if the server didn't take it.
export function usePositionPermissions() {
  const saved = doc.use()
  const { loaded, error, retry } = doc.useStatus()
  return { saved, loaded, error, retry, save: doc.set }
}
