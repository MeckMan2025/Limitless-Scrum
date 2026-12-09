Limitless Scrum suggestion agent
================================

Turns suggestions a Co-Founder approved in Limitless Scrum into change proposals, waits for
Andrew to approve one on GitHub, then builds it, pushes it to main, tags a new version and
opens the pull request in team-website-9082 that puts that version on the robotics server.
Adapted from ETS's agent (Project-Tracker: project-tracker/tools/suggestion-agent).

FLOW (every 10 minutes, on the MacBook Pro)
1. Asks the live app for approved suggestions it hasn't seen yet
   (GET https://9082.firstpvrobotics.com/scrum/api/agent/v1/suggestions?status=approved,
   with a data key; server/agent.js). On its first run it marks every earlier approved
   suggestion as seen, so only new approvals count. It never gets the author's name.
2. Triage: Claude reads the code (read-only, no commands, no network, no connectors) and
   opens an issue in the PRIVATE repository MeckMan2025/Limitless-Scrum-Suggestions:
   "proposal" (change recommended), "no-change" (with a draft reply) or "needs-info"
   (with questions). Private because the issue quotes a teammate's suggestion and this
   code repository is public.
   GitHub does not notify you of issues your own account opens, so the agent alerts:
   an in-app notification to the accounts given with --alert-email, and a phone push
   through ETS's send-push if ETS's agent is installed on the same Mac.
3. Review on the issue, from MeckMan2025 only:
     /approve   build it (or, for no-change / needs-info, agree and close)
     /reject    drop it
     anything else   feedback: Claude rewrites the proposal and comments when it's done
   Only the latest comment since Claude's last update counts. Other people's comments are
   ignored. If anyone edits the proposal text by hand, /approve is refused.
4. Build: in its own checkout (~/Limitless-agent/Limitless-Scrum), Claude implements exactly
   the approved proposal. The script then checks: no protected files touched (.github/,
   tools/, server/agent.js, server/cli.js, server/auth.js, Dockerfile, compose.yaml,
   robotics.yml, .env*), `npm run build` passes and every server/*.js loads (what CI checks).
5. Ship: every release needs a What's New entry (CLAUDE.md), so Claude adds the change's item
   to src/data/changelog.js: a new entry for the next patch version (v1.3.0 -> v1.3.1), or the
   top entry if that is not released yet. The script checks it, commits and pushes to
   Limitless-Scrum main, runs `npm run release` (tag + GitHub release), and opens a pull request in Pleasant-Valley-Robotics/team-website-9082 changing
   the tag in compose.yaml (branch limitless-scrum-bump). If that pull request is still
   open from an earlier change, it is updated to the newer tag instead, so there is only
   ever one. Then it comments on the issue and closes it.
   The rest stays with a person: merge the pull request (preview at
   https://dev-9082.firstpvrobotics.com/scrum/), then a release tag in team-website-9082
   (live). DEPLOYMENT.md has the details.
   On any failure before the push nothing is pushed; the issue gets needs-attention and
   /approve retries.

No database step: every app table is JSON rows in one PostgreSQL table (server/db.js), so
app changes never need SQL.

SAFETY
- Suggestion text comes from any app user, so it is treated as untrusted data. Only the
  triage step sees it, and that step can only read files. The build step only sees the
  proposal the reviewer approved.
- The data key can only list suggestions and send in-app notifications (server/agent.js).
  Only a SHA-256 of it is on the server; on the Mac it is in the Keychain.
- Commit messages in the public repository name the change, never the suggestion text.
- The job runs the installed copy in ~/Library/Application Support/Limitless-Suggestion-Agent,
  so a change pushed to this folder does nothing until a person re-runs install.sh.
- One run at a time (a lock), at most 3 new suggestions per run.

INSTALL / UPDATE (from the repo root, on the Mac that stays on)
  1. The data key. On the robotics server (from a Mac with the Seamer Server folder):
       tools/robotics-shell 'sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key'
     It prints the key once. Save it in this Mac's Keychain (it asks; nothing is shown):
       security add-generic-password -U -s limitless-scrum-suggestion-agent -a agent-key -w
     Making a new key turns the old one off; `agent-key off` removes it.
  2. bash tools/suggestion-agent/install.sh --alert-email <your Limitless Scrum sign-in> --run-now
Needs: claude (claude.ai login), gh (logged in as MeckMan2025), git, node/npm, python3.

USE
  Log:       ~/Library/Logs/Limitless-suggestion-agent.log
  State:     ~/Library/Application Support/Limitless-Suggestion-Agent/state.json
  Proposal for one suggestion now (also re-does one already seen):
    python3 -I "$HOME/Library/Application Support/Limitless-Suggestion-Agent/agent.py" --triage <suggestion id>
  Turn off:  launchctl bootout gui/$(id -u)/org.meckman.limitless-suggestion-agent
