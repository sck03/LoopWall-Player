[CmdletBinding()]
param(
    [string]$Executable,
    [string]$WebViewRuntime,
    [string]$Objdump,
    [switch]$WithoutWebViewRuntime,
    [switch]$Zip,
    [switch]$KeepPrevious,
    [string]$FrontendDist
)
$ErrorActionPreference = 'Stop'
if (-not $Objdump) {
    $objdumpCommand = Get-Command 'objdump.exe' -ErrorAction SilentlyContinue
    if (-not $objdumpCommand) { throw 'objdump.exe was not found. Add your MinGW bin directory to PATH or pass -Objdump with its full path.' }
    $Objdump = $objdumpCommand.Source
}
. (Join-Path $PSScriptRoot 'package-data.ps1')
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'release'))
$bundleName = if ($WithoutWebViewRuntime) { 'LoopWall-Manager-Windows-x64-Lite' } else { 'LoopWall-Manager-Windows-x64' }
$runtimeMode = if ($WithoutWebViewRuntime) { 'lite' } else { 'full' }
$destination = Join-Path $releaseRoot $bundleName
if (-not $Executable) { $Executable = Join-Path $projectRoot 'src-tauri\target\release\loopwall-manager.exe' }
if (-not $WebViewRuntime) { $WebViewRuntime = Join-Path $projectRoot 'build-cache\webview2-expanded\Microsoft.WebView2.FixedVersionRuntime.159.0.4402.78.x64' }
$Executable = [IO.Path]::GetFullPath($Executable)
$WebViewRuntime = [IO.Path]::GetFullPath($WebViewRuntime)

# Build first: npm run build; cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
# This script deliberately never starts Cargo or changes the connected player.
$requiredFiles = @($Executable, $Objdump, (Join-Path $projectRoot 'licenses\DEPENDENCIES.json'))
if (-not $WithoutWebViewRuntime) { $requiredFiles += Join-Path $WebViewRuntime 'msedgewebview2.exe' }
foreach ($required in $requiredFiles) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing required file: $required" }
}
$inventory = Get-Content -LiteralPath (Join-Path $projectRoot 'licenses\DEPENDENCIES.json') -Raw | ConvertFrom-Json
if (@($inventory.missingLicenseTexts).Count -gt 0) { throw 'License texts are missing. Run node scripts/collect-licenses.mjs --fetch-missing and resolve its report.' }

