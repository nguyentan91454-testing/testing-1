param(
  [string]$Results = (Join-Path $PSScriptRoot 'results.json'),
  [string]$Output = (Join-Path $PSScriptRoot 'comparison-heatmap.png'),
  [ValidateSet('hot', 'personalized')]
  [string]$Section
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$result = Get-Content -LiteralPath $Results -Raw | ConvertFrom-Json
$models = $result.models
$title = 'So sánh ba phương pháp gợi ý sản phẩm'
$subtitle = ''
if ($Section) {
  $comparison = $result.$Section
  $models = $comparison.models
  $title = if ($Section -eq 'hot') { 'So sánh mô hình · Đang hot' } else { 'So sánh mô hình · Gợi ý cho bạn' }
  $seed = $result.generation.seed
  if ($Section -eq 'hot') {
    $subtitle = "Dữ liệu mô phỏng · Seed $seed · $($comparison.queries) ngày kiểm tra"
  } else {
    $accountCount = $comparison.test_accounts.ToString('N0', [Globalization.CultureInfo]::GetCultureInfo('vi-VN'))
    $queryCount = $comparison.test_queries.ToString('N0', [Globalization.CultureInfo]::GetCultureInfo('vi-VN'))
    $subtitle = "Dữ liệu mô phỏng · Seed $seed · $queryCount lượt gợi ý · $accountCount tài khoản"
  }
} else {
  $queryCount = $result.test_queries.ToString('N0', [Globalization.CultureInfo]::GetCultureInfo('vi-VN'))
  $subtitle = "Đơn mua tiếp theo · $($result.dataset) · $queryCount đơn kiểm tra"
}
$locale = [Globalization.CultureInfo]::GetCultureInfo('vi-VN')
$rows = @(
  @{ Key = 'hit_at_5'; Label = 'Hit@5'; Format = '0.00%'; Lower = $false }
  @{ Key = 'recall_at_5'; Label = 'Recall@5'; Format = '0.00%'; Lower = $false }
  @{ Key = 'ndcg_at_5'; Label = 'NDCG@5'; Format = '0.0000'; Lower = $false }
  @{ Key = 'coverage_at_5'; Label = 'Độ bao phủ @5'; Format = '0.00%'; Lower = $false }
  @{ Key = 'train_seconds'; Label = 'Thời gian huấn luyện'; Format = '0.00'; Lower = $true }
)
$ink = '#14273C'
$muted = '#425970'
$highlight = '#17625D'
$neutral = '#E9EFF5'
$columnWidth = 355
$columnStep = $columnWidth + 15
$startX = 482
$canvasWidth = $startX + $models.Count * $columnStep + 65

function Fill-Block($color, $x, $y, $width, $height) {
  $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
  try { $graphics.FillRectangle($brush, $x, $y, $width, $height) } finally { $brush.Dispose() }
}

function Write-Label($text, $size, $color, $x, $y, $width, $height, $bold, $center) {
  $style = if ($bold) { [Drawing.FontStyle]::Bold } else { [Drawing.FontStyle]::Regular }
  $font = [Drawing.Font]::new('Segoe UI', $size, $style, [Drawing.GraphicsUnit]::Pixel)
  $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
  $format = [Drawing.StringFormat]::new()
  try {
    $format.Alignment = if ($center) { [Drawing.StringAlignment]::Center } else { [Drawing.StringAlignment]::Near }
    $format.LineAlignment = [Drawing.StringAlignment]::Center
    $graphics.DrawString($text, $font, $brush, [Drawing.RectangleF]::new($x, $y, $width, $height), $format)
  } finally { $font.Dispose(); $brush.Dispose(); $format.Dispose() }
}

$image = [Drawing.Bitmap]::new($canvasWidth, 760)
$graphics = [Drawing.Graphics]::FromImage($image)
try {
  $graphics.TextRenderingHint = 'AntiAliasGridFit'
  $graphics.Clear([Drawing.Color]::White)
  Write-Label $title 46 $ink 75 54 ($canvasWidth - 150) 67 $true $false
  Write-Label $subtitle 25 $muted 75 122 ($canvasWidth - 150) 37 $false $false
  Write-Label 'Chỉ số' 25 $ink 75 184 380 50 $true $false
  for ($column = 0; $column -lt $models.Count; $column++) {
    Write-Label $models[$column].name 26 $ink ($startX + $column * $columnStep) 184 $columnWidth 50 $true $true
  }

  for ($index = 0; $index -lt $rows.Count; $index++) {
    $row = $rows[$index]
    $key = $row.Key
    $values = @($models | ForEach-Object { $_.$key } | Where-Object { $null -ne $_ })
    $best = if ($row.Lower) { ($values | Measure-Object -Minimum).Minimum } else { ($values | Measure-Object -Maximum).Maximum }
    $y = 243 + $index * 75
    $direction = if ($row.Lower) { '↓' } else { '↑' }
    Fill-Block $neutral 75 $y 392 64
    Write-Label $row.Label 25 $ink 96 $y 323 64 $true $false
    Write-Label $direction 24 $muted 414 $y 34 64 $false $true
    for ($column = 0; $column -lt $models.Count; $column++) {
      $value = $models[$column].$key
      $winner = $null -ne $value -and [double]$value -eq $best
      $background = if ($winner) { $highlight } else { $neutral }
      $foreground = if ($winner) { '#FFFFFF' } else { $ink }
      $label = if ($null -eq $value) { '—' } else {
        $formatted = ([double]$value).ToString($row.Format, $locale)
        if ($row.Lower) { "$formatted giây" } else { $formatted }
      }
      $x = $startX + $column * $columnStep
      Fill-Block $background $x $y $columnWidth 64
      Write-Label $label 30 $foreground $x $y $columnWidth 64 $winner $true
    }
  }

  Fill-Block $highlight 75 650 25 25
  Write-Label 'Kết quả tốt hơn trong từng hàng' 23 $muted 113 638 450 50 $false $false
  Write-Label '↑ Cao hơn tốt hơn     ↓ Thấp hơn tốt hơn' 23 $muted 900 638 600 50 $false $false
  Write-Label '— Thời gian huấn luyện chỉ đo bước khớp mô hình cây.' 22 $muted 75 689 1200 42 $false $false
  $image.SetResolution(180, 180)
  $image.Save($Output, [Drawing.Imaging.ImageFormat]::Png)
  Write-Output $Output
} finally { $graphics.Dispose(); $image.Dispose() }
