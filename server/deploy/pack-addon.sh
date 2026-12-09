#!/usr/bin/env bash
# Один аддон вместо нескольких: в списке MultiAddonManager старые ID заменяются одним ID пака (TASHER Pack).
# Игрок при входе качает пак один раз вместо каждого аддона по очереди. Меню остаётся отдельным аддоном.
# Запуск от root:  bash pack-addon.sh <ID пака> <ID старого аддона> [ещё ID...]
#   пак встаёт на место первого из старых, остальные убираются; порядок прочих аддонов не меняется.
#   откат:  bash pack-addon.sh undo   — вернуть список, который был до замены
# Сервер CS2 перезапускается (игроков выкинет на минуту).
set -euo pipefail
CSGO=/home/cs2/server/game/csgo
MAMCFG=$CSGO/cfg/multiaddonmanager/multiaddonmanager.cfg
STATE=/etc/tasher/pack-addon; mkdir -p /etc/tasher
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[ -f "$MAMCFG" ] || { echo "нет $MAMCFG — MultiAddonManager не установлен"; exit 1; }
addons() { sed -nE 's/^mm_extra_addons[[:space:]]+"([^"]*)".*/\1/p' "$MAMCFG" | head -1; }
put_addons() {
  if grep -qE '^mm_extra_addons[[:space:]]+"' "$MAMCFG"; then sed -i -E "s/^(mm_extra_addons[[:space:]]+)\"[^\"]*\"/\1\"$1\"/" "$MAMCFG"
  else echo "mm_extra_addons \"$1\"" >>"$MAMCFG"; fi
  chown cs2:cs2 "$MAMCFG" 2>/dev/null || true
}

if [ "${1:-}" = undo ]; then
  [ -f "$STATE.before" ] || { echo "нечего откатывать"; exit 1; }
  put_addons "$(cat "$STATE.before")"; rm -f "$STATE.id"
  echo "mm_extra_addons \"$(addons)\""; systemctl restart cs2; echo "Готово: вернул прежний список аддонов"; exit 0
fi
PACK=${1:-}; shift || true
[[ "$PACK" =~ ^[0-9]{6,12}$ ]] || { echo "используй: bash pack-addon.sh <ID пака> <ID старых аддонов...>"; exit 1; }
[ $# -ge 1 ] || { echo "укажи ID старых аддонов, которые вошли в пак"; exit 1; }
for x in "$@"; do [[ "$x" =~ ^[0-9]{6,12}$ ]] || { echo "ID аддона — только цифры: $x"; exit 1; }; done

CUR=$(addons)
echo "было:  mm_extra_addons \"$CUR\""
[ -f "$STATE.before" ] || printf '%s' "$CUR" >"$STATE.before"
NEW=""; placed=0
IFS=',' read -ra LIST <<<"$CUR"
for a in "${LIST[@]}"; do
  [ -n "$a" ] || continue
  old=0; for x in "$@"; do [ "$a" = "$x" ] && old=1; done
  if [ "$a" = "$PACK" ]; then old=1; fi
  if [ $old = 1 ]; then
    [ $placed = 0 ] && { NEW=${NEW:+$NEW,}$PACK; placed=1; }
  else NEW=${NEW:+$NEW,}$a; fi
done
[ $placed = 1 ] || NEW=${NEW:+$NEW,}$PACK
put_addons "$NEW"; echo "$PACK" >"$STATE.id"
echo "стало: mm_extra_addons \"$NEW\""
for x in "$@"; do [[ ",$CUR," == *",$x,"* ]] || echo "  внимание: аддона $x в списке не было"; done
systemctl restart cs2
echo "Готово. Первый вход игрока — одна загрузка пака. Проверь модели (!menu → Модели), оружие и звуки."
echo "Модели в паке на сервере:  bash /opt/tasher/server/deploy/addon-models.sh $PACK"
echo "Если что-то не так:  bash /opt/tasher/server/deploy/pack-addon.sh undo"
