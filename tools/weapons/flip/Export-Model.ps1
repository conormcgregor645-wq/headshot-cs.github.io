# TASHER: выгрузить модель оружия из аддона в исходники (для починки). Ничего не меняет.
# Запуск: powershell -ExecutionPolicy Bypass -File .\Export-Model.ps1 -Name karambit_mfsn
param(
    [string]$Name = "karambit_mfsn",
    [string]$Addon = "tasher_pack",
    [string]$S2V = "$env:USERPROFILE\s2v\Source2Viewer-CLI.exe",
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Continue"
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
$f = Get-ChildItem $GAME -Recurse -Filter *.vmdl_c | Where-Object { $_.FullName -match '\\weapons\\' -and $_.Name -match [regex]::Escape($Name) } | Select-Object -First 1
if (-not $f) { Write-Host "Не нашёл модель '$Name' в $GAME" -ForegroundColor Red; exit 1 }
$src = $f.FullName; if (Test-Path "$src.tasher.bak") { $src = "$src.tasher.bak" }
$out = "$env:USERPROFILE\tasher\export"
Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path "$out\dmx", "$out\glb" | Out-Null
$tmp = Join-Path $env:TEMP "tasher_export"; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force -Path $tmp | Out-Null
Copy-Item $src (Join-Path $tmp $f.Name)
& $S2V -i (Join-Path $tmp $f.Name) -o "$out\dmx" -d 2>&1 | Out-File "$out\log_dmx.txt"
& $S2V -i (Join-Path $tmp $f.Name) -o "$out\glb" -d --gltf_export_format glb 2>&1 | Out-File "$out\log_glb.txt"
# текстуры не нужны — только геометрия
Get-ChildItem $out -Recurse -File -Include *.png, *.tga, *.jpg, *.exr | Remove-Item -Force
$zip = "$env:USERPROFILE\Desktop\tasher-model.zip"
Remove-Item $zip -Force -ErrorAction SilentlyContinue
Compress-Archive -Path "$out\*" -DestinationPath $zip
Write-Host "Готово: $zip" -ForegroundColor Green
