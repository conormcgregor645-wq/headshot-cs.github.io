#!/usr/bin/env bash
# Второй сервер CS2 на этой же машине: тот же сервер (плагины, VIP, скины, модели, меню, TasherCoins, пропуск,
# рейтинг — всё общее), но всегда на обычной de_mirage и на порту 27016.
#   bash /opt/tasher/server/deploy/second-server.sh          — установить или обновить (спросит второй токен GSLT)
#   bash /opt/tasher/server/deploy/second-server.sh status   — состояние обоих серверов
#   bash /opt/tasher/server/deploy/second-server.sh off      — убрать второй сервер
#   bash /opt/tasher/server/deploy/second-server.sh names    — названия серверов (HOST1, HOST2 ниже) и перезапуск обоих
#
# Как устроено. Игра не копируется: /home/cs2/server2 — жёсткие ссылки на файлы первого сервера (место на диске
# не тратится). Своё у второго только: server.cfg (название), gameinfo.gi и конфиги режима с правилами «только Mirage».
# Папка addons — ссылка на addons первого сервера, поэтому плагины и их настройки общие и обновляются вместе
# (vip-setup.sh и остальные скрипты ставят их один раз). Остальные конфиги из cfg — тоже ссылки на первый сервер.
# Служба cs2-2 привязана к cs2: перезапуск, остановка и ночное обновление cs2 перезапускают и второй сервер,
# а после обновления CS2 второй сервер пересобирает ссылки на новые файлы игры.
# (служебные команды из служб: sync, run, post)
set -euo pipefail
MODE="${1:-install}"
H=/home/cs2
S1=$H/server
S2=$H/server2
C1=$S1/game/csgo
C2=$S2/game/csgo
PORT2=27016
MAP2=de_mirage
# названия на карточках сайта берутся из названия сервера (без «TASHER» и «tashercs.ru»)
HOST1='TASHER | Новогодний сервер | tashercs.ru'
HOST2='TASHER | Любители Миража | tashercs.ru'
NAME1='TASHER · Новогодний сервер'   # в GAME_SERVERS — пока сервер не ответил; «|» там разделитель
NAME2='TASHER · Любители Миража'
UNIT=/etc/systemd/system/cs2-2.service
HOOK=/etc/systemd/system/cs2.service.d/second-server.conf
CS2ENV=/etc/tasher/cs2.env
ENVF=/etc/tasher.env
SELF=/opt/tasher/server/deploy/second-server.sh
log() { printf '\n\033[1;32m=== %s ===\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mОШИБКА: %s\033[0m\n' "$*"; exit 1; }

buildid() { sed -nE 's/.*"buildid"[[:space:]]+"([0-9]+)".*/\1/p' "$S1/steamapps/appmanifest_730.acf" 2>/dev/null | head -1; }

# правила только для второго сервера: конец матча — перезапуск на той же карте, без голосования за следующую
MIRAGE_RULES='
// TASHER-SERVER2 (second-server.sh): всегда de_mirage
mp_match_end_restart 1
mp_match_end_changelevel 0
mp_endmatch_votenextmap 0'

# файлы игры: жёсткие ссылки на первый сервер (пересобираем, когда CS2 обновился)
rebuild() {
  local b; b=$(buildid)
  rm -rf "$S2.new"
  cp -al "$S1" "$S2.new"
  rm -rf "$S2.new/game/csgo/addons" "$S2.new/game/csgo/cfg" "$S2.new/game/csgo/gameinfo.gi" "$S2.new/game/csgo/logs"
  ln -s "$C1/addons" "$S2.new/game/csgo/addons"
  mkdir -p "$S2.new/game/csgo/cfg"
  echo "${b:-0}" >"$S2.new/.buildid"
  if [ -d "$S2" ]; then mv "$S2" "$S2.old"; fi
  mv "$S2.new" "$S2"
  rm -rf "$S2.old"
  echo "файлы игры для второго сервера собраны (сборка CS2 ${b:-?})"
}

