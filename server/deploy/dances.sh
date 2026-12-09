#!/usr/bin/env bash
# Танцы на сервере: выключить / включить целиком (плагин Fortnite Emotes & Dances и его аддон в Мастерской).
# Запуск от root:  bash dances.sh off   — плагин уходит в plugins/disabled, аддон убирается из загрузок при входе
#                  bash dances.sh on    — вернуть как было
# Без плагина TASHER Style сам отвечает «Эмоции на этом сервере пока выключены», а зажатие F снова обычный осмотр оружия.
# Купленные танцы у игроков сохраняются (таблица на сайте не трогается). Сервер CS2 перезапускается.
set -euo pipefail
CSGO=/home/cs2/server/game/csgo
CSS=$CSGO/addons/counterstrikesharp
MAMCFG=$CSGO/cfg/multiaddonmanager/multiaddonmanager.cfg
ADDON=3328582199
PL=$CSS/plugins/FortniteEmotesNDances
OFF=$CSS/plugins/disabled/FortniteEmotesNDances
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
addons() { sed -nE 's/^mm_extra_addons[[:space:]]+"([^"]*)".*/\1/p' "$MAMCFG" 2>/dev/null | head -1; }
put_addons() {
  if grep -qE '^mm_extra_addons[[:space:]]+"' "$MAMCFG"; then sed -i -E "s/^(mm_extra_addons[[:space:]]+)\"[^\"]*\"/\1\"$1\"/" "$MAMCFG"
  else echo "mm_extra_addons \"$1\"" >>"$MAMCFG"; fi
  chown cs2:cs2 "$MAMCFG" 2>/dev/null || true
}
case "${1:-}" in
  off)
    if [ -d "$PL" ]; then mkdir -p "$(dirname "$OFF")"; rm -rf "$OFF"; mv "$PL" "$OFF"; echo "плагин танцев выключен ($OFF)"; else echo "плагин танцев уже выключен"; fi
    if [ -f "$MAMCFG" ]; then
      NEW=$(addons | tr ',' '\n' | { grep -vx "$ADDON" || true; } | paste -sd, -); put_addons "$NEW"; echo "mm_extra_addons \"$NEW\""
    fi ;;
  on)
    if [ -d "$OFF" ]; then rm -rf "$PL"; mv "$OFF" "$PL"; chown -R cs2:cs2 "$PL"; echo "плагин танцев включён"; else echo "выключенного плагина нет — поставь заново: bash emotes-setup.sh"; fi
    if [ -f "$MAMCFG" ]; then
      CUR=$(addons); if [[ ",$CUR," == *",$ADDON,"* ]]; then NEW=$CUR; else NEW=${CUR:+$CUR,}$ADDON; fi; put_addons "$NEW"; echo "mm_extra_addons \"$NEW\""
    fi ;;
  *) echo "используй: bash dances.sh off   или   bash dances.sh on"; exit 1 ;;
esac
systemctl restart cs2
echo "Готово. На сайте танцы скрыты отдельно (обновление сайта); покупку включает TASHER_DANCES=1."
