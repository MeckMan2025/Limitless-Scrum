<#
.SYNOPSIS
Installs (or updates) the Limitless Scrum suggestion agent on this Windows PC.

.DESCRIPTION
  - copies agent.py and the prompts to %LOCALAPPDATA%\Limitless-Suggestion-Agent\
    (the task runs that copy, so nothing the agent pushes to GitHub can change its own rules)
  - writes config.json there with this PC's paths (the agent's own checkouts in
    %USERPROFILE%\Limitless-agent\, never your working copy; the log file)
  - registers the Task Scheduler task "Limitless Suggestion Agent", every 10 minutes,
    DISABLED unless you pass -Enable (turn the Mac's job off first: see WINDOWS.txt)

On Windows the agent writes plans but never builds: there is no build sandbox here, so every
approved plan stops at "Needs attention" with that reason. Read WINDOWS.txt before enabling it.

Secrets (the agent key and the two optional GitHub tokens) live in Windows Credential Manager as
generic credentials named limitless-scrum-suggestion-agent/<account>. -SetSecrets asks for each
one (nothing is shown) and stores it; an empty answer leaves that one as it is.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\suggestion-agent\install.ps1 -SetSecrets
  powershell -ExecutionPolicy Bypass -File tools\suggestion-agent\install.ps1 -AlertEmail you@example.org
  powershell -ExecutionPolicy Bypass -File tools\suggestion-agent\install.ps1 -Enable -RunNow
  powershell -ExecutionPolicy Bypass -File tools\suggestion-agent\install.ps1 -RemoveSecret github-token-team-website

Run it again after pulling changes to anything in this folder (with -Enable to keep the task on).
Turn off:  Disable-ScheduledTask -TaskName "Limitless Suggestion Agent"
#>
[CmdletBinding()]
param(
    [string[]]$AlertEmail = @(),
    [switch]$Enable,
    [switch]$RunNow,
    [switch]$SetSecrets,
    [ValidateSet('agent-key', 'github-token-limitless-scrum', 'github-token-team-website')]
    [string]$RemoveSecret
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$Here = $PSScriptRoot
$App = Join-Path $env:LOCALAPPDATA 'Limitless-Suggestion-Agent'
$Work = Join-Path $env:USERPROFILE 'Limitless-agent'
$Log = Join-Path $App 'agent.log'
$TaskName = 'Limitless Suggestion Agent'
$Service = 'limitless-scrum-suggestion-agent'   # agent.py's KEYCHAIN_SERVICE
$Accounts = @(
    @{ Name = 'agent-key'; Required = $true; What = 'the data key (server/cli.js agent-key on the robotics server)' },
    @{ Name = 'github-token-limitless-scrum'; Required = $false; What = 'GitHub token 1, Limitless-Scrum (README.txt, GITHUB TOKENS)' },
    @{ Name = 'github-token-team-website'; Required = $false; What = 'GitHub token 2, team-website-9082 (README.txt, GITHUB TOKENS)' }
)

# ---------------------------------------------------------------- Credential Manager
# Generic credentials, the secret stored as UTF-16LE straight from the SecureString: it never
# becomes a .NET string here, and agent.py reads it with CredReadW.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security;

public static class LimitlessCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }
    private const uint CRED_TYPE_GENERIC = 1;
    private const uint CRED_PERSIST_LOCAL_MACHINE = 2;

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWriteW(ref CREDENTIAL credential, uint flags);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDeleteW(string target, uint type, uint flags);
    [DllImport("advapi32.dll")]
    private static extern void CredFree(IntPtr buffer);

    public static void Write(string target, string user, SecureString secret) {
        IntPtr blob = Marshal.SecureStringToGlobalAllocUnicode(secret);
        try {
            CREDENTIAL c = new CREDENTIAL();
            c.Type = CRED_TYPE_GENERIC;
            c.TargetName = target;
            c.UserName = user;
            c.CredentialBlob = blob;
            c.CredentialBlobSize = (uint)(secret.Length * 2);
            c.Persist = CRED_PERSIST_LOCAL_MACHINE;
            if (!CredWriteW(ref c, 0)) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
        } finally {
            Marshal.ZeroFreeGlobalAllocUnicode(blob);
        }
    }

    public static bool Exists(string target) {
        IntPtr p;
        if (!CredReadW(target, CRED_TYPE_GENERIC, 0, out p)) { return false; }
        CredFree(p);
        return true;
    }

    public static bool Delete(string target) {
        return CredDeleteW(target, CRED_TYPE_GENERIC, 0);
    }
}
'@

function Get-Target([string]$Account) { return "$Service/$Account" }

if ($RemoveSecret) {
    if ([LimitlessCred]::Delete((Get-Target $RemoveSecret))) { Write-Host "Removed $RemoveSecret." }
    else { Write-Host "$RemoveSecret was not stored." }
    exit 0
}

if ($SetSecrets) {
    foreach ($a in $Accounts) {
        $ss = Read-Host -AsSecureString "$($a.Name): $($a.What). Paste it (empty keeps the current one)"
        if ($ss.Length -gt 0) {
            [LimitlessCred]::Write((Get-Target $a.Name), $a.Name, $ss)
            Write-Host "  stored $($a.Name)"
        }
        $ss.Dispose()
    }
}

