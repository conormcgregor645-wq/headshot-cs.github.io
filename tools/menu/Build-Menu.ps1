# TASHER: меню сервера (!menu / !vip) как меню закупки CS2 — аддон Мастерской с разметкой Panorama.
#
# Что делает (на твоём компьютере, сервер не трогает):
#   1. Создаёт аддон tasher_menu в CS2 Workshop Tools (content\csgo_addons\tasher_menu) с разметкой меню
#      (tasher_menu.xml), стилями (tasher_menu.css, tasher_skins.css) и иконками (icons\*.svg) из этой папки.
#   2. Компилирует их resourcecompiler'ом в game\csgo_addons\tasher_menu (игра читает только скомпилированные _c).
#   3. Дальше — Workshop Manager: New -> tasher_menu -> опубликовать (один раз), потом Update при изменениях.
#
# Запуск (PowerShell, из папки со скриптом):
#   powershell -ExecutionPolicy Bypass -File .\Build-Menu.ps1
#     -CS2Path — папка игры, если CS2 стоит не в стандартной библиотеке Steam
#
# Отдельный аддон, а не аддон моделей: меню нужна строка AllowCustomGameUI в addoninfo.txt — аддон моделей не трогаем.

param(
    [string]$CS2Path = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive",
    [string]$Addon = "tasher_menu"
)
$ErrorActionPreference = "Stop"
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Say($ok, $msg) { if ($ok) { Write-Host "  OK  $msg" -ForegroundColor Green } else { Write-Host "  !!  $msg" -ForegroundColor Red } }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$RC = "$CS2Path\game\bin\win64\resourcecompiler.exe"
$CONTENT = "$CS2Path\content\csgo_addons\$Addon"
$GAME = "$CS2Path\game\csgo_addons\$Addon"
Write-Host "`nTASHER: меню сервера -> аддон '$Addon'`n" -ForegroundColor Cyan

if (-not (Test-Path $RC)) { Say $false "нет resourcecompiler.exe: $RC — поставь CS2 Workshop Tools (в Steam: CS2 -> Свойства -> DLC) или укажи -CS2Path"; exit 1 }
foreach ($f in @("tasher_menu.xml", "tasher_menu.css", "tasher_skins.css", "tasher_models.css")) {
    if (-not (Test-Path "$here\$f")) { Say $false "нет $f рядом со скриптом"; exit 1 }
}

