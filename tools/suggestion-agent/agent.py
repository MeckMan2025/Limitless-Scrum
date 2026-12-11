#!/usr/bin/env python3
"""Limitless Scrum suggestion agent.

Approved suggestion -> Claude's plan, shown on the Suggestions page -> an approver approves it in
the app -> build, push to main, tag, merge the team-website-9082 pull request (the preview) ->
the approver presses Go live in the app -> website release tag (live) -> checked live.

Every step is a move of the suggestion's plan on the server (server/planRules.js), which decides
who may make it: the agent's key can only take the agent's own steps, never approve a plan or ask
for a release to go live. Runs every 10 minutes from launchd (install.sh). See README.txt.

  agent.py                 one normal pass
  agent.py --plan ID       write a plan for one approved suggestion now (even one seen before)
"""
import datetime
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HOME = os.path.expanduser("~")
APP = os.environ.get("LIMITLESS_AGENT_APP") or os.path.join(HOME, "Library/Application Support/Limitless-Suggestion-Agent")
CONF = json.load(open(os.path.join(APP, "config.json")))
CLONE = CONF.get("clone", os.path.join(HOME, "Limitless-agent/Limitless-Scrum"))       # the agent's own checkouts,
SITE_CLONE = CONF.get("site_clone", os.path.join(HOME, "Limitless-agent/team-website-9082"))  # never anyone's working copy
LIVE = CONF.get("live", "https://9082.firstpvrobotics.com/scrum")
API = CONF.get("api", LIVE + "/api/agent/v1")
PREVIEW_URL = CONF.get("preview_url", "https://dev-9082.firstpvrobotics.com/scrum/")
ALERT_EMAILS = CONF.get("alert_emails", [])   # extra accounts to alert; the plan approvers always are
ETS_PUSH = CONF.get("ets_push")               # optional: {"main_repo": ..., "user_id": ...} phone push through ETS
STATE = os.path.join(APP, "state.json")
PROMPTS = os.path.join(APP, "prompts")
KEYCHAIN_SERVICE = CONF.get("keychain_service", "limitless-scrum-suggestion-agent")

CODE = "MeckMan2025/Limitless-Scrum"                 # public: commits never quote a suggestion
SITE = "Pleasant-Valley-Robotics/team-website-9082"
BUMP_BRANCH = "limitless-scrum-bump"
MAX_PLANS_PER_RUN = 3
CHECKS_WAIT = 25 * 60      # the website pull request's build check
LIVE_WAIT = 15 * 60        # the robotics server picks up a release tag within a minute or two
# The agent may never change these: its own tooling, the server's key, approval and sign-in code,
# CI, how the server builds and runs the app, secrets.
PROTECTED = (".github/", "tools/", "server/agent.js", "server/cli.js", "server/auth.js", "server/planRules.js",
             "Dockerfile", "compose.yaml", "robotics.yml", "CLAUDE.md", "dist/")
TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["change", "no_change", "needs_info"]},
        "title": {"type": "string", "description": "Short title, under 70 characters"},
        "summary": {"type": "string", "description": "One or two sentences: the call and why"},
        "problem": {"type": "string"},
        "opportunity": {"type": "string"},
        "plan": {"type": "string"},
        "files": {"type": "array", "items": {"type": "string"}},
        "whats_new": {"type": "string", "description": "The What's New item; empty unless change"},
        "reply_draft": {"type": "string", "description": "Reply to the teammate; empty for change"},
        "questions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["decision", "title", "summary", "problem", "opportunity", "plan", "files",
                 "whats_new", "reply_draft", "questions"],
}


# ---------------------------------------------------------------- helpers
def log(msg):
    print(f"{datetime.datetime.now():%F %T} {msg}", flush=True)


def run(cmd, cwd=None, inp=None, timeout=600, check=True, env=None):
    p = subprocess.run(cmd, cwd=cwd, input=inp, capture_output=True, text=True, timeout=timeout, env=env)
    if check and p.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd[:3])} failed ({p.returncode}): {(p.stderr or p.stdout)[-1500:]}")
    return p.stdout


def agent_key():
    return run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", "agent-key", "-w"]).strip()


