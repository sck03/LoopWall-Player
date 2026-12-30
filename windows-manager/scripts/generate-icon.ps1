Add-Type -AssemblyName System.Drawing
$bitmap = [System.Drawing.Bitmap]::new(64,64)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.Clear([System.Drawing.Color]::FromArgb(20,33,49))
$brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(49,205,165))
$graphics.FillEllipse($brush,10,10,44,44)
$font = [System.Drawing.Font]::new('Segoe UI',28,[System.Drawing.FontStyle]::Bold)
$graphics.DrawString('G',$font,[System.Drawing.Brushes]::White,12,6)
$icons = Join-Path $PSScriptRoot '../src-tauri/icons'
[System.IO.Directory]::CreateDirectory($icons) | Out-Null
$bitmap.Save((Join-Path $icons 'icon.png'),[System.Drawing.Imaging.ImageFormat]::Png)
$icon = [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())
$stream = [System.IO.File]::Create((Join-Path $icons 'icon.ico'))
$icon.Save($stream)
$stream.Dispose()
$icon.Dispose()
$graphics.Dispose()
$bitmap.Dispose()
