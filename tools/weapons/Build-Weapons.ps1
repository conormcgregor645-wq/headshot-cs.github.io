# TASHER: свои модели оружия для аддона Мастерской.
#
# Что делает (всё на твоём компьютере, сервер не трогает):
#   1. Переносит модели оружия из распакованных архивов в аддон так, чтобы Workshop Manager их упаковал
#      (через CS2-AG2-Port: разбирает .vmdl_c в исходники и собирает заново внутри аддона).
#   2. Достаёт из игры свежий scripts/weapons.vdata и добавляет в конец записи weapon_tasher_<ключ>.
#      Каждая запись — копия того оружия, под чей скелет сделана модель (кукри → нож "526", Desert Eagle → "1"…),
#      с заменой только имени и пути к модели. Скелет берётся из самой модели — ошибиться нельзя.
#   3. Компилирует weapons.vdata в аддоне и печатает готовые команды для сервера (weapon-model-add.sh).
#
# Запуск (PowerShell, из папки со скриптом):
#   powershell -ExecutionPolicy Bypass -File .\Build-Weapons.ps1 -Source "C:\Users\<ты>\Desktop\weapons" -Addon <аддон>
#     -Source  — папка, где лежат распакованные архивы (внутри каждого — папка weapons\...)
#     -Addon   — имя аддона из csgo_addons (тот же, где модели игроков)
#     -Porter  — папка CS2-AG2-Port (если не нашлась сама)
#     -Compiled  — в -Source уже собранный пак (папки phase2, weapons, models, materials, particles с файлами *_c):
#                  копирует его в аддон как есть, без пересборки, и делает weapons.vdata для всех моделей оружия в аддоне
#     -VdataOnly — только пересобрать weapons.vdata (после обновления CS2), модели не трогать
#     -FixMaterials — только починить и пересобрать материалы уже перенесённых моделей
#
# ВАЖНО: weapons.vdata в аддоне заменяет игровой целиком. После крупного обновления CS2 (новые оружия, баланс)
# запусти с -VdataOnly и перезалей аддон — иначе в игре останутся старые параметры оружия.

