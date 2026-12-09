# Limitless Scrum

How it is deployed and released: [DEPLOYMENT.md](DEPLOYMENT.md).

- **Every release needs a What's New entry.** Add it at the top of
  `src/data/changelog.js` (newest first; its version is the release's version),
  written for the team, not for programmers. Release with `npm run release`,
  never a hand-made tag. `scripts/check-changelog.mjs` enforces this on builds,
  tags and team-website-9082's pull requests.
- Several people and agents may be working in this folder at once. Commit only
  your own changes, and pull before pushing.
