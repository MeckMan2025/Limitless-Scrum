#!/usr/bin/env python3
"""Limitless Scrum suggestion agent: approved suggestion -> proposal issue -> /approve -> build ->
push to main -> tag -> pull request in team-website-9082 that bumps the tag.

Adapted from ETS's agent (Project-Tracker, project-tracker/tools/suggestion-agent). Runs every
10 minutes from launchd (installed by install.sh). See README.txt.

  agent.py                 one normal pass
  agent.py --triage ID     write a proposal for one suggestion now (even if already seen)
"""
import datetime
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.request

HOME = os.path.expanduser("~")
APP = os.environ.get("LIMITLESS_AGENT_APP") or os.path.join(HOME, "Library/Application Support/Limitless-Suggestion-Agent")
CONF = json.load(open(os.path.join(APP, "config.json")))
CLONE = CONF.get("clone", os.path.join(HOME, "Limitless-agent/Limitless-Scrum"))       # the agent's own checkouts,
SITE_CLONE = CONF.get("site_clone", os.path.join(HOME, "Limitless-agent/team-website-9082"))  # never anyone's working copy
API = CONF.get("api", "https://9082.firstpvrobotics.com/scrum/api/agent/v1")
ALERT_EMAILS = CONF.get("alert_emails", [])   # Limitless Scrum accounts that get an in-app notification
ETS_PUSH = CONF.get("ets_push")               # optional: {"main_repo": ..., "user_id": ...} phone push through ETS
STATE = os.path.join(APP, "state.json")
PROMPTS = os.path.join(APP, "prompts")
KEYCHAIN_SERVICE = CONF.get("keychain_service", "limitless-scrum-suggestion-agent")

ISSUES = CONF.get("issues_repo", "MeckMan2025/Limitless-Scrum-Suggestions")   # PRIVATE: suggestion text lives here
CODE = "MeckMan2025/Limitless-Scrum"                                           # public
SITE = "Pleasant-Valley-Robotics/team-website-9082"
BUMP_BRANCH = "limitless-scrum-bump"
APPROVERS = {"MeckMan2025"}
MARK = "<!-- limitless-agent -->"
P_START, P_END = "<!-- proposal-start -->", "<!-- proposal-end -->"
MAX_NEW_PER_RUN = 3
MAX_TRIAGE_TRIES = 3
# The agent may never change these: its own tooling and key handling, CI, how the server builds
# and runs the app, secrets.
PROTECTED = (".github/", "tools/", "server/agent.js", "server/cli.js", "server/auth.js", "Dockerfile",
             "compose.yaml", "robotics.yml", "CLAUDE.md", "dist/")
TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")

TRIAGE_SCHEMA = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["change", "no_change", "needs_info"]},
        "title": {"type": "string", "description": "Short issue title, under 70 characters"},
        "summary": {"type": "string", "description": "One or two sentences for the alert"},
        "proposal_markdown": {"type": "string"},
        "reply_draft": {"type": "string", "description": "Reply to the user in the app; empty for change"},
        "questions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["decision", "title", "summary", "proposal_markdown", "reply_draft", "questions"],
}


# ---------------------------------------------------------------- helpers
def log(msg):
    print(f"{datetime.datetime.now():%F %T} {msg}", flush=True)


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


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
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"null")


def suggestion(sid):
    try:
        return api("/suggestions/" + urllib.request.quote(str(sid), safe=""))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def gh_json(*args):
    return json.loads(run(["gh", "api", *args]) or "null")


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
    """In-app notification in Limitless Scrum, plus an optional phone push through ETS.
    GitHub does not notify you of issues your own account opens, so this is how a new
    proposal gets noticed. Never fatal."""
    title, body = title[:120], body[:400]
    if ALERT_EMAILS:
        try:
            api("/notify", {"emails": ALERT_EMAILS, "title": title, "body": body})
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


