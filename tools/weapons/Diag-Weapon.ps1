# TASHER: сравнить две модели оружия (сломанную и рабочую) и собрать отчёт для разбора.
# Ничего не меняет: только читает модели из аддона и пишет текстовые файлы в %USERPROFILE%\tasher\diag.
#
# Запуск (PowerShell, из папки со скриптом):
#   powershell -ExecutionPolicy Bypass -File .\Diag-Weapon.ps1
#   powershell -ExecutionPolicy Bypass -File .\Diag-Weapon.ps1 -Names hina,vodka -Addon tasher_pack

param(
    [string[]]$Names = @("hina", "vodka"),
    [string]$Addon = "tasher_pack",
    [string]$S2V = "$env:USERPROFILE\s2v\Source2Viewer-CLI.exe",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Continue"
if ($Names.Count -eq 1 -and $Names[0] -match ',') { $Names = $Names[0] -split ',' }
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    $o = [IO.Path]::GetTempFileName(); $e = [IO.Path]::GetTempFileName()
    try {
        $q = $Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
        Start-Process -FilePath $Exe -ArgumentList $q -NoNewWindow -Wait -RedirectStandardOutput $o -RedirectStandardError $e | Out-Null
        return ((Get-Content $o -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content $e -Raw -ErrorAction SilentlyContinue))
    } finally { Remove-Item $o, $e -Force -ErrorAction SilentlyContinue }
}
if (-not (Test-Path "$CS2Path\game\csgo_addons")) {
    $cands = @()
    try { $sp = (Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction Stop).SteamPath -replace '/', '\'; $cands += $sp
        $lf = Join-Path $sp "steamapps\libraryfolders.vdf"
        if (Test-Path $lf) { foreach ($m in [regex]::Matches((Get-Content $lf -Raw), '"path"\s+"([^"]+)"')) { $cands += ($m.Groups[1].Value -replace '\\\\', '\') } } } catch {}
    foreach ($d in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) { $cands += @("$($d.Root)Steam", "$($d.Root)SteamLibrary", "$($d.Root)Program Files (x86)\Steam") }
    foreach ($c in ($cands | Select-Object -Unique)) {
        $t = Join-Path $c "steamapps\common\Counter-Strike Global Offensive"
        if (Test-Path "$t\game\csgo_addons") { $CS2Path = $t; break }
    }
}
$GAME = "$CS2Path\game\csgo_addons\$Addon"
$CONTENT = "$CS2Path\content\csgo_addons\$Addon"
if (-not (Test-Path $S2V)) { Write-Host "Нет Source2Viewer-CLI: $S2V" -ForegroundColor Red; exit 1 }
if (-not (Test-Path $GAME)) { Write-Host "Нет аддона: $GAME" -ForegroundColor Red; exit 1 }

$OUT = "$env:USERPROFILE\tasher\diag"
Remove-Item $OUT -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $OUT | Out-Null
"CS2: $CS2Path`nАддон: $Addon`n" | Set-Content "$OUT\_info.txt" -Encoding UTF8

foreach ($n in $Names) {
    $dir = "$OUT\$n"; New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $files = @(Get-ChildItem $GAME -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match "weapons" -and $_.Name -match [regex]::Escape($n) })
    ($files | ForEach-Object { "{0,10}  {1}" -f $_.Length, $_.FullName.Substring($GAME.Length + 1) }) | Set-Content "$dir\_files.txt" -Encoding UTF8
    Write-Host "$n — файлов: $($files.Count)" -ForegroundColor Cyan
    foreach ($f in ($files | Where-Object { $_.Extension -in ".vmdl_c", ".vmesh_c", ".vmat_c" })) {
        $b = $f.BaseName + "_" + $f.Extension.TrimStart('.')
        Invoke-Native $S2V @("-i", $f.FullName) | Set-Content "$dir\$b.info.txt" -Encoding UTF8
        foreach ($blk in @("DATA", "RERL", "CTRL", "MRPH", "MDAT", "ASEQ", "AGRP")) {
            $t = Invoke-Native $S2V @("-i", $f.FullName, "--block", $blk)
            if ($t.Length -gt 400000) { $t = $t.Substring(0, 400000) + "`n...обрезано" }
            if ($t.Trim()) { $t | Set-Content "$dir\$b.$blk.txt" -Encoding UTF8 }
        }
    }
    # модель целиком в текстовом виде (vmdl), без сеток
    foreach ($f in ($files | Where-Object { $_.Extension -eq ".vmdl_c" })) {
        $t = Join-Path $env:TEMP "tasher_diag_dec"; Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force -Path $t | Out-Null
        $null = Invoke-Native $S2V @("-i", $f.FullName, "-o", $t, "-d")
        Get-ChildItem $t -Recurse -File -Include *.vmdl, *.vmat | ForEach-Object { Copy-Item $_.FullName "$dir\dec_$($_.Name).txt" -Force }
    }
    # исходник модели в content (если есть) — тоже текст
    Get-ChildItem $CONTENT -Recurse -File -Include *.vmdl, *.vmat -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match "weapons" -and $_.Name -match [regex]::Escape($n) } | ForEach-Object { Copy-Item $_.FullName "$dir\src_$($_.Name).txt" }
}
# записи weapons.vdata
$vd = "$CONTENT\scripts\weapons.vdata"
if (Test-Path $vd) {
    $L = Get-Content $vd -Encoding UTF8; $res = @()
    for ($i = 0; $i -lt $L.Count; $i++) {
        if ($L[$i] -match '^\s*(weapon_tasher_\w+|weapon_ak47)\s*=\s*$') {
            $d = 0; $j = $i + 1
            while ($j -lt $L.Count) { $d += ([regex]::Matches($L[$j], '\{')).Count - ([regex]::Matches($L[$j], '\}')).Count; if ($d -eq 0) { break }; $j++ }
            $res += $L[$i..$j]; $res += ""; $i = $j
        }
    }
    $res | Set-Content "$OUT\_vdata.txt" -Encoding UTF8
}
$zip = "$env:USERPROFILE\Desktop\tasher-diag.zip"
Remove-Item $zip -Force -ErrorAction SilentlyContinue
Compress-Archive -Path "$OUT\*" -DestinationPath $zip
Write-Host "`nГотово: $zip  (и папка $OUT)" -ForegroundColor Green
