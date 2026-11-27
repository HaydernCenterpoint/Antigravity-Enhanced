# Antigravity Enhanced - One-Click Windows Uninstaller (PowerShell 5.1+ compatible)
# Restores original Antigravity shortcuts, removes injected CSS/runtime, stops daemon,
# removes Antigravity Enhanced shortcuts, and optionally purges %LOCALAPPDATA%\AntigravityEnhanced.

[CmdletBinding()]
param(
    [string]$InstallDir = '',
    [string]$LocalDir = '',
    [switch]$PurgeData,
    [switch]$Silent
)

$ErrorActionPreference = 'Stop'

$StudioPort = 19420
$StudioUrl = "http://127.0.0.1:$StudioPort"

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $localAppData = $env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
        $localAppData = Join-Path $env:USERPROFILE 'AppData\Local'
    }
    $InstallDir = Join-Path $localAppData 'AntigravityEnhanced'
}

function Write-Info {
    param([string]$Message, [string]$Color = 'Gray')
    if (-not $Silent) {
        Write-Host $Message -ForegroundColor $Color
    }
}

function Write-Step {
    param([string]$Index, [string]$Title)
    if (-not $Silent) {
        Write-Host ''
        Write-Host ("[{0}] {1}" -f $Index, $Title) -ForegroundColor Cyan
    }
}

function Write-Ok {
    param([string]$Message)
    if (-not $Silent) {
        Write-Host ("  [OK] {0}" -f $Message) -ForegroundColor Green
    }
}

function Write-Warn {
    param([string]$Message)
    if (-not $Silent) {
        Write-Host ("  [WARN] {0}" -f $Message) -ForegroundColor Yellow
    }
}

function Find-NodeExecutable {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($null -eq $cmd) {
        $cmd = Get-Command node -ErrorAction SilentlyContinue
    }
    if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace($cmd.Source)) {
        return $cmd.Source
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $cand = Join-Path (Join-Path $env:ProgramFiles 'nodejs') 'node.exe'
        if (Test-Path -LiteralPath $cand -PathType Leaf) { return $cand }
    }
    return $null
}

function Stop-PidSafely {
    param([int]$TargetPid, [string]$Label)
    if ($TargetPid -le 0) { return $false }
    try {
        $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
        if ($null -ne $proc) {
            Stop-Process -Id $TargetPid -Force -ErrorAction SilentlyContinue
            Write-Ok ("Stopped {0} (PID {1})." -f $Label, $TargetPid)
            return $true
        }
    } catch {
        # Best effort
    }
    return $false
}

