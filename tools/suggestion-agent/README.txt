Limitless Scrum suggestion agent
================================

Turns suggestions a Co-Founder approved in Limitless Scrum into plans that a plan approver reviews
in the app. Builds the approved ones, puts them on the preview, and puts them live when the
approver presses Go live. Started from ETS's agent (Project-Tracker:
project-tracker/tools/suggestion-agent); unlike it, everything is reviewed in the app, not on GitHub.

FLOW (every 10 minutes, on the MacBook Pro)
Each step moves the suggestion's plan on the server (server/planRules.js). The server decides who
may make each move: the agent's key only takes the agent's own steps, and only a plan approver's
buttons approve a plan or ask for a release to go live.

1. Plan. Newly approved suggestions, and older ones an approver asked about ("Ask Claude for a
   plan"), get a plan. Claude reads the code (read-only: no commands, no network, no connectors)
   and writes the problem, the opportunity, the plan, the files and the What's New line. The call
   is one of: change recommended, no change (with a draft reply to the teammate), needs more
   information (with questions). On its first run the agent leaves every earlier approval alone.
2. Review, on the Suggestions page under "Plans and releases", by a plan approver:
     Approve plan       build it (for no change: agree, close, and send Claude's draft reply)
     Request changes    say what to change; Claude rewrites the plan
     Reject             drop it
   An approval is for the exact revision on screen; if the plan changed meanwhile it is refused.
   The server keeps a frozen copy of the approved plan, and that copy is what gets built.
3. Build. In its own checkout (~/Limitless-agent/Limitless-Scrum), Claude implements exactly the
   approved plan and adds its What's New item (src/data/changelog.js). The script checks: no
   protected files touched (.github/, tools/, server/agent.js, server/cli.js, server/auth.js,
   server/planRules.js, Dockerfile, compose.yaml, robotics.yml, .env*), `npm run build` passes and
   every server/*.js loads. Then it pushes Limitless-Scrum main and runs `npm run release`.
4. Preview. It opens the team-website-9082 pull request that moves the Scrum tag in compose.yaml,
   waits for its build check and merges it. About a minute later the release is on the preview,
   https://dev-9082.firstpvrobotics.com/scrum/ (mentor password). The plan shows "On the preview".
5. Go live, when the approver presses it: a new release tag in team-website-9082. The agent waits
   until https://9082.firstpvrobotics.com/scrum/api/version reports the new version, then marks
   the plan Live. Anything else that was on the preview goes live with it.
   Undo: `sudo robotics-deploy back 9082 live` on the server (DEPLOYMENT.md).
Any failure: the plan shows "Needs attention" with the error, and Try again repeats the step that
failed. Nothing goes live without a Go live press.

Alerts: an in-app notification to the plan approvers (and any --alert-email accounts) when a plan
is ready, a release is on the preview, something went live or needs attention; plus a phone push
through ETS's send-push if ETS's agent is installed on the same Mac.

PLAN APPROVERS
Built in: server/planRules.js (BUILT_IN_APPROVERS). Others are added on the robotics server, kept
in the database so a teammate's address isn't in this public repository:
  sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js plan-approver add <email>
  ... plan-approver remove <email>      ... plan-approver list
They need a Limitless Scrum account with that email. The Plans and releases panel is on the
reviewers' (Co-Founder) view of the Suggestions page.

SAFETY
- Suggestion text comes from any app user, so it is treated as untrusted data. Only the plan step
  sees it, and that step can only read files. The build step only sees the approved plan.
- The data key can only list suggestions, move plans through the agent's own steps, and send
  in-app notifications (server/agent.js). Only a SHA-256 of it is on the server; on the Mac it is
  in the Keychain.
- Commit messages in the public repository name the change, never the suggestion text.
- The job runs the installed copy in ~/Library/Application Support/Limitless-Suggestion-Agent,
  so a change pushed to this folder does nothing until a person re-runs install.sh.
- One run at a time (a lock), at most 3 new plans per run.

INSTALL / UPDATE (from the repo root, on the Mac that stays on)
  1. The data key. On the robotics server:
       sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key
     It prints the key once. Save it in this Mac's Keychain (it asks; nothing is shown):
       security add-generic-password -U -s limitless-scrum-suggestion-agent -a agent-key -w
     Making a new key turns the old one off; `agent-key off` removes it.
  2. bash tools/suggestion-agent/install.sh --run-now
Needs: claude (claude.ai login), gh (logged in as MeckMan2025, with admin on team-website-9082 to
merge and release), git, node/npm, python3.

USE
  Log:       ~/Library/Logs/Limitless-suggestion-agent.log
  State:     ~/Library/Application Support/Limitless-Suggestion-Agent/state.json
  A plan for one approved suggestion now:
    python3 -I "$HOME/Library/Application Support/Limitless-Suggestion-Agent/agent.py" --plan <suggestion id>
  Turn off:  launchctl bootout gui/$(id -u)/org.meckman.limitless-suggestion-agent
