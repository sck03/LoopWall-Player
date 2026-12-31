[CmdletBinding()]
param([string]$ZipPath)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$defaultBundleName = 'LoopWall-Manager-Windows-x64'
if (-not $ZipPath) { $ZipPath = Join-Path $projectRoot ('release\' + $defaultBundleName + '.zip') }
$ZipPath = [IO.Path]::GetFullPath($ZipPath)
$sidecar = $ZipPath + '.sha256'
if (-not (Test-Path -LiteralPath $sidecar -PathType Leaf)) { throw "Missing archive SHA256 sidecar: $sidecar" }
$sidecarLine = [IO.File]::ReadAllText($sidecar).Trim()
if ($sidecarLine -notmatch '^([a-f0-9]{64})  (.+)$') { throw 'Malformed archive SHA256 sidecar' }
$expectedArchiveHash = $Matches[1]
if ($Matches[2] -ne [IO.Path]::GetFileName($ZipPath)) { throw 'Archive sidecar filename does not match' }
$archiveHash = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($archiveHash -ne $expectedArchiveHash) { throw 'Archive SHA256 does not match its sidecar' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
    $metadataEntries = @($archive.Entries | Where-Object { $_.FullName -in @('LoopWall-Manager-Windows-x64/PACKAGE.json', 'LoopWall-Manager-Windows-x64-Lite/PACKAGE.json') })
    if ($metadataEntries.Count -ne 1) { throw 'Archive must include exactly one recognized PACKAGE.json' }
    $reader = New-Object IO.StreamReader($metadataEntries[0].Open())
    try { $metadata = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    $allowedBundles = @{ full='LoopWall-Manager-Windows-x64'; lite='LoopWall-Manager-Windows-x64-Lite' }
    if ($metadata.schemaVersion -ne 1 -or -not $allowedBundles.ContainsKey([string]$metadata.runtimeMode) -or $metadata.bundleName -cne $allowedBundles[[string]$metadata.runtimeMode] -or $metadata.mutableDirectory -cne 'data/') { throw 'Unrecognized package name, runtime mode or metadata' }
    $bundleName = [string]$metadata.bundleName
    $prefix = $bundleName + '/'
    if ($metadataEntries[0].FullName -cne ($prefix + 'PACKAGE.json')) { throw 'Package metadata does not match the archive root' }
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $entries = @{}
    foreach ($entry in $archive.Entries) {
        $name = $entry.FullName
        if ($name.Contains('\') -or $name.StartsWith('/') -or -not $name.StartsWith($prefix, [StringComparison]::Ordinal) -or ($name.Split('/') -contains '..')) { throw "Unsafe archive path: $name" }
        $entryPath = $name.Substring($prefix.Length).TrimEnd('/')
        if (-not $entryPath -or @($entryPath.Split('/') | Where-Object { $_ -in @('', '.', '..') }).Count) { throw "Unsafe archive path: $name" }
        if ($name.Substring($prefix.Length) -match '^(?i:data)(/|$)') { throw "Runtime data must not be included in the release archive: $name" }
        if (-not $seen.Add($name)) { throw "Duplicate archive path: $name" }
        if (-not $name.EndsWith('/')) { $entries.Add($name, $entry) }
    }
    $manifestPath = $prefix + 'SHA256SUMS'
    if (-not $entries.ContainsKey($manifestPath)) { throw 'Archive checksum inventory is missing' }
    $reader = New-Object IO.StreamReader($entries[$manifestPath].Open())
    try { $manifest = $reader.ReadToEnd() } finally { $reader.Dispose() }
    $expected = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    [void]$expected.Add($manifestPath)
    $verifiedCount = 0
    foreach ($line in ($manifest.Trim() -split '\r?\n')) {
        if ($line -notmatch '^([a-f0-9]{64})  (.+)$') { throw "Malformed checksum inventory line: $line" }
        $expectedHash = $Matches[1]
        $relative = $Matches[2]
        if ($relative.Contains('\') -or $relative.StartsWith('/') -or @($relative.Split('/') | Where-Object { $_ -in @('', '.', '..') }).Count) { throw "Unsafe checksum inventory path: $relative" }
        if ($relative -match '^(?i:data)(/|$)') { throw "Runtime data must not be included in the static checksum inventory: $relative" }
        $name = $prefix + $relative
        if (-not $expected.Add($name)) { throw "Duplicate checksum inventory path: $relative" }
        if (-not $entries.ContainsKey($name)) { throw "Archive file is missing: $relative" }
        $stream = $entries[$name].Open()
        $algorithm = [Security.Cryptography.SHA256]::Create()
        try { $actualHash = ([BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
        finally { $stream.Dispose(); $algorithm.Dispose() }
        if ($actualHash -ne $expectedHash) { throw "Archive file SHA256 mismatch: $relative" }
        $verifiedCount++
    }
    foreach ($name in $entries.Keys) { if (-not $expected.Contains($name)) { throw "Archive file not included in checksum inventory: $name" } }
    if (-not $expected.Contains($prefix + 'PACKAGE.json')) { throw 'Package metadata is not included in the static checksum inventory' }
    foreach ($required in @('LoopWall-Manager.exe', 'WebView2Loader.dll', 'tools/adb.exe', 'tools/AdbWinApi.dll', 'tools/AdbWinUsbApi.dll', 'README.md', 'licenses/DEPENDENCIES.json', 'licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.html', 'licenses/runtime/Microsoft-WebView2-SDK-1.0.3800.47-LICENSE.txt', 'examples/portrait.garlic.json', 'examples/landscape.garlic.json', 'examples/portrait.smil', 'examples/landscape.smil', 'examples/assets/welcome.png', 'examples/assets/test-h264.mp4', 'examples/assets/clock/index.html', 'examples/assets/clock/clock.js', 'examples/assets/clock/style.css')) {
        if (-not $entries.ContainsKey($prefix + $required)) { throw "Required package component missing: $required" }
    }
    $runtimePath = $prefix + 'webview2/msedgewebview2.exe'
    if ($metadata.runtimeMode -eq 'full' -and -not $entries.ContainsKey($runtimePath)) { throw 'Full package is missing its WebView2 Runtime' }
    if ($metadata.runtimeMode -eq 'lite' -and @($entries.Keys | Where-Object { $_.StartsWith($prefix + 'webview2/', [StringComparison]::OrdinalIgnoreCase) }).Count) { throw 'Lite archive unexpectedly includes a bundled WebView2 Runtime' }
    [pscustomobject]@{ ZipPath=$ZipPath; BundleName=$bundleName; RuntimeMode=$metadata.runtimeMode; ArchiveBytes=(Get-Item -LiteralPath $ZipPath).Length; ArchiveSHA256=$archiveHash; Files=$entries.Count; VerifiedChecksumEntries=$verifiedCount; Errors=0 } | ConvertTo-Json
}
finally { $archive.Dispose() }
