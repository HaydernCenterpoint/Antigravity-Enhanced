# Antigravity Enhanced - One-Click Windows Installer (PowerShell 5.1+ compatible)
# Remote 1-liner:
#   irm https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.ps1 | iex
# Local run:
#   .\install.ps1 -LocalDir "C:\path\to\Antigravity-Enhanced"

[CmdletBinding()]
param(
    [string]$InstallDir = '',
    [string]$LocalDir = '',
    [string]$Branch = 'main',
    [switch]$NoLaunch,
    [switch]$NoAutoStart,
    [switch]$Silent
)

$ErrorActionPreference = 'Stop'

$RepoOwner = 'HaydernCenterpoint'
$RepoName = 'Antigravity-Enhanced'
$RepoUrl = "https://github.com/$RepoOwner/$RepoName"
$StudioPort = 19420
$StudioUrl = "http://127.0.0.1:$StudioPort"

if ([string]::IsNullOrWhiteSpace($Branch)) {
    $Branch = 'main'
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $localAppData = $env:LOCALAPPDATA
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
        $localAppData = Join-Path $env:USERPROFILE 'AppData\Local'
    }
    $InstallDir = Join-Path $localAppData 'AntigravityEnhanced'
}

$ZipUrl = "https://github.com/$RepoOwner/$RepoName/archive/refs/heads/$Branch.zip"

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

function Write-Fail {
    param([string]$Message)
    Write-Host ("  [ERROR] {0}" -f $Message) -ForegroundColor Red
}

function Enable-Tls12 {
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch {
        # Best effort on older .NET runtimes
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

    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $candidates += (Join-Path (Join-Path $env:ProgramFiles 'nodejs') 'node.exe')
    }
    $pf86 = ${env:ProgramFiles(x86)}
    if (-not [string]::IsNullOrWhiteSpace($pf86)) {
        $candidates += (Join-Path (Join-Path $pf86 'nodejs') 'node.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates += (Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'nodejs') 'node.exe')
    }

    foreach ($cand in $candidates) {
        if (Test-Path -LiteralPath $cand -PathType Leaf) {
            return $cand
        }
    }
    return $null
}

function Get-NodeMajorVersion {
    param([string]$NodeExe)
    try {
        $raw = & $NodeExe -v 2>$null
        $ver = ([string]$raw).Trim()
        if ($ver -match '^v?(\d+)\.') {
            return @{
                Raw = $ver
                Major = [int]$Matches[1]
            }
        }
    } catch {
        # Handled by caller
    }
    return $null
}

function Refresh-SessionPath {
    try {
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $parts = @()
        if (-not [string]::IsNullOrWhiteSpace($machinePath)) { $parts += $machinePath }
        if (-not [string]::IsNullOrWhiteSpace($userPath)) { $parts += $userPath }
        if ($parts.Count -gt 0) {
            $env:Path = ($parts -join ';')
        }
    } catch {
        # Non-fatal
    }
}

function Copy-ProjectTree {
    param(
        [string]$SourceDir,
        [string]$DestinationDir
    )

    $excludedTopDirs = @('.git', 'node_modules', '.atelier-data', 'dist')
    if (-not (Test-Path -LiteralPath $DestinationDir)) {
        New-Item -ItemType Directory -Path $DestinationDir -Force | Out-Null
    }

    $entries = Get-ChildItem -LiteralPath $SourceDir -Force
    foreach ($entry in $entries) {
        $nameLower = $entry.Name.ToLowerInvariant()
        if ($entry.PSIsContainer -and ($excludedTopDirs -contains $nameLower)) {
            continue
        }
        $destPath = Join-Path $DestinationDir $entry.Name
        if ($entry.PSIsContainer) {
            if (Test-Path -LiteralPath $destPath) {
                Remove-Item -LiteralPath $destPath -Recurse -Force
            }
            Copy-Item -LiteralPath $entry.FullName -Destination $destPath -Recurse -Force
        } else {
            Copy-Item -LiteralPath $entry.FullName -Destination $destPath -Force
        }
    }
}

function Test-ValidProjectDir {
    param([string]$DirPath)
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return $false }
    if (-not (Test-Path -LiteralPath $DirPath -PathType Container)) { return $false }
    $pkg = Join-Path $DirPath 'package.json'
    $cliDesktop = Join-Path (Join-Path $DirPath 'cli') 'desktop-app.mjs'
    return ((Test-Path -LiteralPath $pkg -PathType Leaf) -and (Test-Path -LiteralPath $cliDesktop -PathType Leaf))
}

