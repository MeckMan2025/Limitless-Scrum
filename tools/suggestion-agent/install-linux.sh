#!/bin/bash
# Installs (or updates) the Limitless Scrum suggestion agent on Linux (the Jetson automation server).
#   - copies agent.py and the prompts to ~/.local/share/Limitless-Suggestion-Agent/
#     (the job runs that copy, so nothing it pushes to GitHub can change its own rules)
#   - the agent makes its own checkouts in ~/Limitless-agent/ (never your working copy)
#   - installs the systemd user timer limitless-suggestion-agent.timer (every 10 minutes), left OFF
#   - builds run inside bubblewrap (see LINUX.txt); it must be installed
#
# Usage, from the repo root:
#   bash tools/suggestion-agent/install-linux.sh --set-secrets          store the agent key (and optional GitHub tokens)
#   bash tools/suggestion-agent/install-linux.sh [--alert-email you@example.org]... [--enable] [--run-now]
#     --enable    turn the timer on (only after the Mac agent is off: two agents race on the same plans)
#     --run-now   start one pass now (works with the timer off)
# The plan approvers (server/planRules.js) always get the alerts; --alert-email adds more accounts.
# Turn off:  systemctl --user disable --now limitless-suggestion-agent.timer
# Run it again after pulling changes to anything in this folder. Without --enable it turns the timer off.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/.local/share/Limitless-Suggestion-Agent"
SECRETS="$HOME/.config/limitless-scrum-suggestion-agent"
LOGDIR="$HOME/.local/state/meckley-jobs"
LOG="$LOGDIR/limitless-suggestion-agent.log"
UNITS="$HOME/.config/systemd/user"
ETS_CONF="$HOME/.local/share/ETS-Suggestion-Agent/config.json"
ETS_ANDREW="b542283c-d781-4024-82e4-b77972de3b68"   # Andrew's ETS account, for the phone push
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

EMAILS=(); RUN_NOW=0; ENABLE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --set-secrets)
      mkdir -p "$SECRETS"; chmod 700 "$SECRETS"; umask 077
      for a in agent-key github-token-limitless-scrum github-token-team-website; do
        OPT=""; [ "$a" = agent-key ] || OPT="; optional"
        read -rsp "$a (Enter to leave it as it is$OPT): " V; echo
        [ -n "$V" ] && printf '%s\n' "$V" > "$SECRETS/$a" && chmod 600 "$SECRETS/$a" && echo "  saved $a"
      done
      unset V; exit 0 ;;
    --alert-email) EMAILS+=("$2"); shift 2 ;;
    --enable) ENABLE=1; shift ;;
    --run-now) RUN_NOW=1; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

ok=1
for c in claude gh git node npm python3 bwrap; do command -v $c >/dev/null || { echo "MISSING: $c"; ok=0; }; done
gh auth status >/dev/null 2>&1 || { echo "MISSING: gh auth login"; ok=0; }
env -u ANTHROPIC_API_KEY claude auth status 2>/dev/null | grep -q '"loggedIn": true' || { echo "MISSING: claude login"; ok=0; }
if [ ! -s "$SECRETS/agent-key" ]; then
  echo "MISSING: the agent key. Make one on the robotics server:"
  echo "  tools/robotics-shell 'sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key'"
  echo "then save it here (it asks for the key and never shows it):"
  echo "  bash tools/suggestion-agent/install-linux.sh --set-secrets"
  ok=0
fi
# The build sandbox must really start here (user namespaces on, bwrap working).
command -v bwrap >/dev/null && ! bwrap --ro-bind / / --unshare-user --unshare-pid --die-with-parent true 2>/dev/null \
  && { echo "MISSING: a working bubblewrap sandbox (bwrap could not start; are user namespaces off?)"; ok=0; }
[ $ok = 1 ] || { echo "Fix the above, then run this again."; exit 1; }

mkdir -p "$APP/prompts" "$UNITS" "$LOGDIR" "$HOME/Limitless-agent"
chmod 700 "$APP" "$LOGDIR"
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
print("Alerts: the plan approvers" + (", " + ", ".join(emails) if emails else ""), "|", "phone push through ETS" if ets_main else "no phone push (ETS agent not installed here)")
PY

cat > "$UNITS/limitless-suggestion-agent.service" <<EOF
[Unit]
Description=Limitless Scrum suggestion agent (one pass)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
Environment=PATH=$PATH
Environment=LIMITLESS_AGENT_APP=$APP
ExecStart=/usr/bin/python3 -I $APP/agent.py
StandardOutput=append:$LOG
StandardError=append:$LOG
Nice=10
IOSchedulingClass=idle
TimeoutStartSec=3h
EOF
cat > "$UNITS/limitless-suggestion-agent.timer" <<EOF
[Unit]
Description=Limitless Scrum suggestion agent every 10 minutes

[Timer]
OnBootSec=7min
OnUnitInactiveSec=10min
Persistent=false

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
if [ $ENABLE = 1 ]; then
  systemctl --user enable --now limitless-suggestion-agent.timer
  echo "Installed and ON. Runs every 10 minutes. Log: $LOG"
else
  systemctl --user disable --now limitless-suggestion-agent.timer 2>/dev/null || true
  echo "Installed, timer OFF. Turn on with --enable once the Mac agent is off. Log: $LOG"
fi
if [ $RUN_NOW = 1 ]; then systemctl --user start --no-block limitless-suggestion-agent.service; echo "Started a run now."; fi