function Assert-ReleaseChild([string]$candidate) {
    $resolved = [IO.Path]::GetFullPath($candidate)
    if (-not $resolved.StartsWith($releaseRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Refusing operation outside release directory: $resolved" }
    return $resolved
}
function Remove-ReleaseTree([string]$candidate) {
    $verified = Assert-ReleaseChild $candidate
    if ($KeepPrevious -and [IO.Path]::GetFileName($verified).StartsWith('.previous-', [StringComparison]::OrdinalIgnoreCase)) {
        Write-Host "Previous package retained: $verified"
        return
    }
    # Antivirus/indexing can briefly keep a child directory open after a move.
    # Retrying the same verified tree also handles a partially completed delete.
    for ($attempt = 1; $attempt -le 6; $attempt++) {
        if (-not (Test-Path -LiteralPath $verified)) { return }
        try {
            Remove-Item -LiteralPath $verified -Recurse -Force -ErrorAction Stop
            if (-not (Test-Path -LiteralPath $verified)) { return }
        }
        catch { if ($attempt -eq 6) { throw } }
        Start-Sleep -Milliseconds (200 * $attempt)
    }
    throw "Directory still exists after cleanup retries: $verified"
}
function Write-Utf8([string]$file, [string]$content) { [IO.File]::WriteAllText($file, $content, (New-Object Text.UTF8Encoding($false))) }
function Copy-Tree([string]$source, [string]$target) {
    if (-not (Test-Path -LiteralPath $source -PathType Container)) { throw "Missing directory: $source" }
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Get-ChildItem -LiteralPath $source -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force }
}
function Assert-PortableClosed([string]$Package) {
    $absolutePackage = Assert-ReleaseChild $Package
    $running = Get-Process -ErrorAction SilentlyContinue | Where-Object {
        try { $_.ProcessName -match '^(LoopWall-Manager|msedgewebview2)$' -and $_.Path -and $_.Path.StartsWith($absolutePackage + '\', [StringComparison]::OrdinalIgnoreCase) }
        catch { $false }
    }
    if ($running) { throw 'Close the existing portable LoopWall Manager and its bundled WebView2 processes before packaging. Shared ADB servers are never stopped by this script.' }
}
New-Item -ItemType Directory -Path $releaseRoot -Force | Out-Null
$stage = Assert-ReleaseChild (Join-Path $releaseRoot ('.package-' + [Guid]::NewGuid().ToString('N')))
New-Item -ItemType Directory -Path $stage | Out-Null
$committed = $false
$preservedData = $null
try {
    if (Test-Path -LiteralPath $destination) { Assert-PortableClosed $destination }
    $stagedExe = Join-Path $stage 'LoopWall-Manager.exe'
    Copy-Item -LiteralPath $Executable -Destination $stagedExe
    if (-not $FrontendDist) {
        $defaultDist = Join-Path $projectRoot 'dist'
        if (Test-Path -LiteralPath $defaultDist) { $FrontendDist = $defaultDist }
    }
    if ($FrontendDist) { Assert-EmbeddedFrontend $stagedExe (Resolve-Path -LiteralPath $FrontendDist).Path }
    else { Write-Warning 'Repackaging without dist. Embedded frontend entry names were not checked.' }
    foreach ($dir in @('tools', 'examples', 'licenses')) { Copy-Tree (Join-Path $projectRoot $dir) (Join-Path $stage $dir) }
    if (-not $WithoutWebViewRuntime) { Copy-Tree $WebViewRuntime (Join-Path $stage 'webview2') }
    $packageMetadata = [ordered]@{
        schemaVersion = 1
        bundleName = $bundleName
        runtimeMode = $runtimeMode
        runtimeRequirement = if ($WithoutWebViewRuntime) { 'Requires an existing Microsoft WebView2 Runtime on the target computer.' } else { 'Includes the complete Microsoft WebView2 Fixed Version Runtime.' }
        mutableDirectory = 'data/'
    }
    Write-Utf8 (Join-Path $stage 'PACKAGE.json') ($packageMetadata | ConvertTo-Json -Depth 4)
    foreach ($name in @('README.md', 'THIRD-PARTY-NOTICES.md')) { Copy-Item -LiteralPath (Join-Path $projectRoot $name) -Destination $stage }
    $docsTarget = Join-Path $stage 'docs'
    New-Item -ItemType Directory -Path $docsTarget | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $projectRoot 'docs') -Force | Where-Object { $_.Name -ne 'reference' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $docsTarget -Recurse -Force }

    # Preserve the complete Microsoft runtime unchanged. Inspect the application,
    # ADB and their extra native DLLs separately, without relying on developer PATH.
    $searchDirectories = @((Split-Path -Parent $Executable), (Join-Path $projectRoot 'tools'), (Split-Path -Parent $Objdump))
    $metadataPath = Join-Path $projectRoot 'build-cache\cargo-metadata.json'
    if (Test-Path -LiteralPath $metadataPath) {
        $cargoMetadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
        $loaderCrate = $cargoMetadata.packages | Where-Object { $_.name -eq 'webview2-com-sys' } | Select-Object -First 1
        if ($loaderCrate) { $searchDirectories += Join-Path (Split-Path -Parent $loaderCrate.manifest_path) 'x64' }
    }
    $buildRoot = Join-Path (Split-Path -Parent $Executable) 'build'
    $records = New-Object System.Collections.Generic.List[object]
    $queue = New-Object 'System.Collections.Generic.Queue[string]'
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $queue.Enqueue($stagedExe)
    Get-ChildItem -LiteralPath (Join-Path $stage 'tools') -File | Where-Object { $_.Extension -in @('.dll', '.exe') } | ForEach-Object { $queue.Enqueue($_.FullName) }
    $windowsDlls = @('advapi32.dll','avrt.dll','bcrypt.dll','bcryptprimitives.dll','cabinet.dll','cfgmgr32.dll','clbcatq.dll','combase.dll','comctl32.dll','comdlg32.dll','crypt32.dll','cryptbase.dll','cryptsp.dll','d2d1.dll','d3d11.dll','d3d12.dll','d3dcompiler_47.dll','dbghelp.dll','devobj.dll','dinput8.dll','dnsapi.dll','dwmapi.dll','dwrite.dll','dxgi.dll','gdi32.dll','gdi32full.dll','hid.dll','imm32.dll','iphlpapi.dll','kernel32.dll','kernelbase.dll','mmdevapi.dll','mpr.dll','msimg32.dll','msvcrt.dll','mswsock.dll','ncrypt.dll','netapi32.dll','normaliz.dll','ntdll.dll','ole32.dll','oleacc.dll','oleaut32.dll','opengl32.dll','powrprof.dll','profapi.dll','propsys.dll','psapi.dll','rpcrt4.dll','rsaenh.dll','secur32.dll','setupapi.dll','shcore.dll','shell32.dll','shlwapi.dll','sspicli.dll','ucrtbase.dll','urlmon.dll','user32.dll','userenv.dll','usp10.dll','uxtheme.dll','version.dll','win32u.dll','windowscodecs.dll','winhttp.dll','wininet.dll','winmm.dll','winspool.drv','wintrust.dll','wlanapi.dll','ws2_32.dll','wtsapi32.dll')
    while ($queue.Count -gt 0) {
        $binary = $queue.Dequeue()
        if (-not $seen.Add($binary)) { continue }
        $dump = & $Objdump '-p' $binary 2>&1
        if ($LASTEXITCODE -ne 0) { throw "objdump failed: $binary`n$dump" }
        foreach ($line in $dump) {
            if ($line -notmatch 'DLL Name:\s*(\S+)') { continue }
            $dll = $Matches[1]
            $relativeBinary = $binary.Substring($stage.Length + 1).Replace('\', '/')
            if ($dll -like 'api-ms-*' -or $dll -like 'ext-ms-*' -or $dll -ieq 'winusb.dll' -or $windowsDlls -contains $dll.ToLowerInvariant()) {
                $records.Add([pscustomobject]@{ binary = $relativeBinary; dependency = $dll; resolution = 'Windows system component' })
                continue
            }
            $target = Join-Path (Split-Path -Parent $binary) $dll
            if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
                $source = $null
                foreach ($dir in $searchDirectories) {
                    $candidate = Join-Path $dir $dll
                    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $source = $candidate; break }
                }
                if (-not $source -and (Test-Path -LiteralPath $buildRoot)) {
                    $candidate = Get-ChildItem -LiteralPath $buildRoot -Recurse -Filter $dll -File | Select-Object -First 1
                    if ($candidate) { $source = $candidate.FullName }
                }
                if (-not $source) { throw "Unresolved native dependency $dll required by $relativeBinary" }
                Copy-Item -LiteralPath $source -Destination $target
            }
            $records.Add([pscustomobject]@{ binary = $relativeBinary; dependency = $dll; resolution = $target.Substring($stage.Length + 1).Replace('\', '/') })
            $queue.Enqueue($target)
        }
    }
    $gnuDlls = Get-ChildItem -LiteralPath $stage -Filter '*.dll' -File | Where-Object { $_.Name -match '^(libgcc|libstdc\+\+|libwinpthread)' }
    if ($gnuDlls -and -not (Test-Path -LiteralPath (Join-Path $stage 'licenses\runtime\GNU-RUNTIME-NOTICES.txt'))) { throw 'GNU runtime DLLs were added. Add their corresponding GCC/MinGW license texts and GNU-RUNTIME-NOTICES.txt to licenses/runtime before packaging this toolchain.' }
    Write-Utf8 (Join-Path $stage 'DEPENDENCY-CHECK.json') ($records.ToArray() | ConvertTo-Json -Depth 5)
    $runtimeDescription = if ($WithoutWebViewRuntime) { 'Lite package requires an installed Microsoft WebView2 Runtime.' } else { 'Microsoft Fixed WebView2 is preserved as a full vendor runtime.' }
    Write-Utf8 (Join-Path $stage 'DEPENDENCY-CHECK.txt') ("Native imports checked with objdump. $runtimeDescription`r`n" + (($records | ForEach-Object { "$($_.binary) -> $($_.dependency): $($_.resolution)" }) -join "`r`n") + "`r`n")
    $sums = Get-StaticPackageFiles $stage | ForEach-Object {
        $rel = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
        '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $rel
    }
    Write-Utf8 (Join-Path $stage 'SHA256SUMS') (($sums -join "`n") + "`n")
    if (Test-Path -LiteralPath $destination) {
        $absoluteDestination = Assert-ReleaseChild $destination
        Assert-PortableClosed $absoluteDestination
        $preservedData = Copy-PortableData $absoluteDestination $stage
        Assert-PortableClosed $absoluteDestination
        Assert-PortableDataUnchanged $preservedData
        $previous = Assert-ReleaseChild (Join-Path $releaseRoot ('.previous-' + [Guid]::NewGuid().ToString('N')))
        Move-Item -LiteralPath $absoluteDestination -Destination $previous
    }
    try { Move-Item -LiteralPath $stage -Destination $destination; $committed = $true }
    catch {
        if ($previous -and (Test-Path -LiteralPath $previous) -and -not (Test-Path -LiteralPath $destination)) { Move-Item -LiteralPath $previous -Destination $destination }
        throw
    }
    if ($previous -and (Test-Path -LiteralPath $previous)) {
        if ($KeepPrevious -or $preservedData) { Write-Host "Previous package retained: $previous" }
        else {
            try { Remove-ReleaseTree $previous }
            catch { Write-Warning "Portable package was committed successfully. Previous package cleanup is deferred: $previous. $($_.Exception.Message)" }
        }
    }
    Write-Host "Portable directory ready: $destination"
    if ($preservedData) { Write-Host "Portable data copied and verified: $($preservedData.Files) files, $($preservedData.Bytes) bytes. Original data remains in $previous\data" }
    if ($Zip) {
        $zipPath = Assert-ReleaseChild (Join-Path $releaseRoot ($bundleName + '.zip'))
        $temporaryZip = Assert-ReleaseChild (Join-Path $releaseRoot ('.archive-' + [Guid]::NewGuid().ToString('N') + '.zip'))
        Write-StaticPortableZip $destination $temporaryZip $bundleName
        if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
        Move-Item -LiteralPath $temporaryZip -Destination $zipPath
        $zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        Write-Utf8 ($zipPath + '.sha256') ("$zipHash  $bundleName.zip`n")
        Write-Host "ZIP ready: $zipPath"
    }
}
finally {
    if (-not $committed -and (Test-Path -LiteralPath $stage)) {
        try { Remove-ReleaseTree $stage }
        catch { Write-Warning "Temporary package cleanup is deferred: $stage. $($_.Exception.Message)" }
    }
}
