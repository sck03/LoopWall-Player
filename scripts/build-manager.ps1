[CmdletBinding()]
param(
    [ValidateSet('Lite', 'Full', 'Both')][string]$Package = 'Lite',
    [string]$Objdump,
    [string]$WebViewRuntime
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$managerRoot = Join-Path $repositoryRoot 'windows-manager'
$runtimeStage = $null
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    Write-Host "Starting: $Program $($Arguments -join ' ')"
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
    Write-Host ("Completed {0} in {1:N1}s" -f $Program, $timer.Elapsed.TotalSeconds)
}
Push-Location $managerRoot
try {
    $hostInfo = & rustc -vV
    if ($LASTEXITCODE -ne 0 -or $hostInfo -notcontains 'host: x86_64-pc-windows-gnu') {
        throw 'This portable build requires Rust stable-x86_64-pc-windows-gnu and an x64 MinGW toolchain. See docs/BUILD-RELEASE.md.'
    }
    if (-not $Objdump) { $Objdump = (Get-Command objdump.exe -ErrorAction Stop).Source }
    Invoke-Checked node @('scripts/verify-version.mjs')
    Invoke-Checked node @('--test', 'scripts/verify-licenses.node-test.mjs')
    $cacheRoot = Join-Path $managerRoot 'build-cache'
    New-Item -ItemType Directory -Path $cacheRoot -Force | Out-Null
    $metadata = & cargo metadata --locked --format-version 1 --manifest-path src-tauri/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'cargo metadata failed' }
    [IO.File]::WriteAllText((Join-Path $cacheRoot 'cargo-metadata.json'), ($metadata -join "`n"), [Text.UTF8Encoding]::new($false))
    Invoke-Checked node @('scripts/verify-licenses.mjs', '--locked')
    Invoke-Checked npm.cmd @('ci')
    Invoke-Checked npm.cmd @('test')
    Invoke-Checked npm.cmd @('run', 'build')
    $cargoTarget = Join-Path $managerRoot 'src-tauri/target'
    $cargoPlatform = 'x86_64-pc-windows-gnu'
    Invoke-Checked cargo @('test', '--locked', '--target-dir', $cargoTarget, '--target', $cargoPlatform, '--features', 'custom-protocol', '--manifest-path', 'src-tauri/Cargo.toml', '--lib', '--test', 'command_permissions')
    Invoke-Checked cargo @('build', '--locked', '--target-dir', $cargoTarget, '--target', $cargoPlatform, '--release', '--features', 'custom-protocol', '--manifest-path', 'src-tauri/Cargo.toml')
    $executable = Join-Path $cargoTarget "$cargoPlatform/release/loopwall-manager.exe"
    if ($Package -in @('Full', 'Both') -and -not $WebViewRuntime) {
        $runtime = Get-Content -LiteralPath (Join-Path $repositoryRoot 'config/manager-runtime.json') -Raw | ConvertFrom-Json
        $cab = Join-Path $cacheRoot "WebView2-$($runtime.version)-x64.cab"
        if (-not (Test-Path -LiteralPath $cab)) { Invoke-WebRequest -Uri $runtime.url -OutFile $cab }
        if ((Get-FileHash -LiteralPath $cab -Algorithm SHA256).Hash.ToLowerInvariant() -ne $runtime.sha256) { throw 'WebView2 CAB SHA256 mismatch' }
        # A previous interrupted extraction must never count as a complete runtime.
        $runtimeStage = [IO.Path]::GetFullPath((Join-Path $cacheRoot ('.webview-' + [Guid]::NewGuid().ToString('N'))))
        New-Item -ItemType Directory -Path $runtimeStage -Force | Out-Null
        Invoke-Checked expand.exe @($cab, '-F:*', $runtimeStage)
        $WebViewRuntime = Join-Path $runtimeStage "Microsoft.WebView2.FixedVersionRuntime.$($runtime.version).x64"
        if (-not (Test-Path -LiteralPath (Join-Path $WebViewRuntime 'msedgewebview2.exe'))) { throw 'Fixed Runtime extraction did not produce the expected directory' }
    }
    $modes = if ($Package -eq 'Both') { @('Lite', 'Full') } else { @($Package) }
    foreach ($mode in $modes) {
        $options = @{ KeepPrevious = $true; Zip = $true; Objdump = $Objdump; Executable = $executable; FrontendDist = (Join-Path $managerRoot 'dist') }
        if ($mode -eq 'Lite') { $options.WithoutWebViewRuntime = $true }
        else { $options.WebViewRuntime = $WebViewRuntime }
        & (Join-Path $managerRoot 'scripts/package.ps1') @options
        $bundleName = if ($mode -eq 'Lite') { 'LoopWall-Manager-Windows-x64-Lite' } else { 'LoopWall-Manager-Windows-x64' }
        Invoke-Checked node @('scripts/verify-package.mjs', "release/$bundleName", $executable)
        & (Join-Path $managerRoot 'scripts/verify-zip.ps1') -ZipPath (Join-Path $managerRoot "release/$bundleName.zip")
    }
}
finally {
    Pop-Location
    if ($runtimeStage) {
        $verifiedCache = [IO.Path]::GetFullPath((Join-Path $managerRoot 'build-cache')).TrimEnd('\') + '\'
        if (-not $runtimeStage.StartsWith($verifiedCache, [StringComparison]::OrdinalIgnoreCase) -or
            -not [IO.Path]::GetFileName($runtimeStage).StartsWith('.webview-', [StringComparison]::Ordinal)) { throw 'Unsafe temporary runtime path' }
        Remove-Item -LiteralPath $runtimeStage -Recurse -Force
    }
}
