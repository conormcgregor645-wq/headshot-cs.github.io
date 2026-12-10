"use strict";
// Ферма: видеокарты за TasherCoins майнят Хэши (своя валюта фермы, на ТК не меняется).
// Майнинг идёт только за активную игру на сервере: раз в минуту (вместе с ТК за время в игре) всем, у кого
// за последние 10 минут был фраг, помощь, закладка или разминирование. Наблюдатели и АФК не майнят.
// Каждая карта работает LIFE_H часов игры, потом встаёт до ремонта (ремонт — за Хэши). Охлаждение
// замедляет износ. Лимита в сутки нет. За Хэши — Крипторынок (SHOP): оформление, разгон, 7-й слот, ELITE.

const GPUS = [
  { k: "gt1030", n: "GT 1030", rate: 1, p: 300 },
  { k: "gtx1660", n: "GTX 1660", rate: 2, p: 800 },
  { k: "rtx3060", n: "RTX 3060", rate: 3.5, p: 1500 },
  { k: "rtx3080", n: "RTX 3080", rate: 5.5, p: 3000 },
  { k: "rtx4090", n: "RTX 4090", rate: 8, p: 5500 },
  { k: "rtx5090", n: "RTX 5090", rate: 12, p: 9000 },
];
const GPU = new Map(GPUS.map(g => [g.k, g]));
const LIFE_H = 100;            // часов игры до поломки
const COOL_MULT = 1.5;         // с охлаждением износ в 1,5 раза медленнее
const COOL_PRICE = 60;         // охлаждение, Хэшей (один раз)
const REPAIR_H = 15;           // полный ремонт = 15 часов работы карты (в Хэшах)
const BASE_SLOTS = 2, TK_SLOTS = 6, MAX_SLOTS = 7; // 3–6-й слот за ТК, 7-й — только на Крипторынке
const SLOT_PRICES = [2000, 4000, 8000, 12000]; // 3-й…6-й слот, TasherCoins
const SELL_RATIO = 0.4;        // продажа карты: 40% цены с учётом износа
const DAY_CAP = 0;             // лимита в сутки нет (0)
const BOOST_MULT = 1.5, BOOST_DAYS = 7;
// Крипторынок: только за Хэши, без рандома
const SHOP = [
  { k: "bd_miner", t: "cos", n: "Значок «Майнер»", h: 150 },
  { k: "nk_hash", t: "cos", n: "Цвет ника «Хэш-голубой»", h: 200 },
  { k: "fr_chip", t: "cos", n: "Рамка «Неон-чип»", h: 250 },
  { k: "pt_hash", t: "cos", n: "Трейл «Цифровой след»", h: 400 },
  { k: "boost", t: "boost", n: "Разгон ×1,5 на 7 дней", h: 300 },
  { k: "slot7", t: "slot", n: "7-й слот фермы", h: 1500 },
  { k: "elite3", t: "tier", n: "ELITE на 3 дня", h: 600, tier: "ELITE", d: 3 },
];
const SHOP_BY = new Map(SHOP.map(x => [x.k, x]));
const ACTIVE_MS = 10 * 60e3;   // окно активности
const AWARDS = [500, 300, 150]; // топ-3 майнеров месяца, Хэши
const monthOf = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 7);
const mskDay = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const r2 = x => Math.round(x * 100) / 100;
const ru = x => String(Math.ceil(x * 10) / 10).replace(".", ",");