param(
    [Parameter(Mandatory = $true)][string]$Addon,
    [string]$Source = "",
    [string]$Porter = "",
    [string]$S2V = "$env:USERPROFILE\s2v\Source2Viewer-CLI.exe",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive",
    [switch]$VdataOnly,
    [switch]$Compiled,
    [switch]$FixMaterials
)
$ErrorActionPreference = "Stop"
# числа в материалах — с точкой, при русской раскладке Windows иначе пишет "1,000000" и цвет ломается
[Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::InvariantCulture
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

# Материалы, пересобранные из .vmat_c: числа с запятой (русская Windows) ломают цвет — модель становится красной;
# у обводки (outliner) пропадает ссылка на её цветную текстуру. Чиним и компилируем каждый материал заново.
function Repair-WeaponMaterials {
    $root = "$CONTENT\weapons"
    if (-not (Test-Path $root)) { Say $false "в аддоне нет папки weapons — сначала перенеси модели"; return $false }
    $ok = 0; $bad = @()
    foreach ($v in (Get-ChildItem $root -Recurse -Filter *.vmat -ErrorAction SilentlyContinue)) {
        $t = [IO.File]::ReadAllText($v.FullName); $o = $t
        $t = [regex]::Replace($t, '(?m)^(\s*\w+\s+")(\[[^"]*)"', { param($m) $m.Groups[1].Value + ($m.Groups[2].Value -replace '(\d),(\d)', '$1.$2') + '"' })
        $t = [regex]::Replace($t, '(?m)^(\s*g_fl\w+\s+)(-?\d+),(\d+)\s*$', '$1$2.$3')
        if ($t -notmatch '(?m)^\s*TextureColor\s') {
            $comp = Get-ChildItem $v.DirectoryName -Filter "$($v.BaseName)_vmat_g_tcolor_*.png" -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($comp) {
                $rel = $comp.FullName.Substring($CONTENT.Length + 1) -replace '\\', '/'
                $i = $t.LastIndexOf('}')
                if ($i -gt 0) { $t = $t.Substring(0, $i) + "`tTextureColor `"$rel`"`r`n" + $t.Substring($i) }
            }
        }
        if ($t -ne $o) { [IO.File]::WriteAllText($v.FullName, $t, $utf8) }
        $log = Invoke-Native $RC @("-i", $v.FullName, "-f")
        if ($log -match 'ERROR: 0 compiled' -or $log -match 'RESOURCE COMPILE ERROR') { $bad += $v.Name } else { $ok++ }
    }
    if ($bad.Count) { Say $false ("материалы не собрались: " + ($bad -join ", ")) }
    Say ($ok -gt 0) "материалов пересобрано: $ok"
    return ($bad.Count -eq 0)
}

# ---------------------------------------------------------------- проверки
$RC = "$CS2Path\game\bin\win64\resourcecompiler.exe"
$PAK = "$CS2Path\game\csgo\pak01_dir.vpk"
$CONTENT = "$CS2Path\content\csgo_addons\$Addon"
$GAME = "$CS2Path\game\csgo_addons\$Addon"
Write-Host "`nTASHER: модели оружия -> аддон '$Addon'`n" -ForegroundColor Cyan
foreach ($p in @(@{p = $RC; n = "resourcecompiler (CS2 Workshop Tools)" }, @{p = $S2V; n = "Source2Viewer-CLI" }, @{p = $PAK; n = "pak01_dir.vpk" }, @{p = $CONTENT; n = "аддон в content\csgo_addons" })) {
    if (-not (Test-Path $p.p)) { Say $false "не найден $($p.n): $($p.p)"; exit 1 }
}
if ($FixMaterials) {
    Write-Host "Чиню материалы моделей оружия..." -ForegroundColor Cyan
    $null = Repair-WeaponMaterials
    Write-Host "Готово. Перезапусти CS2 через Workshop Tools и проверь цвета." -ForegroundColor Cyan
    exit 0
}
if (-not $VdataOnly) {
    if (-not $Source -or -not (Test-Path $Source)) { Say $false "укажи -Source — папку с распакованными архивами оружия"; exit 1 }
}
# Workshop Manager пакует только папки из строк "include" в gameinfo.gi; обновление CS2 эти строки стирает.
$GI = "$CS2Path\game\csgo\gameinfo.gi"
function Ensure-Include([string]$name) {
    $l = @(Get-Content $GI)
    if ($l -match ('"include"\s+"' + [regex]::Escape($name) + '"')) { return }
    $i = ($l | Select-String '"include"\s+"maps"\s*$' | Select-Object -First 1)
    if (-not $i) { Write-Warning "gameinfo.gi: не нашёл строку `"include`" `"maps`" — добавь `"include`" `"$name`" сам"; return }
    if (-not (Test-Path "$GI.tasher.bak")) { Copy-Item $GI "$GI.tasher.bak" }
    $n = $i.LineNumber - 1; $ind = $l[$n] -replace '"include".*$', ''
    [IO.File]::WriteAllLines($GI, [string[]](@($l[0..$n]) + "$ind`"include`"       `"$name`"" + @($l[($n + 1)..($l.Count - 1)])), $utf8)
    Say $true "gameinfo.gi: добавил `"include`" `"$name`" (копия: gameinfo.gi.tasher.bak)"
}
foreach ($n in @("characters", "weapons")) { Ensure-Include $n }

# ---------------------------------------------------------------- 1. модели
# Свои известные модели: имя файла -> ключ на сайте и название. Незнакомые получат ключ из имени файла.
$KNOWN = @{
    "blooming_rose_ag2"      = @("rose", "Нож «Роза»")
    "blue_tiger_talon_ag2"   = @("tigertalon", "Коготь «Синий тигр»")
    "energy_kukri_ag2"       = @("energykukri", "Энерго-кукри")
    "ai_sword1_cord_ag2"     = @("aisword", "AI-меч")
    "mind_eye_cord_ag2"      = @("mindeye", "Mind Eye")
    "neco_deagle_ag2"        = @("necodeagle", "Desert Eagle «Neco»")
    "sanic_mp5_ag2"          = @("sanicmp5", "MP5 «Sanic»")
    "this_is_fine_m4a4_ag2"  = @("thisisfine", "M4A4 «This is fine»")
    # пак из 20 моделей (01.12.2026)
    "sakuraaya_knife"        = @("sakura", "Нож «Сакура»")
    "ak104_laffey_ag2"       = @("aklaffey", "AK «Laffey»")
    "ak104_vodka_ag2"        = @("akvodka", "AK «Vodka»")
    "ak103_hina_ag2"         = @("akhina", "AK «Hina»")
    "bayonet_prs_ag2"        = @("bayonetprs", "Штык-нож «Сакура»")
    "glock_doro_ag2"         = @("glockdoro", "Glock «Doro»")
    "karambit_mfsn_ag2"      = @("karambitmfsn", "Керамбит «Ночь»")
    "mp9_jxl_ag2"            = @("mp9jxl", "MP9 «Неон»")
    "baiyuxiubi"             = @("karambitjade", "Керамбит «Нефрит»")
    "bkh_m4a1_ag2"           = @("m4ice", "M4 «Лёд»")
    "bkh_mp9_ag2"            = @("mp9ice", "MP9 «Лёд»")
    "huoche_negev_ag2"       = @("negevexpress", "Negev «Экспресс»")
    "baisi_m9_ag2"           = @("m9pink", "M9 «Розовый»")
    "bkh_bayonet_ag2"        = @("bayonetice", "Штык-нож «Лёд»")
    "bkh_butterfly_ag2"      = @("butterflyice", "Бабочка «Лёд»")
    "mari_deagle_ag2"        = @("deaglemari", "Desert Eagle «Mari»")
    "miku_mp7_ag2"           = @("mp7miku", "MP7 «Miku»")
    "miyu_mp5_ag2"           = @("mp5miyu", "MP5 «Miyu»")
    "miyu_usp_ag2"           = @("uspmiyu", "USP-S «Miyu»")
    "reimu_m4a1_ag2"         = @("m4reimu", "M4 «Reimu»")
}

# какие модели берём: из -Source, а при -VdataOnly — уже собранные в аддоне
# Готовый (собранный) пак: копируем как есть в аддон. Путь модели в игре — где лежит файл, а не имя внутри модели.
if ($Compiled) {
    Write-Host "`n1. Копирую собранный пак в аддон..." -ForegroundColor Cyan
    foreach ($dir in (Get-ChildItem $Source -Directory)) {
        Copy-Item $dir.FullName -Destination $GAME -Recurse -Force
        Say $true "$($dir.Name) -> $GAME\$($dir.Name)"
        Ensure-Include $dir.Name
    }
}
$models = @()
$fromGame = ($VdataOnly -or $Compiled)
$scanDir = $(if ($fromGame) { $GAME } else { $Source })
foreach ($f in (Get-ChildItem $scanDir -Recurse -Filter *.vmdl_c -ErrorAction SilentlyContinue)) {
    if ($fromGame) {
        # модели в аддоне: путь = где лежит файл; берём только оружие (…/weapons/…), модели игроков пропускаем
        $path = ($f.FullName.Substring($GAME.Length + 1) -replace '\\', '/') -replace '_c$', ''
        if ($path -notmatch '(^|/)weapons/') { continue }
        $d = Invoke-Native $S2V @("-i", $f.FullName, "--block", "DATA")
    } else {
        $d = Invoke-Native $S2V @("-i", $f.FullName, "--block", "DATA")
        $mn = [regex]::Match($d, 'm_name\s*=\s*"([^"]+)"')
        if (-not $mn.Success) { continue }
        $path = $mn.Groups[1].Value -replace '\\', '/'
        if ($path -notlike "weapons/*") { continue }
        if ($path -notmatch '\.vmdl$') { $path += ".vmdl" }
    }
    $rerl = Invoke-Native $S2V @("-i", $f.FullName, "--block", "RERL")
    $sk = [regex]::Match($rerl + "`n" + $d, 'animation/skeletons/weapons/[a-z0-9_]+\.vnmskel')
    $models += [pscustomobject]@{ File = $f.FullName; Path = $path; Name = [IO.Path]::GetFileNameWithoutExtension($path); Skel = $(if ($sk.Success) { $sk.Value } else { "" }) }
}
$models = @($models | Sort-Object Path -Unique)
if (-not $models.Count) { Say $false "не нашёл ни одной модели оружия (weapons/....vmdl_c) в $scanDir"; exit 1 }
Write-Host "Нашёл моделей оружия: $($models.Count)" -ForegroundColor DarkGray
foreach ($m in $models) {
    if (-not $m.Skel) { Write-Warning "$($m.Name): в модели нет скелета AnimGraph2 (старая модель) — пропускаю, в CS2 она работать не будет" }
}
$models = @($models | Where-Object { $_.Skel })
if (-not $models.Count) { exit 1 }

if (-not $VdataOnly -and -not $Compiled) {
    # CS2-AG2-Port умеет разбирать и собирать модели, но берёт только модели игроков и переделывает анимации.
    # Делаем его копию для оружия: берём любые модели из weapons/ и пропускаем шаг переделки (они уже AnimGraph2).
    if (-not $Porter) {
        $cand = Get-ChildItem "$env:USERPROFILE\Desktop", "$env:USERPROFILE\Downloads", "$env:USERPROFILE\Documents", "$env:USERPROFILE" -Recurse -Depth 3 -Filter Port-Model.ps1 -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cand) { $Porter = $cand.DirectoryName }
    }
    if (-not $Porter -or -not (Test-Path "$Porter\Port-Model.ps1")) { Say $false "не нашёл CS2-AG2-Port (Port-Model.ps1). Укажи папку: -Porter `"C:\...\CS2-AG2-Port`""; exit 1 }
    $pm = [IO.File]::ReadAllText("$Porter\Port-Model.ps1")
    $a1 = '        # A player model has a full body skeleton.'
    $b1 = 'if (-not $hasBody) { $skipped += "$name ($($bones.Count) bones, no body skeleton)"; continue }'
    $a2 = '        # Already ported? Say so plainly'
    $b2 = '        # 4. compile'
    $i1 = $pm.IndexOf($a1); $j1 = $pm.IndexOf($b1); $i2 = $pm.IndexOf($a2); $j2 = $pm.IndexOf($b2)
    if ($i1 -lt 0 -or $j1 -lt $i1 -or $i2 -lt 0 -or $j2 -lt $i2) { Say $false "эта версия CS2-AG2-Port не подходит (не нашёл нужные места в Port-Model.ps1). Скачай свежую или напиши мне."; exit 1 }
    $pm = $pm.Substring(0, $i1) + '        if ($intern -notlike "weapons/*") { $skipped += "$name (не оружие)"; continue }' + $pm.Substring($j1 + $b1.Length)
    $i2 = $pm.IndexOf($a2); $j2 = $pm.IndexOf($b2)
    $pm = $pm.Substring(0, $i2) + "        # оружие уже в AnimGraph2 — переделка не нужна`r`n" + $pm.Substring($j2)
    # Fix-Materials выкидывает ссылки на текстуры *_vmat_g_* (у моделей игроков это лишнее), а у оружия так
    # называется основной цвет — без него модель красная. Оставляем такие ссылки, если картинка есть рядом.
    $fm = [IO.File]::ReadAllText("$Porter\Fix-Materials.ps1")
    $d1 = "if (`$line -match '_vmat_g_')"
    $di = $fm.IndexOf($d1); $dj = $(if ($di -ge 0) { $fm.IndexOf("continue }", $di) } else { -1 })
    if ($di -lt 0 -or $dj -lt 0 -or $pm.IndexOf('Join-Path $here "Fix-Materials.ps1"') -lt 0) { Say $false "эта версия CS2-AG2-Port не подходит (Fix-Materials.ps1). Напиши мне."; exit 1 }
    $keep = 'if ($line -match ''_vmat_g_'') { $ref = [regex]::Match($line, ''"([^"]*_vmat_g_[^"]*)"''); if (-not ($ref.Success -and (Test-Path (Join-Path $MaterialsDir (Split-Path $ref.Groups[1].Value -Leaf))))) { $dropped++; continue } }'
    $fm = $fm.Substring(0, $di) + $keep + $fm.Substring($dj + "continue }".Length)
    [IO.File]::WriteAllText("$Porter\Fix-Materials.weapon.gen.ps1", $fm, (New-Object System.Text.UTF8Encoding($true)))
    $pm = $pm.Replace('Join-Path $here "Fix-Materials.ps1"', 'Join-Path $here "Fix-Materials.weapon.gen.ps1"')
    $pm = $pm.Replace('$ErrorActionPreference = "Stop"', '$ErrorActionPreference = "Stop"; [Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::InvariantCulture')
    $gen = "$Porter\Port-Weapon.gen.ps1"
    [IO.File]::WriteAllText($gen, $pm, (New-Object System.Text.UTF8Encoding($true)))

    Write-Host "`n1. Переношу модели в аддон (это несколько минут)..." -ForegroundColor Cyan
    & powershell -ExecutionPolicy Bypass -File $gen -Source $Source -All -Force -Addon $Addon -S2V $S2V -CS2Path $CS2Path | Out-Host
    $fail = @()
    foreach ($m in $models) {
        $out = "$GAME\" + ($m.Path -replace '/', '\') + "_c"
        if (Test-Path $out) { Say $true "$($m.Name) собрана в аддоне" } else { Say $false "$($m.Name) не собралась — смотри лог выше"; $fail += $m.Name }
    }
    $models = @($models | Where-Object { $fail -notcontains $_.Name })
    if (-not $models.Count) { exit 1 }
    $null = Repair-WeaponMaterials
}

# ---------------------------------------------------------------- 2. weapons.vdata
Write-Host "`n2. Собираю weapons.vdata из текущей версии игры..." -ForegroundColor Cyan
$tmp = Join-Path $env:TEMP "tasher_vdata"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$null = Invoke-Native $S2V @("-i", $PAK, "-o", $tmp, "-f", "scripts/weapons.vdata_c", "-d")
$src = Get-ChildItem $tmp -Recurse -Filter weapons.vdata -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $src) { Say $false "Source2Viewer не смог достать scripts/weapons.vdata из игры"; exit 1 }
$text = [IO.File]::ReadAllText($src.FullName, [Text.Encoding]::UTF8) -replace "`r`n", "`n"
$L = $text -split "`n"

# ---------------------------------------------------------------- 2a. items_game: описания предметов
# Одной записи в weapons.vdata мало: игра берёт класс оружия из items_game.txt. Для каждого нового оружия
# копируем блок предмета и его префаб (шаблон — стандартное оружие с тем же именем) под weapon_tasher_<ключ>.
$igDir = Join-Path $env:TEMP "tasher_items"
Remove-Item $igDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $igDir | Out-Null
$null = Invoke-Native $S2V @("-i", $PAK, "-o", $igDir, "-f", "scripts/items/items_game.txt", "-d")
$igSrc = Get-ChildItem $igDir -Recurse -Filter items_game.txt -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $igSrc) { Say $false "Source2Viewer не смог достать scripts/items/items_game.txt из игры"; exit 1 }
$IL = ([IO.File]::ReadAllText($igSrc.FullName, [Text.Encoding]::UTF8) -replace "`r`n", "`n") -split "`n"

function Get-Close([string[]]$A, [int]$open) {
    $d = 0
    for ($q = $open; $q -lt $A.Count; $q++) {
        $d += ([regex]::Matches($A[$q], '\{')).Count - ([regex]::Matches($A[$q], '\}')).Count
        if ($d -eq 0) { return $q }
    }
    return -1
}
function Get-Children([string[]]$A, [int]$open, [int]$close) {
    # ключи верхнего уровня внутри блока: имя -> @(строка ключа, строка закрытия); open = строка с «{»
    $res = @{}; $d = 0; $q = $open + 1
    while ($q -lt $close) {
        $t = $A[$q].Trim()
        if ($d -eq 0 -and $t -match '^"([^"]+)"$' -and ($q + 1) -lt $close -and $A[$q + 1].Trim() -eq '{') {
            $e = Get-Close $A ($q + 1)
            $res[$Matches[1]] = @($q, $e)
            $q = $e + 1; continue
        }
        $d += ([regex]::Matches($A[$q], '\{')).Count - ([regex]::Matches($A[$q], '\}')).Count
        $q++
    }
    return $res
}
$root = Get-Children $IL -1 $IL.Count
if (-not $root.ContainsKey('items_game')) { Say $false "в items_game.txt нет блока items_game"; exit 1 }
$rb = $root['items_game']
$top = Get-Children $IL ($rb[0] + 1) $rb[1]
if (-not ($top.ContainsKey('items') -and $top.ContainsKey('prefabs'))) { Say $false "в items_game.txt нет items или prefabs"; exit 1 }
# В items_game.txt разделы items и prefabs встречаются по нескольку раз (основной и добавки к событиям).
# Ищем по всем, новые записи вставляем в самый большой раздел.
function Get-AllBlocks([string[]]$A, [int]$open, [int]$close, [string]$name) {
    $res = @(); $d = 0; $q = $open + 1
    while ($q -lt $close) {
        $t = $A[$q].Trim()
        if ($d -eq 0 -and $t -match '^"([^"]+)"$' -and ($q + 1) -lt $close -and $A[$q + 1].Trim() -eq '{') {
            $e = Get-Close $A ($q + 1)
            if ($Matches[1] -eq $name) { $res += ,@($q, $e) }
            $q = $e + 1; continue
        }
        $d += ([regex]::Matches($A[$q], '\{')).Count - ([regex]::Matches($A[$q], '\}')).Count
        $q++
    }
    return ,$res
}
function Merge-Sections([string]$name, [ref]$biggest) {
    $all = @{}; $best = $null; $bestN = -1
    foreach ($b in (Get-AllBlocks $IL ($rb[0] + 1) $rb[1] $name)) {
        $ch = Get-Children $IL ($b[0] + 1) $b[1]
        foreach ($kv in $ch.GetEnumerator()) { if (-not $all.ContainsKey($kv.Key)) { $all[$kv.Key] = $kv.Value } }
        if ($ch.Count -gt $bestN) { $bestN = $ch.Count; $best = $b }
    }
    $biggest.Value = $best
    return $all
}
$itemsR = $null; $prefR = $null
$itemEntries = Merge-Sections 'items' ([ref]$itemsR)
$prefEntries = Merge-Sections 'prefabs' ([ref]$prefR)
Write-Host ("items_game: предметов " + $itemEntries.Count + ", префабов " + $prefEntries.Count + "; вставка в items " + $itemsR[0] + ".." + $itemsR[1] + ", prefabs " + $prefR[0] + ".." + $prefR[1]) -ForegroundColor DarkGray
$usedKeys = @{}
foreach ($k in $itemEntries.Keys) { $usedKeys[$k] = $true }
$nextKey = 60000
function Next-ItemKey {
    while ($usedKeys.ContainsKey("$script:nextKey")) { $script:nextKey++ }
    $k = $script:nextKey; $usedKeys["$k"] = $true; $script:nextKey++
    return $k
}
function Find-Item([string]$name) {
    foreach ($kv in $itemEntries.GetEnumerator()) {
        $r = $kv.Value
        $t = ($IL[$r[0]..$r[1]] -join "`n")
        if ($t -match ('"name"\s+"' + [regex]::Escape($name) + '"')) { return ,$r }
    }
    return $null
}
$newItemLines = New-Object System.Collections.Generic.List[string]
$newPrefLines = New-Object System.Collections.Generic.List[string]
$igAdded = 0
function Add-ItemClone([string]$baseName, [string]$vd, [int]$newKey) {
    $hit = Find-Item $baseName
    if (-not $hit) { return $false }
    $entry = @($IL[$hit[0]..$hit[1]])
    $pm = [regex]::Match(($entry -join "`n"), '"prefab"\s+"([^"]+)"')
    if (-not $pm.Success -or -not $prefEntries.ContainsKey($pm.Groups[1].Value)) { return $false }
    $pr = $prefEntries[$pm.Groups[1].Value]
    $pref = @($IL[$pr[0]..$pr[1]])
    # блок предмета: новый номер, имя и префаб; поля стартового слота убираем, чтобы не менять набор оружия по умолчанию
    $ind = [regex]::Match($entry[0], '^\s*').Value
    $out = New-Object System.Collections.Generic.List[string]
    $out.Add($ind + '"' + $newKey + '"')
    for ($q = 1; $q -lt $entry.Count; $q++) {
        $x = $entry[$q]
        if ($x -match '^\s*"flexible_loadout_(slot|default)"') { continue }
        $x = $x -replace '^(\s*"name"\s+)"[^"]*"', ('${1}"' + $vd + '"')
        $x = $x -replace '^(\s*"prefab"\s+)"[^"]*"', ('${1}"' + $vd + '_prefab"')
        $out.Add($x)
    }
    # префаб: новое имя и класс оружия
    $pInd = [regex]::Match($pref[0], '^\s*').Value
    $pOut = New-Object System.Collections.Generic.List[string]
    $pOut.Add($pInd + '"' + $vd + '_prefab"')
    for ($q = 1; $q -lt $pref.Count; $q++) {
        $pOut.Add(($pref[$q] -replace '^(\s*"item_class"\s+)"[^"]*"', ('${1}"' + $vd + '"')))
    }
    foreach ($x in $out) { $newItemLines.Add($x) }
    foreach ($x in $pOut) { $newPrefLines.Add($x) }
    return $true
}

# записи верхнего уровня: имя (в т.ч. в кавычках, "526") -> строки начала и конца
$blocks = [ordered]@{}
$depth = 0; $i = 0
while ($i -lt $L.Count) {
    $s = $L[$i].Trim()
    if ($depth -eq 1 -and $i + 1 -lt $L.Count -and $L[$i + 1].Trim() -eq '{') {
        $mm = [regex]::Match($s, '^"?([A-Za-z0-9_]+)"?\s*=\s*$')
        if ($mm.Success) {
            $dd = 0; $j = $i + 1
            while ($j -lt $L.Count) {
                $dd += ([regex]::Matches($L[$j], '\{')).Count - ([regex]::Matches($L[$j], '\}')).Count
                if ($dd -eq 0) { break }
                $j++
            }
            $blocks[$mm.Groups[1].Value] = @($i, $j)
            $i = $j + 1; continue
        }
    }
    $depth += ([regex]::Matches($L[$i], '\{')).Count - ([regex]::Matches($L[$i], '\}')).Count
    $i++
}
if ($blocks.Count -lt 50) { Say $false "weapons.vdata разобран неправильно (записей: $($blocks.Count)) — напиши мне, приложи файл $($src.FullName)"; exit 1 }
function Field($key, $name) {
    $r = $blocks[$key]; $t = ($L[$r[0]..$r[1]] -join "`n")
    $m = [regex]::Match($t, "(?m)^\s*$name\s*=\s*(?:resource_name:)?`"([^`"]+)`"")
    if ($m.Success) { return $m.Groups[1].Value } else { return "" }
}

$added = @(); $cmds = @()
$lastClose = -1
for ($k = $L.Count - 1; $k -ge 0; $k--) { if ($L[$k].Trim() -eq '}') { $lastClose = $k; break } }
$newLines = New-Object System.Collections.Generic.List[string]
foreach ($m in $models) {
    # шаблон: запись оружия с тем же скелетом; номерная ("526", "1") — сразу даёт номер предмета
    $cands = @($blocks.Keys | Where-Object { $_ -notlike "*_prefab" -and $_ -notlike "weapon_tasher_*" -and (Field $_ "m_szAnimSkeleton") -eq $m.Skel })
    $tpl = @($cands | Where-Object { $_ -match '^\d+$' } | Sort-Object { [int]$_ }) | Select-Object -First 1
    if (-not $tpl) { $tpl = $cands | Select-Object -First 1 }
    if (-not $tpl) { Write-Warning "$($m.Name): в игре нет оружия со скелетом $($m.Skel) — пропускаю"; continue }
    $baseName = Field $tpl "m_szName"
    # номера предметов: в новых версиях игры записи названы по имени, а не номером — берём из таблицы
    $DEFS = @{ weapon_deagle = 1; weapon_elite = 2; weapon_fiveseven = 3; weapon_glock = 4; weapon_ak47 = 7; weapon_aug = 8; weapon_awp = 9; weapon_famas = 10; weapon_g3sg1 = 11; weapon_galilar = 13; weapon_m249 = 14; weapon_m4a1 = 16; weapon_mac10 = 17; weapon_p90 = 19; weapon_mp5sd = 23; weapon_ump45 = 24; weapon_xm1014 = 25; weapon_bizon = 26; weapon_mag7 = 27; weapon_negev = 28; weapon_sawedoff = 29; weapon_tec9 = 30; weapon_hkp2000 = 32; weapon_mp7 = 33; weapon_mp9 = 34; weapon_nova = 35; weapon_p250 = 36; weapon_scar20 = 38; weapon_sg556 = 39; weapon_ssg08 = 40; weapon_m4a1_silencer = 60; weapon_usp_silencer = 61; weapon_cz75a = 63; weapon_revolver = 64; weapon_bayonet = 500; weapon_knife_css = 503; weapon_knife_flip = 505; weapon_knife_gut = 506; weapon_knife_karambit = 507; weapon_knife_m9_bayonet = 508; weapon_knife_tactical = 509; weapon_knife_falchion = 512; weapon_knife_survival_bowie = 514; weapon_knife_butterfly = 515; weapon_knife_push = 516; weapon_knife_cord = 517; weapon_knife_canis = 518; weapon_knife_ursus = 519; weapon_knife_gypsy_jackknife = 520; weapon_knife_outdoor = 521; weapon_knife_stiletto = 522; weapon_knife_widowmaker = 523; weapon_knife_skeleton = 525; weapon_knife_kukri = 526 }
    $def = $(if ($tpl -match '^\d+$') { [int]$tpl } elseif ($DEFS.ContainsKey($baseName)) { $DEFS[$baseName] } else { 0 })
    if (-not $def) { $num = @($blocks.Keys | Where-Object { $_ -match '^\d+$' -and (Field $_ "m_szName") -eq $baseName }) | Select-Object -First 1; if ($num) { $def = [int]$num } }
    $gear = Field $tpl "m_GearSlot"
    $isKnife = ($baseName -match 'knife|bayonet') -or ($gear -eq "GEAR_SLOT_KNIFE")
    $kind = $(if ($isKnife) { "knife" } elseif ($gear -eq "GEAR_SLOT_PISTOL") { "pistol" } else { "gun" })

    $key = $null; $title = $null
    if ($KNOWN.ContainsKey($m.Name)) { $key = $KNOWN[$m.Name][0]; $title = $KNOWN[$m.Name][1] }
    else { $key = (($m.Name -replace '_ag2$', '') -replace '[^a-z0-9]', ''); if ($key.Length -gt 16) { $key = $key.Substring(0, 16) }; $title = $m.Name }
    $vd = "weapon_tasher_$key"
    if ($blocks.Contains($vd)) { Write-Warning "$vd уже есть в игровом файле — пропускаю"; continue }

    # копия записи-шаблона: другое имя и путь к модели, всё остальное (анимации, звуки, урон) как у шаблона
    $r = $blocks[$tpl]
    $blk = @($L[$r[0]..$r[1]])
    $indent = [regex]::Match($blk[0], '^\s*').Value
    $blk[0] = "$indent$vd = "
    $modelSet = $false; $nameSet = $false
    for ($q = 1; $q -lt $blk.Count; $q++) {
        if (-not $nameSet -and $blk[$q] -match '^\s*m_szName\s*=') { $blk[$q] = ($blk[$q] -replace '=\s*".*$', "= `"$vd`""); $nameSet = $true }
        elseif ($blk[$q] -match '^\s*(m_szWorldModel|m_szModel_AG2)\s*=\s*resource_name:') { $blk[$q] = ($blk[$q] -replace 'resource_name:".*$', "resource_name:`"$($m.Path)`""); $modelSet = $true }
    }
    if (-not $modelSet) { Write-Warning "$($m.Name): в записи $tpl нет поля модели (m_szWorldModel) — формат игры изменился, напиши мне"; continue }
    if (-not $nameSet) { $blk = @($blk[0], $blk[1], "$indent    m_szName = `"$vd`"") + $blk[2..($blk.Count - 1)] }
    # описание предмета в items_game (без него give не выдаёт оружие)
    $itemKey = Next-ItemKey
    if (-not (Add-ItemClone $baseName $vd $itemKey)) { Write-Warning "$($m.Name): в items_game нет предмета '$baseName' или его префаба — пропускаю"; continue }
    $igAdded++
    $def = $itemKey
    foreach ($x in $blk) { $newLines.Add($x) }
    $added += [pscustomobject]@{ Model = $m.Name; Vdata = $vd; Template = "$tpl ($baseName)"; Def = $def; Kind = $kind }
    $srvBase = $(if ($isKnife) { "weapon_knife" } else { $baseName })
    $cmds += "NORESTART=1 bash /opt/tasher/server/deploy/weapon-model-add.sh $key `"$title`" $kind $srvBase $vd $($m.Path) $def"
}
if ($newItemLines.Count) {
    # вставляем перед закрывающими скобками разделов; начинаем с конца, чтобы номера строк не сдвинулись
    $ins = @(
        [pscustomobject]@{ At = $itemsR[1]; Lines = $newItemLines.ToArray() },
        [pscustomobject]@{ At = $prefR[1]; Lines = $newPrefLines.ToArray() }
    ) | Sort-Object -Property At -Descending
    $IL2 = New-Object System.Collections.Generic.List[string]
    $IL2.AddRange([string[]]$IL)
    foreach ($op in $ins) { $IL2.InsertRange($op.At, [string[]]$op.Lines) }
    $igOut = ($IL2 -join "`r`n")
    $igBal = ([regex]::Matches($igOut, '\{')).Count - ([regex]::Matches($igOut, '\}')).Count
    if ($igBal -ne 0) { Say $false "items_game: скобки не сходятся ($igBal) — ничего не записал"; exit 1 }
    foreach ($dir in @("$CONTENT\scripts\items", "$GAME\scripts\items")) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        [IO.File]::WriteAllText((Join-Path $dir "items_game.txt"), $igOut, $utf8)
    }
    Say $true "items_game.txt: добавлено предметов: $igAdded -> $GAME\scripts\items\items_game.txt"
}
if (-not $added.Count) { Say $false "ни одной записи не добавлено"; exit 1 }

$outL = New-Object System.Collections.Generic.List[string]
for ($q = 0; $q -lt $lastClose; $q++) { $outL.Add($L[$q]) }
foreach ($x in $newLines) { $outL.Add($x) }
for ($q = $lastClose; $q -lt $L.Count; $q++) { $outL.Add($L[$q]) }
$final = ($outL -join "`r`n")
# скобки должны сойтись
$bal = ([regex]::Matches($final, '\{')).Count - ([regex]::Matches($final, '\}')).Count
if ($bal -ne 0) { Say $false "ошибка сборки: скобки не сходятся ($bal) — ничего не записал"; exit 1 }

New-Item -ItemType Directory -Force -Path "$CONTENT\scripts" | Out-Null
$vdSrc = "$CONTENT\scripts\weapons.vdata"
[IO.File]::WriteAllText($vdSrc, $final, $utf8)
# исходник в game\ мешает: игра берёт его вместо собранного
Remove-Item "$GAME\scripts\weapons.vdata" -Force -ErrorAction SilentlyContinue
$outC = "$GAME\scripts\weapons.vdata_c"
# старый собранный файл убираем: компилятор может посчитать его актуальным и ничего не собрать
Remove-Item $outC -Force -ErrorAction SilentlyContinue
$log = Invoke-Native $RC @("-i", $vdSrc, "-f")
Set-Content (Join-Path $env:TEMP "tasher_vdata_compile.log") -Value $log
if (-not (Test-Path $outC)) {
    ($log -split "`n" | Select-String 'ERROR|Error' | Select-Object -First 8) | Out-Host
    Say $false "weapons.vdata не скомпилировался — лог: $env:TEMP\tasher_vdata_compile.log"; exit 1
}
Say $true "weapons.vdata собран: $outC"

# ---------------------------------------------------------------- 3. итог
Write-Host "`nДобавлено записей: $($added.Count)" -ForegroundColor Cyan
$added | Format-Table Model, Vdata, Template, Def, Kind -AutoSize | Out-Host
$cmdFile = "$env:USERPROFILE\Desktop\tasher-weapons-commands.txt"
($cmds + "systemctl restart cs2") -join "`n" | Set-Content $cmdFile -Encoding UTF8
Write-Host @"
Дальше:
  1. ПРОВЕРКА У СЕБЯ (обязательно, до сервера): Workshop Tools -> запусти CS2 с аддоном '$Addon',
     в консоли:  map de_dust2  ->  sv_cheats 1  ->  give $($added[0].Vdata)
     Должна появиться модель от первого лица и со стороны (thirdperson). Проверь так каждую запись.
     Если игра падает при загрузке карты — НЕ заливай, пришли мне скрин консоли.
  2. Workshop Manager -> аддон -> Update (загрузка должна вырасти на размер моделей).
  3. Команды для сервера сохранены в: $cmdFile
     (передай их серверу вместе с перезапуском).
"@
