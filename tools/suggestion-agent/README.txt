Limitless Scrum suggestion agent
================================

Turns suggestions a Co-Founder approved in Limitless Scrum into plans that a plan approver reviews
in the app. Builds the approved ones and opens a pull request on Limitless-Scrum for a person to
review. It does not release: the release manager merges, tags and ships it. Started from ETS's agent (Project-Tracker:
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
3. Build. In its own checkout (~/Limitless-agent/Limitless-Scrum, reset with `git clean -ffdx`
   and emptied .git/hooks), Claude implements exactly the approved plan and adds its What's New
   item (src/data/changelog.js). Claude can only read and edit files: no Bash, no commands.
   The script then compares the tree with the base commit (`git diff --name-only` plus every
   untracked or ignored file) and refuses the run if any protected path changed (PROTECTED in
   agent.py: .github/, tools/, scripts/, package.json, package-lock.json, server/package*.json,
   vite/postcss/tailwind configs, Dockerfile, compose files, robotics.yml, server/agent.js,
   server/cli.js, server/auth.js, server/planRules.js, CLAUDE.md, any dotfile, .git/config).
   Only then does it run `npm ci` (always fresh), the What's New check, `npm run build`,
   `npm run test:server` and `node --check` on server/*.js, in a child with only PATH, LANG,
   CI=1, a temporary HOME and an empty GH_CONFIG_DIR: no GitHub token, no secrets.
4. Review. It pushes branch suggestion-<id> and opens (or updates) a pull request on
   Limitless-Scrum. The plan moves to "On the preview" with the pull request link (planRules.js
   gives the agent no other non-error move after building; there is no preview link) and the
   approvers get a "Ready for review" alert. The agent stops there.
5. Release, by the release manager: review and merge the pull request, `npm run release`, the
   team-website-9082 pull request, the website release tag. Once the live site reports the
   version, Go live / Try again marks the plan Live; before that it says the release manager
   ships it.
   The old automatic flow (push to main, tag, merge the website pull request, Go live release)
   is still in agent.py, off unless config.json has "auto_release": true. Leave it off.
Any failure: the plan shows "Needs attention" with the error, and Try again repeats the step that
failed. Nothing is merged or released by the agent.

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
  sees it, and that step can only read files. The build step only sees the approved plan. Both
  prompts cap the text and escape tags like </suggestion> inside it, so it can't close its wrapper.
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
Needs: claude (claude.ai login), gh, git, node/npm, python3.
The gh token must be a fine-grained personal access token scoped to only the
MeckMan2025/Limitless-Scrum repository, with Contents: read and write and Pull requests: read and
write (Metadata: read is added automatically), and nothing else: no other repositories, no admin,
no workflows. Log gh in with it: `gh auth login --with-token` (paste it; it is not shown). Don't use
a classic token or a full `gh auth login` session. The agent never needs team-website-9082.

USE
  Log:       ~/Library/Logs/Limitless-suggestion-agent.log
  State:     ~/Library/Application Support/Limitless-Suggestion-Agent/state.json
  A plan for one approved suggestion now:
    python3 -I "$HOME/Library/Application Support/Limitless-Suggestion-Agent/agent.py" --plan <suggestion id>
  Turn off:  launchctl bootout gui/$(id -u)/org.meckman.limitless-suggestion-agent
