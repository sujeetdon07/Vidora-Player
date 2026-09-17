Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$sourceLogoPath = Join-Path $root "src\assets\vidovista-logo.png"
$lightIconPath = Join-Path $root "src\assets\vidovista-icon-only.png"
$darkIconPath = Join-Path $root "src\assets\vidovista-icon-dark.png"
$resPath = Join-Path $root "android\app\src\main\res"

if (-not (Test-Path $sourceLogoPath)) {
    Write-Error "Source image not found at $sourceLogoPath"
    exit 1
}

# --- Step 1: Generate Light Icon (512x512, circular icon only, pure white bg) ---
Write-Host "Extracting Light Mode circular icon..." -ForegroundColor Cyan
$fullImg = [System.Drawing.Image]::FromFile($sourceLogoPath)
$cropSize = 512
$cropX = 256
$cropY = 132

$lightBmp = New-Object System.Drawing.Bitmap($cropSize, $cropSize, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gLight = [System.Drawing.Graphics]::FromImage($lightBmp)
$gLight.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$gLight.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gLight.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

$brushWhite = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 255, 255))
$gLight.FillRectangle($brushWhite, 0, 0, $cropSize, $cropSize)

$destCropRect = New-Object System.Drawing.Rectangle(0, 0, $cropSize, $cropSize)
$srcCropRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $cropSize, $cropSize)
$gLight.DrawImage($fullImg, $destCropRect, $srcCropRect, [System.Drawing.GraphicsUnit]::Pixel)

$gLight.Dispose()
$brushWhite.Dispose()
$fullImg.Dispose()

$lightBmp.Save($lightIconPath, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Host "  Saved: $lightIconPath" -ForegroundColor Green

# --- Step 2: Generate Dark Mode Icon (512x512, #070913 bg with vibrant purple #8B5CF6) ---
Write-Host "`nGenerating Dark Mode circular icon..." -ForegroundColor Cyan
$darkBmp = New-Object System.Drawing.Bitmap($cropSize, $cropSize, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

# Background: #070913 (7, 9, 19)
# Foreground: #8B5CF6 (139, 92, 246)
$bgR = 7;   $bgG = 9;   $bgB = 19
$fgR = 139; $fgG = 92;  $fgB = 246

for ($y = 0; $y -lt $cropSize; $y++) {
    for ($x = 0; $x -lt $cropSize; $x++) {
        $c = $lightBmp.GetPixel($x, $y)
        $lum = (0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B) / 255.0

        if ($lum -ge 0.95) {
            # Pure dark background
            $darkBmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, $bgR, $bgG, $bgB))
        } else {
            # Anti-aliased blend to foreground accent
            $t = [Math]::Max(0.0, [Math]::Min(1.0, (0.95 - $lum) / (0.95 - 0.30)))
            $r = [int]($bgR + $t * ($fgR - $bgR))
            $g = [int]($bgG + $t * ($fgG - $bgG))
            $b = [int]($bgB + $t * ($fgB - $bgB))
            $darkBmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, $r, $g, $b))
        }
    }
}

