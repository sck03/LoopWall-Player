[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'package-data.ps1')
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$validationRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'validation\package-data'))
$fixture = Assert-PortableChild $validationRoot (Join-Path $validationRoot ([Guid]::NewGuid().ToString('N')))
New-Item -ItemType Directory -Path $fixture -Force | Out-Null
$results = New-Object 'System.Collections.Generic.List[object]'
function Write-TestText([string]$Path, [string]$Text) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $Path) -Force | Out-Null
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function Check([string]$Name, [scriptblock]$Action) {
    try { & $Action; $results.Add([pscustomobject]@{name=$Name;status='passed'}) }
    catch { $results.Add([pscustomobject]@{name=$Name;status='failed';error=$_.Exception.Message}); throw }
}
function Expect-Failure([scriptblock]$Action, [string]$Pattern) {
    $caught = $null
    try { & $Action | Out-Null } catch { $caught = $_.Exception.Message }
    if (-not $caught -or $caught -notmatch $Pattern) { throw "Expected failure matching '$Pattern'; received '$caught'" }
}
function Write-ZipSidecar([string]$Path) {
    Write-TestText ($Path + '.sha256') ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($Path) + "`n")
}
function New-TestArchive([string]$Name, [string]$Mode, [bool]$WithRuntime, [string]$BundleName) {
    $folder = Join-Path $fixture $Name
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    foreach ($file in @(Get-StaticPackageFiles $target)) {
        $relative = $file.FullName.Substring($target.Length + 1)
        if ($relative -eq 'SHA256SUMS') { continue }
        $copy = Assert-PortableChild $folder (Join-Path $folder $relative)
        New-Item -ItemType Directory -Path (Split-Path -Parent $copy) -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $copy
    }
    Write-TestText (Join-Path $folder 'PACKAGE.json') (@{schemaVersion=1;bundleName=$BundleName;runtimeMode=$Mode;mutableDirectory='data/'} | ConvertTo-Json)
    if ($WithRuntime) { Write-TestText (Join-Path $folder 'webview2\msedgewebview2.exe') 'test fixture only' }
    $testSums = @(Get-StaticPackageFiles $folder | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.FullName.Substring($folder.Length + 1).Replace('\', '/') })
    Write-TestText (Join-Path $folder 'SHA256SUMS') (($testSums -join "`n") + "`n")
    $path = Join-Path $fixture ($Name + '.zip')
    Write-StaticPortableZip $folder $path $BundleName
    Write-ZipSidecar $path
    return $path
}
$source = Join-Path $fixture 'existing'
$target = Join-Path $fixture 'staged'
New-Item -ItemType Directory -Path $source, $target | Out-Null
Write-TestText (Join-Path $source 'data\device.json') '{"root":"/sdcard/garlic-player"}'
Write-TestText (Join-Path $source 'data\packages\中文 网页\index.html') '<p>portable</p>'
New-Item -ItemType Directory -Path (Join-Path $source 'data\empty') -Force | Out-Null
$preserved = $null
$status = 'failed'
try {
    $dist = Join-Path $fixture 'dist'
    $index = Join-Path $dist 'index.html'
    $binary = Join-Path $fixture 'embedded-assets.bin'
    $scriptTag = '<script type="module" src="/assets/index-AB_c.js"></script>'
    Write-TestText $index ($scriptTag + '<link rel="stylesheet" href="/assets/index-DE-f.css">')
    Write-TestText (Join-Path $dist 'assets/index-AB_c.js') 'test script'
    Write-TestText (Join-Path $dist 'assets/index-DE-f.css') 'test style'
    Write-TestText $binary 'prefix /assets/index-DE-f.css /assets/index-AB_c.js suffix'
    Check 'Frontend entry paths match the staged executable' {
        Assert-EmbeddedFrontend $binary $dist
    }
    Check 'Stale JS or CSS hashes are rejected case-sensitively' {
        Write-TestText $binary '/assets/index-DE-f.css /assets/index-Ab_c.js'
        Expect-Failure { Assert-EmbeddedFrontend $binary $dist } 'not embedded.*\.js'
        Write-TestText $binary '/assets/index-DD-f.css /assets/index-AB_c.js'
        Expect-Failure { Assert-EmbeddedFrontend $binary $dist } 'not embedded.*\.css'
    }
    Check 'An incomplete frontend build cannot pass the embedded asset check' {
        Write-TestText $index ($scriptTag + '<link href="/assets/missing.css">')
        Expect-Failure { Assert-EmbeddedFrontend $binary $dist } 'Missing Vite asset on disk'
        Write-TestText $index $scriptTag
        Expect-Failure { Assert-EmbeddedFrontend $binary $dist } 'Missing Vite JS or CSS'
    }
    Check 'Copy preserves originals, Unicode files and empty directories with matching SHA256' {
        $script:preserved = Copy-PortableData $source $target
        if ($preserved.Files -ne 2 -or -not (Test-Path -LiteralPath (Join-Path $source 'data\device.json')) -or -not (Test-Path -LiteralPath (Join-Path $target 'data\empty') -PathType Container)) { throw 'Portable data was not completely preserved' }
    }
    Check 'A modified staged file is rejected without changing the original' {
        Write-TestText (Join-Path $target 'data\device.json') 'corrupted copy'
        Expect-Failure { Assert-PortableDataUnchanged $preserved } 'changed during packaging|SHA256'
        Copy-Item -LiteralPath (Join-Path $source 'data\device.json') -Destination (Join-Path $target 'data\device.json') -Force
        Assert-PortableDataUnchanged $preserved
    }
    Check 'Concurrent changes to original data abort preservation' {
        Write-TestText (Join-Path $source 'data\new.txt') 'changed while packaging'
        Expect-Failure { Assert-PortableDataUnchanged $preserved } 'changed during packaging|SHA256'
    }
    Check 'Paths escaping the intended package are rejected' {
        Expect-Failure { Assert-PortableChild $target (Join-Path $target '..\outside') } 'outside its package'
    }
    Write-TestText (Join-Path $target 'README.md') 'static release file'
    Write-TestText (Join-Path $target 'PACKAGE.json') '{"schemaVersion":1,"bundleName":"LoopWall-Manager-Windows-x64-Lite","runtimeMode":"lite","mutableDirectory":"data/"}'
    foreach ($required in @('LoopWall-Manager.exe', 'WebView2Loader.dll', 'tools/adb.exe', 'tools/AdbWinApi.dll', 'tools/AdbWinUsbApi.dll', 'licenses/DEPENDENCIES.json', 'licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.html', 'licenses/runtime/Microsoft-WebView2-SDK-1.0.3800.47-LICENSE.txt', 'examples/portrait.garlic.json', 'examples/landscape.garlic.json', 'examples/portrait.smil', 'examples/landscape.smil', 'examples/assets/welcome.png', 'examples/assets/test-h264.mp4', 'examples/assets/clock/index.html', 'examples/assets/clock/clock.js', 'examples/assets/clock/style.css')) { Write-TestText (Join-Path $target $required) 'test fixture only' }
    Write-TestText (Join-Path $target 'examples\data\published.txt') 'nested public data is a static resource'
    $sums = @(Get-StaticPackageFiles $target | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.FullName.Substring($target.Length + 1).Replace('\', '/') })
    Write-TestText (Join-Path $target 'SHA256SUMS') (($sums -join "`n") + "`n")
    $zip = Join-Path $fixture 'clean.zip'
    Check 'Static inventory and ZIP exclude root data while retaining nested example data' {
        if ($sums -match '  (?i:data)/') { throw 'Static inventory leaked runtime data' }
        Write-StaticPortableZip $target $zip 'LoopWall-Manager-Windows-x64-Lite'
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
            $names = @($archive.Entries | ForEach-Object FullName)
            if ($names -match '^LoopWall-Manager-Windows-x64-Lite/(?i:data)/' -or $names -notcontains 'LoopWall-Manager-Windows-x64-Lite/examples/data/published.txt') { throw 'ZIP runtime data filter is incorrect' }
        } finally { $archive.Dispose() }
    }
    Check 'ZIP verifier accepts the clean static archive' {
        Write-ZipSidecar $zip
        & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $zip | Out-Null
    }
    Check 'ZIP verifier rejects runtime data even when the archive checksum is valid' {
        $leaking = Join-Path $fixture 'leaking.zip'
        Copy-Item -LiteralPath $zip -Destination $leaking
        $archive = [IO.Compression.ZipFile]::Open($leaking, [IO.Compression.ZipArchiveMode]::Update)
        try {
            $entry = $archive.CreateEntry('LoopWall-Manager-Windows-x64-Lite/DATA/private.txt')
            $writer = New-Object IO.StreamWriter($entry.Open())
            try { $writer.Write('must not be published') } finally { $writer.Dispose() }
        } finally { $archive.Dispose() }
        Write-ZipSidecar $leaking
        Expect-Failure { & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $leaking } 'Runtime data must not be included'
    }
    Check 'ZIP verifier recognizes full metadata and requires its runtime' {
        $full = New-TestArchive 'full' 'full' $true 'LoopWall-Manager-Windows-x64'
        & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $full | Out-Null
    }
    Check 'Full metadata without a bundled runtime is rejected' {
        $missing = New-TestArchive 'missing-runtime' 'full' $false 'LoopWall-Manager-Windows-x64'
        Expect-Failure { & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $missing } 'Full package is missing'
    }
    Check 'Lite metadata cannot silently include a bundled runtime' {
        $unexpected = New-TestArchive 'unexpected-runtime' 'lite' $true 'LoopWall-Manager-Windows-x64-Lite'
        Expect-Failure { & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $unexpected } 'Lite archive unexpectedly'
    }
    Check 'Unrecognized mode or archive root is rejected' {
        $unknownMode = New-TestArchive 'unknown-mode' 'custom' $false 'LoopWall-Manager-Windows-x64-Lite'
        Expect-Failure { & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $unknownMode } 'Unrecognized package'
        $unknownRoot = New-TestArchive 'unknown-root' 'lite' $false 'Other-Package'
        Expect-Failure { & (Join-Path $PSScriptRoot 'verify-zip.ps1') -ZipPath $unknownRoot } 'recognized PACKAGE.json'
    }
    Check 'A junction inside runtime data is rejected before copying' {
        $linked = Join-Path $fixture 'linked-source'
        $linkedTarget = Join-Path $fixture 'linked-stage'
        $outside = Join-Path $fixture 'outside-data'
        New-Item -ItemType Directory -Path (Join-Path $linked 'data'), $linkedTarget, $outside -Force | Out-Null
        Write-TestText (Join-Path $outside 'private.txt') 'must not be followed'
        New-Item -ItemType Junction -Path (Join-Path $linked 'data\link') -Target $outside | Out-Null
        Expect-Failure { Copy-PortableData $linked $linkedTarget } 'reparse points'
        if (Test-Path -LiteralPath (Join-Path $linkedTarget 'data')) { throw 'Junction validation must finish before target data is created' }
    }
    $status = 'passed'
}
finally {
    $report = [pscustomobject]@{status=$status;fixture=$fixture;checks=$results.ToArray();preservesOriginalData=$true;deletesPreviousPackages=$false;at=[DateTime]::UtcNow.ToString('o')}
    Write-TestText (Join-Path $validationRoot 'report.json') ($report | ConvertTo-Json -Depth 6)
    $report | ConvertTo-Json -Depth 6
}
