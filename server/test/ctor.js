"use strict";
// Сборка: цены прокрутки, части, штраф, награда и честность (средний возврат меньше потраченного). node test/ctor
const os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { open, tx } = require("../lib/db");
const G = require("../lib/game");
const { makeConstructor, POOLS, evalParts, offersFor, pick } = require("../lib/constructor");
let fails = 0; const ok = (c, n, x) => { if (!c) fails++; console.log((c ? "  ok  " : "FAIL  ") + n + (c ? "" : " " + JSON.stringify(x))); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasher-ctor-")), db = open(path.join(dir, "t.db"));
db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(1,'765','A',1000000,0,0,0)").run();
class E extends Error {} const bad = m => { throw new E(m); };
const addMoney = (uid, cur, d) => { const v = db.prepare(`SELECT ${cur} v FROM users WHERE id=?`).get(uid).v + d; if (v < 0) bad("Не хватает"); db.prepare(`UPDATE users SET ${cur}=? WHERE id=?`).run(v, uid); return v; };
const given = []; const giveItem = (uid, it) => { given.push(it); return it; };
const C = makeConstructor({ db, tx: fn => tx(db, fn), addMoney, giveItem, bad, now: () => 1 });
const tk = () => db.prepare("SELECT tk FROM users WHERE id=1").get().tk;
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };

ok(POOLS.size === 5 && POOLS.has("karambit") && POOLS.has("pknife") && !POOLS.has("awp"), "5 видов ножей, пушек нет", [...POOLS.keys()]);
for (const P of POOLS.values()) {
  ok(Math.abs(P.shares.reduce((a, b) => a + b) - 1) < 1e-9 && Math.abs(P.parts.reduce((a, p) => a + p.w, 0) - 1) < 1e-3, P.n + ": доли и ширины частей = 100%");
  ok(Math.abs(P.pool.reduce((a, x) => a + x.ch, 0) - 1) < 1e-9, P.n + ": шансы в сумме 100%");
}
const P = POOLS.get("karambit");
ok(P.pool.length >= 20 && P.by.has("Керамбит|Fade") && P.parts.length === 3, "Керамбит: 3 части, пул скинов", P.pool.length);
ok(P.pool[0].ch > P.pool.at(-1).ch * 5, "дорогие скины выпадают реже дешёвых", P.pool[0].ch / P.pool.at(-1).ch);
const [a, b, c] = [P.pool[3].k, P.pool[5].k, P.pool[7].k];
const full = evalParts(P, [a, a, a]); ok(full.full && full.pen === 0 && full.value === P.by.get(a).p, "все части одного скина = скин целиком", full);
const two = evalParts(P, [a, a, b]); ok(two.pen === 0.08 && two.value === Math.floor(two.sum * 0.92), "есть совпадения −8%", two);
const one = evalParts(P, [a, b, c]); ok(one.pen === 0.2 && one.value === Math.floor(one.sum * 0.8), "все разные −20%", one);
ok(offersFor(5000).every(o => o.p <= 5000) && offersFor(5000).length > 5, "награда не дороже сборки");

const t0 = tk(); const r = C.spin(1, "karambit", 0);
ok(tk() === t0 - P.cost[0] && r.s.parts[0] && !r.s.parts[1] && r.s.parts.length === 3, "прокрутка ствола списала цену", r.s);
ok(throws(() => C.spin(1, "m9", 1), /забери/), "оружие не сменить, пока сборка не забрана");
ok(throws(() => C.finish(1, "tk"), /все части/), "забрать можно только со всеми частями");
for (const k of [1, 2]) C.spin(1, "karambit", k);
const st = C.state(1), of = C.offers(1);
if (st.full) { const f = C.finish(1); ok(f.item && f.item.w === "Керамбит", "полная сборка дала скин"); }
else { const before = tk(), f = C.finish(1); ok((f.item ? f.back <= st.value * 0.15 + 1 : f.back === st.value) && tk() === before + f.back && f.back >= 0, "случайный предмет на сумму сборки, остаток ТК", { f, st }); }
ok(!C.state(1), "после забора сборка закрыта");

for (const k of [0, 1, 2]) C.spin(1, "butterfly", k);
const s2 = C.state(1), b2 = tk(); C.finish(1, "tk");
ok(tk() === b2 + s2.value, "забрать сборку TasherCoins");
C.spin(1, "m9", 0); const U = POOLS.get("m9").pool;
db.prepare("UPDATE ctor SET parts=? WHERE user_id=1").run(JSON.stringify([U[0].k, U[1].k, U[2].k]));
ok(throws(() => C.finish(1, "Керамбит|Doppler Black Pearl|0|0"), /дороже|из списка/), "нельзя взять предмет дороже сборки");
db.prepare("DELETE FROM ctor").run();
{ // 3 часа на сборку: не забрал — закрылась сама, части зачислены TasherCoins (−20%, если собраны не все)
  let T = 1000; const C2 = makeConstructor({ db, tx: fn => tx(db, fn), addMoney, giveItem, bad, now: () => T });
  C2.spin(1, "karambit", 0); const s0 = C2.state(1);
  ok(s0.left === 3 * 3600e3, "таймер 3 часа с первой прокрутки", s0.left);
  T += 3600e3; ok(C2.state(1).left === 2 * 3600e3, "таймер идёт");
  const b = tk(); T += 2 * 3600e3 + 1;
  ok(!C2.state(1) && tk() === b + Math.floor(s0.sum * 0.8), "через 3 часа сборка закрылась, части зачислены −20%", { b, now: tk(), sum: s0.sum });
}
// старая сборка (формат по имени оружия) возвращает потраченное
db.prepare("INSERT INTO ctor(user_id,w,parts,spent,spins,t) VALUES(1,'AK-47','[null,null,null]',500,1,0)").run();
const b3 = tk(); ok(C.state(1) === null && tk() === b3 + 500, "старая сборка закрыта, ТК вернулись");

// честность: случайные сборки без стратегии возвращают меньше, чем стоят
let spent = 0, back = 0;
for (const P2 of POOLS.values()) for (let n = 0; n < 4000; n++) {
  const parts = P2.parts.map(() => pick(P2, G.rnd()).k);
  spent += P2.cost.reduce((x, y) => x + y); back += evalParts(P2, parts).value;
}
ok(back / spent < 0.95 && back / spent > 0.6, "средний возврат 60–95%", back / spent);
console.log("возврат " + (back / spent * 100).toFixed(1) + "%");
for (const P2 of POOLS.values()) console.log("  " + P2.n.padEnd(13) + " прокрутка " + P2.cost.join("/") + " ТК, скинов " + P2.pool.length);
console.log(fails ? `Ошибок: ${fails}` : "Все проверки пройдены"); process.exit(fails ? 1 : 0);