$darkBmp.Save($darkIconPath, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Host "  Saved: $darkIconPath" -ForegroundColor Green

# --- Helper to create a splash image on specific canvas with specific background ---
function Create-SplashVariant {
    param(
        [System.Drawing.Bitmap]$sourceIcon,
        [int]$canvasW,
        [int]$canvasH,
        [int]$logoW,
        [int]$logoH,
        [System.Drawing.Color]$bgColor,
        [string]$outputPath
    )

    $parentDir = Split-Path -Parent $outputPath
    if (-not (Test-Path $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }

    $bmp = New-Object System.Drawing.Bitmap($canvasW, $canvasH, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)

    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    $brush = New-Object System.Drawing.SolidBrush($bgColor)
    $g.FillRectangle($brush, 0, 0, $canvasW, $canvasH)
    $brush.Dispose()

    $posX = [int](($canvasW - $logoW) / 2)
    $posY = [int](($canvasH - $logoH) / 2)

    $destRect = New-Object System.Drawing.Rectangle($posX, $posY, $logoW, $logoH)
    $srcRect = New-Object System.Drawing.Rectangle(0, 0, $sourceIcon.Width, $sourceIcon.Height)

    $g.DrawImage($sourceIcon, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)

    $g.Dispose()
    $bmp.Save($outputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

$colorLight = [System.Drawing.Color]::FromArgb(255, 255, 255, 255)
$colorDark = [System.Drawing.Color]::FromArgb(255, 7, 9, 19)

# --- Step 3: Android 12+ splash_icon.png for Light and Dark Modes ---
Write-Host "`nGenerating Android 12+ splash icons (Light & Dark)..." -ForegroundColor Yellow
$iconSizes = @(
    @{ baseDir = "drawable";         size = 432; logoRatio = 0.58 },
    @{ baseDir = "drawable-mdpi";    size = 108; logoRatio = 0.58 },
    @{ baseDir = "drawable-hdpi";    size = 162; logoRatio = 0.58 },
    @{ baseDir = "drawable-xhdpi";   size = 216; logoRatio = 0.58 },
    @{ baseDir = "drawable-xxhdpi";  size = 324; logoRatio = 0.58 },
    @{ baseDir = "drawable-xxxhdpi"; size = 432; logoRatio = 0.58 }
)

foreach ($item in $iconSizes) {
    $logoSize = [int]($item.size * $item.logoRatio)

    # Light mode
    $lightOut = Join-Path $resPath "$($item.baseDir)\splash_icon.png"
    Create-SplashVariant -sourceIcon $lightBmp -canvasW $item.size -canvasH $item.size -logoW $logoSize -logoH $logoSize -bgColor $colorLight -outputPath $lightOut

    # Dark mode (qualifier: drawable-night-*)
    $nightDir = if ($item.baseDir -eq "drawable") { "drawable-night" } else { $item.baseDir -replace "drawable-", "drawable-night-" }
    $darkOut = Join-Path $resPath "$nightDir\splash_icon.png"
    Create-SplashVariant -sourceIcon $darkBmp -canvasW $item.size -canvasH $item.size -logoW $logoSize -logoH $logoSize -bgColor $colorDark -outputPath $darkOut

    Write-Host "  Icon: $($item.baseDir) & $nightDir ($($item.size)x$($item.size))" -ForegroundColor Green
}

# --- Step 4: Full-Screen splash.png for Light and Dark Modes ---
Write-Host "`nGenerating full-screen splash screens (Light & Dark)..." -ForegroundColor Yellow
$screenSizes = @(
    # Portrait (qualifier order: port-night-*)
    @{ lightDir = "drawable-port-mdpi";    darkDir = "drawable-port-night-mdpi";    w = 320;  h = 480;  logo = 160 },
    @{ lightDir = "drawable-port-hdpi";    darkDir = "drawable-port-night-hdpi";    w = 480;  h = 800;  logo = 240 },
    @{ lightDir = "drawable-port-xhdpi";   darkDir = "drawable-port-night-xhdpi";   w = 720;  h = 1280; logo = 360 },
    @{ lightDir = "drawable-port-xxhdpi";  darkDir = "drawable-port-night-xxhdpi";  w = 960;  h = 1600; logo = 480 },
    @{ lightDir = "drawable-port-xxxhdpi"; darkDir = "drawable-port-night-xxxhdpi"; w = 1280; h = 1920; logo = 640 },
    # Landscape (qualifier order: land-night-*)
    @{ lightDir = "drawable-land-mdpi";    darkDir = "drawable-land-night-mdpi";    w = 480;  h = 320;  logo = 140 },
    @{ lightDir = "drawable-land-hdpi";    darkDir = "drawable-land-night-hdpi";    w = 800;  h = 480;  logo = 200 },
    @{ lightDir = "drawable-land-xhdpi";   darkDir = "drawable-land-night-xhdpi";   w = 1280; h = 720;  logo = 300 },
    @{ lightDir = "drawable-land-xxhdpi";  darkDir = "drawable-land-night-xxhdpi";  w = 1600; h = 960;  logo = 400 },
    @{ lightDir = "drawable-land-xxxhdpi"; darkDir = "drawable-land-night-xxxhdpi"; w = 1920; h = 1280; logo = 500 },
    # Fallback
    @{ lightDir = "drawable";              darkDir = "drawable-night";              w = 960;  h = 1600; logo = 480 }
)

foreach ($item in $screenSizes) {
    # Light splash
    $lightOut = Join-Path $resPath "$($item.lightDir)\splash.png"
    Create-SplashVariant -sourceIcon $lightBmp -canvasW $item.w -canvasH $item.h -logoW $item.logo -logoH $item.logo -bgColor $colorLight -outputPath $lightOut

    # Dark splash
    $darkOut = Join-Path $resPath "$($item.darkDir)\splash.png"
    Create-SplashVariant -sourceIcon $darkBmp -canvasW $item.w -canvasH $item.h -logoW $item.logo -logoH $item.logo -bgColor $colorDark -outputPath $darkOut

    Write-Host "  Splash: $($item.lightDir) & $($item.darkDir) ($($item.w)x$($item.h))" -ForegroundColor Green
}

$lightBmp.Dispose()
$darkBmp.Dispose()

Write-Host "`nAll adaptive Light and Dark splash assets generated successfully!" -ForegroundColor Green