def claude_triage(prompt):
    cmd, env = claude(prompt, ["Read", "Grep", "Glob"],
                      ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent",
                       "Read(**/.env)", "Read(**/.env.*)"])
    cmd += ["--json-schema", json.dumps(TRIAGE_SCHEMA)]
    out = json.loads(run(cmd, cwd=CLONE, timeout=1800, env=env))
    if out.get("is_error") or not out.get("structured_output"):
        raise RuntimeError(f"triage gave no answer: {str(out.get('result'))[:400]}")
    return out["structured_output"]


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


def sha(text):
    return hashlib.sha256(text.strip().encode()).hexdigest()


def proposal_from_body(body):
    if P_START in body and P_END in body:
        return body.split(P_START, 1)[1].split(P_END, 1)[0].strip()
    return None


# ---------------------------------------------------------------- triage
def triage_prompt(row, revision=None):
    rb = ""
    if revision:
        fb = "\n\n".join(f"{c['user']['login']}: {c['body']}" for c in revision["comments"])
        rb = ("## Revision\n\nYou already wrote the proposal below. The maintainer (a trusted reviewer) "
              "asked for changes in the comments after it. Rewrite the whole proposal to address them.\n\n"
              f"<previous-proposal>\n{revision['proposal']}\n</previous-proposal>\n\n"
              f"<reviewer-comments>\n{fb}\n</reviewer-comments>")
    t = open(os.path.join(PROMPTS, "triage.md")).read()
    return (t.replace("{created_at}", str(row.get("created_at") or "")[:10])
             .replace("{id}", str(row["id"]))
             .replace("{reply}", str(row.get("reply") or ""))
             .replace("{revision_block}", rb)
             .replace("{text}", str(row["text"])))


LABELS = {"change": "proposal", "no_change": "no-change", "needs_info": "needs-info"}
CALL = {"change": "Change recommended", "no_change": "No change recommended",
        "needs_info": "Needs more information"}


def issue_body(row, r):
    quoted = "\n".join("> " + ln for ln in str(row["text"]).splitlines()) or "> (empty)"
    extra = ""
    if r["decision"] == "no_change" and r["reply_draft"]:
        extra = f"\n\n### Draft reply to the user\n\n{r['reply_draft']}"
    if r["decision"] == "needs_info" and r["questions"]:
        extra = "\n\n### Questions\n\n" + "\n".join(f"- {x}" for x in r["questions"])
    how = ("**To build it:** comment `/approve`.  **To change it:** comment what you want different.  "
           "**To drop it:** comment `/reject`." if r["decision"] == "change" else
           "**To agree and close:** comment `/approve`.  **To push back:** comment what you think.  "
           "**To drop it:** comment `/reject`.")
    return (f"{MARK}\n<!-- suggestion:{row['id']} -->\n"
            f"**Suggestion** (submitted {str(row.get('created_at') or '')[:10]}, approved by a Co-Founder "
            f"in Limitless Scrum):\n\n{quoted}\n\n"
            f"**Claude's call:** {CALL[r['decision']]}. {r['summary']}\n\n"
            f"{P_START}\n{r['proposal_markdown'].strip()}{extra}\n{P_END}\n\n---\n{how}\n"
            "Approver: Andrew (MeckMan2025). Proposals are written by Claude from the suggestion; "
            "check them before approving. An approved change is pushed to Limitless-Scrum's main, "
            "tagged, and offered to the server as a pull request in team-website-9082.")


