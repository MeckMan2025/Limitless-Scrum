#!/usr/bin/env python3
"""Limitless Scrum suggestion agent.

Approved suggestion -> Claude's plan, shown on the Suggestions page -> an approver approves it in
the app, into a release (a version they choose) -> built on its own branch -> the approver presses
Send to preview on the release -> every built plan of it merged, What's New written, pushed to main,
tagged, the team-website-9082 pull request merged (the preview) -> the approver presses Go live ->
website release tag (live) -> checked live. (A plan approved with no release, as before 1.9.0, is
built and released on its own.)

Claude only edits files. Everything that runs code from the edited tree (npm ci, build, tests,
checks) runs in a child with no credentials; only the final push, tag and GitHub release, done
by this script itself after those pass, use them.

Every step is a move of the suggestion's plan on the server (server/planRules.js), which decides
who may make it: the agent's key can only take the agent's own steps, never approve a plan or ask
for a release to go live. Runs every 10 minutes from launchd (install.sh), or from Task Scheduler
on Windows (install.ps1, WINDOWS.txt: there it writes plans but never builds). See README.txt.

  agent.py                 one normal pass
  agent.py --plan ID       write a plan for one approved suggestion now (even one seen before)
"""
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

MAC = sys.platform == "darwin"
WINDOWS = sys.platform == "win32"
LINUX = sys.platform.startswith("linux")   # the Jetson automation server; see LINUX.txt
if WINDOWS:
    import msvcrt
    fcntl = None
else:
    import fcntl
    msvcrt = None

HOME = os.path.expanduser("~")


def default_app(environ=os.environ, home=HOME, windows=WINDOWS, linux=LINUX):
    """Where the installed copy, its config and state live (LIMITLESS_AGENT_APP overrides it)."""
    if windows:
        base = environ.get("LOCALAPPDATA") or os.path.join(home, "AppData", "Local")
        return os.path.join(base, "Limitless-Suggestion-Agent")
    if linux:
        return os.path.join(home, ".local/share/Limitless-Suggestion-Agent")
    return os.path.join(home, "Library/Application Support/Limitless-Suggestion-Agent")


APP = os.environ.get("LIMITLESS_AGENT_APP") or default_app()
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
# CI, how the server builds and runs the app, anything that runs during npm ci / build (scripts,
# configs, dependencies), secrets. Any dotfile or dot-directory anywhere is refused as well.
PROTECTED = (".github/", "tools/", "scripts/", "server/agent.js", "server/cli.js", "server/auth.js",
             "server/planRules.js", "server/package.json", "server/package-lock.json",
             "package.json", "package-lock.json", "vite.config.", "postcss.config.", "tailwind.config.",
             "tailwind.theme.", "Dockerfile", "compose.yaml", "compose.yml", "docker-compose", "robotics.yml",
             "CLAUDE.md", "dist/", "node_modules/")
MAX_SUGGESTION = 4000      # characters of user text put into a prompt
MAX_FIELD = 20000          # the server's own cap on a plan field
# Tags our prompts wrap untrusted text in; user text may not open or close them.
WRAPPER_TAG = re.compile(r"<(\s*/?\s*)(suggestion|reply|approved-plan|previous-plan|approver-feedback)\b",
                         re.IGNORECASE)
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


# Windows: no console window for each git, gh or claude (the task runs pythonw, which has none).
CREATE_NO_WINDOW = 0x08000000


def run(cmd, cwd=None, inp=None, timeout=600, check=True, env=None):
    extra = {"creationflags": CREATE_NO_WINDOW} if WINDOWS else {}
    p = subprocess.run(cmd, cwd=cwd, input=inp, capture_output=True, text=True, timeout=timeout, env=env, **extra)
    if check and p.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd[:3])} failed ({p.returncode}): {(p.stderr or p.stdout)[-1500:]}")
    return p.stdout


# On Windows the secrets are generic credentials in Windows Credential Manager, named
# "<KEYCHAIN_SERVICE>/<account>", the secret stored as UTF-16LE (as install.ps1 -SetSecrets, cmdkey
# and the Credential Manager window write it). On the Mac they stay in the Keychain.
CRED_TYPE_GENERIC = 1
ERROR_NOT_FOUND = 1168


def cred_target(account):
    return f"{KEYCHAIN_SERVICE}/{account}"


def win_cred_read(target, advapi=None, last_error=None):
    """One secret from Windows Credential Manager (CredReadW), or None if there is none. Never
    logged. advapi and last_error stand in for advapi32 and ctypes.get_last_error in tests."""
    import ctypes
    dword = ctypes.c_uint32

    class CREDENTIALW(ctypes.Structure):
        # Strings as plain pointers: only the blob is read, and c_wchar differs off Windows.
        _fields_ = [("Flags", dword), ("Type", dword), ("TargetName", ctypes.c_void_p),
                    ("Comment", ctypes.c_void_p), ("LastWritten", dword * 2),
                    ("CredentialBlobSize", dword), ("CredentialBlob", ctypes.c_void_p),
                    ("Persist", dword), ("AttributeCount", dword), ("Attributes", ctypes.c_void_p),
                    ("TargetAlias", ctypes.c_void_p), ("UserName", ctypes.c_void_p)]

    pp = ctypes.POINTER(ctypes.POINTER(CREDENTIALW))
    if advapi is None:
        advapi = ctypes.WinDLL("advapi32", use_last_error=True)
        advapi.CredReadW.argtypes = [ctypes.c_wchar_p, dword, dword, pp]
        advapi.CredReadW.restype = ctypes.c_int
        advapi.CredFree.argtypes = [ctypes.c_void_p]
        advapi.CredFree.restype = None
        last_error = ctypes.get_last_error
    pcred = ctypes.POINTER(CREDENTIALW)()
    if not advapi.CredReadW(target, CRED_TYPE_GENERIC, 0, ctypes.pointer(pcred)):
        err = last_error() if last_error else 0
        if err == ERROR_NOT_FOUND:
            return None
        raise RuntimeError(f"Credential Manager: reading {target} failed (Windows error {err})")
    try:
        size = pcred.contents.CredentialBlobSize
        blob = ctypes.string_at(pcred.contents.CredentialBlob, size) if size else b""
    finally:
        advapi.CredFree(pcred)
    try:
        secret = blob.decode("utf-16-le")
    except UnicodeDecodeError:
        raise RuntimeError(f"Credential Manager: {target} is not stored as UTF-16 text; store it again "
                           "with install.ps1 -SetSecrets") from None
    return secret.rstrip("\0").strip() or None


