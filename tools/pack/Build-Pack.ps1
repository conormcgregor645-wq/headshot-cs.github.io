# TASHER: собрать несколько аддонов Мастерской в один (TASHER Pack), чтобы игрок качал его при входе один раз.
#
# Что делает (только на твоём компьютере, сервер не трогает, исходные аддоны не меняет):
#   1. Показывает аддоны из csgo_addons и спрашивает, какие объединить (меню не бери — оно остаётся отдельным).
#   2. Копирует их исходники (content\csgo_addons\...) и уже собранные файлы (game\csgo_addons\...) в новый аддон.
#   3. Файлы звуковых событий (*.vsndevts) с одинаковым именем объединяет в один и компилирует заново.
#      Остальные совпадения по имени: берётся более свежий файл, список пишется в конце.
#
# Запуск (PowerShell, из папки со скриптом):
#   powershell -ExecutionPolicy Bypass -File .\Build-Pack.ps1
#   powershell -ExecutionPolicy Bypass -File .\Build-Pack.ps1 -From tasher_models,tasher_sounds   (без вопросов)
#     -Into    — имя нового аддона (по умолчанию tasher_pack)
#     -CS2Path — папка CS2, если она не в стандартном месте
# Повторный запуск пересобирает пак с нуля (старые файлы в tasher_pack удаляются).

param(
    [string[]]$From = @(),
    [string]$Into = "tasher_pack",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Stop"
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Say($ok, $msg) { if ($ok) { Write-Host "  OK  $msg" -ForegroundColor Green } else { Write-Host "  !!  $msg" -ForegroundColor Red } }
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    $o = [IO.Path]::GetTempFileName(); $e = [IO.Path]::GetTempFileName()
    try {
        $q = $Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
        Start-Process -FilePath $Exe -ArgumentList $q -NoNewWindow -Wait -RedirectStandardOutput $o -RedirectStandardError $e | Out-Null
        return ((Get-Content $o -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content $e -Raw -ErrorAction SilentlyContinue))
    } finally { Remove-Item $o, $e -Force -ErrorAction SilentlyContinue }
}

