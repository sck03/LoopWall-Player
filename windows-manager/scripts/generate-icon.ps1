[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Original LoopWall mark. Keep the path in sync with public/loopwall-mark.svg.
# PNG-backed ICO entries avoid native icon handles and provide crisp taskbar sizes.
function New-LoopWallPng([int]$Size) {
    $bitmap = [Drawing.Bitmap]::new($Size, $Size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $background = [Drawing.Drawing2D.GraphicsPath]::new()
    $loop = [Drawing.Drawing2D.GraphicsPath]::new()
    $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#142131'))
    $gradient = [Drawing.Drawing2D.LinearGradientBrush]::new(
        [Drawing.Point]::new(32, 128), [Drawing.Point]::new(224, 128),
        [Drawing.ColorTranslator]::FromHtml('#31cda5'), [Drawing.ColorTranslator]::FromHtml('#69b8ff'))
    $pen = [Drawing.Pen]::new($gradient, 22)
    $stream = [IO.MemoryStream]::new()
    try {
        $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.Clear([Drawing.Color]::Transparent)
        $graphics.ScaleTransform($Size / 256.0, $Size / 256.0)
        $background.AddArc(0, 0, 112, 112, 180, 90)
        $background.AddArc(144, 0, 112, 112, 270, 90)
        $background.AddArc(144, 144, 112, 112, 0, 90)
        $background.AddArc(0, 144, 112, 112, 90, 90)
        $background.CloseFigure()
        $graphics.FillPath($brush, $background)
        $loop.AddBezier(128, 128, 104, 88, 82, 80, 64, 96)
        $loop.AddBezier(64, 96, 38, 118, 46, 158, 72, 160)
        $loop.AddBezier(72, 160, 94, 164, 112, 146, 128, 128)
        $loop.AddBezier(128, 128, 146, 106, 164, 90, 184, 96)
        $loop.AddBezier(184, 96, 210, 104, 218, 144, 192, 160)
        $loop.AddBezier(192, 160, 170, 174, 148, 158, 128, 128)
        $pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
        $pen.LineJoin = [Drawing.Drawing2D.LineJoin]::Round
        $graphics.DrawPath($pen, $loop)
        $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        return ,$stream.ToArray()
    }
    finally {
        $stream.Dispose()
        $pen.Dispose()
        $gradient.Dispose()
        $brush.Dispose()
        $loop.Dispose()
        $background.Dispose()
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}

$icons = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../src-tauri/icons'))
[IO.Directory]::CreateDirectory($icons) | Out-Null
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = @($sizes | ForEach-Object { ,(New-LoopWallPng $_) })
[IO.File]::WriteAllBytes((Join-Path $icons 'icon.png'), $images[-1])
$file = [IO.File]::Create((Join-Path $icons 'icon.ico'))
$writer = [IO.BinaryWriter]::new($file)
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($index = 0; $index -lt $sizes.Count; $index++) {
        $dimension = if ($sizes[$index] -eq 256) { 0 } else { $sizes[$index] }
        $writer.Write([byte]$dimension)
        $writer.Write([byte]$dimension)
        $writer.Write([byte]0)
        $writer.Write([byte]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$index].Length)
        $writer.Write([uint32]$offset)
        $offset += $images[$index].Length
    }
    foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
}
finally { $writer.Dispose(); $file.Dispose() }
Write-Output "Generated LoopWall PNG and multi-size ICO in $icons"
