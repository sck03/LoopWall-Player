param(
    [string]$FfmpegPath = 'ffmpeg'
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$videoPath = Join-Path $projectDirectory 'examples\assets\test-h264.mp4'

# Procedural moving test pattern only. No input media or audio is used.
& $FfmpegPath -y -hide_banner -f lavfi `
    -i 'testsrc2=size=640x360:rate=24:duration=4' `
    -an -c:v h264_mf -b:v 800k -pix_fmt yuv420p -movflags +faststart $videoPath
if ($LASTEXITCODE -ne 0) {
    throw 'H.264 generation failed. This script requires a working FFmpeg h264_mf encoder on Windows.'
}

& $FfmpegPath -v error -i $videoPath -f null -
if ($LASTEXITCODE -ne 0) {
    throw 'The generated H.264 file failed full decode verification.'
}
Write-Output "Generated and decoded: $videoPath"