# CS2 не в стандартной папке — ищем по библиотекам Steam (реестр + libraryfolders.vdf) и по корням дисков
if (-not (Test-Path "$CS2Path\content\csgo_addons")) {
    $cands = @()
    try { $sp = (Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction Stop).SteamPath -replace '/', '\'; $cands += $sp
        $lf = Join-Path $sp "steamapps\libraryfolders.vdf"
        if (Test-Path $lf) { foreach ($m in [regex]::Matches((Get-Content $lf -Raw), '"path"\s+"([^"]+)"')) { $cands += ($m.Groups[1].Value -replace '\\\\', '\') } } } catch {}
    foreach ($d in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) { $cands += @("$($d.Root)Steam", "$($d.Root)SteamLibrary", "$($d.Root)Program Files (x86)\Steam", "$($d.Root)Program Files\Steam", "$($d.Root)Games\Steam") }
    foreach ($c in ($cands | Select-Object -Unique)) {
        $t = Join-Path $c "steamapps\common\Counter-Strike Global Offensive"
        if (Test-Path "$t\content\csgo_addons") { $CS2Path = $t; Write-Host "CS2 найдена: $CS2Path" -ForegroundColor DarkGray; break }
    }
}
$RC = "$CS2Path\game\bin\win64\resourcecompiler.exe"
$CROOT = "$CS2Path\content\csgo_addons"
$GROOT = "$CS2Path\game\csgo_addons"
Write-Host "`nTASHER: сборка одного аддона '$Into' из нескольких`n" -ForegroundColor Cyan
if (-not (Test-Path $CROOT)) { Say $false "не нашёл $CROOT — укажи -CS2Path"; exit 1 }
if (-not (Test-Path $RC)) { Say $false "нет resourcecompiler — поставь CS2 Workshop Tools (Steam → CS2 → Свойства → DLC)"; exit 1 }

# ---------------------------------------------------------------- какие аддоны берём
$all = @(Get-ChildItem $CROOT -Directory | Where-Object { $_.Name -ne $Into -and $_.Name -notmatch '^(addon_template|workshop_items)$' } | Select-Object -ExpandProperty Name)
if (-not $From.Count) {
    Write-Host "Аддоны на компьютере:"
    for ($i = 0; $i -lt $all.Count; $i++) {
        $g = Join-Path $GROOT $all[$i]
        $mb = 0; if (Test-Path $g) { $mb = [math]::Round(((Get-ChildItem $g -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) / 1MB) }
        Write-Host ("  {0,2}. {1}  ({2} МБ)" -f ($i + 1), $all[$i], $mb)
    }
    Write-Host "`nМеню НЕ выбирай — оно остаётся отдельным аддоном (часто обновляется, а пак тяжёлый)." -ForegroundColor Yellow
    $ans = Read-Host "Номера аддонов для пака через запятую (например 2,3)"
    $From = @($ans -split '[,\s]+' | Where-Object { $_ -match '^\d+$' } | ForEach-Object { $all[[int]$_ - 1] } | Where-Object { $_ })
}
# при запуске через powershell -File список приходит одной строкой "a,b" — разбиваем сами
$From = @($From | ForEach-Object { $_ -split '[,;\s]+' } | Where-Object { $_ -and $_ -ne $Into })
if ($From.Count -lt 2) { Say $false "нужно минимум два аддона"; exit 1 }
foreach ($a in $From) { if (-not (Test-Path (Join-Path $CROOT $a))) { Say $false "нет аддона '$a' в $CROOT"; exit 1 } }
if ($From | Where-Object { $_ -match 'menu' }) { Write-Warning "в списке есть меню — каждая правка меню заставит всех качать весь пак заново" }
Write-Host ("Объединяю: " + ($From -join ", ") + "  →  $Into`n")

# ---------------------------------------------------------------- копирование
$CDST = Join-Path $CROOT $Into; $GDST = Join-Path $GROOT $Into
foreach ($d in @($CDST, $GDST)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } ; New-Item -ItemType Directory -Force -Path $d | Out-Null }
# служебные файлы аддона не переносим: у пака свои
$skip = '^(addoninfo\.txt|publish_data\.txt|.*\.vpk|workshop_preview\..*)$'
$conflicts = New-Object System.Collections.Generic.List[string]
$sndev = @{}   # относительный путь .vsndevts -> список исходных файлов
function Copy-Tree([string]$src, [string]$dst, [bool]$isContent) {
    if (-not (Test-Path $src)) { return 0 }
    $src_name = Split-Path $src -Leaf
    $n = 0
    foreach ($f in Get-ChildItem $src -Recurse -File) {
        $rel = $f.FullName.Substring($src.Length + 1)
        if ($rel -notmatch '\\' -and $f.Name -match $skip) { continue }
        if ($rel -match '^(\.git|_bakeresourcecache|tools_thumbnail_cache)') { continue }
        $to = Join-Path $dst $rel
        if ($isContent -and $f.Extension -eq '.vsndevts') { if (-not $sndev[$rel]) { $sndev[$rel] = @() }; $sndev[$rel] += $f.FullName }
        if (Test-Path $to) {
            # одинаковый путь: берём более свежий файл (последняя сборка модели/материала/weapons.vdata)
            if ($f.Extension -notin @('.vsndevts', '.vsndevts_c') -and (Get-FileHash $to).Hash -ne (Get-FileHash $f.FullName).Hash) {
                if ($f.LastWriteTime -gt (Get-Item $to).LastWriteTime) { Copy-Item $f.FullName $to -Force; $conflicts.Add("$rel  <- $src_name (новее)") }
                else { $conflicts.Add("$rel  (оставлен прежний, он новее)") }
            }
            continue
        }
        New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
        Copy-Item $f.FullName $to; $n++
    }
    return $n
}
foreach ($a in $From) {
    $c = Copy-Tree (Join-Path $CROOT $a) $CDST $true
    $g = Copy-Tree (Join-Path $GROOT $a) $GDST $false
    Say $true "$a — исходников $c, собранных файлов $g"
}
# описание аддона для Workshop Manager
$info = Join-Path $CROOT "$($From[0])\addoninfo.txt"
if (Test-Path $info) { Copy-Item $info (Join-Path $CDST "addoninfo.txt") }

# ---------------------------------------------------------------- звуковые события: объединить одноимённые
foreach ($rel in $sndev.Keys) {
    $files = @($sndev[$rel])
    $dst = Join-Path $CDST $rel
    if ($files.Count -gt 1) {
        $head = $null; $bodies = @(); $names = @{}; $dups = @()
        foreach ($f in $files) {
            $t = [IO.File]::ReadAllText($f)
            $m = [regex]::Match($t, '^\s*(<!--.*?-->)?\s*\{', 'Singleline')
            if (-not $m.Success) { Say $false "не понял формат $f — оставил первый файл"; $bodies = $null; break }
            if (-not $head) { $head = $m.Groups[1].Value }
            $end = $t.LastIndexOf('}')
            $body = $t.Substring($m.Index + $m.Length, $end - ($m.Index + $m.Length))
            foreach ($k in [regex]::Matches($body, '(?m)^\s*"?([A-Za-z0-9_.\-]+)"?\s*=\s*\{')) { $nm = $k.Groups[1].Value; if ($names[$nm]) { $dups += $nm } else { $names[$nm] = 1 } }
            $bodies += $body.TrimEnd()
        }
        if ($bodies) {
            [IO.File]::WriteAllText($dst, ($head + "`r`n{" + ($bodies -join "`r`n") + "`r`n}`r`n"), $utf8)
            if ($dups.Count) { Write-Warning ("одинаковые звуковые события в разных аддонах (останется первое): " + (($dups | Select-Object -Unique) -join ", ")) }
            Say $true "звуки объединены: $rel ($($files.Count) файла)"
        }
    }
    # собрать заново: собранный файл в game\ должен соответствовать объединённому исходнику
    $outC = Join-Path $GDST ($rel + "_c")
    Remove-Item $outC -Force -ErrorAction SilentlyContinue
    $log = Invoke-Native $RC @("-i", $dst, "-f")
    if (Test-Path $outC) { Say $true "собран $rel" } else {
        ($log -split "`n" | Select-String 'ERROR|Error' | Select-Object -First 6) | Out-Host
        Say $false "не собрался $rel — пришли мне вывод выше"
    }
}

# ---------------------------------------------------------------- gameinfo.gi
# Workshop Manager пакует только папки из строк "include" в gameinfo.gi (обновление CS2 их стирает).
# Без них в пак не попадут звуки/оружие — пак выйдет в разы меньше папки.
$GI = "$CS2Path\game\csgo\gameinfo.gi"
if (Test-Path $GI) {
    foreach ($dir in (Get-ChildItem $GDST -Directory | Select-Object -ExpandProperty Name)) {
        $l = @(Get-Content $GI)
        if ($l -match ('"include"\s+"' + [regex]::Escape($dir) + '"')) { continue }
        $i = ($l | Select-String '"include"\s+"maps"\s*$' | Select-Object -First 1)
        if (-not $i) { Write-Warning "gameinfo.gi: не нашёл строку `"include`" `"maps`" — добавь `"include`" `"$dir`" сам"; continue }
        if (-not (Test-Path "$GI.tasher.bak")) { Copy-Item $GI "$GI.tasher.bak" }
        $n = $i.LineNumber - 1; $ind = $l[$n] -replace '"include".*$', ''
        [IO.File]::WriteAllLines($GI, [string[]](@($l[0..$n]) + "$ind`"include`"       `"$dir`"" + @($l[($n + 1)..($l.Count - 1)])), $utf8)
        Say $true "gameinfo.gi: добавил `"include`" `"$dir`""
    }
}

# ---------------------------------------------------------------- итог
if ($conflicts.Count) {
    Write-Warning ("одинаковые файлы с разным содержимым — взят более свежий: ")
    $conflicts | Select-Object -First 30 | ForEach-Object { Write-Host "     $_" }
}
$mb = [math]::Round(((Get-ChildItem $GDST -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB)
Write-Host "`nГотово: аддон '$Into', $mb МБ.`n" -ForegroundColor Cyan
Write-Host @"
Дальше:
  1. ПРОВЕРКА: CS2 Workshop Tools → аддон '$Into' → Launch. В консоли: map de_dust2,
     проверь модель персонажа (!menu на сервере не нужен: sv_cheats 1; ent_create / или просто посмотри в Asset Browser),
     звук: play <путь к звуку из пака>. Если что-то пропало — пришли скрин консоли.
  2. Workshop Manager → New → '$Into' → название «TASHER Pack», картинка, Public → Publish. Запомни ID из ссылки.
  3. На сервере (Claude на сервере):  bash /opt/tasher/server/deploy/pack-addon.sh <ID пака> <ID старых аддонов через пробел>
     Старые аддоны в Мастерской можно потом скрыть, но не удаляй их, пока пак не проверен в игре.
"@