# On Linux the secrets are one file per account in this folder (mode 700, files 600), written by
# install-linux.sh --set-secrets. The build sandbox hides the whole home folder, this one included.
LINUX_SECRETS = CONF.get("secrets_dir", os.path.join(HOME, ".config", KEYCHAIN_SERVICE))


def linux_secret(account, folder=None):
    """One secret from its file, or None if there is none. Never logged. Refuses a file others can read."""
    path = os.path.join(folder or LINUX_SECRETS, account)
    try:
        st = os.stat(path)
    except FileNotFoundError:
        return None
    if st.st_mode & 0o077:
        raise RuntimeError(f"{path} can be read by other accounts: chmod 600 it")
    with open(path, encoding="utf-8") as f:
        return f.read().strip() or None


def agent_key():
    if LINUX:
        key = linux_secret("agent-key")
        if not key:
            raise RuntimeError(f"the agent key is not in {LINUX_SECRETS}/agent-key: install-linux.sh --set-secrets stores it")
        return key
    if WINDOWS:
        key = win_cred_read(cred_target("agent-key"))
        if not key:
            raise RuntimeError(f"the agent key is not in Windows Credential Manager ({cred_target('agent-key')}): "
                               "install.ps1 -SetSecrets stores it")
        return key
    return run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", "agent-key", "-w"]).strip()


# Optional per-repository GitHub tokens, in the Keychain next to the data key. Fine-grained
# tokens belong to one resource owner, so Limitless-Scrum (MeckMan2025) and team-website-9082
# (Pleasant-Valley-Robotics) each need their own. Without them, the normal gh / git login is used.
TOKEN_ACCOUNTS = {CODE: "github-token-limitless-scrum", SITE: "github-token-team-website"}
# git asks this helper for a password; it reads the token from the environment, never argv.
GIT_TOKEN_HELPER = '!f() { echo username=x-access-token; echo "password=$LIMITLESS_GIT_TOKEN"; }; f'


def github_token(repo):
    """The token for this repository from the Keychain (Credential Manager on Windows), or None.
    Never logged."""
    if LINUX:
        try:
            return linux_secret(TOKEN_ACCOUNTS[repo])
        except Exception:
            return None
    if WINDOWS:
        try:
            return win_cred_read(cred_target(TOKEN_ACCOUNTS[repo]))
        except Exception:
            return None
    p = subprocess.run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", TOKEN_ACCOUNTS[repo], "-w"],
                       capture_output=True, text=True)
    return (p.stdout.strip() or None) if p.returncode == 0 else None


def github_env(repo):
    """Environment for one gh or git call against repo: its own token if there is one, else None
    (inherit the normal gh login, as before)."""
    token = github_token(repo)
    if not token:
        return None
    env = {k: v for k, v in os.environ.items() if k not in ("GH_TOKEN", "GITHUB_TOKEN", "ANTHROPIC_API_KEY")}
    env["GH_TOKEN"] = env["LIMITLESS_GIT_TOKEN"] = token
    return env


def gh(args, repo, **kw):
    """gh for one repository, with that repository's token."""
    return run(["gh"] + args, env=github_env(repo), **kw)


def git_remote(args, cwd, repo, **kw):
    """git that talks to GitHub (fetch, push, ls-remote) with repo's token when there is one."""
    env = github_env(repo)
    auth = ["-c", "credential.helper=", "-c", f"credential.helper={GIT_TOKEN_HELPER}"] if env else []
    return git(auth + args, cwd=cwd, env=env, **kw)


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


def move_release(version, status, **fields):
    """Move a release along (server/planRules.js agentReleases); its plans follow it there."""
    return api("/releases/" + urllib.request.quote(str(version), safe=""), {"status": status, **fields})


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


def protected(path):
    """True if the agent may not change this path."""
    return path.startswith(PROTECTED) or any(part.startswith(".") for part in path.split("/"))


def neutralise(text, limit=MAX_SUGGESTION):
    """Untrusted text for a prompt: capped, and unable to open or close the tags it is wrapped in."""
    text = str(text or "")
    if len(text) > limit:
        text = text[:limit] + "\n[cut: too long]"
    return WRAPPER_TAG.sub(lambda m: "&lt;" + m.group(1) + m.group(2), text)


def fill(template, **vals):
    """Fill {name} placeholders in one pass, so a value can't smuggle in another placeholder."""
    return re.sub(r"\{(\w+)\}", lambda m: str(vals[m.group(1)]) if m.group(1) in vals else m.group(0), template)


def sandbox_env(tmp):
    """The whole environment for npm ci, build and tests: no tokens, no gh or git config, no real HOME."""
    home, gh_dir, tmpdir = os.path.join(tmp, "home"), os.path.join(tmp, "gh"), os.path.join(tmp, "tmp")
    for d in (home, gh_dir, tmpdir):
        os.makedirs(d, exist_ok=True)
    return {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": home, "TMPDIR": tmpdir,
            "LANG": os.environ.get("LANG", "en_US.UTF-8"), "CI": "1",
            "GH_CONFIG_DIR": gh_dir, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}