function Get-CandidateRepoDirs {
    $dirs = New-Object System.Collections.ArrayList
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

    $rawList = @()
    if (-not [string]::IsNullOrWhiteSpace($LocalDir)) {
        $rawList += $LocalDir.Trim().Trim('"').TrimEnd('\', '/')
    }
    if (-not [string]::IsNullOrWhiteSpace($InstallDir)) {
        $rawList += $InstallDir.Trim().Trim('"').TrimEnd('\', '/')
    }
    if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
        $rawList += $PSScriptRoot.TrimEnd('\', '/')
    }

    foreach ($item in $rawList) {
        if ([string]::IsNullOrWhiteSpace($item)) { continue }
        try {
            $full = [System.IO.Path]::GetFullPath($item)
            if ((Test-Path -LiteralPath $full -PathType Container) -and $seen.Add($full)) {
                [void]$dirs.Add($full)
            }
        } catch {
            # Ignore invalid paths
        }
    }
    return @($dirs)
}

if (-not $Silent) {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Yellow
    Write-Host '  Antigravity Enhanced - Uninstaller' -ForegroundColor White
    Write-Host '  Restoring original Antigravity shortcuts & removing runtime' -ForegroundColor DarkGray
    Write-Host '================================================================' -ForegroundColor Yellow
}

$nodeExe = Find-NodeExecutable
$repoDirs = Get-CandidateRepoDirs

# ------------------------------------------------------------------
# Step 1: Remove injected CSS/runtime from any running Antigravity window
# ------------------------------------------------------------------
Write-Step '1/5' 'Removing injected CSS/runtime from running Antigravity'

$removedViaApi = $false
try {
    $resp = Invoke-RestMethod -Uri ("{0}/api/cdp/remove" -f $StudioUrl) -Method Post -TimeoutSec 3 -ErrorAction Stop
    if ($null -ne $resp -and $resp.ok -eq $true) {
        $removedViaApi = $true
        Write-Ok 'Cleanly removed injected styles and runtime via Studio API.'
    }
} catch {
    # Studio daemon might already be stopped
}

if ((-not $removedViaApi) -and ($null -ne $nodeExe)) {
    foreach ($dir in $repoDirs) {
        $removeCli = Join-Path (Join-Path $dir 'cli') 'remove.mjs'
        if (Test-Path -LiteralPath $removeCli -PathType Leaf) {
            & $nodeExe $removeCli 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                $removedViaApi = $true
                Write-Ok 'Cleanly removed injected styles and runtime via CDP CLI.'
                break
            }
        }
    }
}

if (-not $removedViaApi) {
    Write-Info '  No active Antigravity CDP session found (already clean or Antigravity is closed).' 'DarkGray'
}

# ------------------------------------------------------------------
# Step 2: Restore exact original Antigravity .lnk shortcuts & disable Auto-Start
# ------------------------------------------------------------------
Write-Step '2/5' 'Restoring original Antigravity shortcuts & disabling Auto-Start'

$autostartDisabled = $false
if ($null -ne $nodeExe) {
    foreach ($dir in $repoDirs) {
        $autostartCli = Join-Path (Join-Path $dir 'cli') 'autostart.mjs'
        if (Test-Path -LiteralPath $autostartCli -PathType Leaf) {
            Push-Location $dir
            try {
                & $nodeExe $autostartCli disable --json 2>$null | Out-Null
                if ($LASTEXITCODE -eq 0) {
                    $autostartDisabled = $true
                    Write-Ok ("Restored original Antigravity shortcuts & disabled Auto-Start ({0})." -f $dir)
                }
            } finally {
                Pop-Location
            }
        }
    }
}

# Clean up HKCU Run & Startup folder entry directly as a safety net
$regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
try {
    if (Test-Path -LiteralPath $regPath) {
        $existingReg = Get-ItemProperty -LiteralPath $regPath -Name 'AntigravityAtelier' -ErrorAction SilentlyContinue
        if ($null -ne $existingReg) {
            Remove-ItemProperty -LiteralPath $regPath -Name 'AntigravityAtelier' -Force -ErrorAction SilentlyContinue
            Write-Ok 'Removed HKCU\Run\AntigravityAtelier startup entry.'
        }
    }
} catch {
    Write-Warn 'Could not verify HKCU\Run startup registry entry.'
}

if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
    $startupLnk = Join-Path (Join-Path (Join-Path (Join-Path (Join-Path $env:APPDATA 'Microsoft') 'Windows') 'Start Menu') 'Programs') 'Startup\AntigravityAtelier.lnk'
    if (Test-Path -LiteralPath $startupLnk -PathType Leaf) {
        Remove-Item -LiteralPath $startupLnk -Force -ErrorAction SilentlyContinue
        Write-Ok 'Removed Startup folder shortcut.'
    }
}

if (-not $autostartDisabled) {
    Write-Info '  Startup entries checked and cleaned.' 'DarkGray'
}

# ------------------------------------------------------------------
# Step 3: Stop running Studio daemon & Native Desktop App cleanly
# ------------------------------------------------------------------
Write-Step '3/5' 'Stopping Studio daemon & Native Desktop App'

$stoppedCount = 0
foreach ($procName in @('Antigravity Enhanced', 'AntigravityEnhancedStudio')) {
    try {
        $procs = @(Get-Process -Name $procName -ErrorAction SilentlyContinue)
        foreach ($p in $procs) {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
            $stoppedCount++
            Write-Ok ("Stopped Desktop App process '{0}' (PID {1})." -f $procName, $p.Id)
        }
    } catch {
        # Best effort
    }
}

foreach ($dir in $repoDirs) {
    $dataDir = Join-Path $dir '.atelier-data'
    $lockFile = Join-Path $dataDir 'atelier.lock'
    if (Test-Path -LiteralPath $lockFile -PathType Leaf) {
        try {
            $lockData = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
            if ($null -ne $lockData -and $lockData.pid) {
                if (Stop-PidSafely -TargetPid ([int]$lockData.pid) -Label 'Studio daemon') {
                    $stoppedCount++
                }
            }
        } catch {
            # Ignore malformed lock file
        }
        Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
    }

    $pidFile = Join-Path $dataDir 'desktop-app.pid'
    if (Test-Path -LiteralPath $pidFile -PathType Leaf) {
        try {
            $pidData = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
            if ($null -ne $pidData -and $pidData.pid) {
                if (Stop-PidSafely -TargetPid ([int]$pidData.pid) -Label 'Desktop App') {
                    $stoppedCount++
                }
            }
        } catch {
            # Ignore malformed pid file
        }
        Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    }
}

