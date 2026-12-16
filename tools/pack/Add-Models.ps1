# TASHER: добавить купленные модели персонажей (уже собранные файлы *_c) в аддон TASHER Pack.
#
# Что делает (только на твоём компьютере, сервер не трогает, исходную папку не меняет):
#   1. Берёт модели из списка ниже в папке «Загрузки\characters».
#   2. Сам находит всё, что нужно каждой модели: материалы, текстуры, эффекты, мимику — читает ссылки внутри файлов
#      и идёт по ним дальше, пока не соберёт всё. Встроенные файлы CS2 (их нет в папке) пропускает.
#   3. Копирует найденное в game\csgo_addons\tasher_pack с теми же путями (characters\models\...).
#   4. Печатает, чего не хватило, и общий размер.
# Дальше: Workshop Manager -> TASHER Pack -> Re-Upload (обновить).
#
# Запуск:  powershell -ExecutionPolicy Bypass -File .\Add-Models.ps1
#   -Src     — папка, где лежит characters (по умолчанию «Загрузки»)
#   -Into    — аддон (по умолчанию tasher_pack)
#   -CS2Path — папка CS2, если не в стандартном месте
# Важно: Build-Pack.ps1 пересобирает пак с нуля — после него этот скрипт нужно запустить ещё раз.

