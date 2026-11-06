param([int[]]$Sizes = @(128, 256))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Keep the maintainer-supplied artwork unchanged. Only make runtime PNG sizes.
$mediaRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../media'))
$source = [Drawing.Image]::FromFile((Join-Path $mediaRoot 'icon.png'))
try {
    foreach ($size in $Sizes) {
        if ($size -lt 1) { throw 'Icon sizes must be positive.' }
        $bitmap = [Drawing.Bitmap]::new($size, $size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $attributes = [Drawing.Imaging.ImageAttributes]::new()
        try {
            $graphics.Clear([Drawing.Color]::Transparent)
            $graphics.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
            $graphics.CompositingQuality = [Drawing.Drawing2D.CompositingQuality]::HighQuality
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $attributes.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)
            $scale = [Math]::Min($size / $source.Width, $size / $source.Height)
            $width = [int][Math]::Round($source.Width * $scale)
            $height = [int][Math]::Round($source.Height * $scale)
            $rect = [Drawing.Rectangle]::new([int](($size - $width) / 2), [int](($size - $height) / 2), $width, $height)
            $graphics.DrawImage($source, $rect, 0, 0, $source.Width, $source.Height, [Drawing.GraphicsUnit]::Pixel, $attributes)
            $target = Join-Path $mediaRoot "icon-$size.png"
            $bitmap.Save($target, [Drawing.Imaging.ImageFormat]::Png)
            Write-Output "Wrote $target ($size x $size)"
        } finally {
            $attributes.Dispose()
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
} finally {
    $source.Dispose()
}
