#!/bin/bash
# Installs (or updates) the Limitless Scrum suggestion agent on this Mac.
#   - copies agent.py and the prompts to ~/Library/Application Support/Limitless-Suggestion-Agent/
#     (the job runs that copy, so nothing it pushes to GitHub can change its own rules)
#   - makes the agent's own checkouts in ~/Limitless-agent/ (never your working copy)
#   - makes the private issues repository and the labels it uses, if missing
#   - runs every 10 minutes (LaunchAgent org.meckman.limitless-suggestion-agent)
#
# Usage, from the repo root:
#   bash tools/suggestion-agent/install.sh [--alert-email you@example.org]... [--run-now]
# Turn off:  launchctl bootout gui/$(id -u)/org.meckman.limitless-suggestion-agent
# Run it again after pulling changes to anything in this folder.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Library/Application Support/Limitless-Suggestion-Agent"
AGENT="$HOME/Library/LaunchAgents/org.meckman.limitless-suggestion-agent.plist"
LABEL="gui/$(id -u)/org.meckman.limitless-suggestion-agent"
ISSUES="MeckMan2025/Limitless-Scrum-Suggestions"
KEYCHAIN="limitless-scrum-suggestion-agent"
ETS_CONF="$HOME/Library/Application Support/ETS-Suggestion-Agent/config.json"
ETS_ANDREW="b542283c-d781-4024-82e4-b77972de3b68"   # Andrew's ETS account, for the phone push
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.npm-global/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

EMAILS=(); RUN_NOW=0
while [ $# -gt 0 ]; do
  case "$1" in
    --alert-email) EMAILS+=("$2"); shift 2 ;;
    --run-now) RUN_NOW=1; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

ok=1
for c in claude gh git node npm python3; do command -v $c >/dev/null || { echo "MISSING: $c"; ok=0; }; done
gh auth status >/dev/null 2>&1 || { echo "MISSING: gh auth login"; ok=0; }
env -u ANTHROPIC_API_KEY claude auth status 2>/dev/null | grep -q '"loggedIn": true' || { echo "MISSING: claude login"; ok=0; }
if ! security find-generic-password -s "$KEYCHAIN" -a agent-key >/dev/null 2>&1; then
  echo "MISSING: the agent key in this Mac's Keychain. Make one on the robotics server:"
  echo "  tools/robotics-shell 'sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key'"
  echo "then save it here (it asks for the key and never shows it):"
  echo "  security add-generic-password -U -s $KEYCHAIN -a agent-key -w"
  ok=0
fi
[ $ok = 1 ] || { echo "Fix the above, then run this again."; exit 1; }

mkdir -p "$APP/prompts" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs" "$HOME/Limitless-agent"
chmod 700 "$APP"
cp "$HERE/agent.py" "$APP/agent.py"
cp "$HERE/prompts/"*.md "$APP/prompts/"
chmod 700 "$APP/agent.py"

ETS_MAIN=""
[ -f "$ETS_CONF" ] && ETS_MAIN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("main_repo",""))' "$ETS_CONF")"
python3 - "$APP/config.json" "$ETS_MAIN" "$ETS_ANDREW" "${EMAILS[@]}" <<'PY'
import json, sys
out, ets_main, ets_user, *emails = sys.argv[1:]
conf = {"alert_emails": emails}
if ets_main:
    conf["ets_push"] = {"main_repo": ets_main, "user_id": ets_user}
json.dump(conf, open(out, "w"), indent=1)
print("Alerts:", ", ".join(emails) or "no in-app alerts", "|", "phone push through ETS" if ets_main else "no phone push (ETS agent not installed here)")
PY

gh repo view "$ISSUES" >/dev/null 2>&1 || gh repo create "$ISSUES" --private \
  --description "Proposals from approved Limitless Scrum suggestions (private: holds teammates' suggestion text)" >/dev/null
for l in "proposal:0e8a16:Claude proposal waiting for review" "no-change:cfd3d7:Claude suggests no code change" \
         "needs-info:d876e3:Claude needs more information" "approved:1d76db:Approved; being built" \
         "implemented:5319e7:Built, tagged, bump PR opened" \
         "needs-attention:d73a4a:Build failed; nothing pushed" "rejected:000000:Dropped by a reviewer"; do
  IFS=: read -r n c d <<<"$l"
  gh label create "$n" --repo "$ISSUES" --color "$c" --description "$d" --force >/dev/null
done

sed -e "s#__HOME__#$HOME#g" -e "s#__PATH__#$PATH#g" "$HERE/org.meckman.limitless-suggestion-agent.plist.template" > "$AGENT"
plutil -lint "$AGENT" >/dev/null
launchctl bootout "$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$AGENT"
echo "Installed. Runs every 10 minutes. Log: ~/Library/Logs/Limitless-suggestion-agent.log"
if [ $RUN_NOW = 1 ]; then launchctl kickstart "$LABEL"; echo "Started a run now."; fi
