# TASHER: меню сервера с курсором мыши

Меню `!menu` / `!vip` как меню закупки CS2 — настоящий интерфейс игры (Panorama): вкладки, карточки, курсор мыши.
CS2 разрешает такое серверам через сущность `custom_hud_layout` (обновление CS2 от 24 августа 2026),
разметку игрок получает из аддона Мастерской.

| Файл | Что это |
|---|---|
| `tasher_menu.xml` | разметка: шапка, 5 вкладок, 12 карточек, подвал. Тексты `{s:...}` и классы пишет сервер |
| `tasher_menu.css` | стили (Panorama CSS) |
| `Build-Menu.ps1` | собирает аддон `tasher_menu` в CS2 Workshop Tools на Windows |

Сервер: `plugins/vipcore/src/VIPCore/Menus/TasherHud.cs` (пишет тексты, включает курсор, принимает клики),
подключение аддона — `server/deploy/menu-addon.sh <ID>`.

## Шаги
1. На компьютере с CS2 и CS2 Workshop Tools: `powershell -ExecutionPolicy Bypass -File .\Build-Menu.ps1`
2. Workshop Manager → New → `tasher_menu` → опубликовать (Public). Запомнить ID.
3. На сервере: `bash /opt/tasher/server/deploy/menu-addon.sh <ID>`

Без аддона (или `menu-addon.sh off`) меню остаётся панелью перед глазами.

Синтаксис custom_hud_layout сверен с [CustomHudProbeSW2](https://github.com/nicedayzhu/CustomHudProbeSW2) (MIT).
