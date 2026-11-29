#!/usr/bin/env bash
# Обычный режим CS2 (casual) с правилами соревновательного: на картах больше точек появления (хватает на 32 места),
# а игра та же — закладка и разминирование, покупка брони и щипцов, деньги до 16 000, раунд 1:55.
# Все наши настройки (фриз-тайм, без урона по своим, боты, карта до 100 побед) по-прежнему лежат в
# gamemode_competitive_server.cfg — обычный режим подключает этот файл, так что tune.sh и test-bots.sh работают как раньше.
# Запуск от root:  bash casual.sh       — включить обычный режим
#                  bash casual.sh off   — вернуть соревновательный
# Сервер CS2 перезапускается (игроков выкинет на минуту).
set -euo pipefail
MODE=${1:-on}
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[ "$MODE" = on ] || [ "$MODE" = off ] || { echo "используй: bash casual.sh  или  bash casual.sh off"; exit 1; }
CSGO=/home/cs2/server/game/csgo
GM=$([ "$MODE" = on ] && echo 0 || echo 1)

# 1. режим в команде запуска (cs2.service и добавки к нему, например от winter-map.sh)
changed=0
for f in /etc/systemd/system/cs2.service /etc/systemd/system/cs2.service.d/*.conf; do
  [ -f "$f" ] || continue
  grep -qE '\+game_mode [0-9]+' "$f" || continue
  sed -i -E "s/\+game_mode [0-9]+/+game_mode $GM/g" "$f"; changed=1
done
[ "$changed" = 1 ] || { echo "не нашёл +game_mode в команде запуска CS2 (cs2.service)"; exit 1; }
echo "команда запуска: +game_type 0 +game_mode $GM ($([ "$GM" = 0 ] && echo обычный || echo соревновательный))"

# 2. правила соревновательного поверх стандартного casual
F=$CSGO/cfg/gamemode_casual_server.cfg; touch "$F"
sed -i '/^\/\/ TASHER-CASUAL-BEGIN/,/^\/\/ TASHER-CASUAL-END/d' "$F"
if [ "$MODE" = on ]; then
  cat >>"$F" <<'C'
// TASHER-CASUAL-BEGIN (casual.sh) — обычный режим, правила соревновательного
mp_free_armor 0
mp_defuser_allocation 0
mp_startmoney 800
mp_maxmoney 16000
mp_roundtime 1.92
mp_roundtime_defuse 1.92
mp_roundtime_hostage 1.92
mp_buytime 20
mp_buy_anywhere 0
mp_forcecamera 1
mp_solid_teammates 1
ammo_grenade_limit_total 4
mp_teammates_are_enemies 0
sv_alltalk 0
sv_deadtalk 1
// наши настройки: фриз-тайм, без урона по своим, без автокика, боты, карта до 100 побед
exec gamemode_competitive_server.cfg
// TASHER-CASUAL-END
C
fi
touch "$CSGO/cfg/gamemode_competitive_server.cfg"
chown cs2:cs2 "$F" "$CSGO/cfg/gamemode_competitive_server.cfg"
echo "gamemode_casual_server.cfg: $([ "$MODE" = on ] && echo 'правила соревновательного записаны' || echo 'наш блок убран')"

# 3. перезапуск
systemctl daemon-reload
echo "перезапускаю CS2 (игроков выкинет на минуту)…"
systemctl restart cs2
echo "готово. Проверка после загрузки (в консоли сервера): game_mode → $GM, status → «(32 max)»"
