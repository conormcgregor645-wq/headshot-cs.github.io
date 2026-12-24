"use strict";
// Ферма: покупка карт и слотов, майнинг только за активную игру, износ, лимит в сутки, ремонт и продажа. node test/farm.js
const os = require("node:os"), path = require("node:path"), fs = require("node:fs");
const { open, tx } = require("../lib/db");
const { makeFarm, GPUS, REPAIR_H, LIFE_H, DAY_CAP, PSU, OC_RATE, TASK_REW, TASK_ALL, CLAN_AWARDS, tasksFor, weekOf } = require("../lib/farm");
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
ok(Math.abs(s1.total - 1.25) < 0.1, "час игры с RTX 3060 + GT 1030 = 0,85 + 0,4 = 1,25 Хэш (место в стойке не влияет)", s1.total);
// 10.12 задания дня: rep1, m60, m120 — за час майнинга выполнено «Помайни час» (+10)
ok(tasksFor("2026-12-10").map(q => q.id).join() === "rep1,m60,m120" && Math.abs(s1.hash - 1.25 - TASK_REW.medium) < 0.05, "задание «Помайни час» дало +5 Хэш", s1.hash);
ok(s1.mining, "ферма помечена как работающая");
ok(Math.abs(s1.gpus[0].used - 1) < 0.01, "износ — час на карту", s1.gpus[0].used);

// лимита в сутки нет
ok(DAY_CAP === 0, "лимита в сутки нет");

// поломка и ремонт
db.prepare("UPDATE farm_gpu SET used=? WHERE model='gt1030'").run(LIFE_H);
const g = F.state(u.steamid).gpus.find(x => x.k === "gt1030");
ok(g.broken && g.repair === 8, "сломанная GT 1030 чинится за 8 Хэш (20 часов её работы)", g);
db.prepare("UPDATE farm SET hash=100 WHERE sid=?").run(u.steamid);
F.repair(u, g.id); ok(!F.state(u.steamid).gpus.find(x => x.k === "gt1030").broken && F.state(u.steamid).hash === 100 - 8 + TASK_REW.easy, "ремонт списывает Хэши, задание «Почини карту» даёт +3", F.state(u.steamid).hash);
ok(throws(() => F.repair({ id: 2, steamid: "999" }, g.id), /не твоя/), "чужую карту не починить");

// охлаждение и продажа
db.prepare("UPDATE farm SET hash=300 WHERE sid=?").run(u.steamid);
F.cool(u); ok(F.state(u.steamid).cool && F.state(u.steamid).hash === 50, "охлаждение за 250 Хэш", F.state(u.steamid).hash);
const before = tk(), id3060 = F.state(u.steamid).gpus.find(x => x.k === "rtx3060").id;
const r = F.sell(u, id3060);
ok(r.got > 0 && r.got < 600 && tk() === before + r.got, "продажа возвращает до 40% цены", r);
ok(throws(() => F.buy(u, "nope"), /Нет такой/), "неизвестную карту не купить");

