// Team isolation for team-owned tables: a row belongs to one team, and only
// that team reads or changes it, over REST (rest.js) and realtime
// (readRules.js) alike. Blank and our own number mean the home team.
//
// Before this, a visiting team's member could GET, PATCH and DELETE our tasks,
// suggestions and requests (and a visiting recorder our attendance), and heard every change to them live; the app only
// hid them on screen.
//
//   read     rows of your own team; others' are as good as not there.
//   insert   into your own team. A visitor's row with no team is stamped with
//            theirs; home rows keep a blank team (the app asks for
//            owner_team=is.null). Naming another team is 403.
//   change   your own team's rows; moving one to another team is 403.
//   delete   your own team's rows.
// Who you are comes from your profile's team_number. No profile yet: nothing.

import { HOME_TEAM_NUMBER } from '../src/data/team.js'
import { pool, readTable } from './db.js'

// table -> the column holding its team.
// Attendance: a recorder takes their own team's (attendanceRules.js decides
// who records at all).
export const TEAM_COLUMN = {
  tasks: 'owner_team', suggestions: 'team_number', requests: 'team_number',
  attendance_sessions: 'team_number', attendance_records: 'team_number',
  // Plans for our approved ideas (planRules.js) are our own: the rows carry
  // no team, so they read as home's, and only our team reads them, over REST
  // and realtime. Writes stay planRules.js's (guardPlans refuses REST writes).
  suggestion_plans: 'team_number',
}

// Seen across every team by a home-team member holding this tag: suggestions
// are feedback on the app itself, read and answered by our Co-Founders
// (SuggestionsView: "Reviewers read every team's ideas"; lib/cofounders.js).
const REVIEWED_BY = { suggestions: 'Co-Founder' }

export const teamScoped = (table) => Object.hasOwn(TEAM_COLUMN, table)

// null: the home team; otherwise the team number.
const keyOf = (t) => {
  const s = String(t ?? '').trim()
  return s === '' || s === HOME_TEAM_NUMBER ? null : s
}

// Who the caller is, for these rules: { team, tags }, or undefined when they
// have no profile yet (they then reach nothing). Their team is the profile's,
// or a team login's own address (team1234@teams.radical), as the Trash and
// sign-off read it, so a team login whose profile lacks a team is never home.
export async function callerScope(claims, db = pool) {
  const id = String(claims?.sub ?? '')
  if (!id) return undefined
  const p = (await readTable(db, 'profiles', new URLSearchParams({ id: `eq.${id}` }))).find((r) => String(r.id) === id)
  const loginTeam = /^team(\d+)@teams\.radical$/i.exec(String(claims?.email || ''))?.[1]
  if (!p && !loginTeam) return undefined
  const team = loginTeam && keyOf(loginTeam) !== null ? keyOf(loginTeam) : keyOf(p?.team_number)
  return { team, tags: Array.isArray(p?.function_tags) ? p.function_tags : [] }
}

// May this caller read, change or delete this row?
export function mayReach(table, row, scope) {
  if (!scope) return false
  if (keyOf(row?.[TEAM_COLUMN[table]]) === scope.team) return true
  return scope.team === null && !!REVIEWED_BY[table] && scope.tags.includes(REVIEWED_BY[table])
}

// For a new row: null if it goes into the caller's own team (a visitor's
// blank team is stamped with theirs; home rows stay blank), else why not.
export function teamWriteRefusal(table, row, scope) {
  if (!scope) return 'Finish setting up your profile first'
  const col = TEAM_COLUMN[table]
  if (!row || typeof row !== 'object') return null
  if (String(row[col] ?? '').trim() === '') {
    if (scope.team !== null) row[col] = scope.team
    return null
  }
  return keyOf(row[col]) === scope.team ? null : 'That belongs to another team'
}

// For a change: does it move the row to another team? (Blank means home.)
export const movesTeam = (table, row, patch) => {
  const col = TEAM_COLUMN[table]
  return !!patch && col in patch && keyOf(patch[col]) !== keyOf(row?.[col])
}
