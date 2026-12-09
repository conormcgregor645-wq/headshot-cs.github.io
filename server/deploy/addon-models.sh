#!/usr/bin/env bash
# Какие модели персонажей лежат в аддоне Мастерской на сервере и какие из них уже подключены к TASHER Style.
# Нужен, чтобы подключить новые модели (model-add.sh), не зная заранее путь к .vmdl внутри аддона.
# Запуск от root:  bash addon-models.sh [ID аддона]        (по умолчанию — TASHER Pack, если подключён, иначе 3845716628 — TASHER Sounds)
#   печатает пути characters/…/*.vmdl и отмечает «подключена: ключ» или «НЕ подключена»;
#   подключить:  bash model-add.sh <ключ> "<название>" <путь .vmdl>   (ключ — как у модели на сайте, например neptune)
set -euo pipefail
ID=${1:-$(cat /etc/tasher/pack-addon.id 2>/dev/null || echo 3845716628)}
TS=/home/cs2/server/game/csgo/addons/counterstrikesharp/configs/plugins/TasherStyle/TasherStyle.json
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[[ "$ID" =~ ^[0-9]{6,12}$ ]] || { echo "ID аддона — только цифры"; exit 1; }
mapfile -t VPKS < <(find /home/cs2 -type f -name '*_dir.vpk' -path "*$ID*" 2>/dev/null)
if [ ${#VPKS[@]} -eq 0 ]; then
  mapfile -t VPKS < <(find /home/cs2 -type f -name "$ID*.vpk" 2>/dev/null)
fi
[ ${#VPKS[@]} -gt 0 ] || { echo "аддон $ID на сервере не найден — сервер его ещё не скачал (перезапусти cs2 и зайди на сервер)"; exit 1; }
printf 'аддон: %s\n' "${VPKS[@]}"
TS="$TS" python3 - "${VPKS[@]}" <<'PY'
import json, os, struct, sys

def vpk_files(path):
    # каталог VPK v1/v2: расширение → папка → имя файла (строки до нуля), у файла 18 байт описания + данные preload
    with open(path, "rb") as f:
        sig, ver, _ = struct.unpack("<III", f.read(12))
        if sig != 0x55AA1234: return []
        if ver == 2: f.read(16)
        def rs():
            b = bytearray()
            while True:
                c = f.read(1)
                if c in (b"\0", b""): return b.decode("utf-8", "replace")
                b += c
        out = []
        while True:
            ext = rs()
            if not ext: break
            while True:
                d = rs()
                if not d: break
                while True:
                    n = rs()
                    if not n: break
                    _, pre, _, _, _, _ = struct.unpack("<IHHIIH", f.read(18))
                    f.read(pre)
                    out.append(((d + "/") if d.strip() else "") + n + "." + ext)
        return out

files = set()
for p in sys.argv[1:]:
    files.update(vpk_files(p))
mdl = sorted(f[:-2] for f in files if f.startswith("characters/") and f.endswith(".vmdl_c"))
try: cfg = json.load(open(os.environ["TS"], encoding="utf-8")).get("Models") or {}
except Exception: cfg = {}
used = {}
for k, m in cfg.items():
    for side in ("Ct", "T"):
        if m.get(side): used[m[side]] = k
print(f"\nмоделей персонажей в аддоне: {len(mdl)}, подключено в TASHER Style: {len(cfg)}\n")
for m in mdl:
    print(("подключена: " + used[m]).ljust(26) if m in used else "НЕ подключена".ljust(26), m)
miss = [k for k, m in cfg.items() if m.get("Ct") and m["Ct"] not in mdl]
if miss: print("\nв конфиге есть, но в аддоне нет файла:", ", ".join(miss))
PY