// Крипторынок
db.prepare("UPDATE farm SET hash=4000 WHERE sid=?").run(u.steamid);
F.market(u, "nk_hash"); ok(owned.has("nk_hash") && F.state(u.steamid).hash === 3600, "цвет ника за 400 Хэш");
ok(throws(() => F.market(u, "nk_hash"), /Уже есть/), "второй раз не купить");
ok(throws(() => F.market(u, "slot7"), /слоты 3–6/), "7-й слот — после слотов за ТК");
ok(throws(() => F.market(u, "slot8"), /слоты 3–6|7-й слот/), "8-й слот — только после 7-го");
F.market(u, "elite3"); ok(grants.length === 1 && grants[0][1] === "ELITE" && grants[0][2] === 3, "ELITE на 3 дня", grants);
F.market(u, "boost"); const bs = F.state(u.steamid); ok(bs.boostUntil > T, "турбо включено");
const h0 = bs.total; for (let i = 0; i < 60; i++) { T += 60e3; if (i % 5 === 0) F.apply({ e: "kill", t: T, a: { sid: u.steamid }, v: { sid: "x" } }); F.minute([u.steamid], T); }
ok(Math.abs(F.state(u.steamid).total - h0 - 0.5) < 0.15, "турбо ×1,25 (GT 1030: 0,4 × 1,25 = 0,5 Хэш за час)", F.state(u.steamid).total - h0);
// активность: фраг по боту не засчитывается
{ const G = makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad, now: () => T });
  const tot = () => db.prepare("SELECT total_h v FROM farm WHERE sid='765'").get().v;
  G.apply({ e: "kill", t: T, a: { sid: "765" }, v: { n: "Bot", bot: true } }); const h1 = tot(); G.minute(["765"], T + 60e3);
  ok(tot() === h1, "фраг по боту не включает майнинг");
  G.apply({ e: "kill", t: T, a: { sid: "765" }, v: { sid: "x" } }); G.minute(["765"], T + 60e3);
  ok(tot() > h1, "фраг по игроку включает", tot() - h1); }
// стартовая карта, топ месяца, награды, сводка, данные для игры
{ db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(2,'766','B',0,0,?,?)").run(T, T);
  const u2 = { id: 2, steamid: "766" };
  ok(F.state(u2.steamid).starter, "новичку доступна стартовая карта");
  F.starter(u2); ok(F.state(u2.steamid).gpus.length === 1 && F.state(u2.steamid).gpus[0].k === "gt1030" && !F.state(u2.steamid).starter, "GT 1030 бесплатно");
  ok(throws(() => F.starter(u2), /уже забрал/), "второй раз не дают");
  for (let i = 0; i < 30; i++) { T += 60e3; F.apply({ e: "kill", t: T, a: { sid: u2.steamid }, v: { sid: "x" } }); F.minute([u2.steamid], T); }
  const tp = F.top(undefined, 10, sid => sid);
  ok(tp.length === 2 && tp[0].sid === u.steamid && tp[1].sid === u2.steamid, "топ майнеров месяца", tp);
  const b = F.brief(u2.steamid, T); ok(b && b.g === 1 && b.r === 0.4 && b.m === 1 && b.d > 0, "данные для !farm", b);
  const a = F.adminStats(T); ok(a.farms === 2 && a.starters === 1 && a.tkSpent > 0 && a.market.length > 0, "сводка для админа", a);
  const h1 = F.state(u.steamid).hash;
  const NEXT = Date.UTC(2027, 0, 1, 12); ok(F.runAwards(NEXT) === 2 && Math.abs(F.state(u.steamid).hash - h1 - 500) < 0.2, "топ-1 месяца получил 500 Хэш");
  ok(F.runAwards(NEXT) === 0, "награды месяца выдаются один раз"); }

