param(
  [Parameter(Mandatory = $true)][ValidateSet('desktop', 'display', 'region')][string]$Mode,
  [int]$Display = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$Width = 0,
  [int]$Height = 0,
  [Parameter(Mandatory = $true)][string]$Output
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if ($Mode -eq 'region') {
  $left = $X
  $top = $Y
  $captureWidth = $Width
  $captureHeight = $Height
} elseif ($Mode -eq 'display') {
  $screens = [System.Windows.Forms.Screen]::AllScreens
  if ($Display -lt 0 -or $Display -ge $screens.Count) {
    throw 'Display index is out of range'
  }
  $bounds = $screens[$Display].Bounds
  $left = $bounds.Left
  $top = $bounds.Top
  $captureWidth = $bounds.Width
  $captureHeight = $bounds.Height
} else {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $left = $bounds.Left
  $top = $bounds.Top
  $captureWidth = $bounds.Width
  $captureHeight = $bounds.Height
}

if ($captureWidth -lt 1 -or $captureHeight -lt 1 -or $captureWidth -gt 16384 -or $captureHeight -gt 16384) {
  throw 'Screenshot dimensions are outside the safety bounds'
}

$bitmap = New-Object System.Drawing.Bitmap($captureWidth, $captureHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
try {
  $graphics.CopyFromScreen($left, $top, 0, 0, (New-Object System.Drawing.Size($captureWidth, $captureHeight)))
  $bitmap.Save($Output, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $graphics.Dispose()
  $bitmap.Dispose()
}

[pscustomobject]@{
  left = $left
  top = $top
  width = $captureWidth
  height = $captureHeight
  mode = $Mode
  displayCount = [System.Windows.Forms.Screen]::AllScreens.Count
} | ConvertTo-Json -Compress -Depth 10
