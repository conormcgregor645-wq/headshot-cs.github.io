# TASHER: поставить исправленную модель оружия в аддон и собрать её. -Undo — вернуть исходную.
# Запуск из этой папки: powershell -ExecutionPolicy Bypass -File .\Install-Model.ps1
param(
    [string]$Addon = "tasher_pack",
    [switch]$Undo,
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
)
$ErrorActionPreference = "Continue"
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
$PKG = Join-Path $PSScriptRoot "content"
foreach ($p in @($RC, $GAME, $CONTENT, $PKG)) { if (-not (Test-Path $p)) { Say $false "не найдено: $p"; exit 1 } }
$vm = Get-ChildItem $PKG -Recurse -Filter *.vmdl | Select-Object -First 1
$rel = $vm.FullName.Substring($PKG.Length + 1)
$out = Join-Path $GAME ($rel + "_c"); $bak = "$out.tasher.bak"
Write-Host "`nTASHER: $($vm.Name) -> '$Addon'`n" -ForegroundColor Cyan
if ($Undo) { if (Test-Path $bak) { Copy-Item $bak $out -Force; Say $true "вернул исходную модель" } else { Say $false "нет копии $bak" }; exit 0 }
if (-not (Test-Path $out)) { Say $false "в аддоне нет $rel`_c — проверь имя аддона (-Addon)"; exit 1 }
if (-not (Test-Path $bak)) { Copy-Item $out $bak }
Copy-Item "$PKG\*" $CONTENT -Recurse -Force
$before = (Get-Item $out).LastWriteTime
$log = Invoke-Native $RC @("-i", (Join-Path $CONTENT $rel), "-f")
Set-Content (Join-Path $env:TEMP "tasher_model.log") -Value $log
if ((Test-Path $out) -and (Get-Item $out).LastWriteTime -gt $before) { Say $true "модель собрана" }
else {
    ($log -split "`n" | Select-String 'ERROR|Error|error' | Select-Object -First 8) | Out-Host
    Copy-Item $bak $out -Force
    Say $false "не собралась — вернул исходную. Лог: $env:TEMP\tasher_model.log"; exit 1
}
Write-Host "Дальше: Workshop Manager -> TASHER Pack -> Update, потом проверка на сервере." -ForegroundColor Cyan