def triage_new(st, rows, only_id=None):
    seen = set(st.setdefault("seen", []))
    tries = st.setdefault("tries", {})
    todo = [r for r in rows if r["id"] == only_id] if only_id else [r for r in rows if r["id"] not in seen]
    for row in todo[:MAX_NEW_PER_RUN]:
        log(f"triage suggestion {row['id']}")
        try:
            sync_clone()
            r = claude_triage(triage_prompt(row))
            body = issue_body(row, r)
            url = run(["gh", "issue", "create", "--repo", ISSUES, "--title", r["title"][:90],
                       "--label", LABELS[r["decision"]], "--body-file", "-"], inp=body).strip()
            num = url.rstrip("/").split("/")[-1]
            st.setdefault("issues", {})[num] = {
                "suggestion_id": row["id"], "decision": r["decision"], "title": r["title"][:90],
                "sha": sha(proposal_from_body(body)), "updated": now_iso(), "stage": "review"}
            seen.add(row["id"])
            st["seen"] = sorted(seen)
            save_state(st)
            log(f"opened #{num} ({r['decision']}): {r['title']}")
            alert(f"\U0001F4DD Proposal ready: {r['title']}"[:120],
                  f"{ISSUES} #{num}. {CALL[r['decision']]}. {r['summary']}")
        except Exception as e:
            tries[row["id"]] = tries.get(row["id"], 0) + 1
            log(f"triage of {row['id']} failed (try {tries[row['id']]}): {e}")
            if tries[row["id"]] >= MAX_TRIAGE_TRIES:
                seen.add(row["id"])
                st["seen"] = sorted(seen)
                alert("Suggestion agent: triage failed",
                      f"Gave up on suggestion {row['id']} after {MAX_TRIAGE_TRIES} tries. "
                      "See ~/Library/Logs/Limitless-suggestion-agent.log")
            save_state(st)


# ---------------------------------------------------------------- review loop
def comment(num, text):
    run(["gh", "issue", "comment", num, "--repo", ISSUES, "--body-file", "-"], inp=f"{MARK}\n{text}")


def labels(num, add=(), remove=()):
    cmd = ["gh", "issue", "edit", num, "--repo", ISSUES]
    for a in add:
        cmd += ["--add-label", a]
    for r in remove:
        cmd += ["--remove-label", r]
    run(cmd, check=False)


def review(st):
    for num, info in list(st.get("issues", {}).items()):
        if info.get("stage") != "review":
            continue
        issue = gh_json(f"repos/{ISSUES}/issues/{num}")
        if issue["state"] == "closed":
            info["stage"] = "closed"
            save_state(st)
            continue
        cs = gh_json("--paginate", f"repos/{ISSUES}/issues/{num}/comments")
        human = [c for c in cs if c["user"]["login"] in APPROVERS and MARK not in (c["body"] or "")
                 and c["created_at"] > info["updated"]]
        if not human:
            continue
        last = human[-1]
        cmd = (last["body"] or "").strip().lower()
        who = last["user"]["login"]
        if cmd.startswith("/reject"):
            comment(num, f"Dropped at {who}'s request.")
            labels(num, add=["rejected"])
            run(["gh", "issue", "close", num, "--repo", ISSUES, "--reason", "not planned"], check=False)
            info.update(stage="closed", updated=last["created_at"])
            save_state(st)
            log(f"#{num} rejected by {who}")
        elif cmd.startswith("/approve"):
            proposal = proposal_from_body(issue["body"] or "")
            if proposal is None or sha(proposal) != info["sha"]:
                comment(num, "Not building: the proposal text changed since Claude wrote it, so this "
                             "approval might not match what gets built. Comment what you want changed and "
                             "Claude will rewrite it, then approve again.")
                info["updated"] = last["created_at"]
                save_state(st)
                continue
            info["updated"] = last["created_at"]
            if info["decision"] != "change":
                comment(num, f"Agreed by {who}. Closing; no code change. Any reply to the teammate is "
                             "posted by a Co-Founder in the app (Suggestions, Reply).")
                run(["gh", "issue", "close", num, "--repo", ISSUES, "--reason", "not planned"], check=False)
                info["stage"] = "closed"
                save_state(st)
                continue
            implement(st, num, info, proposal, who)
        else:
            revise(st, num, info, issue, human)


def revise(st, num, info, issue, comments):
    log(f"#{num}: revising after feedback")
    row = suggestion(info["suggestion_id"])
    if not row:
        comment(num, "Couldn't find the original suggestion in Limitless Scrum any more, so I can't revise this.")
        info["updated"] = comments[-1]["created_at"]
        save_state(st)
        return
    sync_clone()
    r = claude_triage(triage_prompt(row, {"proposal": proposal_from_body(issue["body"] or "") or "",
                                          "comments": comments}))
    body = issue_body(row, r)
    run(["gh", "issue", "edit", num, "--repo", ISSUES, "--title", r["title"][:90], "--body-file", "-"], inp=body)
    old = LABELS[info["decision"]]
    if LABELS[r["decision"]] != old:
        labels(num, add=[LABELS[r["decision"]]], remove=[old])
    info.update(decision=r["decision"], title=r["title"][:90], sha=sha(proposal_from_body(body)),
                updated=comments[-1]["created_at"])
    save_state(st)
    comment(num, "Revised the proposal in the description above. Comment `/approve` to go ahead.")
    alert(f"\U0001F4DD Proposal revised: {r['title']}"[:120], f"{ISSUES} #{num}. {r['summary']}")