param(
    [string]$Src = "$HOME\Downloads",
    [string]$Into = "tasher_pack",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Stop"

# ключ на сервере -> модель (путь .vmdl внутри characters)
$Models = [ordered]@{
    "sancta"    = "characters/models/aquaz/hoshistar/aquaz_sancta/aquaz_sancta.vmdl"
    "lily"      = "characters/models/aquaz/hoshistar/aquaz_lily/aquaz_lily.vmdl"
    "dori"      = "characters/models/exg/ruiyiwelkin/dori/dori.vmdl"
    "mafuyu"    = "characters/models/mafuyu/mafuyu.vmdl"
    "limewitch" = "characters/models/exg/chrisan/lime_witch/lime_witch.vmdl"
    "limee"     = "characters/models/exg/chrisan/lime_e/lime_e.vmdl"
    "selestia2" = "characters/models/cs2ze/selestia/selestia.vmdl"
    "chiffon"   = "characters/models/exg/nimiki/chiffon_coaster/chiffon_coaster.vmdl"
    "rurune"    = "characters/models/exg/chrisan/rurune/rurune.vmdl"
}

function Say($ok, $msg) { if ($ok) { Write-Host "  OK  $msg" -ForegroundColor Green } else { Write-Host "  !!  $msg" -ForegroundColor Red } }

if (-not (Test-Path "$CS2Path\game\csgo_addons")) {
    $cands = @()
    try { $sp = (Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction Stop).SteamPath -replace '/', '\'; $cands += $sp
        $lf = Join-Path $sp "steamapps\libraryfolders.vdf"
        if (Test-Path $lf) { foreach ($m in [regex]::Matches((Get-Content $lf -Raw), '"path"\s+"([^"]+)"')) { $cands += ($m.Groups[1].Value -replace '\\\\', '\') } } } catch {}
    foreach ($d in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) { $cands += @("$($d.Root)Steam", "$($d.Root)SteamLibrary", "$($d.Root)Program Files (x86)\Steam", "$($d.Root)Program Files\Steam", "$($d.Root)Games\Steam") }
    foreach ($c in ($cands | Select-Object -Unique)) {
        $t = Join-Path $c "steamapps\common\Counter-Strike Global Offensive"
        if (Test-Path "$t\game\csgo_addons") { $CS2Path = $t; break }
    }
}
$Dest = "$CS2Path\game\csgo_addons\$Into"
Write-Host "`nTASHER: модели -> аддон '$Into'`n" -ForegroundColor Cyan
if (-not (Test-Path "$Src\characters")) { Say $false "нет папки $Src\characters — укажи -Src"; exit 1 }
if (-not (Test-Path $Dest)) { Say $false "нет аддона $Dest — сначала Build-Pack.ps1 (или укажи -Into / -CS2Path)"; exit 1 }
Write-Host "  CS2:   $CS2Path" -ForegroundColor DarkGray
Write-Host "  аддон: $Dest`n" -ForegroundColor DarkGray

# убранные модели: стереть из пака, чтобы не занимали место
foreach ($old in @("characters\models\exg\ruiyiwelkin\erika")) {
    if (Test-Path -LiteralPath "$Dest\$old") { Remove-Item -LiteralPath "$Dest\$old" -Recurse -Force; Write-Host "  убрано: $old" -ForegroundColor DarkGray }
}

# ссылки внутри собранных файлов: characters/... materials/... particles/... models/... с расширением ресурса
$re = [regex]'(?:characters|materials|particles|models)/[^\x00-\x1f"<>|*?:]*?\.(?:vmat|vtex|vpcf|vmdl|vmorf|vsnd|vsndevts)'
$latin = [Text.Encoding]::GetEncoding(28591)
$seen = @{}; $queue = New-Object System.Collections.Queue; $missing = @{}; $total = 0L; $count = 0
foreach ($k in $Models.Keys) { $queue.Enqueue(@($k, $Models[$k])) }
while ($queue.Count -gt 0) {
    $item = $queue.Dequeue(); $owner = $item[0]; $ref = $item[1].ToLowerInvariant()
    if ($seen.ContainsKey($ref)) { continue }
    $seen[$ref] = 1
    $file = Join-Path $Src (($ref -replace '/', '\') + "_c")
    if (-not (Test-Path -LiteralPath $file)) {
        if ($ref.StartsWith("characters/models/shared/") -or $ref.StartsWith("materials/") -or $ref.StartsWith("models/") -or $ref.StartsWith("particles/")) { continue } # встроено в CS2
        $missing[$ref] = $owner; continue
    }
    $to = Join-Path $Dest (($ref -replace '/', '\') + "_c")
    New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
    Copy-Item -LiteralPath $file -Destination $to -Force
    $len = (Get-Item -LiteralPath $file).Length; $total += $len; $count++
    if ($len -lt 30MB) {
        $text = $latin.GetString([IO.File]::ReadAllBytes($file))
        foreach ($m in $re.Matches($text)) { $queue.Enqueue(@($owner, $m.Value)) }
    }
}
foreach ($k in $Models.Keys) {
    $ok = Test-Path -LiteralPath (Join-Path $Dest (($Models[$k] -replace '/', '\') + "_c"))
    Say $ok "$k  ->  $($Models[$k])"
}
Write-Host ""
if ($missing.Count -gt 0) {
    Write-Host "Не нашлось (часть модели может быть с ошибочной текстурой):" -ForegroundColor Yellow
    foreach ($r in ($missing.Keys | Sort-Object)) { Write-Host "  [$($missing[$r])] $r" -ForegroundColor Yellow }
} else { Say $true "все файлы моделей на месте" }
# Workshop Manager пакует только папки из строк "include" в gameinfo.gi, а обновление CS2 их стирает.
# Без них в пак не попадают characters/models/weapons — Manager показывает ~41 МБ вместо всего пака.
$GI = "$CS2Path\game\csgo\gameinfo.gi"
if (Test-Path $GI) {
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    foreach ($dir in (Get-ChildItem $Dest -Directory | Where-Object { -not $_.Name.StartsWith("_") } | Select-Object -ExpandProperty Name)) {
        $l = @(Get-Content $GI)
        if ($l -match ('"include"\s+"' + [regex]::Escape($dir) + '"')) { continue }
        $i = ($l | Select-String '"include"\s+"maps"\s*$' | Select-Object -First 1)
        if (-not $i) { Say $false "gameinfo.gi: не нашёл строку `"include`" `"maps`" — добавь `"include`" `"$dir`" сам"; continue }
        if (-not (Test-Path "$GI.tasher.bak")) { Copy-Item $GI "$GI.tasher.bak" }
        $n = $i.LineNumber - 1; $ind = $l[$n] -replace '"include".*$', ''
        [IO.File]::WriteAllLines($GI, [string[]](@($l[0..$n]) + "$ind`"include`"       `"$dir`"" + @($l[($n + 1)..($l.Count - 1)])), $utf8)
        Say $true "gameinfo.gi: добавил `"include`" `"$dir`" (иначе Workshop Manager эту папку не зальёт)"
    }
} else { Say $false "нет $GI — проверь путь к CS2" }
$all = (Get-ChildItem $Dest -Recurse -File | Where-Object { $_.FullName -notmatch '\\_' } | Measure-Object Length -Sum)
Write-Host ("`nСкопировано файлов: {0}, размер: {1:N0} МБ" -f $count, ($total / 1MB)) -ForegroundColor Cyan
Write-Host ("Весь пак: {0} файлов, {1:N0} МБ — примерно столько должен показать Workshop Manager" -f $all.Count, ($all.Sum / 1MB)) -ForegroundColor Cyan
Write-Host "Дальше: ПЕРЕЗАПУСТИ Workshop Manager -> TASHER Pack -> Re-Upload. Потом на сервере — команда из сообщения Claude." -ForegroundColor Cyan
