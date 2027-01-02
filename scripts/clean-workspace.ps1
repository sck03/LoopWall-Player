[CmdletBinding()]
param(
    [string]$LegacyManagerRoot,
    [switch]$Execute
)
$ErrorActionPreference = 'Stop'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$managerRoots = @((Join-Path $repositoryRoot 'windows-manager'))
if ($LegacyManagerRoot) {
    $legacyRoot = [IO.Path]::GetFullPath($LegacyManagerRoot).TrimEnd('\', '/')
    $manifest = Join-Path $legacyRoot 'package.json'
    if (-not (Test-Path -LiteralPath $manifest -PathType Leaf) -or
        (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).name -notin @('garlic-windows-manager', 'loopwall-windows-manager')) {
        throw 'LegacyManagerRoot must identify a LoopWall Windows manager source directory (including the former Garlic name).'
    }
    if ($legacyRoot -eq [IO.Path]::GetPathRoot($legacyRoot)) { throw 'A drive root is not allowed.' }
    if ($legacyRoot -notin $managerRoots) { $managerRoots += $legacyRoot }
}
function Assert-Child([string]$Base, [string]$Candidate) {
    $absoluteBase = [IO.Path]::GetFullPath($Base).TrimEnd('\', '/')
    $absolute = [IO.Path]::GetFullPath($Candidate).TrimEnd('\', '/')
    if (-not $absolute.StartsWith($absoluteBase + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing cleanup outside $absoluteBase : $absolute"
    }
    return $absolute
}
function Assert-NoReparseAncestors([string]$Candidate) {
    $current = [IO.Path]::GetFullPath($Candidate)
    while ($current) {
        if (Test-Path -LiteralPath $current) {
            $entry = Get-Item -LiteralPath $current -Force
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Cleanup path has a reparse ancestor: $current" }
        }
        $parent = [IO.Directory]::GetParent($current)
        $current = if ($parent) { $parent.FullName } else { $null }
    }
}
function Assert-NoUserData([string]$Candidate, [bool]$Validation = $false) {
    # Use one non-following walk for size estimates and protection. Test packages
    # deliberately contain data/ directories, but never real device credentials.
    [long]$bytes = 0
    $stack = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
    $stack.Push([IO.DirectoryInfo]::new($Candidate))
    while ($stack.Count) {
        foreach ($entry in $stack.Pop().EnumerateFileSystemInfos()) {
            if ($entry.Name -match '^(\.git|adbkey|\.env|\.android-build-lock)$|\.(keystore|jks|pfx|p12)$') {
                throw "Preserve protected file or active build before cleaning: $($entry.FullName)"
            }
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            if ($entry -is [IO.DirectoryInfo]) {
                $fixture = $Validation -and $entry.FullName.Substring($Candidate.Length) -match '^[\\/]package-data[\\/][a-f0-9]{32}[\\/]'
                if (($entry.Name -ieq 'data' -and -not $fixture) -or ($Validation -and $entry.Name -ieq 'players')) {
                    throw "Preserve user data before cleaning: $($entry.FullName)"
                }
                $stack.Push($entry)
            }
            else { $bytes += $entry.Length }
        }
    }
    return $bytes
}
function Remove-CleanupTreeOnce([string]$Directory) {
    # .NET uses long-path capable filesystem APIs. Delete reparse entries themselves,
    # and never descend into their targets or change attributes on their targets.
    $directoryInfo = [IO.DirectoryInfo]::new($Directory)
    if (-not $directoryInfo.Exists) { return }
    foreach ($entry in $directoryInfo.GetFileSystemInfos()) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { $entry.Delete(); continue }
        if ($entry -is [IO.DirectoryInfo]) { Remove-CleanupTreeOnce $entry.FullName }
        else {
            if ($entry.Attributes -band [IO.FileAttributes]::ReadOnly) {
                $entry.Attributes = $entry.Attributes -band (-bnot [IO.FileAttributes]::ReadOnly)
            }
            $entry.Delete()
        }
    }
    if ($directoryInfo.Attributes -band [IO.FileAttributes]::ReadOnly) {
        $directoryInfo.Attributes = $directoryInfo.Attributes -band (-bnot [IO.FileAttributes]::ReadOnly)
    }
    $directoryInfo.Delete()
}
function Remove-CleanupTree([string]$Directory) {
    # Windows virus scanners may briefly keep a just-deleted build file open.
    # Retry the whole remaining tree a bounded number of times, without nested retries.
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        Assert-NoReparseAncestors $Directory
        try { Remove-CleanupTreeOnce $Directory; return }
        catch [IO.IOException] {
            if ($attempt -eq 4) { throw }
            Start-Sleep -Milliseconds (100 * ($attempt + 1))
        }
    }
}
$plan = [Collections.Generic.List[object]]::new()
function Add-CleanupItem([string]$Base, [string]$Relative, [switch]$File) {
    $candidate = Assert-Child $Base (Join-Path $Base $Relative)
    Assert-NoReparseAncestors $candidate
    if (-not (Test-Path -LiteralPath $candidate)) { return }
    $item = Get-Item -LiteralPath $candidate -Force
    if ($item.PSIsContainer -eq [bool]$File) { throw "Unexpected cleanup item type: $candidate" }
    if ($File) { $bytes = $item.Length }
    elseif ($Relative -eq 'node_modules') {
        # Dependencies contain their own nested data/ folders.
        if (Test-Path -LiteralPath (Join-Path $candidate 'data')) { throw "Unexpected root data in $candidate" }
        $bytes = $null
    }
    else { $bytes = Assert-NoUserData $candidate ($Relative -eq 'validation') }
    $plan.Add([pscustomobject]@{Path=$candidate; File=[bool]$File; Bytes=$bytes})
}

# Never glob the whole build root. Source, distribution outputs, Android toolchains,
# portable data and external verification directories are outside this list.
$android = 'player/src/player-ui/android'
foreach ($relative in @('build/core-check', 'build/posix-check', 'build/launcher-android',
        'scripts/__pycache__', 'scripts/tests/__pycache__',
        'launcher/build', 'launcher/.gradle', 'launcher/.kotlin',
        "$android/.gradle", "$android/.kotlin", "$android/build", "$android/app/build",
        "$android/preview-validation/build", "$android/preview-validation/.gradle",
        "$android/preview-validation/.kotlin")) {
    Add-CleanupItem $repositoryRoot $relative
}
foreach ($relative in @('launcher', $android, "$android/app", "$android/preview-validation")) {
    $source = Assert-Child $repositoryRoot (Join-Path $repositoryRoot $relative)
    Assert-NoReparseAncestors $source
    if (-not (Test-Path -LiteralPath $source -PathType Container)) { continue }
    foreach ($file in Get-ChildItem -LiteralPath $source -Force -File -Filter 'hs_err_pid*.log') {
        if ($file.Name -match '^hs_err_pid[0-9]+\.log$') { Add-CleanupItem $source $file.Name -File }
    }
}
foreach ($managerRoot in $managerRoots) {
    Assert-NoReparseAncestors $managerRoot
    foreach ($relative in @('src-tauri/target', 'src-tauri/gen/schemas', 'build-cache', 'node_modules', 'dist', 'validation')) {
        Add-CleanupItem $managerRoot $relative
    }
    Add-CleanupItem $managerRoot 'tsconfig.tsbuildinfo' -File
    $releaseRoot = Assert-Child $managerRoot (Join-Path $managerRoot 'release')
    Assert-NoReparseAncestors $releaseRoot
    if (Test-Path -LiteralPath $releaseRoot -PathType Container) {
        foreach ($entry in Get-ChildItem -LiteralPath $releaseRoot -Force -Directory -Filter '.previous-*') {
            if ($entry.Name -match '^\.previous-[0-9a-f]{32}$') { Add-CleanupItem $releaseRoot $entry.Name }
        }
    }
}
if ($Execute) {
    if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Execute cleanup with PowerShell 7 or newer.' }
    if ($IsWindows) {
        $runners = Get-CimInstance Win32_Process -Filter "Name='cargo.exe' OR Name='rustc.exe' OR Name='cmake.exe' OR Name='ninja.exe' OR Name='java.exe' OR Name='node.exe'"
        foreach ($runner in $runners) {
            foreach ($root in @($repositoryRoot) + $managerRoots) {
                if ($runner.CommandLine -and $runner.CommandLine.Replace('/', '\').IndexOf($root + '\', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    throw "Close project process $($runner.Name) ($($runner.ProcessId)) before cleaning."
                }
            }
        }
    }
}
foreach ($entry in $plan) {
    $candidate = $entry.Path
    Assert-NoReparseAncestors $candidate
    $size = if ($null -ne $entry.Bytes) { ' ({0:N1} MiB)' -f ($entry.Bytes / 1MB) } else { '' }
    if ($Execute) {
        if ($entry.File) { Remove-Item -LiteralPath $candidate -Force }
        else { Remove-CleanupTree $candidate }
        Write-Output "Removed: $candidate$size"
    }
    else { Write-Output "Would remove: $candidate$size" }
}
if (-not $Execute) { Write-Output 'Preview only. Preserve validation evidence and close project processes before using -Execute.' }
