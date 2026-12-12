"use strict";
// Сборка: цены прокрутки, части, штраф, награда и честность (средний возврат меньше потраченного). node test/ctor
const os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { open, tx } = require("../lib/db");
const G = require("../lib/game");
const { makeConstructor, POOLS, SHARE, EDGE, evalParts, offersFor } = require("../lib/constructor");
let fails = 0; const ok = (c, n, x) => { if (!c) fails++; console.log((c ? "  ok  " : "FAIL  ") + n + (c ? "" : " " + JSON.stringify(x))); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasher-ctor-")), db = open(path.join(dir, "t.db"));
db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(1,'765','A',1000000,0,0,0)").run();
class E extends Error {} const bad = m => { throw new E(m); };
const addMoney = (uid, cur, d) => { const v = db.prepare(`SELECT ${cur} v FROM users WHERE id=?`).get(uid).v + d; if (v < 0) bad("Не хватает"); db.prepare(`UPDATE users SET ${cur}=? WHERE id=?`).run(v, uid); return v; };
const given = []; const giveItem = (uid, it) => { given.push(it); return it; };
const C = makeConstructor({ db, tx: fn => tx(db, fn), addMoney, giveItem, bad, now: () => 1 });
const tk = () => db.prepare("SELECT tk FROM users WHERE id=1").get().tk;
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };

ok(POOLS.size > 40 && POOLS.has("AK-47") && !POOLS.has("Агент CT"), "оружие в сборке есть, агентов нет", POOLS.size);
ok(Math.abs(SHARE.reduce((a, b) => a + b) - 1) < 1e-9, "доли частей в сумме 100%");
const P = POOLS.get("AK-47");
ok(P.cost.every((c, k) => c >= SHARE[k] * P.mean * EDGE - 1), "прокрутка не дешевле средней цены части");

// полная сборка = цена скина, разные части — со штрафом
const a = P.pool[10], b = P.pool[20], c = P.pool[30];
const full = evalParts(P, [a.s, a.s, a.s]); ok(full.full && full.value === a.p && full.pen === 0, "три одинаковые части = скин целиком", full);
const two = evalParts(P, [a.s, a.s, b.s]); ok(two.pen === 0.08 && two.value === Math.floor(two.sum * 0.92), "две одинаковые −8%", two);
const one = evalParts(P, [a.s, b.s, c.s]); ok(one.pen === 0.2 && one.value === Math.floor(one.sum * 0.8), "все разные −20%", one);
ok(offersFor(5000).every(o => o.p <= 5000) && offersFor(5000).length > 5, "награда не дороже сборки");

// прокрутка
const t0 = tk(); const r = C.spin(1, "AK-47", 0);
ok(tk() === t0 - P.cost[0] && r.s.parts[0] && !r.s.parts[1], "прокрутка ствола списала цену", r.s);
ok(throws(() => C.spin(1, "AWP", 1), /забери/), "оружие не сменить, пока сборка не забрана");
ok(throws(() => C.finish(1, "tk"), /все три/), "забрать можно только с тремя частями");
C.spin(1, "AK-47", 1); C.spin(1, "AK-47", 2);
const st = C.state(1), of = C.offers(1);
if (st.full) { const f = C.finish(1); ok(f.item && f.item.w === "AK-47", "полная сборка дала скин"); }
else {
  const pick = of.list[0]; const before = tk(); const f = C.finish(1, pick.key);
  ok(f.item && f.item.s === pick.s && tk() === before + (st.value - pick.p), "выбран предмет, остаток вернулся ТК", { f, st, pick });
}
ok(!C.state(1), "после забора сборка закрыта");
// можно забрать всё TasherCoins
for (const k of [0, 1, 2]) C.spin(1, "Glock-18", k);
const s2 = C.state(1), b2 = tk(); C.finish(1, s2.full ? undefined : "tk");
ok(s2.full || tk() === b2 + s2.value, "забрать сборку TasherCoins");
ok(throws(() => { for (const k of [0, 1, 2]) C.spin(1, "P250", k); C.finish(1, "Керамбит|Fade|0|0"); }, /дороже|из списка/), "нельзя взять предмет дороже сборки");
db.prepare("DELETE FROM ctor").run();

// честность: случайные сборки (без стратегии) возвращают меньше, чем стоят
let spent = 0, back = 0;
for (const P2 of POOLS.values()) for (let n = 0; n < 300; n++) {
  const parts = [0, 1, 2].map(() => P2.pool[Math.floor(G.rnd() * P2.pool.length)].s);
  spent += P2.cost.reduce((x, y) => x + y); back += evalParts(P2, parts).value;
}
ok(back / spent < 0.95, "средний возврат меньше 95% от потраченного", back / spent);
console.log("возврат " + (back / spent * 100).toFixed(1) + "%");
console.log(fails ? `Ошибок: ${fails}` : "Все проверки пройдены"); process.exit(fails ? 1 : 0);