# The build child also runs inside macOS's sandbox (sandbox-exec): code from an approved plan runs
# there as this same macOS user, so a clean environment alone would still let it read the login
# Keychain (`security`), ~/.ssh or the gh login straight from disk. Network stays open: npm ci
# needs it. Without sandbox-exec nothing is built at all. On Linux the build runs in bubblewrap instead
# (bwrap_cmd, LINUX.txt). There is no build sandbox on Windows, so there nothing is built (WINDOWS.txt).
SANDBOX_EXEC = "/usr/bin/sandbox-exec"
# Read by nothing in the build, so never readable from it. ~/Library is the Keychains, the agent's
# own config and state, and every app's data; the rest are logins and keys.
SANDBOX_NO_READ_DIRS = ("Library", ".ssh", ".config/gh", ".aws", ".gnupg", ".docker", ".kube", ".claude")
SANDBOX_NO_READ_FILES = (".npmrc", ".netrc", ".git-credentials", ".gitconfig", ".pypirc")
# The Keychain's own services: without them `security` and the Security framework reach no keychain,
# wherever it is kept.
SANDBOX_NO_MACH = ("com.apple.SecurityServer", "com.apple.securityd", "com.apple.securityd.xpc",
                   "com.apple.secd", "com.apple.security.agent", "com.apple.security.authhost",
                   "com.apple.security.keychain-circle-notification")


def sb_str(path):
    """A path as a sandbox-profile string literal."""
    return '"' + str(path).replace("\\", "\\\\").replace('"', '\\"') + '"'


def ets_env_file():
    return os.path.join(ETS_PUSH["main_repo"], "project-tracker/.env.local") if ETS_PUSH else None


def sandbox_profile(checkout, tmp, home=HOME, extra_files=()):
    """The sandbox for the build child: everything a build needs, but no secrets, and writes only
    in the checkout and the child's own temporary directory (its HOME and TMPDIR)."""
    real = lambda p: os.path.realpath(p)
    home = real(home)
    dirs = [os.path.join(home, d) for d in SANDBOX_NO_READ_DIRS] + ["/Library/Keychains"]
    files = [os.path.join(home, f) for f in SANDBOX_NO_READ_FILES] + [real(f) for f in extra_files if f]
    lines = ["(version 1)", "(allow default)",
             ";; secrets: never readable",
             "(deny file-read* " + " ".join(f"(subpath {sb_str(d)})" for d in dirs) + ")",
             "(deny file-read* " + " ".join(f"(literal {sb_str(f)})" for f in files) + ")",
             ";; the Keychain's services",
             "(deny mach-lookup " + " ".join(f"(global-name {sb_str(n)})" for n in SANDBOX_NO_MACH) + ")",
             ";; writes: the checkout, the child's own temporary directory, and devices",
             "(deny file-write* (require-not (require-any "
             f"(subpath {sb_str(real(checkout))}) (subpath {sb_str(real(tmp))}) (subpath \"/dev\"))))"]
    return "\n".join(lines) + "\n"


def sandbox_cmd(cmd, profile_path):
    """argv for running cmd inside the sandbox profile at profile_path."""
    return [SANDBOX_EXEC, "-f", profile_path] + list(cmd)


# Linux: bubblewrap. Everything is read-only; the home folders, /root, /tmp, /mnt, /media and /run are
# replaced by empty folders (so no logins, keys, NAS mount, Docker socket or systemd/D-Bus sockets),
# and only the checkout and the child's own temporary directory are writable. Own user, PID, IPC and
# UTS namespaces, no capabilities, no new privileges (so no sudo). Network stays open: npm ci needs it.
BWRAP = "/usr/bin/bwrap"
BWRAP_HIDE = ("/home", "/root", "/tmp", "/mnt", "/media", "/run")


def bwrap_cmd(cmd, checkout, tmp, env, resolv=None):
    """argv for running cmd inside the bubblewrap sandbox. env is set inside it with --setenv, after
    --clearenv, so nothing from the agent's own environment gets in."""
    real = os.path.realpath
    resolv = resolv if resolv is not None else real("/etc/resolv.conf")
    argv = [BWRAP, "--ro-bind", "/", "/"]
    for d in BWRAP_HIDE:
        argv += ["--tmpfs", d]
    if resolv.startswith(tuple(d + "/" for d in BWRAP_HIDE)):   # DNS: resolv.conf usually lives under /run
        argv += ["--ro-bind", resolv, resolv]
    argv += ["--dev", "/dev", "--proc", "/proc",
             "--bind", real(checkout), real(checkout), "--bind", real(tmp), real(tmp),
             "--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try",
             "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--clearenv"]
    for k, v in env.items():
        argv += ["--setenv", k, v]
    return argv + ["--"] + list(cmd)


def require_sandbox():
    """Refuse to build at all rather than build unsandboxed."""
    if LINUX:
        if not (os.path.isfile(BWRAP) and os.access(BWRAP, os.X_OK)):
            raise RuntimeError(f"{BWRAP} is not available (apt install bubblewrap): refusing to run the build unsandboxed")
        return
    if not MAC:
        raise RuntimeError(f"There is no build sandbox on this computer ({sys.platform}; only macOS's sandbox-exec "
                           "is supported): refusing to run the build unsandboxed. Nothing was built or pushed. "
                           "Builds need the Mac agent; see tools/suggestion-agent/WINDOWS.txt.")
    if not (os.path.isfile(SANDBOX_EXEC) and os.access(SANDBOX_EXEC, os.X_OK)):
        raise RuntimeError(f"{SANDBOX_EXEC} is not available: refusing to run the build unsandboxed")


