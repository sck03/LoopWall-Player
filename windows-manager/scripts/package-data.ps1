# Helpers shared by the release packager and its isolated preservation checks.
function Assert-PortableChild([string]$Root, [string]$Candidate) {
    $absoluteRoot = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
    $absoluteCandidate = [IO.Path]::GetFullPath($Candidate)
    if (-not $absoluteCandidate.StartsWith($absoluteRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing portable data operation outside its package: $absoluteCandidate"
    }
    return $absoluteCandidate
}

function Assert-PortableDirectory([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Portable package/data directories must be regular directories: $Path"
    }
}

# Tauri embeds the Vite resource table in the executable. Check the exact
# content-hashed entry names before copying data or replacing a working package.
function Assert-EmbeddedFrontend([string]$Executable, [string]$Dist) {
    Assert-PortableDirectory $Dist
    $html = [IO.File]::ReadAllText((Join-Path $Dist 'index.html'))
    $entries = [regex]::Matches($html, '(?:src|href)=["''](?<path>/assets/[\w.-]+\.(?:js|css))["'']')
    $paths = @($entries | ForEach-Object { $_.Groups['path'].Value })
    if (-not ($paths -cmatch '\.js$') -or -not ($paths -cmatch '\.css$')) {
        throw 'Missing Vite JS or CSS entry in dist/index.html. Run npm run build first.'
    }
    $binary = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($Executable))
    foreach ($path in $paths) {
        if (-not (Test-Path -LiteralPath (Join-Path $Dist $path.TrimStart('/')) -PathType Leaf)) {
            throw "Missing Vite asset on disk: $path"
        }
        if (-not $binary.Contains($path)) {
            throw "Frontend asset not embedded in the executable: $path. Rebuild the release with custom-protocol."
        }
    }
}

function Get-PortableDataSnapshot([string]$Root) {
    Assert-PortableDirectory $Root
    $absoluteRoot = [IO.Path]::GetFullPath($Root)
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($absoluteRoot)
    $entries = New-Object 'System.Collections.Generic.List[object]'
    while ($pending.Count -gt 0) {
        foreach ($item in Get-ChildItem -LiteralPath $pending.Pop() -Force -ErrorAction Stop) {
            $full = Assert-PortableChild $absoluteRoot $item.FullName
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Portable data cannot contain reparse points: $full" }
            $relative = $full.Substring($absoluteRoot.Length + 1).Replace('\', '/')
            if ($item.PSIsContainer) {
                $entries.Add([pscustomobject]@{ Relative=$relative; Kind='directory'; Length=0; Hash=''; FullName=$full })
                $pending.Push($full)
            } else {
                $entries.Add([pscustomobject]@{ Relative=$relative; Kind='file'; Length=$item.Length; Hash=(Get-FileHash -LiteralPath $full -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant(); FullName=$full })
            }
        }
    }
    return @($entries.ToArray() | Sort-Object Relative)
}

function Get-PortableSnapshotSignature($Snapshot) {
    return ((@($Snapshot) | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.Kind, $_.Length, $_.Hash, $_.Relative }) -join "`n")
}

function Copy-PortableData([string]$SourcePackage, [string]$TargetPackage) {
    Assert-PortableDirectory $SourcePackage
    Assert-PortableDirectory $TargetPackage
    $source = Assert-PortableChild $SourcePackage (Join-Path $SourcePackage 'data')
    if (-not (Test-Path -LiteralPath $source)) { return $null }
    $target = Assert-PortableChild $TargetPackage (Join-Path $TargetPackage 'data')
    if (Test-Path -LiteralPath $target) { throw "Refusing to overwrite a staged portable data directory: $target" }
    $before = @(Get-PortableDataSnapshot $source)
    $signature = Get-PortableSnapshotSignature $before
    New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
    foreach ($entry in $before) {
        $destination = Assert-PortableChild $target (Join-Path $target $entry.Relative.Replace('/', [IO.Path]::DirectorySeparatorChar))
        if ($entry.Kind -eq 'directory') { New-Item -ItemType Directory -Path $destination -Force -ErrorAction Stop | Out-Null }
        else {
            New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force -ErrorAction Stop | Out-Null
            Copy-Item -LiteralPath $entry.FullName -Destination $destination -ErrorAction Stop
        }
    }
    $result = [pscustomobject]@{ Source=$source; Target=$target; Signature=$signature; Files=@($before | Where-Object Kind -eq 'file').Count; Bytes=[long](($before | Measure-Object -Property Length -Sum).Sum) }
    Assert-PortableDataUnchanged $result
    return $result
}

function Assert-PortableDataUnchanged($PreservedData) {
    if (-not $PreservedData) { return }
    $sourceSignature = Get-PortableSnapshotSignature @(Get-PortableDataSnapshot $PreservedData.Source)
    $targetSignature = Get-PortableSnapshotSignature @(Get-PortableDataSnapshot $PreservedData.Target)
    if ($sourceSignature -cne $PreservedData.Signature -or $targetSignature -cne $PreservedData.Signature) {
        throw 'Portable data changed during packaging or failed SHA256 verification. The existing package has not been replaced.'
    }
}

function Get-StaticPackageFiles([string]$Root) {
    Assert-PortableDirectory $Root
    $absoluteRoot = [IO.Path]::GetFullPath($Root)
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($absoluteRoot)
    $files = New-Object 'System.Collections.Generic.List[object]'
    while ($pending.Count -gt 0) {
        $directory = $pending.Pop()
        foreach ($item in Get-ChildItem -LiteralPath $directory -Force -ErrorAction Stop) {
            if ($directory -ieq $absoluteRoot -and $item.Name -ieq 'data') { continue }
            $full = Assert-PortableChild $absoluteRoot $item.FullName
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Static package cannot contain reparse points: $full" }
            if ($item.PSIsContainer) { $pending.Push($full) }
            else { $files.Add($item) }
        }
    }
    return @($files.ToArray() | Sort-Object FullName)
}

function Write-StaticPortableZip([string]$Package, [string]$ZipPath, [string]$BundleName) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $absolutePackage = [IO.Path]::GetFullPath($Package)
    $absoluteZip = [IO.Path]::GetFullPath($ZipPath)
    if ($absoluteZip.StartsWith($absolutePackage + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'ZIP output must be outside the portable package.' }
    if ($BundleName -match '[/\\]' -or $BundleName -in @('', '.', '..')) { throw 'Invalid portable archive root name.' }
    $files = @(Get-StaticPackageFiles $absolutePackage)
    $archive = [IO.Compression.ZipFile]::Open($absoluteZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $relative = $file.FullName.Substring($absolutePackage.Length + 1).Replace('\', '/')
            if ($relative -match '^(?i:data)(/|$)') { throw "Runtime data must never be archived: $relative" }
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, ($BundleName + '/' + $relative), [IO.Compression.CompressionLevel]::Optimal)
        }
    }
    finally { $archive.Dispose() }
}
