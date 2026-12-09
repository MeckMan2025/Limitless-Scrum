// Refuses a build whose What's New is out of step with the version.
//
//   node scripts/check-changelog.mjs           the entries are well formed
//   node scripts/check-changelog.mjs v1.3.0    ...and the newest one is this tag's
//
// The newest What's New entry is the app's version. This runs before every
// build (npm run build, the Dockerfile the robotics server builds, GitHub's
// checks), and on every v* tag pushed to GitHub, so a release whose entry is
// missing shows up red.

import { CHANGELOG, compareVersions } from '../src/data/changelog.js'

const problems = []
const SEMVER = /^\d+\.\d+\.\d+$/

if (!CHANGELOG.length) problems.push("What's New (src/data/changelog.js) has no entries.")
CHANGELOG.forEach((e, i) => {
  const at = `What's New entry ${i + 1} (${e.version || 'no version'})`
  if (!SEMVER.test(e.version || '')) problems.push(`${at}: version must look like 1.2.3.`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) problems.push(`${at}: date must look like 2026-12-08.`)
  if (!Array.isArray(e.items) || !e.items.length || e.items.some(t => typeof t !== 'string' || !t.trim())) {
    problems.push(`${at}: needs at least one item, each a sentence for the team.`)
  }
  const older = CHANGELOG[i + 1]
  if (older && compareVersions(e.version, older.version) <= 0) {
    problems.push(`${at}: must be newer than the entry below it (${older.version}). Newest goes at the top.`)
  }
})

const tag = process.argv[2]
const top = CHANGELOG[0]?.version
if (tag && tag.replace(/^v/, '') !== top) {
  problems.push(`The tag is ${tag} but the newest What's New entry is ${top}. ` +
    "Every release needs its own entry at the top of src/data/changelog.js; `npm run release` tags it.")
}

if (problems.length) {
  console.error("What's New check failed:\n  - " + problems.join('\n  - '))
  process.exit(1)
}
console.log(`What's New is in order; newest entry ${top}${tag ? `, matching ${tag}` : ''}.`)