def sandboxed(cmds, cwd, timeout=900):
    """Run commands (each [argv, subdir]) from the edited tree with the sandbox environment, inside
    macOS's sandbox (sandbox_profile). The credentialed push stays outside, in this script."""
    require_sandbox()
    with tempfile.TemporaryDirectory(prefix="limitless-agent-") as tmp:
        env = sandbox_env(tmp)
        if LINUX:
            env["PATH"] = "/usr/local/bin:/usr/bin:/bin"   # the home folder is hidden, so ~/.local/bin is gone
            return [run(bwrap_cmd(c, cwd, tmp, env), cwd=os.path.join(cwd, sub), timeout=timeout,
                        env={"PATH": env["PATH"]}) for c, sub in cmds]
        profile = os.path.join(tmp, "build.sb")
        with open(profile, "w") as f:
            f.write(sandbox_profile(cwd, tmp, extra_files=[ets_env_file()]))
        return [run(sandbox_cmd(c, profile), cwd=os.path.join(cwd, sub), timeout=timeout, env=env) for c, sub in cmds]


def git(args, cwd, **kw):
    """git that never runs hooks or an fsmonitor from the checkout."""
    return run(["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"] + args, cwd=cwd, **kw)


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def reset_hooks(path):
    hooks = os.path.join(path, ".git", "hooks")
    shutil.rmtree(hooks, ignore_errors=True)
    os.makedirs(hooks)


def claude_exe():
    """The claude to run. On Windows it must be the native claude.exe: an npm claude.cmd shim runs
    through cmd.exe, whose quoting the untrusted text in a prompt could break out of."""
    if not WINDOWS:
        return "claude"
    path = shutil.which("claude")
    if not path or not path.lower().endswith(".exe"):
        raise RuntimeError(f"claude is {path or 'not on PATH'}; the agent needs the native claude.exe "
                           "(Claude Code's Windows installer), not an npm .cmd shim")
    return path


def claude(prompt, allow, deny):
    """argv, environment and stdin for one Claude call. On Windows the prompt goes on stdin: a
    command line there is capped at 32767 characters."""
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    cmd = [claude_exe(), "-p"] + ([] if WINDOWS else [prompt]) + [
           "--output-format", "json",
           "--permission-mode", "dontAsk", "--no-session-persistence",
           "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
           "--allowedTools", ",".join(allow), "--disallowedTools", ",".join(deny)]
    return cmd, env, (prompt if WINDOWS else None)


def sync(repo, path):
    if not os.path.isdir(os.path.join(path, ".git")):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        gh(["repo", "clone", repo, path, "--", "-q"], repo, timeout=600)
    reset_hooks(path)
    git_remote(["fetch", "-q", "--tags", "--force", "origin"], path, repo, timeout=300)
    git(["checkout", "-q", "-f", "main"], cwd=path)
    git(["reset", "-q", "--hard", "origin/main"], cwd=path)
    git(["clean", "-q", "-ffdx"], cwd=path)    # ignored files too: no reused or planted node_modules


def sync_clone():
    sync(CODE, CLONE)


# ---------------------------------------------------------------- 1. plans
def plan_prompt(row, previous=None):
    rb = ""
    if previous and previous.get("feedback"):
        old = "\n\n".join(f"{k.title()}:\n{previous.get(k) or ''}" for k in ("problem", "opportunity", "plan"))
        rb = ("## Revision\n\nYou already wrote the plan below. A plan approver (a trusted reviewer) asked "
              "for changes. Rewrite the whole plan to address them.\n\n"
              f"<previous-plan>\n{neutralise(old, MAX_FIELD)}\n</previous-plan>\n\n"
              f"<approver-feedback>\n{neutralise(previous['feedback'])}\n</approver-feedback>")
    t = open(os.path.join(PROMPTS, "triage.md")).read()
    return fill(t, created_at=neutralise(str(row.get("created_at") or "")[:10]).replace('"', ""),
                id=neutralise(str(row["id"]), 100).replace('"', ""),
                reply=neutralise(row.get("reply")), revision_block=rb, text=neutralise(row["text"]))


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
        cmd, env, inp = claude(plan_prompt(row, previous), ["Read", "Grep", "Glob"],
                          ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent",
                           "Read(**/.env)", "Read(**/.env.*)"])
        cmd += ["--json-schema", json.dumps(PLAN_SCHEMA)]
        out = json.loads(run(cmd, cwd=CLONE, timeout=1800, env=env, inp=inp))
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
def changed_paths(base, cwd=None):
    """Every path that differs from the base commit: changed, deleted, renamed, new, even ignored."""
    cwd = cwd or CLONE
    diff = git(["diff", "--name-only", "--no-renames", "-z", base], cwd=cwd)
    others = git(["ls-files", "--others", "-z"], cwd=cwd)    # untracked, ignored ones included
    return sorted({p for p in (diff + others).split("\0") if p})


def refuse_protected(base, git_config, also=()):
    """Stop before anything runs from the edited tree if Claude touched what it may not."""
    paths = changed_paths(base)
    bad = [p for p in paths if protected(p) or p in also]
    if read_bytes(os.path.join(CLONE, ".git", "config")) != git_config:
        bad.append(".git/config")
    if bad:
        raise RuntimeError("Touched protected files, so nothing was built or pushed: " + ", ".join(bad))
    reset_hooks(CLONE)
    return paths


def check(version=None):
    """What CI checks (.github/workflows), always from a fresh npm ci, with no secrets in reach.
    With a version, What's New must have it on top (a release); without, only be well formed."""
    srv = os.path.join(CLONE, "server")
    server_js = [f for f in sorted(os.listdir(srv)) if f.endswith(".js")]
    sandboxed([(["npm", "ci", "--no-audit", "--no-fund"], ""),
               (["npm", "ci", "--no-audit", "--no-fund"], "server"),
               (["node", "scripts/check-changelog.mjs"] + ([f"v{version}"] if version else []), ""),
               (["npm", "run", "build"], ""),
               (["npm", "run", "test:server"], "")]
              + [(["node", "--check", f], "server") for f in server_js], CLONE, timeout=1200)