# 1. исходники в аддон
$cl = "$CONTENT\panorama\layout\custom_game"; $cs = "$CONTENT\panorama\styles\custom_game"; $ci = "$CONTENT\panorama\images\custom_game\tasher_menu"
$gl = "$GAME\panorama\layout\custom_game"; $gs = "$GAME\panorama\styles\custom_game"; $gi = "$GAME\panorama\images\custom_game\tasher_menu"
New-Item -ItemType Directory -Force -Path $cl, $cs, $ci, $gl, $gs, $gi | Out-Null
[IO.File]::WriteAllText("$cl\tasher_menu.vxml", [IO.File]::ReadAllText("$here\tasher_menu.xml"), $utf8)
[IO.File]::WriteAllText("$cs\tasher_menu.vcss", [IO.File]::ReadAllText("$here\tasher_menu.css"), $utf8)
[IO.File]::WriteAllText("$cs\tasher_skins.vcss", [IO.File]::ReadAllText("$here\tasher_skins.css"), $utf8)
[IO.File]::WriteAllText("$cs\tasher_models.vcss", [IO.File]::ReadAllText("$here\tasher_models.css"), $utf8)
# портреты моделей (PNG): игра читает растровую картинку через обёртку <имя>_png.vtex
$cm = "$ci\models"; $gm = "$gi\models"; New-Item -ItemType Directory -Force -Path $cm, $gm | Out-Null
$pics = @(Get-ChildItem "$here\models\*.png" -ErrorAction SilentlyContinue)
# обёртка картинки <имя>_png.png → <имя>_png.vtex: полное описание, как у текстур CS2, файл без BOM
# (короткое описание даёт «Unknown ImageType_t 0»; проверено сборкой 01.12.2026)
$vtex = @'
<!-- dmx encoding keyvalues2_noids 1 format vtex 1 -->
"CDmeVtex"
{
	"m_inputTextureArray" "element_array"
	[
		"CDmeInputTexture"
		{
			"m_name" "string" "InputTexture0"
			"m_fileName" "string" "panorama/images/custom_game/tasher_menu/models/__FILE__"
			"m_colorSpace" "string" "srgb"
			"m_typeString" "string" "2D"
			"m_imageProcessorArray" "element_array"
			[
			]
		}
	]
	"m_outputTypeString" "string" "2D"
	"m_outputFormat" "string" "RGBA8888"
	"m_textureOutputChannelArray" "element_array"
	[
		"CDmeTextureOutputChannel"
		{
			"m_inputTextureArray" "string_array"
			[
				"InputTexture0"
			]
			"m_srcChannels" "string" "rgba"
			"m_dstChannels" "string" "rgba"
			"m_mipAlgorithm" "CDmeImageProcessor"
			{
				"m_algorithm" "string" ""
				"m_stringArg" "string" ""
				"m_vFloat4Arg" "vector4" "0 0 0 0"
			}
			"m_outputColorSpace" "string" "srgb"
		}
	]
	"m_vClamp" "vector3" "0 0 0"
	"m_bNoLod" "bool" "0"
}
'@
Get-ChildItem "$cm\*" -ErrorAction SilentlyContinue | Remove-Item -Force
foreach ($p in $pics) {
    Copy-Item $p.FullName "$cm\$($p.BaseName)_png.png" -Force
    [IO.File]::WriteAllText("$cm\$($p.BaseName)_png.vtex", (($vtex -replace '__FILE__', "$($p.BaseName)_png.png") -replace "`r?`n", "`r`n"), (New-Object Text.UTF8Encoding $false))
}
# иконки (SVG): копируем как есть, компилируются в .vsvg_c
$icons = Get-ChildItem "$here\icons\*.svg"
foreach ($i in $icons) { Copy-Item $i.FullName "$ci\$($i.Name)" -Force }
[IO.File]::WriteAllText("$CONTENT\panorama\preprocessor_config.txt", "`"PanzipCfg`"`r`n{`r`n    `"BlockDefs`"`r`n    {`r`n    }`r`n}`r`n", $utf8)
$info = @'
<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->
{
    IsPlayable = false
    Panorama =
    {
        AllowCustomGameUI = true
        AddonLayoutPath = "panorama/layout/custom_game/"
    }
}
'@
[IO.File]::WriteAllText("$CONTENT\addoninfo.txt", $info, $utf8)
Say $true "исходники в $CONTENT"

# 2. компиляция
# сначала картинки и иконки, потом стили и разметка, которые на них ссылаются
$inputs = @()
foreach ($p in $pics) { $inputs += @("-i", "$cm\$($p.BaseName)_png.vtex") }
foreach ($i in $icons) { $inputs += @("-i", "$ci\$($i.Name)") }
$inputs += @("-i", "$cs\tasher_menu.vcss", "-i", "$cs\tasher_skins.vcss", "-i", "$cs\tasher_models.vcss", "-i", "$cl\tasher_menu.vxml")
& $RC -game "$CS2Path\game\csgo" @inputs -f -nop4 -v
if ($LASTEXITCODE -ne 0) { Say $false "resourcecompiler завершился с ошибкой $LASTEXITCODE — пришли вывод выше"; exit 1 }
$ok = $true
$outs = @("$gl\tasher_menu.vxml_c", "$gs\tasher_menu.vcss_c", "$gs\tasher_skins.vcss_c", "$gs\tasher_models.vcss_c") + ($icons | ForEach-Object { "$gi\$($_.BaseName).vsvg_c" }) + ($pics | ForEach-Object { "$gm\$($_.BaseName)_png.vtex_c" })
foreach ($o in $outs) {
    if (Test-Path $o) { Say $true "скомпилировано: $o" } else { Say $false "нет файла: $o"; $ok = $false }
}
if (-not $ok) { exit 1 }
Copy-Item "$CONTENT\addoninfo.txt" "$GAME\addoninfo.txt" -Force

Write-Host "`nГотово. Дальше:" -ForegroundColor Cyan
Write-Host "  1. Открой CS2 Workshop Tools -> Workshop Manager (кнопка в окне выбора аддона)."
Write-Host "  2. Первый раз: New -> папка '$Addon' -> в списке содержимого должны быть [vxml_c], [vcss_c], [vsvg_c] и [vtex_c] -> название 'TASHER меню', видимость Public -> Submit."
Write-Host "     Потом при изменениях: выбери аддон -> Update."
Write-Host "  3. Пришли ID аддона (цифры из ссылки steamcommunity.com/sharedfiles/filedetails/?id=...)."