function makeFarm({ db, tx, addMoney, bad, giveCos = () => {}, ownsCos = () => false, addGrant = () => {}, now = Date.now }) {
  const act = new Map(); // sid → время последнего действия в игре
  const getF = sid => db.prepare("SELECT * FROM farm WHERE sid=?").get(sid) || { sid, hash: 0, slots: BASE_SLOTS, cool: 0, day: "", day_h: 0, last_mine: 0, boost_until: 0, starter: 0, total_h: 0 };
  const putF = f => db.prepare(`INSERT INTO farm(sid,hash,slots,cool,day,day_h,last_mine,boost_until,starter,total_h) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(sid) DO UPDATE SET hash=excluded.hash, slots=excluded.slots, cool=excluded.cool, day=excluded.day, day_h=excluded.day_h, last_mine=excluded.last_mine, boost_until=excluded.boost_until, starter=excluded.starter, total_h=excluded.total_h`)
    .run(f.sid, f.hash, f.slots, f.cool, f.day, f.day_h, f.last_mine, f.boost_until || 0, f.starter || 0, f.total_h || 0);
  const log = (sid, kind, k = "", h = 0, tk = 0) => db.prepare("INSERT INTO farm_log(sid,kind,k,h,tk,t) VALUES(?,?,?,?,?,?)").run(sid, kind, k, h, tk, now());
  const gpus = sid => db.prepare("SELECT id, model, used FROM farm_gpu WHERE sid=? ORDER BY id").all(sid);

  // события журнала: кто реально играет
  function apply(ev, warm) {
    if (!ev || warm) return;
    const t = ev.t || now(), human = p => p && p.sid && !p.bot;
    if ((ev.e === "kill" || ev.e === "assist" || ev.e === "plant" || ev.e === "defuse") && human(ev.a)) act.set(ev.a.sid, t);
  }

  // раз в минуту: тем, кто сейчас на сервере и активен
  function minute(sids, t = now()) {
    for (const sid of sids) {
      if (!(t - (act.get(sid) || 0) <= ACTIVE_MS)) continue;
      const list = gpus(sid).filter(g => GPU.has(g.model) && g.used < LIFE_H);
      if (!list.length) continue;
      tx(() => {
        const f = getF(sid), day = mskDay(t);
        if (f.day !== day) { f.day = day; f.day_h = 0; }
        const left = DAY_CAP > 0 ? DAY_CAP - f.day_h : Infinity;
        if (left <= 0) return;
        const boost = (f.boost_until || 0) > t ? BOOST_MULT : 1;
        const h = Math.min(left, list.reduce((s, g) => s + GPU.get(g.model).rate, 0) * boost / 60);
        const wear = (1 / 60) / (f.cool ? COOL_MULT : 1);
        for (const g of list) db.prepare("UPDATE farm_gpu SET used=MIN(?, used+?) WHERE id=?").run(LIFE_H, wear, g.id);
        f.hash += h; f.day_h += h; f.last_mine = t; f.total_h = (f.total_h || 0) + h;
        db.prepare("INSERT INTO farm_month(sid,month,h) VALUES(?,?,?) ON CONFLICT(sid,month) DO UPDATE SET h=h+excluded.h").run(sid, monthOf(t), h); // без округления: по 0,075 в минуту набегает ошибка
        putF(f);
      });
    }
  }

  const repairCost = g => Math.max(1, Math.ceil(GPU.get(g.model).rate * REPAIR_H * (g.used / LIFE_H)));
  const sellPrice = g => Math.floor(GPU.get(g.model).p * SELL_RATIO * (1 - g.used / LIFE_H));

  function state(sid, t = now()) {
    const f = sid ? getF(sid) : getF("");
    const dayH = f.day === mskDay(t) ? f.day_h : 0;
    const list = sid ? gpus(sid) : [];
    return {
      hash: Math.floor(f.hash * 10) / 10, slots: f.slots, maxSlots: MAX_SLOTS, cool: !!f.cool, dayH: Math.floor(dayH * 10) / 10, cap: DAY_CAP,
      mining: !!f.last_mine && t - f.last_mine < 3 * 60e3,
      rate: list.filter(g => g.used < LIFE_H && GPU.has(g.model)).reduce((s, g) => s + GPU.get(g.model).rate, 0) * ((f.boost_until || 0) > t ? BOOST_MULT : 1),
      boostUntil: (f.boost_until || 0) > t ? f.boost_until : 0,
      gpus: list.filter(g => GPU.has(g.model)).map(g => ({ id: g.id, k: g.model, used: r2(g.used), broken: g.used >= LIFE_H, repair: g.used > 0 ? repairCost(g) : 0, sell: sellPrice(g) })),
      catalog: GPUS, life: LIFE_H, coolMult: COOL_MULT, coolPrice: COOL_PRICE,
      slotPrice: f.slots < TK_SLOTS ? SLOT_PRICES[f.slots - BASE_SLOTS] : 0,
      starter: !!sid && !f.starter, total: Math.floor((f.total_h || 0) * 10) / 10, month: sid ? Math.floor(((db.prepare("SELECT h FROM farm_month WHERE sid=? AND month=?").get(sid, monthOf(t)) || {}).h || 0) * 10) / 10 : 0,
      shop: SHOP.map(x => ({ k: x.k, t: x.t, n: x.n, h: x.h, own: x.t === "cos" ? !!(sid && ownsCos(sid, x.k)) : x.t === "slot" ? f.slots >= MAX_SLOTS : false })),
    };
  }

  const what = w => ({ what: w });
  function buy(u, k) {
    const g = GPU.get(k); if (!g) bad("Нет такой видеокарты");
    return tx(() => {
      const f = getF(u.steamid);
      if (gpus(u.steamid).length >= f.slots) bad("Все слоты заняты — купи новый слот или продай карту");
      addMoney(u.id, "tk", -g.p, "farm", "gpu:" + k, what("Видеокарта " + g.n));
      db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES(?,?,0,?)").run(u.steamid, k, now());
      putF(f); log(u.steamid, "gpu", k, 0, g.p);
      return { ok: true };
    });
  }
  function slot(u) {
    return tx(() => {
      const f = getF(u.steamid);
      if (f.slots >= TK_SLOTS) bad(f.slots >= MAX_SLOTS ? "Больше слотов не бывает" : "7-й слот — только на Крипторынке");
      const p = SLOT_PRICES[f.slots - BASE_SLOTS];
      addMoney(u.id, "tk", -p, "farm", "slot:" + (f.slots + 1), what(`Слот фермы №${f.slots + 1}`));
      f.slots++; putF(f); log(u.steamid, "slot", String(f.slots), 0, p);
      return { ok: true };
    });
  }
  function cool(u) {
    return tx(() => {
      const f = getF(u.steamid);
      if (f.cool) bad("Охлаждение уже стоит");
      if (f.hash < COOL_PRICE) bad(`Не хватает ${ru(COOL_PRICE - f.hash)} Хэш`);
      f.hash = r2(f.hash - COOL_PRICE); f.cool = 1; putF(f); log(u.steamid, "cool", "", COOL_PRICE);
      return { ok: true };
    });
  }
  const own = (u, id) => { const g = db.prepare("SELECT id, model, used FROM farm_gpu WHERE id=? AND sid=?").get(+id || 0, u.steamid); if (!g || !GPU.has(g.model)) bad("Это не твоя видеокарта"); return g; };
  function repair(u, id) {
    return tx(() => {
      const g = own(u, id), f = getF(u.steamid);
      if (!(g.used > 0)) bad("Карта как новая");
      const c = repairCost(g);
      if (f.hash < c) bad(`Не хватает ${ru(c - f.hash)} Хэш`);
      f.hash = r2(f.hash - c); putF(f); log(u.steamid, "repair", g.model, c);
      db.prepare("UPDATE farm_gpu SET used=0 WHERE id=?").run(g.id);
      return { ok: true, cost: c };
    });
  }
  function sell(u, id) {
    return tx(() => {
      const g = own(u, id), p = sellPrice(g);
      if (p > 0) addMoney(u.id, "tk", p, "farm", "sell:" + g.model, what("Продажа видеокарты " + GPU.get(g.model).n));
      db.prepare("DELETE FROM farm_gpu WHERE id=?").run(g.id); log(u.steamid, "sell", g.model, 0, -p);
      return { ok: true, got: p };
    });
  }
  // Крипторынок
  function market(u, k) {
    const x = SHOP_BY.get(k); if (!x) bad("Нет такого товара");
    return tx(() => {
      const f = getF(u.steamid);
      if (x.t === "cos" && ownsCos(u.steamid, x.k)) bad("Уже есть");
      if (x.t === "slot" && f.slots >= MAX_SLOTS) bad("Слот уже открыт");
      if (x.t === "slot" && f.slots < TK_SLOTS) bad("Сначала открой слоты 3–6 за TasherCoins");
      if (f.hash < x.h) bad(`Не хватает ${ru(x.h - f.hash)} Хэш`);
      f.hash = r2(f.hash - x.h);
      if (x.t === "cos") giveCos(u, x.k);
      if (x.t === "boost") f.boost_until = Math.max(f.boost_until || 0, now()) + BOOST_DAYS * 864e5;
      if (x.t === "slot") f.slots = MAX_SLOTS;
      if (x.t === "tier") addGrant(u.steamid, x.tier, x.d, "farm", "Крипторынок", "Крипторынок");
      putF(f); log(u.steamid, "market", x.k, x.h);
      return { ok: true, n: x.n };
    });
  }
  // стартовая карта: GT 1030 один раз каждому
  function starter(u) {
    return tx(() => {
      const f = getF(u.steamid);
      if (f.starter) bad("Стартовую карту ты уже забрал");
      if (gpus(u.steamid).length >= f.slots) bad("Освободи слот");
      db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES(?,'gt1030',0,?)").run(u.steamid, now());
      f.starter = 1; putF(f); log(u.steamid, "starter", "gt1030");
      return { ok: true };
    });
  }
  // топ майнеров месяца
  function top(month = monthOf(now()), n = 10, nameOf = () => "") {
    return db.prepare("SELECT sid, h FROM farm_month WHERE month=? AND h>0 ORDER BY h DESC LIMIT ?").all(month, n).map((r, i) => ({ place: i + 1, sid: r.sid, n: nameOf(r.sid), h: Math.floor(r.h * 10) / 10 }));
  }
  // награды за прошлый месяц: топ-3 получают Хэши (один раз)
  function runAwards(t = now()) {
    const prev = monthOf(new Date(monthOf(t) + "-01T00:00:00Z").getTime() - 24 * 3600e3 - 3 * 3600e3);
    if (db.prepare("SELECT 1 FROM farm_award WHERE month=?").get(prev)) return 0;
    return tx(() => {
      const list = top(prev, 3);
      list.forEach((r, i) => { const f = getF(r.sid); f.hash += AWARDS[i]; putF(f); db.prepare("INSERT INTO farm_log(sid,kind,k,h,tk,t) VALUES(?,?,?,?,?,?)").run(r.sid, "award", prev + ":" + (i + 1), -AWARDS[i], 0, t); });
      db.prepare("INSERT INTO farm_award(month,t) VALUES(?,?)").run(prev, t);
      return list.length;
    });
  }
  // сводка для админа
  function adminStats(t = now()) {
    const one = (q, ...a) => db.prepare(q).get(...a) || {};
    const since = t - 7 * 864e5;
    return {
      farms: one("SELECT COUNT(*) n FROM farm_gpu").n ? one("SELECT COUNT(DISTINCT sid) n FROM farm_gpu").n : 0,
      gpus: db.prepare("SELECT model k, COUNT(*) n, SUM(used>=?) broken FROM farm_gpu GROUP BY model ORDER BY n DESC").all(LIFE_H),
      minedTotal: Math.round(one("SELECT SUM(total_h) h FROM farm").h || 0), minedMonth: Math.round(one("SELECT SUM(h) h FROM farm_month WHERE month=?", monthOf(t)).h || 0),
      onBalances: Math.round(one("SELECT SUM(hash) h FROM farm").h || 0),
      tkSpent: one("SELECT SUM(tk) s FROM farm_log WHERE tk>0").s || 0, tkWeek: one("SELECT SUM(tk) s FROM farm_log WHERE tk>0 AND t>=?", since).s || 0,
      hashSpent: Math.round(one("SELECT SUM(h) s FROM farm_log WHERE h>0").s || 0),
      market: db.prepare("SELECT k, COUNT(*) n FROM farm_log WHERE kind='market' GROUP BY k ORDER BY n DESC").all(),
      starters: one("SELECT COUNT(*) n FROM farm WHERE starter=1").n || 0,
      activeWeek: one("SELECT COUNT(*) n FROM farm WHERE last_mine>=?", since).n || 0,
    };
  }
  // для команды !farm в игре
  function brief(sid, t = now()) {
    const f = db.prepare("SELECT * FROM farm WHERE sid=?").get(sid); if (!f) return null;
    const list = gpus(sid).filter(g => GPU.has(g.model));
    if (!list.length && !f.hash) return null;
    const boost = (f.boost_until || 0) > t ? BOOST_MULT : 1;
    return { h: Math.floor(f.hash * 10) / 10, r: list.filter(g => g.used < LIFE_H).reduce((s, g) => s + GPU.get(g.model).rate, 0) * boost, d: Math.floor((f.day === mskDay(t) ? f.day_h : 0) * 10) / 10,
      m: f.last_mine && t - f.last_mine < 3 * 60e3 ? 1 : 0, g: list.length, b: list.filter(g => g.used >= LIFE_H).length, x: boost > 1 ? 1 : 0 };
  }
  // админ: выдать или списать Хэши (не ниже нуля); возвращает новый баланс
  function adminHash(sid, delta, by = "", reason = "") {
    const f = getF(sid);
    if (delta < 0 && f.hash + delta < 0) bad(`У игрока только ${ru(f.hash)} Хэш`);
    f.hash = r2(f.hash + delta); putF(f); log(sid, "admin", String(by).slice(0, 40) + ": " + String(reason).slice(0, 80), -delta);
    return f.hash;
  }
  return { apply, minute, state, buy, adminHash, slot, cool, repair, sell, market, starter, top, runAwards, adminStats, brief, _act: act };
}

module.exports = { AWARDS, makeFarm, GPUS, SHOP, LIFE_H, DAY_CAP, SLOT_PRICES, COOL_PRICE, REPAIR_H, BASE_SLOTS, TK_SLOTS, MAX_SLOTS, BOOST_MULT };