// ===== ферма 2 =====
const play = (sid, min) => { for (let i = 0; i < min; i++) { T += 60e3; if (i % 5 === 0) F.apply({ e: "kill", t: T, a: { sid }, v: { sid: "x" } }); F.minute([sid], T); } };
{ // блок питания и разгон
  db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(3,'767','C',100000,0,?,?)").run(T, T);
  const u3 = { id: 3, steamid: "767" };
  F.buy(u3, "rtx5090"); ok(F.state(u3.steamid).power.used === 575 && F.state(u3.steamid).power.cap === PSU[0].w, "RTX 5090 ест 575 Вт из 600", F.state(u3.steamid).power);
  ok(throws(() => F.buy(u3, "rtx3060"), /Не хватит питания/), "вторая мощная карта не влезает в 600 Вт");
  const gid = F.state(u3.steamid).gpus[0].id;
  ok(throws(() => F.oc(u3, gid), /разгона нужно ещё 173 Вт/), "разгон тоже упирается в питание");
  ok(throws(() => F.psu(u3), /Не хватает/), "блок питания — за Хэши");
  db.prepare("UPDATE farm SET hash=1000 WHERE sid=?").run(u3.steamid);
  F.psu(u3); ok(F.state(u3.steamid).power.cap === 1000 && F.state(u3.steamid).hash === 750, "блок 1000 Вт за 250 Хэш");
  F.oc(u3, gid); const so = F.state(u3.steamid); ok(so.gpus[0].oc && so.gpus[0].w === 748 && Math.abs(so.gpus[0].rate - 1.8 * OC_RATE) < 0.01, "разгон: 748 Вт и 2,25 в час", so.gpus[0]);
  const tot = so.total, used = so.gpus[0].used; play(u3.steamid, 60);
  const sa = F.state(u3.steamid);
  ok(Math.abs(sa.total - tot - 2.25) < 0.1, "час с разгоном = 2,25 Хэш", sa.total - tot);
  ok(Math.abs(sa.gpus[0].used - used - 2) < 0.02, "разгон изнашивает вдвое быстрее", sa.gpus[0].used - used);
  F.oc(u3, gid); ok(!F.state(u3.steamid).gpus[0].oc, "разгон выключается");
  // старая ферма с перегрузом: блок ставится сам
  db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES('767','rtx5090',0,?)").run(T);
  makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad, now: () => T });
  ok(F.state(u3.steamid).power.cap >= 1150, "старым фермам с перегрузом блок ставится бесплатно", F.state(u3.steamid).power);
  ok(PSU[PSU.length - 1].w >= 8 * Math.round(575 * 1.3), "самый мощный блок тянет 8 RTX 5090 в разгоне"); }
{ // 8 карт: место в стойке не влияет — 8 × RTX 5090 = 8 × 3 = 24 в час
  db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(9,'799','W',0,0,?,?)").run(T, T);
  for (let i = 0; i < 8; i++) db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES('799','rtx5090',0,?)").run(T);
  const st = F.state("799"); ok(Math.abs(st.rate - 14.4) < 0.02 && st.gpus[7].eff === 1.8, "8 × RTX 5090 = 14,4 Хэш/ч, восьмая карта добывает полностью", st.rate); }
{ // видеокарта за Хэши: списание, продажа в той же валюте, окупаемость
  db.prepare("INSERT INTO users(id,steamid,name,tk,rub,created_at,last_login) VALUES(20,'820','H',1000,0,?,?)").run(T, T);
  const u4 = { id: 20, steamid: "820" }, tk4 = () => db.prepare("SELECT tk v FROM users WHERE id=20").get().v;
  ok(throws(() => F.buy(u4, "gt1030", "hash"), /Не хватает 25 Хэш/), "без Хэшей карту за Хэши не купить");
  ok(throws(() => F.buy(u4, "gt1030", "rub"), /валюта/), "другой валюты нет");
  F.buy(u4, "gt1030"); db.prepare("UPDATE farm SET hash=300 WHERE sid='820'").run(); F.buy(u4, "rtx3060", "hash");
  let s = F.state("820"); ok(s.hash === 225 && tk4() === 700, "RTX 3060 за 75 Хэш, ТК не тронуты", [s.hash, tk4()]);
  ok(throws(() => F.buy(u4, "gt1030", "hash"), /слоты заняты/) && F.state("820").hash === 225, "нет слота — Хэши не списаны");
  const [a, b] = s.gpus; ok(a.cur === "tk" && a.sell === 120 && b.cur === "hash" && b.sell === 30, "продажа: 40% в валюте покупки", [a, b]);
  const r1 = F.sell(u4, b.id); ok(r1.cur === "hash" && F.state("820").hash === 255 && tk4() === 700, "карта за Хэши продаётся только за Хэши", r1);
  const r2 = F.sell(u4, a.id); ok(r2.cur === "tk" && tk4() === 820 && F.state("820").hash === 255, "карта за ТК продаётся за ТК");
  const pay = GPUS.map(g => g.h / (g.rate * (1 - REPAIR_H / LIFE_H))); ok(pay.every((x, i) => x > 70 && x < 215 && (!i || x > pay[i - 1])), "любая карта за Хэши окупается, мощная дольше", pay);
  ok(GPUS.every(g => Math.floor(g.h * .4) < g.h && Math.ceil(g.rate * REPAIR_H) >= 1), "купить и сразу продать — всегда в минус"); }
{ // GTX 1660 убрана: старая карта становится RTX 3060
  db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES('799','gtx1660',12,?)").run(T);
  makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad, now: () => T });
  ok(!db.prepare("SELECT 1 FROM farm_gpu WHERE model='gtx1660'").get() && db.prepare("SELECT COUNT(*) n FROM farm_gpu WHERE sid='799' AND model='rtx3060' AND used=12").get().n === 1, "GTX 1660 заменена на RTX 3060 с тем же износом"); }
{ // задания фермы
  const day = new Date(T + 3 * 3600e3).toISOString().slice(0, 10), st = F.tasks("767", T);
  ok(st.list.length === 3 && st.list.map(q => q.lv).join() === "easy,medium,hard", "три задания фермы на день", st);
  ok(st.list.every(q => q.id === tasksFor(day)[["easy", "medium", "hard"].indexOf(q.lv)].id), "задания одинаковые для всех и берутся по дню"); }
{ // нагрузки сети больше нет: неделя только считается для сводки
  ok(F.adminStats(T).week > 0 && F.state("767").net === undefined, "добыча не режется, неделя видна админу", F.adminStats(T).week); }
{ // клановый пул
  db.prepare("INSERT INTO clans(id,name,tag,color,leader_id,created_at) VALUES(1,'Alpha','ALP','#b5e853',1,?)").run(T);
  for (const id of [1, 2]) db.prepare("INSERT INTO clan_members(clan_id,user_id,joined_at) VALUES(1,?,?)").run(id, T);
  const ct = F.clanTop(undefined, 5); ok(ct.length === 1 && ct[0].tag === "ALP" && ct[0].n === 2 && ct[0].h > 0, "клановый пул: сумма Хэшей участников", ct);
  const tk1 = tk(), tk2 = db.prepare("SELECT tk FROM users WHERE id=2").get().tk;
  const MAR = Date.UTC(2027, 1, 1, 12); // декабрьский пул уже выдан выше (январь) — проверяем январь
  db.prepare("INSERT INTO farm_month(sid,month,h) VALUES('765','2027-01',5),('766','2027-01',3)").run();
  ok(F.runAwards(MAR) >= 1, "итоги пула месяца");
  ok(tk() - tk1 === CLAN_AWARDS[0] / 2 && db.prepare("SELECT tk FROM users WHERE id=2").get().tk - tk2 === CLAN_AWARDS[0] / 2, "приз клана делится поровну между майнившими");
  ok(F.runAwards(MAR) === 0, "пул выдаётся один раз"); }
{ // модель оружия за Хэши: 7 / 30 / 365 дней
  const { wmPrice } = require("../lib/farm");
  ok(wmPrice(1000, 7) === 500 && wmPrice(1000, 30) === 1000 && wmPrice(1000, 365) === 7000, "цены модели: неделя половина, год 7 месяцев");
  db.prepare("UPDATE farm SET hash=10000 WHERE sid='767'").run();
  let got = null; const G = makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad, now: () => T, giveModel: (u, id, d) => { got = [id, d]; } });
  G.market({ id: 3, steamid: "767" }, "wm_aklaffey", 7);
  ok(got && got[1] === 7 && G.state("767").hash === 10000 - 1000, "модель на 7 дней за 1000 Хэш", G.state("767").hash);
  ok(throws(() => G.market({ id: 3, steamid: "767" }, "wm_aklaffey", 14), /Срок/), "срок только 7, 30 или 365"); }
console.log(fails ? `\nФерма: ошибок ${fails}` : "\nФерма: майнинг, износ, лимит, ремонт и продажа работают");
process.exit(fails ? 1 : 0);
