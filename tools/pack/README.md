# TASHER Pack: один аддон вместо нескольких

Игрок при входе качает аддоны MultiAddonManager по очереди, каждый со своим переподключением.
Тяжёлые аддоны, которые меняются редко (модели персонажей и оружия, звуки), собираются в один — **TASHER Pack**.
Меню остаётся отдельным: оно маленькое и часто обновляется, а любое обновление пака игроки качают целиком.

Чужие аддоны (танцы Fortnite Emotes, карта) в пак не входят — это не наш контент.

## Шаги
1. На компьютере с CS2 Workshop Tools:
   `powershell -ExecutionPolicy Bypass -File .\Build-Pack.ps1` — покажет аддоны, спросит номера (меню не выбирать).
   Скрипт копирует исходники и собранные файлы в `tasher_pack`, объединяет одноимённые `*.vsndevts` и собирает их заново.
2. Проверка в Workshop Tools (запуск с аддоном `tasher_pack`): модели и звуки на месте.
3. Workshop Manager → New → `tasher_pack` → «TASHER Pack», Public → Publish. ID — из ссылки.
4. На сервере: `bash /opt/tasher/server/deploy/pack-addon.sh <ID пака> <ID старых аддонов>`
   (откат: `bash /opt/tasher/server/deploy/pack-addon.sh undo`).

Новые модели оружия дальше добавлять в `tasher_pack`: `Build-Weapons.ps1 -Addon tasher_pack`, затем Workshop Manager → Update.
