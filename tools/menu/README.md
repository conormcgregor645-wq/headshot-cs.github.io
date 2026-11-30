# TASHER: меню сервера с курсором мыши

Меню `!menu` / `!vip` как меню закупки CS2 — настоящий интерфейс игры (Panorama): вкладки, карточки, курсор мыши.
CS2 разрешает такое серверам через сущность `custom_hud_layout` (обновление CS2 от 24 августа 2026),
разметку игрок получает из аддона Мастерской.

| Файл | Что это |
|---|---|
| `tasher_menu.xml` | разметка: шапка, 5 вкладок, 12 карточек, панель «Мои скины» (8 категорий, 10 скинов на странице), подвал. Тексты `{s:...}` и классы пишет сервер |
| `tasher_menu.css` | стили в духе сайта (Panorama CSS) |
| `tasher_skins.css` | картинки скинов из файлов игры: пара классов `w<N> k<N>`; генерирует `gen-skins.js` |
| `icons/*.svg` | иконки карточек и галочка (компилируются в `.vsvg`, перекрашиваются `wash-color`). Генерирует `gen-icons.py`: движок не понимает обводку SVG, поэтому линии превращаются в залитые белые фигуры |
| `gen-skins.js` | `node gen-skins.js skins_not_grouped.json` (база [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API)) — пересобрать картинки после новых скинов в CS2 |
| `Build-Menu.ps1` | собирает аддон `tasher_menu` в CS2 Workshop Tools на Windows |

Панель «Мои скины»: плагин берёт инвентарь с сайта (`/api/game/inv`, `/api/game/equip`) по ключу `GAME_API_KEY`;
адрес и ключ лежат у плагина в `configs/plugins/VIPCore/tasher_site.txt` (пишет `vip-setup.sh`).

Сервер: `plugins/vipcore/src/VIPCore/Menus/TasherHud.cs` (пишет тексты, включает курсор, принимает клики),
подключение аддона — `server/deploy/menu-addon.sh <ID>`.

## Шаги
1. На компьютере с CS2 и CS2 Workshop Tools: `powershell -ExecutionPolicy Bypass -File .\Build-Menu.ps1`
2. Workshop Manager → New → `tasher_menu` → опубликовать (Public). Запомнить ID. При изменениях — выбрать аддон → Update.
3. На сервере: `bash /opt/tasher/server/deploy/menu-addon.sh <ID>`

Без аддона (или `menu-addon.sh off`) меню остаётся панелью перед глазами.

Синтаксис custom_hud_layout сверен с [CustomHudProbeSW2](https://github.com/nicedayzhu/CustomHudProbeSW2) (MIT).
