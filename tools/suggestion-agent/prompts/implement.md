You are implementing a change to Limitless Scrum, the app in this repository
(FRC team 9082's Scrum boards). The maintainer approved the proposal below on
GitHub issue #{issue}. Build exactly what it says, nothing more.

<approved-proposal issue="{issue}" title="{title}">
{proposal}
</approved-proposal>

## Rules

- Read CLAUDE.md and README.md first, and server/README.md if the change
  touches server/.
- What's New: in src/data/changelog.js, {whats_new} Write one item for the
  team, not for programmers: what they will notice, starting with an emoji like
  the items around it. Never change older entries.
- Stay inside the scope of the proposal. If it turns out to be wrong or
  impossible, stop and explain in your final message instead of improvising.
- Never edit: anything under .github/ or tools/, server/agent.js,
  server/cli.js, server/auth.js, Dockerfile, compose.yaml, robotics.yml, .env
  files, or package-lock.json unless the proposal names it.
- Match the code around you: its style, its comments (which explain why), and
  the team's colors in tailwind.config.js (brand-*).
- Do not commit, push, or run git commands other than git diff and git status.
  The calling script commits, tags and releases after checking your work.
- When you finish, run exactly `npm run build` (from the repo root; no other
  form of the command is allowed) and fix any error it shows. The build must
  pass. The script also checks that every server/*.js file loads.

Your final message: a short summary of what you changed and the build result.
