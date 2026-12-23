Limitless Scrum suggestion agent
================================

Turns suggestions a Co-Founder approved in Limitless Scrum into plans that a plan approver reviews
in the app. Builds the approved ones, puts them on the preview, and puts them live when the
approver presses Go live. Started from ETS's agent (Project-Tracker:
project-tracker/tools/suggestion-agent); unlike it, everything is reviewed in the app, not on GitHub.

Windows: WINDOWS.txt (install.ps1). There it writes plans but never builds: no build sandbox yet.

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
     Approve plan       build it, in the release the approver picks or types (a version, like
                        1.9.1); for no change: agree, close, and send Claude's draft reply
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
   CI=1, a temporary HOME and TMPDIR and an empty GH_CONFIG_DIR: no GitHub token, no secrets.
   That child also runs inside macOS's sandbox (sandbox-exec, sandbox_profile in agent.py), as
   it runs as this same Mac user: it can't read ~/Library (the Keychains, this agent's own
   files, every app's data), ~/.ssh, ~/.config/gh, ~/.aws or the other login files, nor the ETS
   .env.local; it can't reach the Keychain's services, so `security` finds nothing; and it
   writes only in the checkout and its own temporary directory. The network stays open (npm ci).
   If sandbox-exec is missing, the agent refuses to build rather than build unsandboxed.
   RELEASES (since 1.9.0): a plan in a release is built on a branch of its own off main
   (suggestion/<id>), with the same checks, and only that branch is pushed; Claude doesn't touch
   What's New. The plan shows "Built". Approvers can move a plan to another release ("Move to
   release") until its release goes to the preview, and Rebuild a built plan on today's main.
   When the release has what they want, an approver presses Send to preview. The agent merges
   every built plan of it onto main, writes the release's What's New entry itself (each plan's
   approved item, as JSON strings), runs the checks, then pushes, tags the approver's version and
   does steps 4 and 5 for the release as a whole: Go live is pressed once, on the release, and
   all its plans go live together. A plan approved with no release (before 1.9.0) still goes the
   older way, below: a release of its own as soon as it is built.
   Only after all of that passes does the agent use credentials, and only for its own git and gh
   commands (no hooks, no code from the tree): it pushes Limitless-Scrum main, tags it and makes
   the GitHub release itself (what `npm run release` does). The version is the next free patch
   above the highest v* tag on GitHub (`git ls-remote --tags`), checked again just before
   tagging; if another release took it meanwhile, the plan needs attention and Try again
   rebuilds it as the next version.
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

GITHUB TOKENS (recommended; without them the agent uses the normal gh / git login, as before)
Fine-grained tokens belong to one resource owner, so the two repositories need two tokens. Each
is read from the Keychain for its own calls only and handed to gh / git in the environment of
that call (GH_TOKEN, and a git credential helper that reads it from there); it is never printed,
put on a command line, or given to Claude or to the build and test child.
  Token 1, Limitless-Scrum: push main, the v* tag, the GitHub release.
    GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens >
    Generate new token. Resource owner: MeckMan2025. Repository access: Only select
    repositories > Limitless-Scrum. Repository permissions: Contents: Read and write,
    Pull requests: Read and write (Metadata: Read-only is added by itself). Nothing else.
    Store it (it asks; nothing is shown):
      security add-generic-password -U -s limitless-scrum-suggestion-agent -a github-token-limitless-scrum -w
  Token 2, team-website-9082: the preview pull request (open, wait for checks, merge) and the
  Go live release.
    Same page. Resource owner: Pleasant-Valley-Robotics. Only select repositories >
    team-website-9082. Contents: Read and write, Pull requests: Read and write, and Commit
    statuses: Read-only (the agent waits for the pull request's checks). Workflows is not needed:
    the agent only changes compose.yaml and makes a release; add Workflows: Read and write only if
    a release fails asking for it. If the organization requires approval of fine-grained tokens
    (Organization settings > Personal access tokens), the token stays pending until an org owner
    approves it there.
    Store it:
      security add-generic-password -U -s limitless-scrum-suggestion-agent -a github-token-team-website -w
  Expiry: when a token expires its calls fail with "Needs attention"; make a new one and store
  it the same way (-U replaces the old one). Remove one with
      security delete-generic-password -s limitless-scrum-suggestion-agent -a <account above>
  The tokens live only in this Mac's login Keychain, never in a file or in the checkout.

USE
  Log:       ~/Library/Logs/Limitless-suggestion-agent.log
  State:     ~/Library/Application Support/Limitless-Suggestion-Agent/state.json
  A plan for one approved suggestion now:
    python3 -I "$HOME/Library/Application Support/Limitless-Suggestion-Agent/agent.py" --plan <suggestion id>
  Turn off:  launchctl bootout gui/$(id -u)/org.meckman.limitless-suggestion-agent
