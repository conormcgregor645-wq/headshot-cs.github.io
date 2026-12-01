#!/usr/bin/env python3
"""Картинки моделей игроков для меню сервера (панель «Модели») и танцев (колесо танцев).

Берёт портреты с сайта (img/models/<ключ>.webp), делает PNG 240×320 в tools/menu/models/ и пишет стили
tools/menu/tasher_models.css: класс mdl-<ключ> на карточке включает картинку. Build-Menu.ps1 кладёт PNG в аддон
и компилирует их через обёртку <имя>_png.vtex (так игра читает растровые картинки).
Запуск после новой модели на сайте: python3 tools/menu/gen-models.py
"""
import json, os
from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.join(here, "..", "..")
out = os.path.join(here, "models")
os.makedirs(out, exist_ok=True)
items = [x for x in json.load(open(os.path.join(root, "server", "data", "cosmetics.json"), encoding="utf-8")) if x.get("cat") == "model"]
css = ["/* Сгенерировано tools/menu/gen-models.py — не править руками. Портреты моделей в панели «Модели». */"]
n = 0
for it in items:
    v = it["v"]
    src = os.path.join(root, "img", "models", v + ".webp")
    if not os.path.exists(src):
        continue
    im = Image.open(src).convert("RGB")
    w, h = im.size
    # кадр 3:4 по центру, затем 240×320
    tw = min(w, h * 3 // 4); th = tw * 4 // 3
    im = im.crop(((w - tw) // 2, (h - th) // 2, (w - tw) // 2 + tw, (h - th) // 2 + th)).resize((240, 320), Image.LANCZOS)
    im.save(os.path.join(out, v + ".png"), optimize=True)
    css.append(f'.TmModels .mdl-{v} .tm-sk-img {{ width: 93px; height: 124px; wash-color: #ffffff00; border-radius: 8px; '
               f'background-image: url( "s2r://panorama/images/custom_game/tasher_menu/models/{v}_png.vtex" ); }}')
    n += 1
# танцы: кадр превью с сайта (img/dances/em_<ключ>.webp) → круглая картинка в колесе танцев (класс dn-<ключ>)
dances = [x for x in json.load(open(os.path.join(root, "server", "data", "cosmetics.json"), encoding="utf-8")) if x.get("cat") == "emote"]
nd = 0
for it in dances:
    src = os.path.join(root, "img", "dances", it["id"] + ".webp")
    if not os.path.exists(src):
        continue
    k = it["id"][3:]
    im = Image.open(src).convert("RGB")
    w, h = im.size
    # квадрат вокруг фигуры: она в центре кадра 3:4, чуть ниже середины
    sz = int(w * 0.9); x0 = (w - sz) // 2; y0 = min(h - sz, int(h * 0.24))
    im = im.crop((x0, y0, x0 + sz, y0 + sz)).resize((128, 128), Image.LANCZOS)
    im.save(os.path.join(out, "dance_" + k + ".png"), optimize=True)
    css.append(f'.dn-{k} .tw-img {{ wash-color: #ffffff00; '
               f'background-image: url( "s2r://panorama/images/custom_game/tasher_menu/models/dance_{k}_png.vtex" ); }}')
    nd += 1
print("танцев:", nd)
open(os.path.join(here, "tasher_models.css"), "w", encoding="utf-8").write("\n".join(css) + "\n")
print("портретов:", n)
