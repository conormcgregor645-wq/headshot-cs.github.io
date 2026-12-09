# TASHER: модель оружия видна со стороны, но не в руках.
# Причина: материалы модели собраны на шейдере csgo_weapon.vfx (он для скинов Valve), рабочие модели — на csgo_complex.vfx.
# Скрипт пересобирает такие материалы на csgo_complex.vfx прямо в аддоне (текстуры достаёт из уже собранных файлов).
#
# Запуск (PowerShell, из папки со скриптом):
#   powershell -ExecutionPolicy Bypass -File .\Fix-WeaponShader.ps1                 (Хина)
#   powershell -ExecutionPolicy Bypass -File .\Fix-WeaponShader.ps1 -Name miku      (другая модель)
#   powershell -ExecutionPolicy Bypass -File .\Fix-WeaponShader.ps1 -List           (только показать шейдеры всех моделей)

param(
    [string]$Name = "hina",
    [string]$Addon = "tasher_pack",
    [switch]$List,
    [string]$S2V = "$env:USERPROFILE\s2v\Source2Viewer-CLI.exe",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Continue"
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
$RC = "$CS2Path\game\bin\win64\resourcecompiler.exe"
$GAME = "$CS2Path\game\csgo_addons\$Addon"
$CONTENT = "$CS2Path\content\csgo_addons\$Addon"
foreach ($p in @($S2V, $RC, $GAME, $CONTENT)) { if (-not (Test-Path $p)) { Say $false "не найдено: $p"; exit 1 } }
Write-Host "`nTASHER: шейдеры материалов оружия в '$Addon'`n" -ForegroundColor Cyan

# все модели оружия -> их материалы и шейдеры
$mats = @{}
foreach ($m in (Get-ChildItem $GAME -Recurse -Filter *.vmdl_c | Where-Object { $_.FullName -match '\\weapons\\' })) {
    $rerl = Invoke-Native $S2V @("-i", $m.FullName, "--block", "RERL")
    $refs = @([regex]::Matches($rerl, 'm_pResourceName = "([^"]+\.vmat)"') | ForEach-Object { $_.Groups[1].Value })
    $line = @()
    foreach ($r in $refs) {
        $f = Join-Path $GAME (($r -replace '/', '\') + "_c")
        if (-not (Test-Path $f)) { $line += "$(Split-Path $r -Leaf)=НЕТ ФАЙЛА"; continue }
        $d = Invoke-Native $S2V @("-i", $f, "--block", "DATA")
        $sh = [regex]::Match($d, 'm_shaderName = "([^"]+)"').Groups[1].Value
        $line += "$(Split-Path $r -Leaf)=$sh"
        $mats[$f] = @{ Model = $m.BaseName; Shader = $sh; Data = $d; Path = $r }
    }
    $bad = ($line -match 'csgo_weapon').Count
    $col = $(if ($bad) { "Yellow" } else { "DarkGray" })
    Write-Host ("  {0,-28} {1}" -f $m.BaseName, ($line -join "  ")) -ForegroundColor $col
}
if ($List) { exit 0 }

$todo = @($mats.Keys | Where-Object { $mats[$_].Model -match [regex]::Escape($Name) -and $mats[$_].Shader -eq "csgo_weapon.vfx" })
if (-not $todo.Count) { Say $false "у моделей '$Name' нет материалов на csgo_weapon.vfx — нечего чинить"; exit 1 }
Write-Host "`nПересобираю материалы '$Name' на csgo_complex.vfx: $($todo.Count)" -ForegroundColor Cyan

$tmp = Join-Path $env:TEMP "tasher_shader"
function Num($v) { return ([double]$v).ToString("0.000000") }
foreach ($f in $todo) {
    $info = $mats[$f]; $d = $info.Data
    $vmatRel = $info.Path -replace '/', '\'
    $vmat = Join-Path $CONTENT $vmatRel
    New-Item -ItemType Directory -Force -Path (Split-Path $vmat) | Out-Null
    $out = New-Object System.Collections.Generic.List[string]
    $out.Add("// TASHER: пересобрано с csgo_weapon.vfx"); $out.Add("Layer0"); $out.Add("{"); $out.Add("`tshader `"csgo_complex.vfx`"")
    foreach ($m in [regex]::Matches($d, 'm_name = "([^"]+)"\s*m_nValue = (-?\d+)')) {
        $k = $m.Groups[1].Value; $v = $m.Groups[2].Value
        if ($k -like "F_*") { $out.Add("`t$k $v") } else { $out.Add("`t$k `"$v`"") }
    }
    foreach ($m in [regex]::Matches($d, 'm_name = "([^"]+)"\s*m_flValue = (-?[\d.eE+-]+)')) {
        $k = $m.Groups[1].Value; if ($k -match 'MetalnessTransition') { continue }
        $out.Add("`t$k `"$(Num $m.Groups[2].Value)`"")
    }
    foreach ($m in [regex]::Matches($d, 'm_name = "([^"]+)"\s*m_value = \[\s*([^\]]+)\]')) {
        $k = $m.Groups[1].Value; if ($k -match 'MetalnessRemap') { continue }
        $vals = ($m.Groups[2].Value -split ',' | ForEach-Object { Num $_.Trim() }) -join ' '
        $out.Add("`t$k `"[$vals]`"")
    }
    $texOk = $true
    foreach ($m in [regex]::Matches($d, 'm_name = "g_t([A-Za-z0-9]+)"\s*m_pValue = resource:"([^"]+)"')) {
        $param = "Texture" + $m.Groups[1].Value; $res = $m.Groups[2].Value
        if ($res -like "materials/default/*") { continue }
        $vtexC = Join-Path $GAME (($res -replace '/', '\') + "_c")
        if (-not (Test-Path $vtexC)) { $vtexC = Join-Path "$CS2Path\game\csgo" (($res -replace '/', '\') + "_c") }
        if (-not (Test-Path $vtexC)) { Say $false "нет текстуры $res"; $texOk = $false; continue }
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force -Path $tmp | Out-Null
        $null = Invoke-Native $S2V @("-i", $vtexC, "-o", $tmp, "-d")
        $img = Get-ChildItem $tmp -Recurse -File -Include *.png, *.tga, *.exr -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $img) { Say $false "не смог достать картинку из $res"; $texOk = $false; continue }
        $base = (Split-Path $res -Leaf) -replace '\.vtex$', '' -replace '_(png|tga|jpg|psd|exr)_[0-9a-f]+$', ''
        $pngRel = (Split-Path $res) + "\" + $base + $img.Extension
        $pngRel = $pngRel -replace '/', '\'
        $dst = Join-Path $CONTENT $pngRel
        New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
        Copy-Item $img.FullName $dst -Force
        $out.Add("`t$param `"$($pngRel -replace '\\', '/')`"")
    }
    $out.Add("}")
    [IO.File]::WriteAllText($vmat, ($out -join "`r`n") + "`r`n", $utf8)
    if (-not $texOk) { Say $false "$(Split-Path $vmat -Leaf): не все текстуры найдены, материал не трогаю"; continue }
    Copy-Item $f "$f.tasher.bak" -Force
    $log = Invoke-Native $RC @("-i", $vmat, "-f")
    $d2 = Invoke-Native $S2V @("-i", $f, "--block", "DATA")
    if ($d2 -match 'm_shaderName = "csgo_complex.vfx"') { Say $true "$(Split-Path $vmat -Leaf) пересобран" }
    else {
        ($log -split "`n" | Select-String 'ERROR|Error' | Select-Object -First 6) | Out-Host
        Copy-Item "$f.tasher.bak" $f -Force
        Say $false "$(Split-Path $vmat -Leaf) не собрался — вернул как было, пришли скрин"
    }
}
Write-Host @"

Дальше:
  1. Workshop Tools -> CS2 -> аддон '$Addon' -> Launch. В консоли:
     map de_dust2 ; sv_cheats 1 ; give weapon_ak47 ; ent_fire weapon_ak47 ChangeSubclass weapon_tasher_akhina
     затем slot3, потом slot1 — модель должна быть видна в руках.
  2. Если видна: Workshop Manager -> TASHER Pack -> Update.
"@
