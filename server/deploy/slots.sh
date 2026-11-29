#!/usr/bin/env bash
# Сколько мест на сервере CS2 (по умолчанию 32). Меняет -maxplayers в команде запуска (cs2.service и его
# добавках, например от winter-map.sh), убирает sv_visiblemaxplayers и перезапускает CS2.
# Запуск от root:  bash slots.sh        (32 места)
#                  bash slots.sh 24     (другое число, от 2 до 64)
set -euo pipefail
N=${1:-32}
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -ge 2 ] && [ "$N" -le 64 ] || { echo "число мест: от 2 до 64"; exit 1; }
CSGO=/home/cs2/server/game/csgo
changed=0
for f in /etc/systemd/system/cs2.service /etc/systemd/system/cs2.service.d/*.conf; do
  [ -f "$f" ] || continue
  grep -qE -- '-maxplayers [0-9]+' "$f" || continue
  sed -i -E "s/-maxplayers [0-9]+/-maxplayers $N/g" "$f"
  echo "мест: $N — $f"; changed=1
done
[ "$changed" = 1 ] || { echo "не нашёл -maxplayers в команде запуска CS2 (cs2.service)"; exit 1; }
# видимое число мест не должно резать настоящее
for f in "$CSGO/cfg/server.cfg" "$CSGO/cfg/gamemode_competitive_server.cfg" "$CSGO/cfg/gamemode_casual_server.cfg"; do
  [ -f "$f" ] && sed -i '/^sv_visiblemaxplayers/d' "$f"
done
systemctl daemon-reload
echo "перезапускаю CS2 (игроков выкинет на минуту)…"
systemctl restart cs2
echo "готово: после загрузки в консоли сервера команда status покажет «($N max)»"
