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
        (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).name -ne 'garlic-windows-manager') {
        throw 'LegacyManagerRoot must identify a Garlic Windows manager source directory.'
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
$plan = [Collections.Generic.List[string]]::new()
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
        # PowerShell 7 removes links inside a tree without traversing their targets.
        if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Execute cleanup with PowerShell 7 or newer.' }
        Remove-Item -LiteralPath $candidate -Recurse -Force
        Write-Output "Removed: $candidate"
    }
    else { Write-Output "Would remove: $candidate" }
}
if (-not $Execute) { Write-Output 'Preview only. Preserve validation evidence and close project processes before using -Execute.' }