# Also catch any detached studio/daemon node process cleanly
try {
    $nodeProcs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
    if ($null -eq $nodeProcs) {
        $nodeProcs = Get-WmiObject Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
    }
    foreach ($np in @($nodeProcs)) {
        $cmdLine = [string]$np.CommandLine
        if ($cmdLine -match 'cli[\\/]studio\.mjs' -or $cmdLine -match 'sidecars[\\/]daemon[\\/]main\.mjs') {
            if (Stop-PidSafely -TargetPid ([int]$np.ProcessId) -Label 'Studio node daemon') {
                $stoppedCount++
            }
        }
    }
} catch {
    # Non-fatal
}

if ($stoppedCount -eq 0) {
    Write-Info '  No running Studio daemon or Desktop App processes found.' 'DarkGray'
}

# ------------------------------------------------------------------
# Step 4: Remove Antigravity Enhanced shortcuts & plugin bundle
# ------------------------------------------------------------------
Write-Step '4/5' 'Removing Antigravity Enhanced shortcuts & plugin bundle'

$shortcutTargets = @()
if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
    $startMenuPrograms = Join-Path (Join-Path (Join-Path (Join-Path $env:APPDATA 'Microsoft') 'Windows') 'Start Menu') 'Programs'
    $shortcutTargets += (Join-Path $startMenuPrograms 'Antigravity Enhanced.lnk')
}
if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
    $shortcutTargets += (Join-Path (Join-Path $env:USERPROFILE 'Desktop') 'Antigravity Enhanced.lnk')
    $shortcutTargets += (Join-Path (Join-Path (Join-Path $env:USERPROFILE 'OneDrive') 'Desktop') 'Antigravity Enhanced.lnk')
}

$removedShortcuts = 0
foreach ($lnk in $shortcutTargets) {
    if (Test-Path -LiteralPath $lnk -PathType Leaf) {
        Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
        $removedShortcuts++
        Write-Ok ("Removed shortcut: {0}" -f $lnk)
    }
}
if ($removedShortcuts -eq 0) {
    Write-Info '  No Antigravity Enhanced shortcuts remained to remove.' 'DarkGray'
}

# Remove self-contained plugin folders cleanly (never touches ~/.gemini/config/config.json)
if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
    $pluginsBase = Join-Path (Join-Path (Join-Path $env:USERPROFILE '.gemini') 'config') 'plugins'
    foreach ($pluginFolder in @('antigravity-enhanced', 'antigravity-atelier')) {
        $pDir = Join-Path $pluginsBase $pluginFolder
        if (Test-Path -LiteralPath $pDir -PathType Container) {
            Remove-Item -LiteralPath $pDir -Recurse -Force -ErrorAction SilentlyContinue
            Write-Ok ("Removed plugin bundle: {0}" -f $pDir)
        }
    }
}

# ------------------------------------------------------------------
# Step 5: Optional full removal of %LOCALAPPDATA%\AntigravityEnhanced
# ------------------------------------------------------------------
$resolvedInstallDir = [System.IO.Path]::GetFullPath($InstallDir.TrimEnd('\', '/'))
Write-Step '5/5' 'Finalizing cleanup'

if ($PurgeData) {
    if (Test-Path -LiteralPath $resolvedInstallDir -PathType Container) {
        try {
            Remove-Item -LiteralPath $resolvedInstallDir -Recurse -Force -ErrorAction Stop
            Write-Ok ("Purged installation & data directory: {0}" -f $resolvedInstallDir)
        } catch {
            Write-Warn ("Some files in {0} were still in use; delete the folder manually after closing this window." -f $resolvedInstallDir)
        }
    } else {
        Write-Info ("  Directory already absent: {0}" -f $resolvedInstallDir) 'DarkGray'
    }
} else {
    Write-Info ("  Preserved user themes/wallpapers in: {0}" -f $resolvedInstallDir) 'DarkGray'
    Write-Info '  To delete all installed files and saved wallpapers, re-run with: -PurgeData' 'DarkGray'
}

if (-not $Silent) {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Green
    Write-Host '  Antigravity Enhanced has been cleanly uninstalled.' -ForegroundColor White
    Write-Host '  Original Antigravity shortcuts and host files are intact.' -ForegroundColor Gray
    Write-Host '================================================================' -ForegroundColor Green
    Write-Host ''
}
