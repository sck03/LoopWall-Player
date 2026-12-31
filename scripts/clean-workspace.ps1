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
function Assert-NoUserData([string]$Candidate) {
    # Do not recurse into test junctions. Any real data directory blocks removal.
    $stack = [Collections.Generic.Stack[string]]::new()
    $stack.Push($Candidate)
    while ($stack.Count -gt 0) {
        foreach ($entry in Get-ChildItem -LiteralPath $stack.Pop() -Force -Directory) {
            if ($entry.Name -ieq 'data') { throw "Preserve user data before cleaning: $($entry.FullName)" }
            if (-not ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $stack.Push($entry.FullName) }
        }
    }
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
$plan = [Collections.Generic.List[string]]::new()
# These are rebuildable Android outputs, never device/shared-storage directories.
# Keep the current dist products and test source/fixtures.
foreach ($relative in @('launcher/build', 'launcher/.gradle', 'launcher/.kotlin',
        'player/src/player-ui/android/.gradle', 'player/src/player-ui/android/.kotlin',
        'player/src/player-ui/android/build',
        'player/src/player-ui/android/app/build',
        'player/src/player-ui/android/preview-validation/build',
        'player/src/player-ui/android/preview-validation/.gradle',
        'player/src/player-ui/android/preview-validation/.kotlin')) {
    $candidate = Assert-Child $repositoryRoot (Join-Path $repositoryRoot $relative)
    Assert-NoReparseAncestors $candidate
    if (Test-Path -LiteralPath $candidate -PathType Container) {
        Assert-NoUserData $candidate
        $plan.Add($candidate)
    }
}
foreach ($managerRoot in $managerRoots) {
    Assert-NoReparseAncestors $managerRoot
    foreach ($relative in @('src-tauri/target', 'build-cache', 'node_modules', 'dist', 'validation')) {
        $candidate = Assert-Child $managerRoot (Join-Path $managerRoot $relative)
        if (Test-Path -LiteralPath $candidate -PathType Container) { $plan.Add($candidate) }
    }
    $releaseRoot = Join-Path $managerRoot 'release'
    Assert-NoReparseAncestors $releaseRoot
    if (Test-Path -LiteralPath $releaseRoot -PathType Container) {
        foreach ($entry in Get-ChildItem -LiteralPath $releaseRoot -Force -Directory -Filter '.previous-*') {
            $candidate = Assert-Child $releaseRoot $entry.FullName
            Assert-NoUserData $candidate
            $plan.Add($candidate)
        }
    }
}
foreach ($candidate in $plan) {
    Assert-NoReparseAncestors $candidate
    $item = Get-Item -LiteralPath $candidate -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Cleanup root must not be a junction: $candidate" }
    if ($Execute) {
        if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Execute cleanup with PowerShell 7 or newer.' }
        Remove-CleanupTree $candidate
        Write-Output "Removed: $candidate"
    }
    else { Write-Output "Would remove: $candidate" }
}
if (-not $Execute) { Write-Output 'Preview only. Preserve validation evidence and close project processes before using -Execute.' }