def remote_tags(cwd=None):
    """The v* tags on GitHub right now (not the local copy, which may be stale)."""
    out = git_remote(["ls-remote", "--tags", "--refs", "origin", "refs/tags/v*"], cwd or CLONE, CODE, timeout=120)
    return [ln.split("refs/tags/", 1)[1] for ln in out.splitlines() if "refs/tags/" in ln]


def highest_tag(tags):
    vers = sorted(tuple(int(x) for x in m.groups()) for m in map(TAG_RE.match, tags) if m)
    return vers[-1] if vers else (1, 0, -1)


def release_version():
    """The version this change ships as. Every release needs a What's New entry (CLAUDE.md,
    src/data/changelog.js). If the top entry is newer than the last tag, it is not released yet:
    the change joins it. Otherwise the change gets a new entry, the next patch version."""
    last = highest_tag(remote_tags())
    top = sandboxed([(["node", "--input-type=module", "-e",
                       "import('./src/data/changelog.js').then(m => console.log(m.CHANGELOG[0].version))"], "")],
                    CLONE)[0].strip()
    if vtuple(top) > last:
        return top, True
    return f"{last[0]}.{last[1]}.{last[2] + 1}", False


def plan_text(ap):
    """The approved plan as prompt text. Claude wrote it from user text, so it is neutralised too."""
    n = lambda k: neutralise(ap.get(k), MAX_FIELD)
    files = "\n".join(f"- {neutralise(f, 300)}" for f in (ap.get("files") or [])[:100])
    return (f"Title: {n('title')}\n\nProblem:\n{n('problem')}\n\nOpportunity:\n{n('opportunity')}\n\n"
            f"Plan:\n{n('plan')}\n\nFiles:\n{files}\n\nWhat's New item:\n{n('whats_new')}")


def implement(sid, ap, who):
    """Claude edits exactly the approved plan; the script checks it with no credentials in reach,
    then pushes main and tags it. Returns (tag, commit, summary)."""
    sync_clone()
    base = git(["rev-parse", "HEAD"], cwd=CLONE).strip()
    git_config = read_bytes(os.path.join(CLONE, ".git", "config"))
    version, joins = release_version()
    entry = (f"The newest What's New entry, {version}, is not released yet: add your item to it."
             if joins else f"Add a new entry for version {version}, dated "
             f"{datetime.date.today():%Y-%m-%d}, at the top.")
    title = neutralise(ap.get("title"), 300).replace('"', "'")
    prompt = fill(open(os.path.join(PROMPTS, "implement.md")).read(),
                  title=title, proposal=plan_text(ap), whats_new=entry)
    # Edit and Write only: no Bash at all, so nothing Claude writes runs while it works.
    cmd, env, inp = claude(prompt, ["Read", "Grep", "Glob", "Edit", "Write"],
                      ["Bash", "WebFetch", "WebSearch", "Agent", "NotebookEdit", "Read(**/.env)", "Read(**/.env.*)",
                       "Edit(.git/**)", "Write(.git/**)"])
    out = json.loads(run(cmd, cwd=CLONE, timeout=2700, env=env, inp=inp))
    summary = str(out.get("result") or "")[:3000]
    if out.get("is_error"):
        raise RuntimeError(f"Claude stopped with an error: {summary[:800]}")
    if not refuse_protected(base, git_config):
        raise RuntimeError(f"Claude made no changes. Its note:\n\n{summary}")
    check(version)
    git(["add", "-A"], cwd=CLONE)
    # The code repository is public: the commit names the change, never the suggestion's text.
    msg = (f"{ap.get('title')}\n\nBuilt by the Limitless Scrum suggestion agent from a plan approved in "
           f"the app by {who}.\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
    git(["commit", "-q", "--no-verify", "-F", "-"], cwd=CLONE, inp=msg)
    git_remote(["fetch", "-q", "--tags", "--force", "origin"], CLONE, CODE)
    if git(["rev-list", "--count", "HEAD..origin/main"], cwd=CLONE).strip() != "0":
        p = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
                            "rebase", "-q", "origin/main"], cwd=CLONE, capture_output=True, text=True)
        if p.returncode != 0:
            git(["rebase", "--abort"], cwd=CLONE, check=False)
            raise RuntimeError("main changed while building and the change no longer applies cleanly.")
        check(version)
    commit = release(version)
    return f"v{version}", commit, summary


def branch_of(sid):
    """The branch a plan in a release is built on: its id, made safe for a ref name."""
    return "suggestion/" + (re.sub(r"[^A-Za-z0-9_-]+", "-", str(sid)).strip("-")[:80] or "plan")


