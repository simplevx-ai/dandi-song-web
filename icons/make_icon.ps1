# 단디 노래 앱 아이콘(192·512·마스커블 512) 만들기 — 남색 둥근 네모 + 민트 테두리 + 흰 "단디" + 민트 "노래"
Add-Type -AssemblyName System.Drawing
$dir = $PSScriptRoot
$navy = [System.Drawing.Color]::FromArgb(0x16, 0x28, 0x48); $mint = [System.Drawing.Color]::FromArgb(0x64, 0xE2, 0xC8)
function RR([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) { $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90); $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90); $p.CloseFigure(); $p }
function TXT($g, $t, [single]$px, $c, [single]$cx, [single]$cy) { $f = New-Object System.Drawing.Font('Malgun Gothic', $px, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'; $b = New-Object System.Drawing.SolidBrush($c)
  $g.DrawString($t, $f, $b, (New-Object System.Drawing.RectangleF(($cx - 1000), ($cy - 500), 2000, 1000)), $sf) }
function Make([int]$s, [bool]$mask, [string]$out) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb); $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'; $g.Clear([System.Drawing.Color]::Transparent)
  if ($mask) { $g.Clear($navy); $k = 0.72; $o = $s * (1 - $k) / 2 } else { $g.FillPath((New-Object System.Drawing.SolidBrush($navy)), (RR 0 0 ($s - 0.01) ($s - 0.01) ([single]($s * 0.18)))); $k = 1.0; $o = 0 }
  $u = $s * $k; $m = $o + $u * 0.14
  $g.DrawPath((New-Object System.Drawing.Pen($mint, [single]($u * 0.055))), (RR $m $m ($u - 2 * $u * 0.14) ($u - 2 * $u * 0.14) ([single]($u * 0.13))))
  TXT $g '단디' ([single]($u * 0.255)) ([System.Drawing.Color]::White) ($s / 2) ([single]($o + $u * 0.44))
  TXT $g '노래' ([single]($u * 0.14)) $mint ($s / 2) ([single]($o + $u * 0.665))
  $bmp.Save((Join-Path $dir $out), [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose() }
Make 192 $false 'icon-192.png'; Make 512 $false 'icon-512.png'; Make 512 $true 'icon-maskable-512.png'
