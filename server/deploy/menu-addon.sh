#!/usr/bin/env bash
# Меню сервера (!menu / !vip) как меню закупки — интерфейс игры с курсором мыши.
# Разметка меню — в аддоне Мастерской «TASHER меню» (tools/menu, собирается Build-Menu.ps1 на компьютере владельца).
# Скрипт подключает аддон к серверу (MultiAddonManager — игроки скачают его при входе) и включает этот вид меню.
# Запуск от root:  bash menu-addon.sh <ID аддона>   — включить
#                  bash menu-addon.sh off           — вернуть панель перед глазами
# Сервер CS2 перезапускается (игроков выкинет на минуту).
set -euo pipefail
ID=${1:-}
CSGO=/home/cs2/server/game/csgo
MAMCFG=$CSGO/cfg/multiaddonmanager/multiaddonmanager.cfg
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[ -n "$ID" ] || { echo "используй: bash menu-addon.sh <ID аддона>  или  bash menu-addon.sh off"; exit 1; }
STATE=/etc/tasher/menu-addon.id; mkdir -p /etc/tasher

# вид меню VIPCore читает из своего файла: 2 — интерфейс с мышью, 1 — панель перед глазами
MODEF=$CSGO/addons/counterstrikesharp/configs/plugins/VIPCore/tasher_menu.txt
set_mode() { mkdir -p "$(dirname "$MODEF")"; echo "$1" >"$MODEF"; chown cs2:cs2 "$MODEF"; }
# список аддонов MultiAddonManager: меняем только значение в кавычках (рядом бывают табы и mm_extra_addons_timeout)
addons() { sed -nE 's/^mm_extra_addons[[:space:]]+"([^"]*)".*/\1/p' "$MAMCFG" | head -1; }
put_addons() {
  if grep -qE '^mm_extra_addons[[:space:]]+"' "$MAMCFG"; then sed -i -E "s/^(mm_extra_addons[[:space:]]+)\"[^\"]*\"/\1\"$1\"/" "$MAMCFG"
  else echo "mm_extra_addons \"$1\"" >>"$MAMCFG"; fi
  chown cs2:cs2 "$MAMCFG" 2>/dev/null || true
}

if [ "$ID" = off ]; then
  OLD=$(cat "$STATE" 2>/dev/null || true)
  if [ -n "$OLD" ] && [ -f "$MAMCFG" ]; then
    NEW=$(addons | tr ',' '\n' | { grep -vx "$OLD" || true; } | paste -sd, -); put_addons "$NEW"; echo "аддон $OLD убран из mm_extra_addons"
  fi
  rm -f "$STATE"; set_mode 1; systemctl restart cs2
  echo "Готово: меню снова панелью перед глазами"; exit 0
fi
[[ "$ID" =~ ^[0-9]{6,12}$ ]] || { echo "ID аддона — число из ссылки на Мастерскую (…?id=1234567890)"; exit 1; }
[ -d "$CSGO/addons/multiaddonmanager" ] || { echo "нет MultiAddonManager — сначала bash /opt/tasher/server/deploy/voice-setup.sh <ID аддона озвучки>"; exit 1; }

mkdir -p "$(dirname "$MAMCFG")"; touch "$MAMCFG"
OLD=$(cat "$STATE" 2>/dev/null || true)
CUR=$(addons)
[ -n "$OLD" ] && [ "$OLD" != "$ID" ] && CUR=$(printf '%s' "$CUR" | tr ',' '\n' | { grep -vx "$OLD" || true; } | paste -sd, -)
if [[ ",$CUR," == *",$ID,"* ]]; then NEW=$CUR; else NEW=${CUR:+$CUR,}$ID; fi
put_addons "$NEW"; echo "$ID" >"$STATE"
echo "mm_extra_addons \"$NEW\""
set_mode 2
echo "вид меню: 2 — интерфейс с курсором мыши ($MODEF)"
systemctl restart cs2
echo "Готово. Первый заход игрока будет чуть дольше — игра скачает аддон меню. Проверка: зайди и напиши !menu"