# своё у второго сервера: название, gameinfo.gi (с Metamod), правила Mirage; остальные конфиги — ссылки
sync_files() {
  # пока первый сервер обновляется через steamcmd, файлы игры меняются — ждём (до 30 минут)
  for _ in $(seq 1 360); do pgrep -f 'steamcmd.*app_update 730' >/dev/null || break; sleep 5; done
  [ -x "$S1/game/cs2.sh" ] || die "CS2 первого сервера не найден в $S1"
  if [ ! -d "$C2" ] || [ "$(cat "$S2/.buildid" 2>/dev/null)" != "$(buildid)" ]; then rebuild; fi
  [ -L "$C2/addons" ] || { rm -rf "$C2/addons"; ln -s "$C1/addons" "$C2/addons"; }
  cp -f "$C1/gameinfo.gi" "$C2/gameinfo.gi"
  mkdir -p "$C2/cfg"
  # ссылки на все конфиги первого сервера, кроме своих; ссылки на удалённые файлы убираем
  for f in "$C2"/cfg/*; do [ -L "$f" ] && [ ! -e "$f" ] && rm -f "$f"; done
  for f in "$C1"/cfg/* "$C1"/cfg/.[!.]*; do
    [ -e "$f" ] || continue
    n=$(basename "$f")
    case "$n" in server.cfg|gamemode_casual_server.cfg|gamemode_competitive_server.cfg) continue ;; esac
    ln -sfn "$f" "$C2/cfg/$n"
  done
  # server.cfg первого сервера (пароль RCON, журнал и т. д.) с другим названием
  if [ -f "$C1/cfg/server.cfg" ]; then
    { grep -v '^[[:space:]]*hostname[[:space:]]' "$C1/cfg/server.cfg"; printf '\nhostname "%s"\n' "$HOST2"; } >"$C2/cfg/server.cfg"
  fi
  # конфиги режима: как у первого сервера, в конце — правила «только Mirage» (они выполняются после server.cfg)
  for n in gamemode_casual_server.cfg gamemode_competitive_server.cfg; do
    { [ -f "$C1/cfg/$n" ] && cat "$C1/cfg/$n"; printf '%s\n' "$MIRAGE_RULES"; } >"$C2/cfg/$n"
  done
  chmod 640 "$C2/cfg/server.cfg"
  chown -h cs2:cs2 "$S2" "$C2/cfg" "$C2"/cfg/* "$C2/gameinfo.gi" "$C2/addons" "$S2/.buildid"
}

# команда запуска — та же, что у первого сервера (места, режим, приоритет), но свой порт, карта и токен
run_server() {
  local line="" f
  for f in /etc/systemd/system/cs2.service $(ls /etc/systemd/system/cs2.service.d/*.conf 2>/dev/null | sort); do
    [ "$(basename "$f")" = workshop-map.conf ] && continue
    l=$(grep -E '^ExecStart=/' "$f" | tail -1 || true); [ -n "$l" ] && line=$l
  done
  [ -n "$line" ] || die "не нашёл команду запуска в cs2.service"
  [ -n "${GSLT2:-}" ] || die "нет GSLT2 в $CS2ENV — запусти second-server.sh от root, затем systemctl restart cs2-2"
  line=${line#ExecStart=}
  line=$(printf '%s' "$line" | sed -E "s#$S1/#$S2/#g; s/ -port [0-9]+/ -port $PORT2/; s/ \+map [^ ]+/ +map $MAP2/; s/ \+host_workshop_map [0-9]+//g; s/ \+tv_port [0-9]+//g")
  line=${line//'${GSLT}'/$GSLT2}
  printf '%s' "$line" | grep -q -- " -port $PORT2" || line="$line -port $PORT2"
  # GOTV первого сервера занимает 27020 — второму другой порт
  # shellcheck disable=SC2086
  set -- $line +tv_port 27021
  cd "$S2/game"
  exec "$@"
}

# без sed: в списке серверов есть «|», который sed принимает за разделитель
setenv() { { grep -v "^$1=" "$ENVF" || true; printf '%s=%s\n' "$1" "$2"; } >"$ENVF.tmp"; cat "$ENVF.tmp" >"$ENVF"; rm -f "$ENVF.tmp"; }
getenv() { grep "^$1=" "$ENVF" 2>/dev/null | head -1 | cut -d= -f2-; }

# список серверов на сайте и журнал второго сервера для статистики
site_add() {
  [ -f "$ENVF" ] || { echo "нет $ENVF — сайт на этой машине не настроен, пропускаю"; return 0; }
  local ip gs lu; ip=$(curl -fsS -4 --connect-timeout 10 ifconfig.me 2>/dev/null || hostname -I | cut -d' ' -f1)
  # имя первого сервера — как в NAME1, запись второго — заново (адрес и название)
  gs=$(getenv GAME_SERVERS | tr ';' '\n' | grep -v ":$PORT2" | awk -F'|' -v n="$NAME1" 'BEGIN{OFS="|"} NF>=2 && $2 ~ /:27015$/ {$1=n} {print}' | paste -sd ';' -)
  setenv GAME_SERVERS "${gs:+$gs;}$NAME2|$ip:$PORT2|127.0.0.1:$PORT2"
  lu=$(getenv GAME_LOG_UNIT)
  if [ -n "$lu" ] && ! printf '%s' "$lu" | grep -q 'cs2-2.service'; then setenv GAME_LOG_UNIT "$lu,cs2-2.service"; fi
  systemctl restart tasher 2>/dev/null || true
  echo "сайт: второй сервер в списке серверов, его статистика идёт в общий рейтинг"
}
site_remove() {
  [ -f "$ENVF" ] || return 0
  local gs lu
  gs=$(getenv GAME_SERVERS | tr ';' '\n' | grep -v ":$PORT2" | paste -sd ';' -)
  setenv GAME_SERVERS "$gs"
  lu=$(getenv GAME_LOG_UNIT | tr ',' '\n' | grep -v 'cs2-2.service' | paste -sd ',' -)
  [ -n "$lu" ] && setenv GAME_LOG_UNIT "$lu"
  systemctl restart tasher 2>/dev/null || true
}

# название первого сервера в его server.cfg (второй берёт HOST2 при каждом запуске)
set_host1() {
  [ -f "$C1/cfg/server.cfg" ] || return 0
  { grep -v '^[[:space:]]*hostname[[:space:]]' "$C1/cfg/server.cfg"; printf 'hostname "%s"\n' "$HOST1"; } >"$C1/cfg/server.cfg.tmp"
  cat "$C1/cfg/server.cfg.tmp" >"$C1/cfg/server.cfg"; rm -f "$C1/cfg/server.cfg.tmp"
}

case "$MODE" in
sync) sync_files; exit 0 ;;
names)
  [ "$(id -u)" = 0 ] || die "запусти от root"
  set_host1; site_add
  echo "названия: «$HOST1» и «$HOST2». Перезапускаю оба сервера (игроков выкинет на минуту)…"
  systemctl restart cs2; sleep 90; bash "$SELF" status; exit 0 ;;
run)
  # GSLT2 приходит из EnvironmentFile службы: сам файл cs2.env читается только root, а сервер работает от cs2
  run_server ;;
post)
  # после запуска первого сервера: CS2 обновился — второй перезапускаем, чтобы версии совпадали
  if [ -d "$S2" ] && [ "$(cat "$S2/.buildid" 2>/dev/null)" != "$(buildid)" ]; then systemctl --no-block restart cs2-2.service || true; fi
  exit 0 ;;
status)
  for u in cs2 cs2-2; do printf '%-6s %s\n' "$u" "$(systemctl is-active $u 2>/dev/null || true)"; done
  for p in 27015 $PORT2; do
    node -e 'require("/opt/tasher/server/lib/a2s").info("127.0.0.1",+process.argv[1],1500).then(i=>console.log(process.argv[1]+": "+i.name+" · "+i.map+" · игроков "+(i.players-i.bots)+"/"+i.max)).catch(()=>console.log(process.argv[1]+": не отвечает"))' "$p" 2>/dev/null || true
  done
  exit 0 ;;
off)
  [ "$(id -u)" = 0 ] || die "запусти от root"
  systemctl disable --now cs2-2.service 2>/dev/null || true
  rm -f "$UNIT" "$HOOK"; systemctl daemon-reload
  rm -rf "$S2" "$S2.new" "$S2.old"
  command -v ufw >/dev/null && ufw delete allow $PORT2/udp >/dev/null 2>&1 || true
  site_remove
  echo "второй сервер убран (токен GSLT2 оставлен в $CS2ENV)"; exit 0 ;;
install) ;;
*) die "неизвестная команда: $MODE (можно: без аргумента, status, off)" ;;
esac

# ---------- установка ----------
[ "$(id -u)" = 0 ] || die "запусти от root"
[ -f /etc/systemd/system/cs2.service ] || die "нет первого сервера (cs2.service) — сначала cs2-setup.sh"
[ -f "$SELF" ] || die "скрипт должен лежать в $SELF (сначала tasher-update)"

log "1/5 Мощность машины"
CPU=$(nproc); MEM=$(awk '/MemTotal/{print int($2/1024/1024+0.5)}' /proc/meminfo)
echo "ядер: $CPU, память: ${MEM} ГБ"
if [ "$CPU" -lt 4 ] || [ "$MEM" -lt 8 ]; then
  echo "ВНИМАНИЕ: для двух серверов по 32 места лучше от 4 ядер и 8 ГБ памяти — возможны лаги на обоих серверах"
fi
FREE=$(df -Pm "$H" | awk 'NR==2{print $4}'); echo "свободно на диске: $((FREE / 1024)) ГБ (игра не копируется, нужно меньше 1 ГБ)"

log "2/5 Токен второго сервера"
touch "$CS2ENV"; chmod 600 "$CS2ENV"
# shellcheck disable=SC1090
. "$CS2ENV"
if [ -z "${GSLT2:-}" ]; then
  echo "Нужен отдельный токен: один токен нельзя использовать на двух серверах сразу."
  echo "Создай его на steamcommunity.com/dev/managegameservers (App ID 730, памятка «TASHER 2»)."
  read -rsp "Вставь токен второго сервера (GSLT) правой кнопкой мыши и нажми Enter (символы не видны): " GSLT2 </dev/tty; echo
  GSLT2=$(printf '%s' "$GSLT2" | tr -cd 'A-Za-z0-9')
  [ ${#GSLT2} -ge 20 ] || die "токен слишком короткий, проверь и запусти скрипт снова"
  [ "$GSLT2" != "${GSLT:-}" ] || die "это токен первого сервера — нужен другой"
  echo "GSLT2=$GSLT2" >>"$CS2ENV"
fi

log "3/5 Файлы второго сервера"
set_host1
sync_files

log "4/5 Служба cs2-2"
cat >"$UNIT" <<UNITF
[Unit]
Description=TASHER CS2 server #2 (de_mirage, порт $PORT2)
After=network-online.target mariadb.service cs2.service
Wants=network-online.target
# остановка и перезапуск cs2 (обновления, плагины, ночной перезапуск) действуют и на второй сервер
PartOf=cs2.service

[Service]
User=cs2
Group=cs2
EnvironmentFile=$CS2ENV
WorkingDirectory=$S2/game
ExecStartPre=+/bin/bash $SELF sync
ExecStart=/bin/bash $SELF run
Restart=always
RestartSec=10
TimeoutStartSec=1800
LimitNOFILE=100000

[Install]
WantedBy=multi-user.target
UNITF
# приоритет процесса — как у первого сервера
mkdir -p /etc/systemd/system/cs2-2.service.d
rm -f /etc/systemd/system/cs2-2.service.d/priority.conf
[ -f /etc/systemd/system/cs2.service.d/priority.conf ] && cp /etc/systemd/system/cs2.service.d/priority.conf /etc/systemd/system/cs2-2.service.d/
mkdir -p "$(dirname "$HOOK")"
cat >"$HOOK" <<HOOKF
# TASHER: второй сервер запускается вместе с первым и перезапускается после обновления CS2 (second-server.sh off — убрать)
[Unit]
Wants=cs2-2.service
[Service]
ExecStartPost=-+/bin/bash $SELF post
HOOKF
systemctl daemon-reload
systemctl enable cs2-2.service >/dev/null 2>&1
command -v ufw >/dev/null && ufw status | grep -q "Status: active" && { ufw allow $PORT2/udp >/dev/null; echo "порт $PORT2/udp открыт"; }
T0=$(date '+%Y-%m-%d %H:%M:%S')
systemctl restart cs2-2.service
printf 'запуск второго сервера'
UP=0
for _ in $(seq 1 48); do journalctl -u cs2-2 --since "$T0" --no-pager -o cat | grep -q "Finished loading plugin TASHER Style" && { UP=1; break; }; sleep 5; printf '.'; done; echo
if [ "$UP" = 0 ]; then
  echo "ВНИМАНИЕ: второй сервер за 4 минуты не загрузил плагины. Состояние: $(systemctl is-active cs2-2 || true)"
  echo "--- последние строки второго сервера ---"
  journalctl -u cs2-2 --since "$T0" --no-pager -o cat | grep -viE "steamclient|steamnetworking" | tail -40 | cut -c1-220 || true
fi

log "5/5 Сайт"
site_add

echo "--- итог ---"
J=$(journalctl -u cs2-2 --since "$T0" --no-pager -o cat)
ok() { if printf '%s' "$J" | grep -q "$1"; then echo "  ✔ $2"; else echo "  ✘ $2 — НЕТ"; fi; }
ok "Finished loading plugin WeaponPaints" "скины (WeaponPaints)"
ok "Finished loading plugin TASHER Style" "TASHER Style"
ok "VIP" "VIP"
bash "$SELF" status || true
IP=$(curl -fsS -4 ifconfig.me 2>/dev/null || hostname -I | cut -d' ' -f1)
printf '\n\033[1;32m=== ГОТОВО ===\033[0m\nАдрес второго сервера: connect %s:%s\n' "$IP" "$PORT2"