function Install-FromZipArchive {
    param(
        [string]$ArchiveUrl,
        [string]$DestinationDir
    )

    Enable-Tls12
    $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ag-enhanced-" + [Guid]::NewGuid().ToString('N'))
    $zipPath = Join-Path $tempRoot 'Antigravity-Enhanced.zip'
    $extractDir = Join-Path $tempRoot 'extracted'

    try {
        New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
        Write-Info ("  Downloading archive: {0}" -f $ArchiveUrl) 'DarkGray'
        Invoke-WebRequest -Uri $ArchiveUrl -OutFile $zipPath -UseBasicParsing
        Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

        $subDirs = @(Get-ChildItem -LiteralPath $extractDir -Directory)
        if ($subDirs.Count -eq 1 -and (Test-ValidProjectDir -DirPath $subDirs[0].FullName)) {
            Copy-ProjectTree -SourceDir $subDirs[0].FullName -DestinationDir $DestinationDir
        } elseif (Test-ValidProjectDir -DirPath $extractDir) {
            Copy-ProjectTree -SourceDir $extractDir -DestinationDir $DestinationDir
        } else {
            throw 'Downloaded archive did not contain a valid Antigravity Enhanced layout.'
        }
    } finally {
        if (Test-Path -LiteralPath $tempRoot) {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Write-InstalledCommitFile {
    param(
        [string]$DestinationDir,
        [string]$BranchName = 'main'
    )

    try {
        Enable-Tls12
        $commitApiUrl = ("https://api.github.com/repos/HaydernCenterpoint/Antigravity-Enhanced/commits/{0}" -f $BranchName)
        $headers = @{
            'User-Agent' = 'Antigravity-Enhanced'
            'Accept' = 'application/vnd.github+json'
        }
        $resp = Invoke-RestMethod -Uri $commitApiUrl -Headers $headers -Method Get -TimeoutSec 5 -ErrorAction Stop
        if ($null -ne $resp -and $resp.sha -and ($resp.sha -match '^[0-9a-fA-F]{7,40}$')) {
            $dataDir = Join-Path $DestinationDir '.atelier-data'
            if (-not (Test-Path -LiteralPath $dataDir -PathType Container)) {
                New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
            }
            $commitFile = Join-Path $dataDir 'installed-commit.txt'
            $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::WriteAllText($commitFile, ($resp.sha.Trim().ToLowerInvariant() + "`n"), $utf8NoBom)
        }
    } catch {
        # Best-effort commit seeding only; never fail install offline
    }
}

function Wait-StudioHealth {
    param(
        [string]$BaseUrl,
        [int]$TimeoutSeconds = 8
    )

    $healthUrl = "$BaseUrl/api/health"
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 2 -ErrorAction Stop
            if ($null -ne $resp -and $resp.ok -eq $true) {
                return $resp
            }
        } catch {
            Start-Sleep -Milliseconds 250
        }
    }
    return $null
}

if (-not $Silent) {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Magenta
    Write-Host '  Antigravity Enhanced - One-Click Windows Installer' -ForegroundColor White
    Write-Host '  Zero-ASAR | Zero npm dependencies | 100% Reversible' -ForegroundColor DarkCyan
    Write-Host ("  Repo: {0}" -f $RepoUrl) -ForegroundColor DarkGray
    Write-Host '================================================================' -ForegroundColor Magenta
}

# ------------------------------------------------------------------
# Step 1: Check Node.js (>= 18 required, 22+ LTS recommended)
# ------------------------------------------------------------------
Write-Step '1/5' 'Checking Node.js runtime'
$nodeExe = Find-NodeExecutable
$nodeInfo = $null
if ($null -ne $nodeExe) {
    $nodeInfo = Get-NodeMajorVersion -NodeExe $nodeExe
}

if ($null -eq $nodeExe -or $null -eq $nodeInfo -or $nodeInfo.Major -lt 18) {
    $foundMsg = 'not installed'
    if ($null -ne $nodeInfo) {
        $foundMsg = ("found {0}, need >= 18" -f $nodeInfo.Raw)
    }
    Write-Warn ("Node.js >= 18 is required ({0})." -f $foundMsg)

    $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue
    $installedViaWinget = $false

    if ($null -ne $wingetCmd -and (-not $Silent)) {
        Write-Info '  winget detected. You can install Node.js LTS automatically right now.' 'White'
        $canPrompt = $true
        try {
            $null = $Host.UI.RawUI
        } catch {
            $canPrompt = $false
        }
        if ($canPrompt) {
            try {
                $answer = Read-Host '  Install Node.js LTS via winget now? [Y/n]'
                if ([string]::IsNullOrWhiteSpace($answer) -or $answer.Trim().ToLowerInvariant().StartsWith('y')) {
                    Write-Info '  Running: winget install --id OpenJS.NodeJS.LTS -e --source winget' 'DarkGray'
                    & $wingetCmd.Source install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
                    Refresh-SessionPath
                    $nodeExe = Find-NodeExecutable
                    if ($null -ne $nodeExe) {
                        $nodeInfo = Get-NodeMajorVersion -NodeExe $nodeExe
                        if ($null -ne $nodeInfo -and $nodeInfo.Major -ge 18) {
                            $installedViaWinget = $true
                        }
                    }
                }
            } catch {
                # Non-interactive stdin; fall through to instructions
            }
        }
    }

    if (-not $installedViaWinget) {
        Write-Fail 'Node.js >= 18 (Node.js 22+ LTS recommended) is required to run Antigravity Enhanced.'
        if ($null -ne $wingetCmd) {
            Write-Host '  Run this command in PowerShell, then re-run the installer:' -ForegroundColor Yellow
            Write-Host '    winget install --id OpenJS.NodeJS.LTS -e --source winget' -ForegroundColor White
        } else {
            Write-Host '  Download Node.js LTS from: https://nodejs.org/' -ForegroundColor Yellow
        }
        exit 1
    }
}

Write-Ok ("Using Node.js {0} ({1})" -f $nodeInfo.Raw, $nodeExe)
if ($nodeInfo.Major -lt 22) {
    Write-Warn 'Node.js 22+ LTS is recommended for native WebSocket/CDP live theming.'
}

# ------------------------------------------------------------------
# Step 2: Obtain or sync Antigravity Enhanced into $InstallDir
# ------------------------------------------------------------------
Write-Step '2/5' ("Preparing files in {0}" -f $InstallDir)

$resolvedInstallDir = [System.IO.Path]::GetFullPath($InstallDir.TrimEnd('\', '/'))
$usedLocal = $false

if (-not [string]::IsNullOrWhiteSpace($LocalDir)) {
    $cleanLocal = $LocalDir.Trim().Trim('"').TrimEnd('\', '/')
    if (-not (Test-ValidProjectDir -DirPath $cleanLocal)) {
        Write-Fail ("LocalDir does not appear to be a valid Antigravity Enhanced directory: {0}" -f $cleanLocal)
        exit 1
    }
    $resolvedLocalDir = [System.IO.Path]::GetFullPath($cleanLocal)
    if ($resolvedLocalDir.Equals($resolvedInstallDir, [System.StringComparison]::OrdinalIgnoreCase)) {
        Write-Ok ("Using existing local directory in place: {0}" -f $resolvedInstallDir)
    } else {
        Write-Info ("  Syncing local files from {0} -> {1}" -f $resolvedLocalDir, $resolvedInstallDir) 'DarkGray'
        Copy-ProjectTree -SourceDir $resolvedLocalDir -DestinationDir $resolvedInstallDir
        Write-Ok ("Installed local files into {0} (user .atelier-data preserved)" -f $resolvedInstallDir)
    }
    $usedLocal = $true
}

if (-not $usedLocal) {
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    $gitDir = Join-Path $resolvedInstallDir '.git'
    $syncedViaGit = $false

    if ($null -ne $gitCmd) {
        if (Test-Path -LiteralPath $gitDir -PathType Container) {
            Write-Info ("  Updating existing git checkout on branch '{0}'..." -f $Branch) 'DarkGray'
            try {
                & $gitCmd.Source -C $resolvedInstallDir fetch --depth 1 origin $Branch 2>$null | Out-Null
                & $gitCmd.Source -C $resolvedInstallDir checkout $Branch 2>$null | Out-Null
                & $gitCmd.Source -C $resolvedInstallDir pull --ff-only origin $Branch 2>$null | Out-Null
                if ($LASTEXITCODE -eq 0 -and (Test-ValidProjectDir -DirPath $resolvedInstallDir)) {
                    $syncedViaGit = $true
                    Write-Ok ("Updated git repository at {0}" -f $resolvedInstallDir)
                }
            } catch {
                $syncedViaGit = $false
            }
        } elseif (-not (Test-Path -LiteralPath $resolvedInstallDir)) {
            Write-Info ("  Cloning {0}.git (branch '{1}')..." -f $RepoUrl, $Branch) 'DarkGray'
            try {
                & $gitCmd.Source clone --depth 1 --branch $Branch ("{0}.git" -f $RepoUrl) $resolvedInstallDir 2>$null | Out-Null
                if ($LASTEXITCODE -eq 0 -and (Test-ValidProjectDir -DirPath $resolvedInstallDir)) {
                    $syncedViaGit = $true
                    Write-Ok ("Cloned repository into {0}" -f $resolvedInstallDir)
                }
            } catch {
                $syncedViaGit = $false
            }
        }
    }

    if (-not $syncedViaGit) {
        Write-Info '  Using zero-git GitHub ZIP archive installer...' 'DarkGray'
        Install-FromZipArchive -ArchiveUrl $ZipUrl -DestinationDir $resolvedInstallDir
        Write-InstalledCommitFile -DestinationDir $resolvedInstallDir -BranchName $Branch
        Write-Ok ("Downloaded and extracted into {0}" -f $resolvedInstallDir)
    }
}

if (-not (Test-ValidProjectDir -DirPath $resolvedInstallDir)) {
    Write-Fail ("Installation directory is missing required files: {0}" -f $resolvedInstallDir)
    exit 1
}

# ------------------------------------------------------------------
# Step 3: Build standalone Native Desktop App, shortcuts, & WE auto-discovery
# ------------------------------------------------------------------
Write-Step '3/5' 'Building Native Desktop App (.exe), creating shortcuts & discovering Wallpaper Engine'

$desktopCli = Join-Path (Join-Path $resolvedInstallDir 'cli') 'desktop-app.mjs'
$distExePath = Join-Path (Join-Path $resolvedInstallDir 'dist') 'Antigravity Enhanced.exe'

Push-Location $resolvedInstallDir
try {
    $buildOutput = & $nodeExe $desktopCli --build-only --json 2>&1
    if ($LASTEXITCODE -eq 0) {
        try {
            $buildJson = ($buildOutput | Out-String) | ConvertFrom-Json
            if ($null -ne $buildJson -and -not [string]::IsNullOrWhiteSpace($buildJson.exePath)) {
                $distExePath = [string]$buildJson.exePath
            }
            Write-Ok ("Standalone Desktop App ready: {0}" -f $distExePath)
        } catch {
            Write-Ok ("Standalone Desktop App built: {0}" -f $distExePath)
        }
    } else {
        Write-Warn 'Native .exe compilation skipped (browser/Edge Studio fallback remains ready).'
    }

    $scOutput = & $nodeExe $desktopCli --shortcut --json 2>&1
    if ($LASTEXITCODE -eq 0) {
        try {
            $scJson = ($scOutput | Out-String) | ConvertFrom-Json
            $scCount = @($scJson.shortcuts).Count
            Write-Ok ("Created {0} Desktop / Start Menu shortcut(s) for Antigravity Enhanced." -f $scCount)
        } catch {
            Write-Ok 'Created Desktop & Start Menu shortcuts for Antigravity Enhanced.'
        }
    } else {
        Write-Warn 'Could not create Desktop / Start Menu shortcuts.'
    }

    # Wallpaper Engine auto-discovery (read-only)
    $weProbeScript = "import { scanWallpaperEngineLibrary } from './src/wallpaper/discovery.mjs'; const r = scanWallpaperEngineLibrary({ autoDiscover: true }); const folders = Array.from(new Set([...(r.detectedRoots || []).map(x => typeof x === 'string' ? x : x.path).filter(Boolean), ...(r.workshopDirs || []), ...(r.steamRoots || [])])); console.log(JSON.stringify({ folders, total: r.stats ? r.stats.total : 0 }));"
    $weRaw = & $nodeExe --input-type=module -e $weProbeScript 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace(($weRaw | Out-String))) {
        try {
            $weData = ($weRaw | Out-String) | ConvertFrom-Json
            $folderCount = @($weData.folders).Count
            if ($folderCount -gt 0) {
                Write-Ok ("Wallpaper Engine auto-discovered: {0} folder(s), {1} wallpaper(s) found." -f $folderCount, $weData.total)
                foreach ($folder in @($weData.folders | Select-Object -First 4)) {
                    Write-Info ("    - {0}" -f $folder) 'DarkGray'
                }
            } else {
                Write-Info '  No Steam Wallpaper Engine folders detected (Local Image & Video Upload up to 512 MB is ready!).' 'DarkGray'
            }
        } catch {
            # Non-fatal
        }
    }

    # Register Antigravity plugin bundle cleanly when ~/.gemini exists (never modifies config.json)
    $geminiDir = Join-Path $env:USERPROFILE '.gemini'
    $pluginCli = Join-Path (Join-Path $resolvedInstallDir 'cli') 'install-plugin.mjs'
    if ((Test-Path -LiteralPath $geminiDir -PathType Container) -and (Test-Path -LiteralPath $pluginCli -PathType Leaf)) {
        & $nodeExe $pluginCli --plugin-only 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Write-Ok 'Registered Antigravity plugin & Atelier skill bundle (config.json untouched).'
        }
    }
} finally {
    Pop-Location
}

# ------------------------------------------------------------------
# Step 4: Enable Auto-Start with Antigravity (backs up original .lnk first)
# ------------------------------------------------------------------
$autostartCli = Join-Path (Join-Path $resolvedInstallDir 'cli') 'autostart.mjs'
if ($NoAutoStart) {
    Write-Step '4/5' 'Skipping Auto-Start (-NoAutoStart specified)'
    Write-Info '  You can enable Auto-Start later with: node cli/autostart.mjs enable' 'DarkGray'
} else {
    Write-Step '4/5' 'Enabling Auto-Start with Antigravity (backing up original shortcuts first)'
    Push-Location $resolvedInstallDir
    try {
        $autoOut = & $nodeExe $autostartCli enable --json 2>&1
        if ($LASTEXITCODE -eq 0) {
            try {
                $autoJson = ($autoOut | Out-String) | ConvertFrom-Json
                Write-Ok ("Auto-Start enabled ({0}/{1} Antigravity shortcut(s) wrapped; exact originals backed up)." -f $autoJson.patchedShortcuts, $autoJson.shortcutCount)
            } catch {
                Write-Ok 'Auto-Start enabled (original Antigravity shortcuts backed up safely).'
            }
        } else {
            Write-Warn 'Auto-Start setup reported a warning; you can retry via Config Studio -> Status & Backup.'
        }
    } finally {
        Pop-Location
    }
}

# ------------------------------------------------------------------
# Step 5: Start silent background Studio daemon, verify health, & auto-apply
# ------------------------------------------------------------------
Write-Step '5/5' 'Starting Studio daemon & applying to Antigravity'

$silentVbs = Join-Path $resolvedInstallDir 'start-atelier-silent.vbs'
$studioCli = Join-Path (Join-Path $resolvedInstallDir 'cli') 'studio.mjs'
$wscriptExe = Join-Path (Join-Path $env:SystemRoot 'System32') 'wscript.exe'

$health = Wait-StudioHealth -BaseUrl $StudioUrl -TimeoutSeconds 1
if ($null -eq $health) {
    if ((Test-Path -LiteralPath $silentVbs -PathType Leaf) -and (Test-Path -LiteralPath $wscriptExe -PathType Leaf)) {
        Start-Process -FilePath $wscriptExe -ArgumentList @('//B', '//NoLogo', $silentVbs) -WorkingDirectory $resolvedInstallDir -WindowStyle Hidden
    } else {
        Start-Process -FilePath $nodeExe -ArgumentList @($studioCli) -WorkingDirectory $resolvedInstallDir -WindowStyle Hidden
    }
    $health = Wait-StudioHealth -BaseUrl $StudioUrl -TimeoutSeconds 8
}

$appliedLive = $false
if ($null -ne $health) {
    Write-Ok ("Config Studio daemon is live at {0}" -f $StudioUrl)
    try {
        $reconnect = Invoke-RestMethod -Uri ("{0}/api/cdp/reconnect" -f $StudioUrl) -Method Post -TimeoutSec 4 -ErrorAction Stop
        if ($null -ne $reconnect -and $null -ne $reconnect.cdp -and $reconnect.cdp.connected -eq $true) {
            $appliedLive = $true
            Write-Ok ("Applied immediately to running Antigravity ({0} target(s) on CDP port {1})." -f $reconnect.cdp.targetCount, $reconnect.cdp.port)
        }
    } catch {
        # Best-effort direct CLI inject fallback if CDP is active
        try {
            $injectCli = Join-Path (Join-Path $resolvedInstallDir 'cli') 'inject.mjs'
            & $nodeExe $injectCli 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                $appliedLive = $true
                Write-Ok 'Applied immediately to running Antigravity via CDP.'
            }
        } catch {
            # Non-fatal
        }
    }
} else {
    Write-Warn ("Studio daemon did not answer on {0} within 8s. Launch Antigravity Enhanced.exe to start it." -f $StudioUrl)
}

if (-not $appliedLive) {
    Write-Warn 'Antigravity is not currently running with CDP enabled.'
    Write-Info '  -> Close and reopen Antigravity ONCE using your Desktop or Start Menu shortcut' 'Yellow'
    Write-Info '     so Antigravity Enhanced auto-attaches immediately!' 'Yellow'
}

if ((-not $NoLaunch) -and (-not $Silent)) {
    if (Test-Path -LiteralPath $distExePath -PathType Leaf) {
        Write-Ok 'Opening Antigravity Enhanced Native Desktop App...'
        Start-Process -FilePath $distExePath -WorkingDirectory $resolvedInstallDir
    } else {
        Start-Process -FilePath $nodeExe -ArgumentList @($desktopCli) -WorkingDirectory $resolvedInstallDir -WindowStyle Hidden
    }
}

if (-not $Silent) {
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Green
    Write-Host '  Antigravity Enhanced is installed and ready!' -ForegroundColor White
    Write-Host '================================================================' -ForegroundColor Green
    Write-Host ("  Install Dir  : {0}" -f $resolvedInstallDir) -ForegroundColor Gray
    Write-Host ("  Desktop App  : {0}" -f $distExePath) -ForegroundColor Gray
    Write-Host ("  Studio URL   : {0}" -f $StudioUrl) -ForegroundColor Gray
    Write-Host '  Quick Panel  : Ctrl+Shift+Alt+T or bottom-right white gear icon' -ForegroundColor Gray
    Write-Host ("  Uninstall    : {0}" -f (Join-Path $resolvedInstallDir 'uninstall.cmd')) -ForegroundColor Gray
    Write-Host ''
}