# ---------------------------------------------------------------- prerequisites
# Windows PowerShell 5.1 turns a native command's stderr into a terminating error under 'Stop'.
$ErrorActionPreference = 'Continue'
$ok = $true
function Missing([string]$What) { Write-Host "MISSING: $What"; $script:ok = $false }

foreach ($c in 'git', 'gh', 'node', 'npm') {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { Missing $c }
}
# claude must be the native claude.exe: an npm claude.cmd runs through cmd.exe (agent.py refuses it).
$claudeCmd = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $claudeCmd) { Missing 'claude (Claude Code, native Windows installer)' }
elseif ($claudeCmd.Source -notlike '*.exe') { Missing "the native claude.exe (found $($claudeCmd.Source), an npm shim)" }

# Python 3.13 from python.org (the py launcher), not the Microsoft Store stub.
$python = $null
if (Get-Command py -ErrorAction SilentlyContinue) {
    $python = (& py -3.13 -c 'import sys; print(sys.executable)' 2>$null)
}
if (-not $python -and (Get-Command python -ErrorAction SilentlyContinue)) {
    $python = (& python -c 'import sys; print(sys.executable) if sys.version_info >= (3, 10) else None' 2>$null)
}
if (-not $python -or $python -like '*\WindowsApps\*') { Missing 'Python 3.13 from python.org (with the py launcher)' }
else {
    $pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
    if (-not (Test-Path $pythonw)) { Missing "pythonw.exe next to $python" }
}

if (Get-Command gh -ErrorAction SilentlyContinue) {
    & gh auth status *> $null
    if ($LASTEXITCODE -ne 0) { Missing 'gh auth login' }
}
if ($claudeCmd) {
    $savedKey = $env:ANTHROPIC_API_KEY
    Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
    try { $status = (& $claudeCmd.Source auth status 2>$null | Out-String) } finally {
        if ($savedKey) { $env:ANTHROPIC_API_KEY = $savedKey }
    }
    if ($status -notmatch '"loggedIn":\s*true') { Missing 'claude login (claude.ai account, not an API key)' }
}
if (-not [LimitlessCred]::Exists((Get-Target 'agent-key'))) {
    Missing 'the agent key in Credential Manager. Make one on the robotics server:'
    Write-Host "  sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js agent-key"
    Write-Host "then store it here (it asks and never shows it):"
    Write-Host "  powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -SetSecrets"
}
if (-not $ok) { Write-Host 'Fix the above, then run this again.'; exit 1 }
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- install
New-Item -ItemType Directory -Force -Path (Join-Path $App 'prompts'), $Work | Out-Null
Copy-Item -Force (Join-Path $Here 'agent.py') (Join-Path $App 'agent.py')
Copy-Item -Force (Join-Path $Here 'prompts\*.md') (Join-Path $App 'prompts')

$conf = [ordered]@{
    alert_emails = @($AlertEmail)
    clone        = (Join-Path $Work 'Limitless-Scrum')
    site_clone   = (Join-Path $Work 'team-website-9082')
    log          = $Log
}
# The phone push through ETS, if ETS's agent is installed on this PC too (as install.sh does).
$etsConf = Join-Path $env:LOCALAPPDATA 'ETS-Suggestion-Agent\config.json'
if (Test-Path $etsConf) {
    $etsMain = (Get-Content -Raw $etsConf | ConvertFrom-Json).main_repo
    if ($etsMain) { $conf.ets_push = [ordered]@{ main_repo = $etsMain; user_id = 'b542283c-d781-4024-82e4-b77972de3b68' } }
}
# UTF-8 without a byte order mark: Windows PowerShell's -Encoding UTF8 adds one, and json.load refuses it.
$json = ConvertTo-Json -InputObject $conf -Depth 5
[System.IO.File]::WriteAllText((Join-Path $App 'config.json'), $json, (New-Object System.Text.UTF8Encoding $false))
$alerts = 'the plan approvers'
if ($AlertEmail.Count) { $alerts += ', ' + ($AlertEmail -join ', ') }
Write-Host "Alerts: $alerts | $(if ($conf.Contains('ets_push')) { 'phone push through ETS' } else { 'no phone push (ETS agent not installed here)' })"

# ---------------------------------------------------------------- Task Scheduler
# pythonw (no window), -I (ignore PYTHON* settings and the current folder), -X utf8 (agent.py
# refuses to run without it). Interactive logon: it runs while you are signed in, with your
# Credential Manager; Windows offers no way to reach those secrets without the password otherwise.
$action = New-ScheduledTaskAction -Execute $pythonw -WorkingDirectory $App `
    -Argument ('-I -X utf8 "{0}"' -f (Join-Path $App 'agent.py'))
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3)
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) `
    -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal -Description 'Limitless Scrum suggestion agent (tools/suggestion-agent, WINDOWS.txt)' -Force | Out-Null

if ($Enable) {
    Enable-ScheduledTask -TaskName $TaskName | Out-Null
    Write-Host "Installed and ENABLED. Runs every 10 minutes. Log: $Log"
    if ($RunNow) { Start-ScheduledTask -TaskName $TaskName; Write-Host 'Started a run now.' }
} else {
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Write-Host "Installed, task DISABLED. Turn the Mac's job off first, then run this again with -Enable. Log: $Log"
    if ($RunNow) { Write-Host '-RunNow ignored: the task is disabled.' }
}
