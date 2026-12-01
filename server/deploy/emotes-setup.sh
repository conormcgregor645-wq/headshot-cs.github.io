#!/usr/bin/env bash
# Эмоции и танцы в игре: плагин Fortnite Emotes & Dances (Cruze03, github.com/Cruze03/FortniteEmotesNDances)
# + его аддон в Мастерской (анимации, модель, звуки) через MultiAddonManager.
# Продаются на сайте за рубли; кто что купил — TASHER Style берёт из таблицы tasher_emotes и не даёт включить чужое.
# В игре: !e — список своих эмоций с номерами, !e 3 — включить, бинд: bind x "css_e 3". Меню всех эмоций: !emotes, !dances.
# Запуск от root:  bash emotes-setup.sh        (повторный запуск обновит плагин; конфиг и правки сохраняются)
set -euo pipefail
CSGO=/home/cs2/server/game/csgo
CSS=$CSGO/addons/counterstrikesharp
MAMCFG=$CSGO/cfg/multiaddonmanager/multiaddonmanager.cfg
ADDON=3328582199
CFG=$CSS/configs/plugins/FortniteEmotesNDances/FortniteEmotesNDances.json
log() { printf '\n\033[1;32m=== %s ===\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[ -d "$CSS" ] || { echo "нет CounterStrikeSharp в $CSS"; exit 1; }

log "1/4 MultiAddonManager"
if [ ! -d "$CSGO/addons/multiaddonmanager" ]; then
  URL=$(curl -fsSL https://api.github.com/repos/Source2ZE/MultiAddonManager/releases/latest | python3 -c 'import json,sys; a=json.load(sys.stdin)["assets"]; print(next(x["browser_download_url"] for x in a if x["name"].endswith(".zip") and "linux" in x["name"].lower()) if any("linux" in x["name"].lower() for x in a) else next(x["browser_download_url"] for x in a if x["name"].endswith(".zip")))')
  T=$(mktemp -d); curl -fsSL "$URL" -o "$T/mam.zip"; unzip -oq "$T/mam.zip" -d "$CSGO"; rm -rf "$T"
  echo "установлен: $URL"
else echo "уже установлен"; fi

log "2/4 Плагин эмоций (последний релиз)"
T=$(mktemp -d)
URL=$(curl -fsSL https://api.github.com/repos/Cruze03/FortniteEmotesNDances/releases/latest | python3 -c 'import json,sys; a=json.load(sys.stdin)["assets"]; z=[x for x in a if x["name"].endswith(".zip")]; print(z[0]["browser_download_url"])')
curl -fsSL "$URL" -o "$T/emotes.zip"; mkdir -p "$T/x"; unzip -oq "$T/emotes.zip" -d "$T/x"
echo "архив: $URL"
# раскладка архива бывает разной: ищем папку плагина (с FortniteEmotesNDances.dll) и папки shared/ рядом с ней
DLL=$(find "$T/x" -type f -name 'FortniteEmotesNDances.dll' | head -1)
[ -n "$DLL" ] || { echo "в архиве нет FortniteEmotesNDances.dll — посмотри релиз вручную"; find "$T/x" -maxdepth 4 | head -40; exit 1; }
mkdir -p "$CSS/plugins/FortniteEmotesNDances" "$CSS/shared"
# конфиг владельца не трогаем: копируем всё, кроме уже существующих файлов configs
cp -a "$(dirname "$DLL")/." "$CSS/plugins/FortniteEmotesNDances/"
find "$T/x" -type d -name shared | while read -r d; do cp -a "$d/." "$CSS/shared/"; done
# смещения игры для плагина (CBaseEntity_CollisionRulesChanged и др.): CounterStrikeSharp читает все *.json из gamedata/,
# без этого файла плагин падает при загрузке «Method … not found in gamedata.json»
mkdir -p "$CSS/gamedata"
find "$T/x" -type d -name gamedata | while read -r d; do cp -a "$d/." "$CSS/gamedata/"; done
ls "$CSS/gamedata" | grep -qi fortnite && echo "gamedata плагина: $(ls "$CSS/gamedata" | grep -i fortnite | tr '\n' ' ')" || echo "ВНИМАНИЕ: в релизе нет gamedata для эмоций — плагин может не загрузиться"
find "$T/x" -type d -path '*configs/plugins/FortniteEmotesNDances' | while read -r d; do mkdir -p "$(dirname "$CFG")"; cp -an "$d/." "$(dirname "$CFG")/"; done
rm -rf "$T"
[ -f "$CSS/shared/FortniteEmotesNDancesAPI/FortniteEmotesNDancesAPI.dll" ] && echo "API для TASHER Style: есть" || echo "ВНИМАНИЕ: нет shared/FortniteEmotesNDancesAPI — TASHER Style не сможет проверять покупки"
ls "$CSS/plugins/FortniteEmotesNDances"

log "3/4 Аддон $ADDON (анимации и звуки) в MultiAddonManager"
mkdir -p "$(dirname "$MAMCFG")"; touch "$MAMCFG"
CUR=$(sed -nE 's/^mm_extra_addons[[:space:]]+"([^"]*)".*/\1/p' "$MAMCFG" | head -1)
if [[ ",$CUR," == *",$ADDON,"* ]]; then NEW=$CUR; else NEW=${CUR:+$CUR,}$ADDON; fi
if grep -qE '^mm_extra_addons[[:space:]]+"' "$MAMCFG"; then
  sed -i -E "s/^(mm_extra_addons[[:space:]]+)\"[^\"]*\"/\1\"$NEW\"/" "$MAMCFG"
else echo "mm_extra_addons \"$NEW\"" >>"$MAMCFG"; fi
echo "mm_extra_addons \"$NEW\""
chown -R cs2:cs2 "$CSGO/addons" "$CSGO/cfg/multiaddonmanager" 2>/dev/null || true

log "4/4 Настройки плагина"
if [ ! -f "$CFG" ]; then
  echo "конфига ещё нет — запускаю сервер, чтобы плагин его создал (до 90 с)"
  systemctl restart cs2
  for _ in $(seq 1 45); do [ -f "$CFG" ] && break; sleep 2; done
fi
if [ -f "$CFG" ]; then
  CFG="$CFG" python3 - <<'PY'
import json, os, re, sys
p = os.environ["CFG"]
# Конфиг плагина — JSON с комментариями «// …» (первой строкой и после значений), json.load такой не читает.
# Поэтому значения меняем прямо в тексте (комментарии-подсказки остаются), а JSON разбираем только для проверки.
raw = open(p, encoding="utf-8-sig", newline="").read()   # newline="" — переводы строк файла (CRLF) не трогаем

def no_comments(s):
    out, i, in_str = [], 0, False
    while i < len(s):
        c = s[i]
        if in_str:
            out.append(c)
            if c == "\\":
                out.append(s[i + 1]); i += 2; continue
            if c == '"': in_str = False
        elif c == '"':
            in_str = True; out.append(c)
        elif s.startswith("//", i):
            j = s.find("\n", i); i = len(s) if j < 0 else j; continue
        else:
            out.append(c)
        i += 1
    return "".join(out)

def set_value(s, key, value):
    s2, n = re.subn(r'("%s"\s*:\s*)(true|false|-?\d+)' % re.escape(key), lambda m: m.group(1) + value, s, count=1)
    if not n: print(f"ВНИМАНИЕ: в конфиге нет ключа {key} — не изменён")
    return s2

raw = set_value(raw, "ChatTriggersEnabled", "false")      # слова в чате («dab», «floss») не включают эмоции — только меню, !e и бинды
raw = set_value(raw, "StopDamageWhenInEmote", "false")    # во время эмоции по игроку можно стрелять — честно
# !dances и !dance теперь открывают наше колесо танцев (VIPCore), старое меню плагина — !dancelist; эмоций в магазине нет
def set_list(s, key, items):
    s2, n = re.subn(r'("%s"\s*:\s*)\[[^\]]*\]' % re.escape(key), lambda m: m.group(1) + json.dumps(items), s, count=1)
    if not n: print(f"ВНИМАНИЕ: в конфиге нет ключа {key} — не изменён")
    return s2
raw = set_list(raw, "DanceCommand", ["dancelist"])
raw = set_list(raw, "EmoteCommand", ["emotelist"])
try:
    j = json.loads(no_comments(raw))
except ValueError as e:
    sys.exit(f"конфиг не разобрался ({e}) — файл не тронут")
with open(p, "w", encoding="utf-8", newline="") as f:
    f.write(raw)
print(f"ChatTriggersEnabled={j.get('ChatTriggersEnabled')}  StopDamageWhenInEmote={j.get('StopDamageWhenInEmote')}  EmoteAllowedPeriod={j.get('EmoteAllowedPeriod')}")
n = len(j.get("EmoteDances") or [])
print(f"эмоций и танцев в конфиге: {n}" + ("  ВНИМАНИЕ: список пуст — в релизе не было конфига, эмоции не появятся" if n == 0 else ""))
PY
  chown cs2:cs2 "$CFG" 2>/dev/null || true
else echo "ВНИМАНИЕ: конфиг $CFG не появился — посмотри лог сервера (journalctl -u cs2 -n 100)"; fi
systemctl restart cs2
echo "Готово. TASHER Style должен быть новой версии (bash vip-setup.sh). Первый заход игрока будет дольше — скачается аддон с эмоциями."
echo "Проверка в игре: !e — список своих эмоций; купленная эмоция включается, чужая пишет «не куплена»."