def api(path, body=None):
    req = urllib.request.Request(
        API + path, data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {agent_key()}", "Content-Type": "application/json",
                 "User-Agent": "limitless-suggestion-agent"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{path}: {e.code} {e.read()[:300].decode(errors='replace')}") from None


def move(sid, status, **fields):
    """Move a plan along. The server refuses any move that isn't the agent's to make."""
    return api("/plans/" + urllib.request.quote(str(sid), safe=""), {"status": status, **fields})


def suggestion(sid):
    try:
        return api("/suggestions/" + urllib.request.quote(str(sid), safe=""))
    except RuntimeError as e:
        if ": 404 " in str(e):
            return None
        raise


def live_version():
    req = urllib.request.Request(LIVE + "/api/version", headers={"User-Agent": "limitless-suggestion-agent"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read()).get("version")
    except Exception:
        return None


def vtuple(v):
    m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)$", str(v or ""))
    return tuple(int(x) for x in m.groups()) if m else (0, 0, 0)


def load_state():
    try:
        return json.load(open(STATE))
    except FileNotFoundError:
        return {}


def save_state(st):
    tmp = STATE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(st, f, indent=1, sort_keys=True)
    os.replace(tmp, STATE)


def alert(title, body):
    """In-app notification to the plan approvers (and any extra alert_emails), plus an optional
    phone push through ETS. Never fatal."""
    title, body = title[:120], body[:400]
    try:
        emails = sorted(set(api("/approvers") or []) | set(ALERT_EMAILS))
        if emails:
            api("/notify", {"emails": emails, "title": title, "body": body})
    except Exception as e:
        log(f"in-app alert failed: {e}")
    if ETS_PUSH:
        try:
            key = None
            for line in open(os.path.join(ETS_PUSH["main_repo"], "project-tracker/.env.local")):
                if line.startswith("supabase_secret="):
                    key = line.split("=", 1)[1].strip()
            if not key:
                raise RuntimeError("supabase_secret missing from ETS .env.local")
            req = urllib.request.Request(
                "https://wqxjmykphkacbjfxmvzd.supabase.co/functions/v1/send-push",
                data=json.dumps({"record": {"user_id": ETS_PUSH["user_id"], "type": "suggestion",
                                            "title": f"Limitless: {title}"[:120], "body": body}}).encode(),
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=30).read()
        except Exception as e:
            log(f"phone push failed: {e}")


def claude(prompt, allow, deny):
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    cmd = ["claude", "-p", prompt, "--output-format", "json",
           "--permission-mode", "dontAsk", "--no-session-persistence",
           "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
           "--allowedTools", ",".join(allow), "--disallowedTools", ",".join(deny)]
    return cmd, env


def sync(repo, path):
    if not os.path.isdir(os.path.join(path, ".git")):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        run(["gh", "repo", "clone", repo, path, "--", "-q"], timeout=600)
    run(["git", "fetch", "-q", "--tags", "--force", "origin"], cwd=path, timeout=300)
    run(["git", "checkout", "-q", "-f", "main"], cwd=path)
    run(["git", "reset", "-q", "--hard", "origin/main"], cwd=path)
    run(["git", "clean", "-q", "-fd"], cwd=path)       # keeps ignored files such as node_modules


def sync_clone():
    sync(CODE, CLONE)


def ensure_deps():
    for sub in ("", "server"):
        d = os.path.join(CLONE, sub)
        lock = os.path.join(d, "package-lock.json")
        stamp = os.path.join(d, "node_modules", ".limitless-agent-lock-sha")
        sha_ = hashlib.sha256(open(lock, "rb").read()).hexdigest()
        if not os.path.exists(stamp) or open(stamp).read() != sha_:
            log(f"npm ci in ./{sub}")
            run(["npm", "ci", "--no-audit", "--no-fund"], cwd=d, timeout=1200)
            open(stamp, "w").write(sha_)


# ---------------------------------------------------------------- 1. plans
def plan_prompt(row, previous=None):
    rb = ""
    if previous and previous.get("feedback"):
        old = "\n\n".join(f"{k.title()}:\n{previous.get(k) or ''}" for k in ("problem", "opportunity", "plan"))
        rb = ("## Revision\n\nYou already wrote the plan below. A plan approver (a trusted reviewer) asked "
              "for changes. Rewrite the whole plan to address them.\n\n"
              f"<previous-plan>\n{old}\n</previous-plan>\n\n"
              f"<approver-feedback>\n{previous['feedback']}\n</approver-feedback>")
    t = open(os.path.join(PROMPTS, "triage.md")).read()
    return (t.replace("{created_at}", str(row.get("created_at") or "")[:10])
             .replace("{id}", str(row["id"]))
             .replace("{reply}", str(row.get("reply") or ""))
             .replace("{revision_block}", rb)
             .replace("{text}", str(row["text"])))


def write_plan(st, sid, previous=None):
    """Claude reads the code (read-only) and writes the plan; it shows up in the app for review."""
    row = suggestion(sid)
    if not row:
        log(f"plan {sid}: the suggestion is gone")
        return
    log(f"plan {sid}: writing" + (" (revision)" if previous and previous.get("feedback") else ""))
    move(sid, "planning")
    try:
        sync_clone()
        cmd, env = claude(plan_prompt(row, previous), ["Read", "Grep", "Glob"],
                          ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent",
                           "Read(**/.env)", "Read(**/.env.*)"])
        cmd += ["--json-schema", json.dumps(PLAN_SCHEMA)]
        out = json.loads(run(cmd, cwd=CLONE, timeout=1800, env=env))
        r = out.get("structured_output")
        if out.get("is_error") or not r:
            raise RuntimeError(f"Claude gave no plan: {str(out.get('result'))[:400]}")
        p = move(sid, "plan_ready", kind=r["decision"], title=r["title"][:90], summary=r["summary"],
                 problem=r["problem"], opportunity=r["opportunity"], plan=r["plan"], files=r["files"],
                 whats_new=r["whats_new"] if r["decision"] == "change" else "",
                 reply_draft=r["reply_draft"], questions=r["questions"])
        log(f"plan {sid}: ready (revision {p.get('revision')}, {r['decision']}): {r['title']}")
        alert(f"\U0001F4DD Plan ready: {r['title']}"[:120], f"{r['summary']} Review it on the Suggestions page.")
    except Exception as e:
        log(f"plan {sid}: failed: {e}")
        move(sid, "needs_attention", failed_step="plan", error=f"Couldn't write a plan: {str(e)[-1500:]}")
        alert("Suggestion agent: no plan", "Writing a plan failed. Details and Try again are on the Suggestions page.")


