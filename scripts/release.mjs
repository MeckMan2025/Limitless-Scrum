// Release Limitless Scrum: npm run release
//
// 1. Add the new version's entry at the TOP of src/data/changelog.js, commit
//    it to main with the changes it describes, and push.
// 2. npm run release. It tags that commit v<version> (the version is the top
//    What's New entry's), pushes the tag, and makes the GitHub release with
//    the entry's items as its notes.
// 3. Put it on the server (DEPLOYMENT.md): a pull request in
//    team-website-9082 changing the tag in compose.yaml, merge, release there.
//
// It stops without doing anything unless What's New has an entry newer than
// the last release, so there is no release without one.

import { execFileSync } from 'node:child_process'
import { CHANGELOG, compareVersions } from '../src/data/changelog.js'

// With stdio: 'inherit' there is no output to return (null), only what is shown.
const run = (cmd, args, opts = {}) => (execFileSync(cmd, args, { encoding: 'utf8', ...opts }) ?? '').trim()
const git = (...args) => run('git', args)
const stop = (msg) => { console.error(`Not released: ${msg}`); process.exit(1) }

const entry = CHANGELOG[0]
const tag = `v${entry.version}`

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') stop('switch to main first.')
// The release is the last commit, so uncommitted work (yours or anyone else's
// in this folder) is never part of it. Its What's New entry has to be in it.
if (git('diff', 'HEAD', '--', 'src/data/changelog.js')) stop("commit the What's New entry first.")

git('fetch', '--tags', 'origin')
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) stop('main is not the same as GitHub. Pull or push first.')

const last = git('tag', '--list', 'v*').split('\n').filter(Boolean).map(t => t.slice(1)).sort(compareVersions).at(-1)
if (last && compareVersions(entry.version, last) <= 0) {
  stop(`the newest What's New entry is ${entry.version}, and v${last} is already released. ` +
    'Add an entry for the new version at the top of src/data/changelog.js, commit and push it.')
}

// The same check GitHub runs on the tag.
run('node', ['scripts/check-changelog.mjs', tag], { stdio: 'inherit' })

git('tag', '-a', tag, '-m', `Limitless Scrum ${tag}`)
git('push', 'origin', tag)

try {
  run('gh', ['release', 'create', tag, '--title', tag, '--notes', entry.items.map(i => `- ${i}`).join('\n')])
} catch {
  console.warn(`Tagged and pushed ${tag}, but the GitHub release wasn't made (is gh signed in?).`)
}

console.log(`\nReleased ${tag}. Next, put it on the server (DEPLOYMENT.md): in team-website-9082,`)
console.log(`change #v${last} to #${tag} in compose.yaml by pull request, merge it, then make a release tag there.`)
