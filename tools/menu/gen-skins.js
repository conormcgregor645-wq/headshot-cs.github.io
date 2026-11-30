"use strict";
// Картинки скинов для панели «Мои скины» в меню сервера.
// Картинки берутся из файлов самой игры (panorama/images/econ/...), в аддон ничего не кладём.
// Сервер может только включать классы, поэтому картинка выбирается парой классов: w<номер оружия> + k<номер раскраски>.
// Номера плотные (0, 1, 2…), чтобы классов было мало: у игры лимит ~1000 имён классов, которые шлёт сервер.
//
// Запуск при обновлении базы предметов:
//   node tools/menu/gen-skins.js <skins_not_grouped.json из github.com/ByMykel/CSGO-API>
// Пишет tools/menu/tasher_skins.css (стили аддона) и server/data/hudimg.json (сайт отдаёт плагину номера классов).
const fs = require("node:fs");
const path = require("node:path");

const src = process.argv[2];
if (!src) { console.error("укажи путь к skins_not_grouped.json"); process.exit(1); }
const list = JSON.parse(fs.readFileSync(src, "utf8"));

const weapons = new Map(); // weapon_id -> { id: "weapon_ak47", paints: Map(paint_index -> { pat, color }) }
for (const x of list) {
  const def = x && x.weapon && +x.weapon.weapon_id, wid = x && x.weapon && x.weapon.id, pat = x && x.pattern && x.pattern.id, pi = +(x && x.paint_index);
  if (!def || !wid || !pat || !pi) continue;
  if (x.category && x.category.id === "loadoutslot_equipment") continue;
  let w = weapons.get(def); if (!w) weapons.set(def, w = { id: wid, paints: new Map() });
  if (!w.paints.has(pi)) w.paints.set(pi, { pat, color: (x.rarity && x.rarity.color) || "#b0c3d9" });
}

const COLORS = ["#b0c3d9", "#5e98d9", "#4b69ff", "#8847ff", "#d32ce6", "#eb4b4b", "#e4ae39"];
const rIdx = c => { const i = COLORS.indexOf(String(c).toLowerCase()); return i < 0 ? 0 : i; };
const IMG = "s2r://panorama/images/econ";
const map = {}; // "def|paint" -> [w, k, r]
const css = [
  "/* Сгенерировано tools/menu/gen-skins.js — не править руками. Картинки — из файлов игры. */",
];
const defs = [...weapons.keys()].sort((a, b) => a - b);
let maxK = 0, rules = 0;
defs.forEach((def, wi) => {
  const w = weapons.get(def);
  const glove = !w.id.startsWith("weapon_");
  if (!glove) { css.push(`.w${wi}.k0 .tm-sk-img { background-image: url( "${IMG}/weapons/base_weapons/${w.id}_png.vtex" ); }`); rules++; }
  map[def + "|0"] = [wi, 0, 0];
  const paints = [...w.paints.keys()].sort((a, b) => a - b);
  paints.forEach((pi, j) => {
    const k = j + 1, p = w.paints.get(pi);
    maxK = Math.max(maxK, k);
    css.push(`.w${wi}.k${k} .tm-sk-img { background-image: url( "${IMG}/default_generated/${w.id}_${p.pat}_light_png.vtex" ); }`); rules++;
    map[def + "|" + pi] = [wi, k, rIdx(p.color)];
  });
});
const here = __dirname;
fs.writeFileSync(path.join(here, "tasher_skins.css"), css.join("\n") + "\n");
fs.writeFileSync(path.join(here, "..", "..", "server", "data", "hudimg.json"), JSON.stringify(map));
console.log(`оружия: ${defs.length}, раскрасок: ${rules}, классов w: ${defs.length}, k: ${maxK + 1}`);