# ---------------------------------------------------------------- 2. build and preview
def changed_paths():
    out = run(["git", "status", "--porcelain", "-uall"], cwd=CLONE)
    paths = []
    for ln in out.splitlines():
        p = ln[3:]
        paths += p.split(" -> ") if " -> " in p else [p]
    return [p.strip('"') for p in paths]


def check():
    """What CI checks on every push (.github/workflows): the app builds, the server's code loads."""
    run(["npm", "run", "build"], cwd=CLONE, timeout=900)
    srv = os.path.join(CLONE, "server")
    for f in sorted(os.listdir(srv)):
        if f.endswith(".js"):
            run(["node", "--check", f], cwd=srv)


def release_version():
    """The version this change ships as. Every release needs a What's New entry (CLAUDE.md,
    src/data/changelog.js). If the top entry is newer than the last tag, it is not released yet:
    the change joins it. Otherwise the change gets a new entry, the next patch version."""
    tags = run(["git", "tag", "--list", "v*"], cwd=CLONE).split()
    vers = sorted(tuple(int(x) for x in m.groups()) for m in map(TAG_RE.match, tags) if m)
    last = vers[-1] if vers else (1, 0, -1)
    top = run(["node", "--input-type=module", "-e",
               "import('./src/data/changelog.js').then(m => console.log(m.CHANGELOG[0].version))"], cwd=CLONE).strip()
    if vtuple(top) > last:
        return top, True
    return f"{last[0]}.{last[1]}.{last[2] + 1}", False


def plan_text(ap):
    files = "\n".join(f"- {f}" for f in ap.get("files") or [])
    return (f"Title: {ap.get('title')}\n\nProblem:\n{ap.get('problem')}\n\nOpportunity:\n{ap.get('opportunity')}\n\n"
            f"Plan:\n{ap.get('plan')}\n\nFiles:\n{files}\n\nWhat's New item:\n{ap.get('whats_new')}")