def implement_branch(sid, ap, who):
    """For a plan in a release: Claude edits exactly the approved plan on a branch of its own off
    main, the script checks it with no credentials in reach, then pushes only that branch. What's
    New is written later, when the release is put together. Returns (branch, commit, summary)."""
    sync_clone()
    branch = branch_of(sid)
    git(["checkout", "-q", "-B", branch, "origin/main"], cwd=CLONE)
    base = git(["rev-parse", "HEAD"], cwd=CLONE).strip()
    git_config = read_bytes(os.path.join(CLONE, ".git", "config"))
    title = neutralise(ap.get("title"), 300).replace('"', "'")
    entry = ("Do NOT edit it this time: this change goes out in a release with others, and the agent "
             "writes that release's entry from the approved plan's What's New item.")
    prompt = fill(open(os.path.join(PROMPTS, "implement.md")).read(),
                  title=title, proposal=plan_text(ap), whats_new=entry)
    cmd, env, inp = claude(prompt, ["Read", "Grep", "Glob", "Edit", "Write"],
                      ["Bash", "WebFetch", "WebSearch", "Agent", "NotebookEdit", "Read(**/.env)", "Read(**/.env.*)",
                       "Edit(.git/**)", "Write(.git/**)"])
    out = json.loads(run(cmd, cwd=CLONE, timeout=2700, env=env, inp=inp))
    summary = str(out.get("result") or "")[:3000]
    if out.get("is_error"):
        raise RuntimeError(f"Claude stopped with an error: {summary[:800]}")
    if not refuse_protected(base, git_config, also=("src/data/changelog.js",)):
        raise RuntimeError(f"Claude made no changes. Its note:\n\n{summary}")
    check()
    git(["add", "-A"], cwd=CLONE)
    msg = (f"{ap.get('title')}\n\nBuilt by the Limitless Scrum suggestion agent from a plan approved in "
           f"the app by {who}, for a release with others.\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
    git(["commit", "-q", "--no-verify", "-F", "-"], cwd=CLONE, inp=msg)
    commit = git(["rev-parse", "--short", "HEAD"], cwd=CLONE).strip()
    git_remote(["push", "-q", "--force", "origin", f"HEAD:refs/heads/{branch}"], CLONE, CODE, timeout=300)
    return branch, commit, summary


def js_string(text):
    """A JavaScript string literal for any text (JSON is valid JavaScript)."""
    return json.dumps(str(text), ensure_ascii=False)


def add_release_entry(version, items):
    """Put the release's What's New entry on top of src/data/changelog.js. The script writes it,
    from the approved plans' items, as JSON strings: nothing from a plan can become code."""
    path = os.path.join(CLONE, "src", "data", "changelog.js")
    text = open(path, encoding="utf-8").read()
    marker = "export const CHANGELOG = [\n"
    if text.count(marker) != 1:
        raise RuntimeError("src/data/changelog.js doesn't start its list the usual way; put this release together by hand.")
    lines = "".join(f"      {js_string(i)},\n" for i in items)
    entry = (f"  {{\n    version: {js_string(version)},\n    date: '{datetime.date.today():%Y-%m-%d}',\n"
             f"    items: [\n{lines}    ],\n  }},\n")
    open(path, "w", encoding="utf-8").write(text.replace(marker, marker + entry, 1))


def prepare_release(st, rel):
    """Send to preview: merge every built plan of the release onto main, write its What's New, check,
    tag the approver's version and put it on the preview. Its plans move with it (the server)."""
    version = rel["id"]
    ids = rel.get("plan_ids") or []
    plans = sorted([p for p in rel.get("plans") or [] if p["id"] in ids and p.get("status") == "built"],
                   key=lambda p: str(p.get("approved_at") or ""))
    log(f"release {version}: preparing {len(plans)} change(s), asked by {rel.get('preview_by')}")
    move_release(version, "preparing")
    try:
        if not plans:
            raise RuntimeError("Nothing built is in this release now. Move built plans into it, then Try again.")
        tag = f"v{version}"
        done = st.setdefault("released", {}).get(version)
        if done and done.get("plans") == sorted(ids):
            commit = done["commit"]     # tagged on an earlier try: pick up at the website step
        else:
            sync_clone()
            last = highest_tag(remote_tags())
            if vtuple(version) <= last:
                raise RuntimeError(f"{tag} is not newer than GitHub's highest tag v{'.'.join(map(str, last))}. "
                                   "Move these plans to a newer release, then send that one to the preview.")
            top = changelog_top()
            if vtuple(top.get("version")) > last:
                raise RuntimeError(f"main already has an unreleased What's New entry, {top.get('version')}. "
                                   "Release that first (or ask a person), then Try again.")
            git(["checkout", "-q", "-B", f"release/{version}", "origin/main"], cwd=CLONE)
            for p in plans:
                branch = p.get("branch") or branch_of(p["id"])
                git_remote(["fetch", "-q", "origin", f"refs/heads/{branch}:refs/remotes/origin/{branch}"], CLONE, CODE, timeout=300)
                r = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
                                    "merge", "-q", "--no-ff", "--no-edit", "-m",
                                    f"Release {version}: {p.get('title') or p['id']}", f"origin/{branch}"],
                                   cwd=CLONE, capture_output=True, text=True)
                if r.returncode != 0:
                    git(["merge", "--abort"], cwd=CLONE, check=False)
                    raise RuntimeError(f"\"{p.get('title') or p['id']}\" doesn't merge cleanly with the rest of this "
                                       "release or with main. Press Rebuild on it (it is built again on today's "
                                       "main), or move it to another release, then Try again.")
            items = [((p.get("approved_plan") or {}).get("whats_new") or p.get("whats_new") or f"✨ {p.get('title')}").strip()[:500]
                     for p in plans]
            add_release_entry(version, items)
            check(version)
            git(["add", "-A"], cwd=CLONE)
            names = "\n".join(f"- {p.get('title') or p['id']}" for p in plans)
            git(["commit", "-q", "--no-verify", "-F", "-"], cwd=CLONE,
                inp=f"Limitless Scrum {version}\n\nA release of {len(plans)} change(s) a plan approver grouped in the "
                    f"app:\n{names}\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
            git_remote(["fetch", "-q", "--tags", "--force", "origin"], CLONE, CODE)
            if git(["rev-list", "--count", "HEAD..origin/main"], cwd=CLONE).strip() != "0":
                raise RuntimeError("main changed while the release was being put together. Press Try again.")
            commit = release(version)
            st["released"][version] = {"commit": commit, "plans": sorted(ids)}
            save_state(st)
        url = bump_site(st, tag, f"{len(plans)} change(s)")
        if url:
            merge_when_green(url)
            st.pop("bump", None)
            save_state(st)
        move_release(version, "on_preview", commit=commit, preview_url=PREVIEW_URL,
                     pr_url=f"https://github.com/{CODE}/releases/tag/{tag}")
        for p in plans:     # merged and released: their branches have done their job
            git_remote(["push", "-q", "origin", "--delete", p.get("branch") or branch_of(p["id"])], CLONE, CODE, check=False)
        log(f"release {version}: on the preview")
        alert(f"\U0001F9EA On the preview: release {version}"[:120],
              f"{len(plans)} change(s) in {tag} are on the preview. Press Go live on the release when it looks right.")
    except Exception as e:
        log(f"release {version}: failed: {e}")
        move_release(version, "needs_attention", error=str(e)[-3000:])
        alert(f"Release {version} needs attention"[:120], "Nothing went live. Details and Try again are on the Suggestions page.")
        try:
            sync_clone()
        except Exception:
            pass


def changelog_top():
    """The newest What's New entry, read by node in the sandbox (changelog.js is code Claude edited)."""
    out = sandboxed([(["node", "--input-type=module", "-e",
                       "import('./src/data/changelog.js').then(m => console.log(JSON.stringify(m.CHANGELOG[0])))"],
                      "")], CLONE)[0]
    return json.loads(out)


def release(version):
    """The only step with credentials, after every check passed. It runs no code from the tree: the
    agent pushes main, tags and makes the GitHub release itself (what npm run release does), so
    scripts/release.mjs and changelog.js never run with push rights."""
    tag = f"v{version}"
    top = changelog_top()
    if top.get("version") != version:
        raise RuntimeError(f"The newest What's New entry is {top.get('version')}, not {version}.")
    taken = remote_tags()
    if tag in taken or vtuple(version) <= highest_tag(taken):
        raise RuntimeError(f"{tag} is no longer free (GitHub's highest tag is "
                           f"v{'.'.join(map(str, highest_tag(taken)))}). Press Try again to build it as the next one.")
    git_remote(["push", "-q", "origin", "HEAD:main"], CLONE, CODE, timeout=300)
    commit = git(["rev-parse", "--short", "HEAD"], cwd=CLONE).strip()
    git(["tag", "-a", tag, "-m", f"Limitless Scrum {tag}"], cwd=CLONE)
    git_remote(["push", "-q", "origin", f"refs/tags/{tag}"], CLONE, CODE, timeout=300)
    notes = "\n".join(f"- {i}" for i in top.get("items") or [])
    try:
        gh(["release", "create", tag, "--repo", CODE, "--verify-tag", "--title", tag, "--notes-file", "-"],
           CODE, inp=notes)
    except RuntimeError as e:
        log(f"tagged and pushed {tag}, but the GitHub release wasn't made: {e}")
    return commit


def bump_site(st, tag, title):
    """Open (or update) the one pull request in team-website-9082 that moves Limitless Scrum to tag."""
    sync(SITE, SITE_CLONE)
    compose = os.path.join(SITE_CLONE, "compose.yaml")
    text = open(compose, newline="").read()    # line endings as they are, on Windows too
    pinned = re.search(r"Limitless-Scrum\.git#(v\d+\.\d+\.\d+)", text)
    if pinned and vtuple(pinned.group(1)) >= vtuple(tag):
        return None     # main already has this version or newer
    new, n = re.subn(r"(Limitless-Scrum\.git#)v\d+\.\d+\.\d+", rf"\g<1>{tag}", text)
    if n != 1:
        raise RuntimeError(f"compose.yaml in {SITE} has {n} Limitless-Scrum tags; expected exactly one.")
    open_prs = json.loads(gh(["pr", "list", "--repo", SITE, "--head", BUMP_BRANCH, "--state", "open",
                              "--json", "number,url"], SITE))
    bump = st.get("bump") if open_prs else None
    included = (bump or {}).get("included", []) + [{"tag": tag, "title": title}]
    git(["checkout", "-q", "-B", BUMP_BRANCH], cwd=SITE_CLONE)
    open(compose, "w", newline="").write(new)
    git(["commit", "-q", "-am", f"Limitless Scrum {tag}: {title}"], cwd=SITE_CLONE)
    git_remote(["push", "-q", "--force", "origin", f"HEAD:refs/heads/{BUMP_BRANCH}"], SITE_CLONE, SITE)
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
        gh(["pr", "edit", url, "--title", pr_title, "--body-file", "-"], SITE, inp=body)
    else:
        url = gh(["pr", "create", "--repo", SITE, "--head", BUMP_BRANCH, "--base", "main",
                  "--title", pr_title, "--body-file", "-"], SITE, inp=body).strip()
    st["bump"] = {"included": included, "url": url}
    save_state(st)
    return url


def merge_when_green(url):
    """Wait for the pull request's checks, then merge it: that is the preview."""
    deadline = time.time() + CHECKS_WAIT
    time.sleep(20)  # GitHub takes a moment to start the checks
    while True:
        pr = json.loads(gh(["pr", "view", url, "--json", "state,statusCheckRollup"], SITE))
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
            gh(["pr", "merge", url, "--squash", "--delete-branch"], SITE)
            return
        if time.time() > deadline:
            raise RuntimeError(f"The website pull request's checks didn't finish in time: {url}")
        time.sleep(30)


def build(st, plan):
    sid, ap = plan["id"], plan.get("approved_plan") or {}
    title, who = ap.get("title") or plan.get("title") or "A suggestion", plan.get("approved_by") or "an approver"
    log(f"build {sid}: approved by {who}: {title}")
    move(sid, "building")
    if plan.get("release"):
        try:
            branch, commit, summary = implement_branch(sid, ap, who)
            move(sid, "built", commit=commit, branch=branch)
            log(f"build {sid}: built on {branch}, for release {plan['release']}")
            alert(f"\U0001F9F1 Built: {title}"[:120],
                  f"Built for release {plan['release']}. Send the release to the preview when it has what you want.")
        except Exception as e:
            log(f"build {sid}: failed: {e}")
            move(sid, "needs_attention", failed_step="build", error=str(e)[-3000:])
            alert(f"Build failed: {title}"[:120], "Nothing went live. Details and Try again are on the Suggestions page.")
            try:
                sync_clone()
            except Exception:
                pass
        return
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
    tags = git(["tag", "--list", "v*"], cwd=SITE_CLONE).split()
    vers = sorted(vtuple(t) for t in tags if TAG_RE.match(t))
    last = vers[-1] if vers else (0, 0, 0)
    return f"v{last[0]}.{last[1]}.{last[2] + 1}"


def put_live(version, by):
    """Release team-website-9082 with Limitless Scrum `version` (already on its main, the preview)
    and wait until the live site reports it. Returns the live version."""
    if vtuple(live_version()) < vtuple(version):
        sync(SITE, SITE_CLONE)
        pinned = re.search(r"Limitless-Scrum\.git#(v\d+\.\d+\.\d+)", open(os.path.join(SITE_CLONE, "compose.yaml")).read())
        if not pinned or vtuple(pinned.group(1)) < vtuple(version):
            raise RuntimeError(f"team-website-9082's main doesn't have Limitless Scrum {version} yet, so there "
                               "is nothing to put live. Try again from the preview.")
        tag = next_site_tag()
        notes = (f"Limitless Scrum {pinned.group(1)}, put live from the Suggestions page by "
                 f"{by or 'a plan approver'}.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)")
        gh(["release", "create", tag, "--repo", SITE, "--target", "main",
            "--title", f"{tag}: Limitless Scrum {pinned.group(1)}", "--notes", notes], SITE)
        log(f"go live {version}: released {tag}; waiting for the live site")
        deadline = time.time() + LIVE_WAIT
        while vtuple(live_version()) < vtuple(version):
            if time.time() > deadline:
                raise RuntimeError(f"Released {tag}, but the live site still reports {live_version()} after "
                                   f"{LIVE_WAIT // 60} minutes. If its health check failed, the old version is "
                                   "still running; `sudo robotics-deploy status 9082` on the server says more.")
            time.sleep(30)
    return live_version()


def go_live_release(plans, rel):
    version = rel["id"]
    log(f"go live release {version} (asked by {rel.get('go_live_by')})")
    move_release(version, "going_live")
    try:
        now_live = put_live(version, rel.get("go_live_by"))
        move_release(version, "live")
        # Anything from before releases that was waiting on the preview went live with it.
        for p in plans.values():
            if not p.get("release") and p.get("status") == "on_preview" and vtuple(p.get("version")) <= vtuple(now_live):
                try:
                    move(p["id"], "live")
                except RuntimeError as e:
                    log(f"go live release {version}: {p['id']} stays on the preview: {e}")
        log(f"go live release {version}: live at {now_live}")
        alert(f"\U0001F680 Live: release {version}"[:120], f"Limitless Scrum {now_live} is live.")
    except Exception as e:
        log(f"go live release {version}: failed: {e}")
        move_release(version, "needs_attention", error=str(e)[-3000:])
        alert(f"Go live failed: release {version}"[:120], "Details and Try again are on the Suggestions page.")


def go_live(plans, plan):
    sid, version = plan["id"], plan.get("version")
    title = plan.get("title") or "A suggestion"
    log(f"go live {sid}: {version} (asked by {plan.get('go_live_by')})")
    move(sid, "going_live")
    try:
        put_live(version, plan.get('go_live_by'))
        now_live = live_version()
        move(sid, "live")
        # Anything else that was waiting on the preview went live with it.
        for p in plans.values():
            if p["id"] != sid and not p.get("release") and p.get("status") == "on_preview" and vtuple(p.get("version")) <= vtuple(now_live):
                move(p["id"], "live")
        log(f"go live {sid}: live at {now_live}")
        alert(f"\U0001F680 Live: {title}"[:120], f"Limitless Scrum {now_live} is live.")
    except Exception as e:
        log(f"go live {sid}: failed: {e}")
        move(sid, "needs_attention", failed_step="live", error=str(e)[-3000:])
        alert(f"Go live failed: {title}"[:120], "Details and Try again are on the Suggestions page.")


# ---------------------------------------------------------------- main
def take_lock(f):
    """One run at a time: True if this run now holds the lock on f, False if another run has it."""
    if WINDOWS:
        try:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def main():
    if WINDOWS and not sys.flags.utf8_mode:
        raise RuntimeError("run it with python -X utf8 (install.ps1's task does): files and git output are UTF-8")
    lockf = open(os.path.join(APP, ".lock"), "w")
    if not take_lock(lockf):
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

    releases = api("/releases")
    for r in releases:
        if r["status"] in ("preparing", "going_live"):
            log(f"release {r['id']}: found {r['status']} with no run going; marking it for attention")
            move_release(r["id"], "needs_attention", error=f"The agent stopped while {r['status'].replace('_', ' ')}. Press Try again.")

    # Most urgent first: going live, then previews, then builds, then new plans.
    for r in [r for r in releases if r["status"] == "go_live_requested"]:
        go_live_release(plans, r)
        plans = {p["id"]: p for p in api("/plans")}
    for p in [p for p in plans.values() if p["status"] == "go_live_requested"]:
        go_live(plans, p)
        plans = {p["id"]: p for p in api("/plans")}
    for r in [r for r in releases if r["status"] == "preview_requested"]:
        prepare_release(st, r)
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
    if WINDOWS and CONF.get("log"):    # Task Scheduler keeps no output; launchd writes the Mac's log
        sys.stdout = sys.stderr = open(CONF["log"], "a", encoding="utf-8", buffering=1)
    try:
        main()
    except Exception as e:
        log(f"run failed: {e}")
        sys.exit(1)
