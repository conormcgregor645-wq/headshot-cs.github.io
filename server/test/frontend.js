"use strict";
// Проверяем синтаксис монолитного inline-JS и видимые требования UPD без запуска браузера.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const html = fs.readFileSync(path.join(__dirname, "../../index.html"), "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].filter(m => !/type="application\/ld\+json"/.test(m[0]));
assert.ok(scripts.length, "В index.html должен быть inline-JavaScript");
for (const [i, match] of scripts.entries()) {
  new vm.Script(match[1], { filename: `index.html:inline-${i+1}` });
}
assert.ok(!html.includes('id="lgBox"'), "Таблица лиг должна быть убрана с сайта");
assert.ok(!html.includes('${clanTag(p)}${lgChip(p)}'), "Лиги не должны выводиться в строках рейтинга");
assert.match(html, /#admTabs \[data-t="ev"\].*display:none!important/, "Вкладка событий должна быть скрыта");
assert.match(html, /TASHER UPD — arena-style battle pass/, "Боевой пропуск должен получить новый дизайн");
assert.match(html, /\$\{esc\(m\)\}<small>/, "Имя карты экранируется при вставке в HTML");
const passArt = fs.readFileSync(path.join(__dirname, "../../assets/winter-ops-card.avif"));
assert.ok(passArt.length > 10000, "Winter Ops card is missing or unusually small");
assert.equal(passArt.toString("ascii", 4, 8), "ftyp", "Winter Ops card must be a valid ISO-BMFF/AVIF container");
// пропуск: карта из 5 глав с фонами и наградами на пьедесталах
for (let n = 1; n <= 5; n++) {
  const bg = fs.readFileSync(path.join(__dirname, `../../img/pass/ch${n}.webp`));
  assert.ok(bg.length > 30000 && bg.toString("ascii", 8, 12) === "WEBP", `Pass chapter ${n} background must be a real WebP`);
}
assert.match(html, /img\/pass\/ch\$\{c\}\.webp/, "Pass must use the chapter background");
assert.match(html, /class="tp-map"/, "Pass must render the chapter map");
assert.match(html, /img\/pass\/hero\.webp/, "Pass hero art");
assert.ok(fs.statSync(path.join(__dirname, "../../img/pass/hero.webp")).size > 50000, "Pass hero image missing");
assert.match(html, /data-pzlv=/, "Map pedestals must be selectable");
assert.match(html, /data-psclaim=/, "Rewards must stay claimable");
assert.match(html, /@media\(max-width:620px\)/, "Pass must define phone layout rules");
// владелец хочет анимации всегда: системное «уменьшить движение» (Windows/Chrome) их не выключает
for (const m of html.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)([^{]*)\{/g)) assert.match(m[1], /max-width:1px/, "Reduced-motion rules must stay neutralised: " + m[0]);
assert.doesNotMatch(html, /matchMedia\(["']\(prefers-reduced-motion/, "JS must not switch animations off by reduced-motion");
console.log(`Frontend: ${scripts.length} inline JS block(s) parsed; UPD smoke checks passed`);

// каталог оформления на сайте совпадает с серверным: те же предметы, цены и пометки эксклюзивов
{
  const vm = require("node:vm");
  const html = fs.readFileSync(path.join(__dirname, "../../index.html"), "utf8");
  const src = html.slice(html.indexOf("var CI=["), html.indexOf("];", html.indexOf("var CI=[")) + 2);
  const CI = vm.runInNewContext(src + ";CI");
  const SRVC = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/cosmetics.json"), "utf8"));
  const site = new Map(CI.map(x => [x.id, x]));
  const bad = SRVC.filter(x => { const y = site.get(x.id); return !y || y.p !== x.p || y.cat !== x.cat || (y.ex || "") !== (x.ex || "") || (y.lv || 0) !== (x.lv || 0); }).map(x => x.id);
  if (bad.length || CI.length !== SRVC.length) { console.error("Каталог оформления на сайте и сервере расходится:", bad, CI.length, SRVC.length); process.exit(1); }
  console.log("Каталог оформления: сайт и сервер совпадают (" + CI.length + ")");
}

// данные скинов вынесены в js/data.js: файл разбирается, а ?v= в index.html совпадает с его содержимым
{
  const crypto = require("node:crypto");
  const html = fs.readFileSync(path.join(__dirname, "../../index.html"), "utf8");
  const data = fs.readFileSync(path.join(__dirname, "../../js/data.js"), "utf8");
  new vm.Script(data, { filename: "js/data.js" });
  const v = crypto.createHash("sha256").update(data).digest("hex").slice(0, 8);
  if (!html.includes(`<script src="js/data.js?v=${v}"></script>`)) { console.error("js/data.js изменён — обнови ?v= в index.html на " + v); process.exit(1); }
  console.log("Данные скинов: js/data.js?v=" + v);
}