def implement(sid, ap, who):
    """Claude builds exactly the approved plan; the script checks it, pushes main and tags it.
    Returns (tag, commit, summary)."""
    sync_clone()
    ensure_deps()
    version, joins = release_version()
    entry = (f"The newest What's New entry, {version}, is not released yet: add your item to it."
             if joins else f"Add a new entry for version {version}, dated "
             f"{datetime.date.today():%Y-%m-%d}, at the top.")
    prompt = (open(os.path.join(PROMPTS, "implement.md")).read()
              .replace("{title}", ap.get("title") or "").replace("{proposal}", plan_text(ap))
              .replace("{whats_new}", entry))
    cmd, env = claude(prompt,
                      ["Read", "Grep", "Glob", "Edit", "Write",
                       "Bash(npm run build)", "Bash(git diff:*)", "Bash(git status:*)"],
                      ["WebFetch", "WebSearch", "Agent", "NotebookEdit", "Read(**/.env)", "Read(**/.env.*)"])
    out = json.loads(run(cmd, cwd=CLONE, timeout=2700, env=env))
    summary = str(out.get("result") or "")[:3000]
    if out.get("is_error"):
        raise RuntimeError(f"Claude stopped with an error: {summary[:800]}")
    paths = changed_paths()
    if not paths:
        raise RuntimeError(f"Claude made no changes. Its note:\n\n{summary}")
    bad = [p for p in paths if p.startswith(PROTECTED) or os.path.basename(p).startswith(".env")]
    if bad:
        raise RuntimeError("Touched protected files, so nothing was pushed: " + ", ".join(bad))
    check()
    run(["node", "scripts/check-changelog.mjs", f"v{version}"], cwd=CLONE)
    run(["git", "add", "-A"], cwd=CLONE)
    # The code repository is public: the commit names the change, never the suggestion's text.
    msg = (f"{ap.get('title')}\n\nBuilt by the Limitless Scrum suggestion agent from a plan approved in "
           f"the app by {who}.\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
    run(["git", "commit", "-q", "-F", "-"], cwd=CLONE, inp=msg)
    run(["git", "fetch", "-q", "--tags", "--force", "origin"], cwd=CLONE)
    if run(["git", "rev-list", "--count", "HEAD..origin/main"], cwd=CLONE).strip() != "0":
        p = subprocess.run(["git", "rebase", "-q", "origin/main"], cwd=CLONE, capture_output=True, text=True)
        if p.returncode != 0:
            run(["git", "rebase", "--abort"], cwd=CLONE, check=False)
            raise RuntimeError("main changed while building and the change no longer applies cleanly.")
        check()
    run(["git", "push", "-q", "origin", "HEAD:main"], cwd=CLONE)
    commit = run(["git", "rev-parse", "--short", "HEAD"], cwd=CLONE).strip()
    # npm run release (CLAUDE.md): tags v<top What's New entry>, pushes it, makes the GitHub release.
    run(["npm", "run", "release"], cwd=CLONE, timeout=300)
    return f"v{version}", commit, summary


def bump_site(st, tag, title):
    """Open (or update) the one pull request in team-website-9082 that moves Limitless Scrum to tag."""
    sync(SITE, SITE_CLONE)
    compose = os.path.join(SITE_CLONE, "compose.yaml")
    text = open(compose).read()
    pinned = re.search(r"Limitless-Scrum\.git#(v\d+\.\d+\.\d+)", text)
    if pinned and vtuple(pinned.group(1)) >= vtuple(tag):
        return None     # main already has this version or newer
    new, n = re.subn(r"(Limitless-Scrum\.git#)v\d+\.\d+\.\d+", rf"\g<1>{tag}", text)
    if n != 1:
        raise RuntimeError(f"compose.yaml in {SITE} has {n} Limitless-Scrum tags; expected exactly one.")
    open_prs = json.loads(run(["gh", "pr", "list", "--repo", SITE, "--head", BUMP_BRANCH, "--state", "open",
                               "--json", "number,url"]))
    bump = st.get("bump") if open_prs else None
    included = (bump or {}).get("included", []) + [{"tag": tag, "title": title}]
    run(["git", "checkout", "-q", "-B", BUMP_BRANCH], cwd=SITE_CLONE)
    open(compose, "w").write(new)
    run(["git", "commit", "-q", "-am", f"Limitless Scrum {tag}: {title}"], cwd=SITE_CLONE)
    run(["git", "push", "-q", "--force", "origin", f"HEAD:refs/heads/{BUMP_BRANCH}"], cwd=SITE_CLONE)
    pr_title = f"Limitless Scrum {tag}" + (f": {title}" if len(included) == 1 else f" ({len(included)} changes)")
    lines = "\n".join(f"- `{i['tag']}`: {i['title']}" for i in included)
    body = (f"Moves Limitless Scrum (`/scrum`) to **{tag}** in `compose.yaml`. Nothing else changes.\n\n"
            f"Included:\n{lines}\n\n"
            "Opened and merged by the Limitless Scrum suggestion agent after a plan approver approved the "
            "change in the app. Merging puts it on the preview; it goes live when an approver presses Go live "
            f"on the Suggestions page.\n\nWhat changed in the app: https://github.com/{CODE}/compare/"
            f"{pinned.group(1) if pinned else 'main'}...{tag}\n\n"
            "🤖 Generated with [Claude Code](https://claude.com/claude-code)")
    if open_prs:
        url = open_prs[0]["url"]
        run(["gh", "pr", "edit", url, "--title", pr_title, "--body-file", "-"], inp=body)
    else:
        url = run(["gh", "pr", "create", "--repo", SITE, "--head", BUMP_BRANCH, "--base", "main",
                   "--title", pr_title, "--body-file", "-"], inp=body).strip()
    st["bump"] = {"included": included, "url": url}
    save_state(st)
    return url


def merge_when_green(url):
    """Wait for the pull request's checks, then merge it: that is the preview."""
    deadline = time.time() + CHECKS_WAIT
    time.sleep(20)  # GitHub takes a moment to start the checks
    while True:
        pr = json.loads(run(["gh", "pr", "view", url, "--json", "state,statusCheckRollup"]))
        if pr["state"] == "MERGED":
            return
        checks = pr.get("statusCheckRollup") or []
        failed = [c.get("name") or c.get("context") for c in checks
                  if (c.get("conclusion") or c.get("state") or "").upper() in ("FAILURE", "ERROR", "CANCELLED", "TIMED_OUT")]
        if failed:
            raise RuntimeError(f"The website pull request's checks failed ({', '.join(failed)}): {url}")
        done = checks and all((c.get("status") or "COMPLETED").upper() == "COMPLETED" and
                              (c.get("conclusion") or c.get("state") or "").upper() in ("SUCCESS", "NEUTRAL", "SKIPPED")
                              for c in checks)
        if done:
            run(["gh", "pr", "merge", url, "--squash", "--delete-branch"])
            return
        if time.time() > deadline:
            raise RuntimeError(f"The website pull request's checks didn't finish in time: {url}")
        time.sleep(30)


def build(st, plan):
    sid, ap = plan["id"], plan.get("approved_plan") or {}
    title, who = ap.get("title") or plan.get("title") or "A suggestion", plan.get("approved_by") or "an approver"
    log(f"build {sid}: approved by {who}: {title}")
    move(sid, "building")
    ship = st.setdefault("shipped", {}).get(sid)
    try:
        # A retry after the release was already tagged picks up from the website step.
        if ship and ship.get("revision") == ap.get("revision"):
            tag, commit, summary = ship["tag"], ship["commit"], ship.get("summary", "")
        else:
            tag, commit, summary = implement(sid, ap, who)
            st["shipped"][sid] = {"tag": tag, "commit": commit, "summary": summary[:1000], "revision": ap.get("revision")}
            save_state(st)
        url = bump_site(st, tag, title)
        if url:
            merge_when_green(url)
            st.pop("bump", None)
            save_state(st)
        move(sid, "on_preview", version=tag.lstrip("v"), commit=commit, preview_url=PREVIEW_URL,
             pr_url=f"https://github.com/{CODE}/releases/tag/{tag}")
        log(f"build {sid}: {tag} is on the preview")
        alert(f"\U0001F9EA On the preview: {title}"[:120],
              f"{tag} is on the preview. Press Go live on the Suggestions page when it looks right.")
    except Exception as e:
        log(f"build {sid}: failed: {e}")
        move(sid, "needs_attention", failed_step="build", error=str(e)[-3000:])
        alert(f"Build failed: {title}"[:120], "Nothing went live. Details and Try again are on the Suggestions page.")
        try:
            sync_clone()
        except Exception:
            pass


# ---------------------------------------------------------------- 3. go live
def next_site_tag():
    tags = run(["git", "tag", "--list", "v*"], cwd=SITE_CLONE).split()
    vers = sorted(vtuple(t) for t in tags if TAG_RE.match(t))
    last = vers[-1] if vers else (0, 0, 0)
    return f"v{last[0]}.{last[1]}.{last[2] + 1}"


def go_live(plans, plan):
    sid, version = plan["id"], plan.get("version")
    title = plan.get("title") or "A suggestion"
    log(f"go live {sid}: {version} (asked by {plan.get('go_live_by')})")
    move(sid, "going_live")
    try:
        if vtuple(live_version()) < vtuple(version):
            sync(SITE, SITE_CLONE)
            pinned = re.search(r"Limitless-Scrum\.git#(v\d+\.\d+\.\d+)", open(os.path.join(SITE_CLONE, "compose.yaml")).read())
            if not pinned or vtuple(pinned.group(1)) < vtuple(version):
                raise RuntimeError(f"team-website-9082's main doesn't have Limitless Scrum {version} yet, so there "
                                   "is nothing to put live. Try again from the build.")
            tag = next_site_tag()
            notes = (f"Limitless Scrum {pinned.group(1)}, put live from the Suggestions page by "
                     f"{plan.get('go_live_by') or 'a plan approver'}.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)")
            run(["gh", "release", "create", tag, "--repo", SITE, "--target", "main",
                 "--title", f"{tag}: Limitless Scrum {pinned.group(1)}", "--notes", notes])
            log(f"go live {sid}: released {tag}; waiting for the live site")
            deadline = time.time() + LIVE_WAIT
            while vtuple(live_version()) < vtuple(version):
                if time.time() > deadline:
                    raise RuntimeError(f"Released {tag}, but the live site still reports {live_version()} after "
                                       f"{LIVE_WAIT // 60} minutes. If its health check failed, the old version is "
                                       "still running; `sudo robotics-deploy status 9082` on the server says more.")
                time.sleep(30)
        now_live = live_version()
        move(sid, "live")
        # Anything else that was waiting on the preview went live with it.
        for p in plans.values():
            if p["id"] != sid and p.get("status") == "on_preview" and vtuple(p.get("version")) <= vtuple(now_live):
                move(p["id"], "live")
        log(f"go live {sid}: live at {now_live}")
        alert(f"\U0001F680 Live: {title}"[:120], f"Limitless Scrum {now_live} is live.")
    except Exception as e:
        log(f"go live {sid}: failed: {e}")
        move(sid, "needs_attention", failed_step="live", error=str(e)[-3000:])
        alert(f"Go live failed: {title}"[:120], "Details and Try again are on the Suggestions page.")


# ---------------------------------------------------------------- main
def main():
    lockf = open(os.path.join(APP, ".lock"), "w")
    try:
        fcntl.flock(lockf, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log("another run is going; skipping")
        return
    st = load_state()
    only = sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == "--plan" else None
    approved = api("/suggestions?status=approved")
    plans = {p["id"]: p for p in api("/plans")}

    if "seen" not in st:
        st["seen"] = sorted(r["id"] for r in approved)    # start fresh: earlier approvals need "Ask Claude for a plan"
        save_state(st)
        log(f"first run: {len(approved)} earlier approved suggestions left alone")

    # A step left half done by a run that died (this run holds the lock, so none is going now).
    for p in plans.values():
        if p["status"] in ("planning", "building", "going_live"):
            step = {"planning": "plan", "building": "build", "going_live": "live"}[p["status"]]
            log(f"{p['id']}: found {p['status']} with no run going; marking it for attention")
            p.update(move(p["id"], "needs_attention", failed_step=step,
                          error=f"The agent stopped while {p['status'].replace('_', ' ')}. Press Try again."))

    if only:
        write_plan(st, only, plans.get(only))
        return

    # Most urgent first: going live, then builds, then new plans.
    for p in [p for p in plans.values() if p["status"] == "go_live_requested"]:
        go_live(plans, p)
        plans = {p["id"]: p for p in api("/plans")}
    for p in [p for p in plans.values() if p["status"] == "approved"]:
        build(st, p)

    seen = set(st["seen"])
    todo = [p["id"] for p in plans.values() if p["status"] in ("requested", "changes_requested")]
    todo += [r["id"] for r in approved if r["id"] not in seen and r["id"] not in plans]
    for sid in todo[:MAX_PLANS_PER_RUN]:
        seen.add(sid)
        st["seen"] = sorted(seen)
        save_state(st)
        write_plan(st, sid, plans.get(sid))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"run failed: {e}")
        sys.exit(1)
