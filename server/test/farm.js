"use strict";
// Ферма: покупка карт и слотов, майнинг только за активную игру, износ, лимит в сутки, ремонт и продажа. node test/farm.js
const os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { open, tx } = require("../lib/db");
const { makeFarm, LIFE_H, DAY_CAP } = require("../lib/farm");
let fails = 0; const ok = (c, n, x) => { if (!c) fails++; console.log((c ? "  ok  " : "FAIL  ") + n + (c ? "" : " " + JSON.stringify(x))); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasher-farm-")), db = open(path.join(dir, "t.db"));
const T0 = Date.UTC(2026, 11, 10, 9); let T = T0; // 12:00 МСК
db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(1,'765','A',20000,0,?,?)").run(T0, T0);
const u = { id: 1, steamid: "765" };
class E extends Error { constructor(c, m) { super(m); this.code = c; } }
const bad = (m, c = 400) => { throw new E(c, m); };
const addMoney = (uid, cur, d) => { const v = db.prepare(`SELECT ${cur} v FROM users WHERE id=?`).get(uid).v + d; if (v < 0) bad("мало", 402); db.prepare(`UPDATE users SET ${cur}=? WHERE id=?`).run(v, uid); return v; };
const owned = new Set(), grants = [];
const F = makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad, now: () => T, ownsCos: (sid, id) => owned.has(id), giveCos: (u, id) => owned.add(id), addGrant: (...a) => grants.push(a) });
const tk = () => db.prepare("SELECT tk FROM users WHERE id=1").get().tk;
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };

F.buy(u, "rtx3060"); F.buy(u, "gt1030");
ok(tk() === 20000 - 1500 - 300, "карты списывают ТК", tk());
ok(throws(() => F.buy(u, "gt1030"), /слоты заняты/), "больше двух карт без нового слота нельзя");
F.slot(u); ok(F.state(u.steamid).slots === 3 && tk() === 20000 - 1800 - 2000, "третий слот за 2000 ТК");

// без активности не майнит
for (let i = 0; i < 30; i++) { T += 60e3; F.minute([u.steamid], T); }
ok(F.state(u.steamid).hash === 0, "АФК не майнит");
// активен: фраг каждые 5 минут
for (let i = 0; i < 60; i++) { T += 60e3; if (i % 5 === 0) F.apply({ e: "kill", t: T, a: { sid: u.steamid }, v: { sid: "x" } }); F.minute([u.steamid], T); }
const s1 = F.state(u.steamid);
ok(Math.abs(s1.hash - 4.5) < 0.05, "час игры с RTX 3060 + GT 1030 = 4,5 Хэш", s1.hash);
ok(s1.mining, "ферма помечена как работающая");
ok(Math.abs(s1.gpus[0].used - 1) < 0.01, "износ — час на карту", s1.gpus[0].used);

// лимита в сутки нет
ok(DAY_CAP === 0, "лимита в сутки нет");

// поломка и ремонт
db.prepare("UPDATE farm_gpu SET used=? WHERE model='gt1030'").run(LIFE_H);
const g = F.state(u.steamid).gpus.find(x => x.k === "gt1030");
ok(g.broken && g.repair === 15, "сломанная GT 1030 чинится за 15 Хэш", g);
db.prepare("UPDATE farm SET hash=100 WHERE sid=?").run(u.steamid);
F.repair(u, g.id); ok(!F.state(u.steamid).gpus.find(x => x.k === "gt1030").broken && F.state(u.steamid).hash === 85, "ремонт списывает Хэши");
ok(throws(() => F.repair({ id: 2, steamid: "999" }, g.id), /не твоя/), "чужую карту не починить");

// охлаждение и продажа
F.cool(u); ok(F.state(u.steamid).cool && F.state(u.steamid).hash === 25, "охлаждение за 60 Хэш");
const before = tk(), id3060 = F.state(u.steamid).gpus.find(x => x.k === "rtx3060").id;
const r = F.sell(u, id3060);
ok(r.got > 0 && r.got < 600 && tk() === before + r.got, "продажа возвращает до 40% цены", r);
ok(throws(() => F.buy(u, "nope"), /Нет такой/), "неизвестную карту не купить");

// Крипторынок
db.prepare("UPDATE farm SET hash=2000 WHERE sid=?").run(u.steamid);
F.market(u, "nk_hash"); ok(owned.has("nk_hash") && F.state(u.steamid).hash === 1800, "цвет ника за 200 Хэш");
ok(throws(() => F.market(u, "nk_hash"), /Уже есть/), "второй раз не купить");
ok(throws(() => F.market(u, "slot7"), /слоты 3–6/), "7-й слот — после слотов за ТК");
F.market(u, "elite3"); ok(grants.length === 1 && grants[0][1] === "ELITE" && grants[0][2] === 3, "ELITE на 3 дня", grants);
F.market(u, "boost"); const bs = F.state(u.steamid); ok(bs.boostUntil > T, "разгон включён");
const h0 = bs.hash; for (let i = 0; i < 60; i++) { T += 60e3; if (i % 5 === 0) F.apply({ e: "kill", t: T, a: { sid: u.steamid }, v: { sid: "x" } }); F.minute([u.steamid], T); }
ok(Math.abs(F.state(u.steamid).hash - h0 - 1.5) < 0.15, "разгон ×1,5 (GT 1030: 1,5 Хэш за час)", F.state(u.steamid).hash - h0);
// стартовая карта, топ месяца, награды, сводка, данные для игры
{ db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(2,'766','B',0,0,?,?)").run(T, T);
  const u2 = { id: 2, steamid: "766" };
  ok(F.state(u2.steamid).starter, "новичку доступна стартовая карта");
  F.starter(u2); ok(F.state(u2.steamid).gpus.length === 1 && F.state(u2.steamid).gpus[0].k === "gt1030" && !F.state(u2.steamid).starter, "GT 1030 бесплатно");
  ok(throws(() => F.starter(u2), /уже забрал/), "второй раз не дают");
  for (let i = 0; i < 30; i++) { T += 60e3; F.apply({ e: "kill", t: T, a: { sid: u2.steamid }, v: { sid: "x" } }); F.minute([u2.steamid], T); }
  const tp = F.top(undefined, 10, sid => sid);
  ok(tp.length === 2 && tp[0].sid === u.steamid && tp[1].sid === u2.steamid, "топ майнеров месяца", tp);
  const b = F.brief(u2.steamid, T); ok(b && b.g === 1 && b.r === 1 && b.m === 1 && b.d > 0, "данные для !farm", b);
  const a = F.adminStats(T); ok(a.farms === 2 && a.starters === 1 && a.tkSpent > 0 && a.market.length > 0, "сводка для админа", a);
  const h1 = F.state(u.steamid).hash;
  const NEXT = Date.UTC(2027, 0, 1, 12); ok(F.runAwards(NEXT) === 2 && Math.abs(F.state(u.steamid).hash - h1 - 500) < 0.2, "топ-1 месяца получил 500 Хэш");
  ok(F.runAwards(NEXT) === 0, "награды месяца выдаются один раз"); }
console.log(fails ? `\nФерма: ошибок ${fails}` : "\nФерма: майнинг, износ, лимит, ремонт и продажа работают");
process.exit(fails ? 1 : 0);