# ---------------------------------------------------------------- implement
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
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)$", top)
    if m and tuple(int(x) for x in m.groups()) > last:
        return top, True
    return f"{last[0]}.{last[1]}.{last[2] + 1}", False


def bump_site(st, tag, num, title):
    """Open (or update) the one pull request in team-website-9082 that moves Limitless Scrum to tag.
    Merging it is the preview; a release tag there is live. Both stay with a person."""
    sync(SITE, SITE_CLONE)
    compose = os.path.join(SITE_CLONE, "compose.yaml")
    text = open(compose).read()
    live = re.search(r"Limitless-Scrum\.git#(v\d+\.\d+\.\d+)", text)
    new, n = re.subn(r"(Limitless-Scrum\.git#)v\d+\.\d+\.\d+", rf"\g<1>{tag}", text)
    if n != 1:
        raise RuntimeError(f"compose.yaml in {SITE} has {n} Limitless-Scrum tags; expected exactly one.")
    open_prs = json.loads(run(["gh", "pr", "list", "--repo", SITE, "--head", BUMP_BRANCH, "--state", "open",
                               "--json", "number,url"]))
    bump = st.get("bump") if open_prs else None
    included = (bump or {}).get("included", []) + [{"tag": tag, "issue": num, "title": title}]
    run(["git", "checkout", "-q", "-B", BUMP_BRANCH], cwd=SITE_CLONE)
    open(compose, "w").write(new)
    run(["git", "commit", "-q", "-am", f"Limitless Scrum {tag}: {title}"], cwd=SITE_CLONE)
    run(["git", "push", "-q", "--force", "origin", f"HEAD:refs/heads/{BUMP_BRANCH}"], cwd=SITE_CLONE)
    pr_title = f"Limitless Scrum {tag}" + (f": {title}" if len(included) == 1 else f" ({len(included)} changes)")
    lines = "\n".join(f"- `{i['tag']}`: {i['title']}" for i in included)
    body = (f"Moves Limitless Scrum (`/scrum`) to **{tag}** in `compose.yaml`. Nothing else changes.\n\n"
            f"Included:\n{lines}\n\n"
            f"Opened by the Limitless Scrum suggestion agent after a reviewer approved the change. "
            f"What changed in the app: https://github.com/{CODE}/compare/{live.group(1)}...{tag}\n\n"
            "**To try it:** merge this, then check https://dev-9082.firstpvrobotics.com/scrum/ about a minute later.\n"
            "**To put it live:** a new release tag in this repository (see DEPLOYMENT.md).\n\n"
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


def implement(st, num, info, proposal, who):
    title = info["title"]
    log(f"#{num}: approved by {who}; implementing")
    comment(num, f"Approved by {who}. Building it now; I'll comment here when it's done.")
    labels(num, add=["approved"])
    info["stage"] = "building"
    save_state(st)
    try:
        sync_clone()
        ensure_deps()
        version, joins = release_version()
        entry = (f"The newest What's New entry, {version}, is not released yet: add your item to it."
                 if joins else f"Add a new entry for version {version}, dated "
                 f"{datetime.date.today():%Y-%m-%d}, at the top.")
        prompt = (open(os.path.join(PROMPTS, "implement.md")).read()
                  .replace("{issue}", num).replace("{title}", title).replace("{proposal}", proposal)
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
        # The What's New entry for this release is there (the same check GitHub runs on the tag).
        run(["node", "scripts/check-changelog.mjs", f"v{version}"], cwd=CLONE)
        run(["git", "add", "-A"], cwd=CLONE)
        # The suggestion text lives in a private repository; the code repository is public, so the
        # commit names the change, not the issue's contents.
        msg = (f"{title}\n\nBuilt by the Limitless Scrum suggestion agent from a proposal approved by "
               f"{who}.\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
        run(["git", "commit", "-q", "-F", "-"], cwd=CLONE, inp=msg)
        files = "\n".join(f"- `{p}`" for p in paths)

        run(["git", "fetch", "-q", "--tags", "--force", "origin"], cwd=CLONE)
        if run(["git", "rev-list", "--count", "HEAD..origin/main"], cwd=CLONE).strip() != "0":
            p = subprocess.run(["git", "rebase", "-q", "origin/main"], cwd=CLONE, capture_output=True, text=True)
            if p.returncode != 0:
                run(["git", "rebase", "--abort"], cwd=CLONE, check=False)
                raise RuntimeError("main changed while building and the change no longer applies cleanly.")
            check()
        run(["git", "push", "-q", "origin", "HEAD:main"], cwd=CLONE)
        commit = run(["git", "rev-parse", "--short", "HEAD"], cwd=CLONE).strip()

        # npm run release (CLAUDE.md): tags v<top What's New entry>, pushes it, makes the GitHub
        # release. It refuses if main here is not GitHub's main or the version is already out.
        tag = f"v{version}"
        run(["npm", "run", "release"], cwd=CLONE, timeout=300)
        try:
            pr = bump_site(st, tag, num, title)
            ship = (f"Tagged `{tag}`. Pull request to put it on the server: {pr}\n"
                    "Merge it for the preview (https://dev-9082.firstpvrobotics.com/scrum/), then make a "
                    "release tag in team-website-9082 to put it live.")
        except Exception as e:
            ship = (f"Tagged `{tag}`, but opening the team-website-9082 pull request failed, so the server "
                    f"has not got it yet: change `#v...` to `#{tag}` in its compose.yaml by hand.\n\n```\n{e}\n```")
            alert(f"Bump PR failed: {title}"[:120], f"{tag} is tagged; see issue #{num}.")
        comment(num, f"Pushed to Limitless-Scrum main in {commit}. {ship}\n\nFiles:\n{files}\n\n"
                     f"Claude's notes:\n\n{summary}\n\nUndo: `git revert {commit}` in Limitless-Scrum and "
                     "release again, or don't merge the pull request.")
        labels(num, add=["implemented"], remove=["approved"])
        run(["gh", "issue", "close", num, "--repo", ISSUES, "--reason", "completed"], check=False)
        info.update(stage="done", commit=commit, tag=tag)
        save_state(st)
        log(f"#{num}: pushed {commit}, tagged {tag}")
        alert(f"✅ Built: {title}"[:120], f"{tag} is tagged; merge the team-website-9082 pull request to try it.")
    except Exception as e:
        log(f"#{num}: build failed: {e}")
        comment(num, f"Couldn't finish, so nothing was pushed to main.\n\n```\n{str(e)[-2500:]}\n```\n\n"
                     "Comment `/approve` to try again, or say what to change.")
        labels(num, add=["needs-attention"], remove=["approved"])
        info.update(stage="review", updated=now_iso())
        save_state(st)
        alert(f"Build failed: {title}"[:120], f"Issue #{num}: nothing was pushed. See the issue.")
        try:
            sync_clone()
        except Exception:
            pass


# ---------------------------------------------------------------- main
def main():
    lockf = open(os.path.join(APP, ".lock"), "w")
    try:
        fcntl.flock(lockf, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log("another run is going; skipping")
        return
    st = load_state()
    rows = api("/suggestions?status=approved")
    only = sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == "--triage" else None
    if "seen" not in st and not only:
        st["seen"] = sorted(r["id"] for r in rows)    # start fresh: earlier approvals are not processed
        save_state(st)
        log(f"first run: marked {len(rows)} earlier approved suggestions as seen")
    triage_new(st, rows, only)
    if not only:
        review(st)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"run failed: {e}")
        sys.exit(1)
