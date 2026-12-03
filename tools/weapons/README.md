# Свои модели оружия

Модели оружия в CS2 показываются через свою запись в `scripts/weapons.vdata` аддона: плагин переключает
оружие игрока на неё (`ChangeSubclass`). В прошлый раз игра падала при входе: модели не попали в аддон
(Workshop Manager пакует только то, что собрано внутри аддона), а записи были скопированы не с того оружия
(модель под скелет кукри на записи обычного ножа).

`Build-Weapons.ps1` делает всё правильно и сам проверяет:

1. разбирает и собирает модели внутри аддона (через CS2-AG2-Port, без переделки анимаций);
2. берёт `weapons.vdata` из текущей версии игры и добавляет записи `weapon_tasher_<ключ>` — копии того
   оружия, чей скелет указан в самой модели;
3. компилирует, сверяет скобки и сохраняет на рабочий стол команды для сервера.

```powershell
powershell -ExecutionPolicy Bypass -File .\Build-Weapons.ps1 -Source "$env:USERPROFILE\Desktop\weapons" -Addon <аддон>
```

Перед заливкой обязательно проверь у себя: Workshop Tools → CS2 с аддоном → `map de_dust2`,
`sv_cheats 1`, `give weapon_mp7`, `ent_fire weapon_mp7 ChangeSubclass weapon_tasher_<ключ>` (основа — та, что в таблице).
`give weapon_tasher_<ключ>` не сработает и не должен: плагин на сервере тоже переключает обычное оружие на запись.

После крупного обновления CS2: `.\Build-Weapons.ps1 -Addon <аддон> -VdataOnly` и перезалить аддон.

## Готовый собранный пак (файлы `*_c`, например «pack-20 weapons»)

Модели уже собраны под CS2 — пересобирать не нужно. Скрипт копирует пак в аддон как есть, добавляет нужные
строки `"include"` в `gameinfo.gi` и делает `weapons.vdata` для всех моделей оружия в аддоне:

```powershell
powershell -ExecutionPolicy Bypass -File .\Build-Weapons.ps1 -Compiled -Source "$env:USERPROFILE\Downloads\pack-20 weapons" -Addon tasher_sounds -CS2Path "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"
```
