"use strict";
// Ферма: видеокарты (за TasherCoins или за Хэши) майнят Хэши (своя валюта фермы, на ТК не меняется).
// Майнинг идёт только за активную игру на сервере: раз в минуту (вместе с ТК за время в игре) всем, у кого
// за последние 10 минут был фраг, помощь, закладка или разминирование. Наблюдатели и АФК не майнят.
// Каждая карта работает LIFE_H часов игры, потом встаёт до ремонта (ремонт — за Хэши). Охлаждение
// замедляет износ. Лимита в сутки нет. За Хэши — Крипторынок (SHOP): оформление, турбо, 7-й слот, ELITE.
// Ферма 2: разгон карты (+30% добычи, износ ×2), блок питания (лимит ватт на стойку; максимальный тянет
// 8 RTX 5090 в разгоне), задания фермы на день (награда в Хэшах, видны на странице заданий) и клановый пул.
// Сколько намайнила вся сеть за неделю, пишется в farm_week — только для сводки админа, на добычу не влияет.

// w — потребление, Вт (как у настоящих карт)
// p — цена в TasherCoins, h — цена в Хэшах. h подобрана по окупаемости с учётом ремонта (20 из 100 часов работы уходит на него):
// GT 1030 ≈ 78 ч, 3060 ≈ 110, 3080 ≈ 135, 4090 ≈ 167, 5090 ≈ 208 часов игры — выгодна любая карта, но мощная окупается дольше.
// Карта, купленная за Хэши, и продаётся за Хэши: иначе через неё Хэши менялись бы на TasherCoins.
const GPUS = [
  // баланс 15.12.2026: добыча ниже, цены Крипторынка выше — полная стойка 8 × RTX 5090 в разгоне даёт 18 в час
  // (с турбо 22,5); ELITE на 3 дня — около 3 недель игры по 3 часа в день
  { k: "gt1030", n: "GT 1030", rate: 0.4, p: 300, h: 25, w: 30 },
  { k: "rtx3060", n: "RTX 3060", rate: 0.85, p: 1500, h: 75, w: 170 },
  { k: "rtx3080", n: "RTX 3080", rate: 1.2, p: 3000, h: 130, w: 320 },
  { k: "rtx4090", n: "RTX 4090", rate: 1.5, p: 6000, h: 200, w: 450 },
  { k: "rtx5090", n: "RTX 5090", rate: 1.8, p: 12000, h: 300, w: 575 },
];
// место в стойке на добычу не влияет: каждая карта добывает полностью
const POS_MULT = [1];
// разгон одной карты: больше добыча, быстрее износ, больше ватт
const OC_RATE = 1.25, OC_WEAR = 2, OC_WATT = 1.3;
// блоки питания: уровень 0 стоит у всех, следующие — за Хэши
const PSU = [{ w: 600, h: 0 }, { w: 1000, h: 250 }, { w: 1600, h: 600 }, { w: 2500, h: 1300 }, { w: 4200, h: 3000 }, { w: 6000, h: 5000 }]; // 6 000 Вт: 8 × RTX 5090 в разгоне = 5 984 Вт
// задания фермы: каждый день по одному из каждой группы, одинаковые для всех; награда — Хэши
const TASKS = {
  easy: [{ id: "m30", n: "Помайни 30 минут", c: "min", goal: 30 }, { id: "rep1", n: "Почини любую видеокарту", c: "rep", goal: 1 }],
  medium: [{ id: "m60", n: "Помайни час", c: "min", goal: 60 }, { id: "oc30", n: "Помайни 30 минут с разгоном", c: "oc", goal: 30 }],
  hard: [{ id: "m120", n: "Помайни 2 часа", c: "min", goal: 120 }, { id: "oc90", n: "Помайни полтора часа с разгоном", c: "oc", goal: 90 }],
};
const TASK_REW = { easy: 3, medium: 5, hard: 8 }, TASK_ALL = 5;
// клановый пул: топ-3 клана месяца по Хэшам участников; TasherCoins делятся поровну между теми, кто майнил
const CLAN_AWARDS = [15000, 10000, 5000];
const GPU = new Map(GPUS.map(g => [g.k, g]));
const LIFE_H = 100;            // часов игры до поломки
const COOL_MULT = 1.5;         // с охлаждением износ в 1,5 раза медленнее
const COOL_PRICE = 250;        // охлаждение, Хэшей (один раз)
const REPAIR_H = 20;           // полный ремонт = 20 часов работы карты (в Хэшах)
const BASE_SLOTS = 2, TK_SLOTS = 6, MAX_SLOTS = 8; // 3–6-й слот за ТК, 7-й и 8-й — только на Крипторынке
const SLOT_PRICES = [2000, 4000, 8000, 12000]; // 3-й…6-й слот, TasherCoins
const SELL_RATIO = 0.4;        // продажа карты: 40% цены с учётом износа
const DAY_CAP = 0;             // лимита в сутки нет (0)
const BOOST_MULT = 1.25, BOOST_DAYS = 7;
// Крипторынок: только за Хэши, без рандома
const SHOP = [
  { k: "bd_miner", t: "cos", n: "Значок «Майнер»", h: 300 },
  { k: "nk_hash", t: "cos", n: "Цвет ника «Хэш-голубой»", h: 400 },
  { k: "fr_chip", t: "cos", n: "Рамка «Неон-чип»", h: 500 },
  { k: "pt_hash", t: "cos", n: "Трейл «Цифровой след»", h: 800 },
  { k: "boost", t: "boost", n: "Турбо ×1,25 на 7 дней", h: 400 },
  { k: "slot7", t: "slot", to: 7, n: "7-й слот фермы", h: 2500 },
  { k: "slot8", t: "slot", to: 8, n: "8-й слот фермы", h: 5000 },
  // модели оружия на 30 дней (только здесь, в магазине их нет); повторная покупка продлевает срок
  { k: "wm_bayonetprs", t: "wmodel", n: "Белый код", h: 3000, days: 30 },
  { k: "wm_aklaffey", t: "wmodel", n: "Сонная Лаффи", h: 2000, days: 30 },
  { k: "wm_mp9jxl", t: "wmodel", n: "Юная сыщица", h: 1400, days: 30 },
  { k: "elite3", t: "tier", n: "ELITE на 3 дня", h: 1800, tier: "ELITE", d: 3 },
];
const SHOP_BY = new Map(SHOP.map(x => [x.k, x]));
const ACTIVE_MS = 10 * 60e3;   // окно активности
const AWARDS = [500, 300, 150]; // топ-3 майнеров месяца, Хэши
const monthOf = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 7);
const mskDay = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const r2 = x => Math.round(x * 100) / 100;
// модели оружия на срок: цена в Хэшах указана за 30 дней; неделя — половина, год — 7 месячных цен
const WM_DAYS = [7, 30, 365];
const wmPrice = (h, days) => days === 7 ? Math.round(h * 0.5 / 10) * 10 : days === 365 ? Math.round(h * 7 / 100) * 100 : h;
const ru = x => String(Math.ceil(x * 10) / 10).replace(".", ",");
// неделя по Москве — дата её понедельника
const weekOf = t => { const d = new Date(t + 3 * 3600e3); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
const seedOf = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const tasksFor = day => ["easy", "medium", "hard"].map((lv, i) => { const pool = TASKS[lv]; return { ...pool[(seedOf(day) >> (i * 3)) % pool.length], lv, rew: TASK_REW[lv] }; });
const cardRate = g => GPU.get(g.model).rate * (g.oc ? OC_RATE : 1);
// добыча всей стойки в час: карты по убыванию, каждая следующая с меньшим множителем
const rackRate = list => list.reduce((s, g) => s + cardRate(g), 0);
const cardWatt = g => Math.round(GPU.get(g.model).w * (g.oc ? OC_WATT : 1));

function makeFarm({ db, tx, addMoney, bad, giveCos = () => {}, ownsCos = () => false, addGrant = () => {}, giveModel = () => {}, now = Date.now }) {
  const act = new Map(); // sid → время последнего действия в игре
  const getF = sid => db.prepare("SELECT * FROM farm WHERE sid=?").get(sid) || { sid, hash: 0, slots: BASE_SLOTS, cool: 0, day: "", day_h: 0, last_mine: 0, boost_until: 0, starter: 0, total_h: 0, psu: 0 };
  const putF = f => db.prepare(`INSERT INTO farm(sid,hash,slots,cool,day,day_h,last_mine,boost_until,starter,total_h,psu) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(sid) DO UPDATE SET hash=excluded.hash, slots=excluded.slots, cool=excluded.cool, day=excluded.day, day_h=excluded.day_h, last_mine=excluded.last_mine, boost_until=excluded.boost_until, starter=excluded.starter, total_h=excluded.total_h, psu=excluded.psu`)
    .run(f.sid, f.hash, f.slots, f.cool, f.day, f.day_h, f.last_mine, f.boost_until || 0, f.starter || 0, f.total_h || 0, f.psu || 0);
  const log = (sid, kind, k = "", h = 0, tk = 0) => db.prepare("INSERT INTO farm_log(sid,kind,k,h,tk,t) VALUES(?,?,?,?,?,?)").run(sid, kind, k, h, tk, now());
  const gpus = sid => db.prepare("SELECT id, model, used, oc, cur FROM farm_gpu WHERE sid=? ORDER BY id").all(sid);
  const load = list => list.filter(g => GPU.has(g.model)).reduce((s, g) => s + cardWatt(g), 0);
  const cap = f => PSU[Math.min(PSU.length - 1, f.psu || 0)].w;

  const weekNow = (t = now()) => Math.round(((db.prepare("SELECT base FROM farm_week WHERE week=?").get(weekOf(t)) || {}).base || 0));

  // задания фермы: прибавить прогресс; вернёт, сколько Хэшей начислить (внутри уже открытой транзакции)
  function bump(sid, c, v, t = now()) {
    const day = mskDay(t), list = tasksFor(day); let got = 0;
    const row = db.prepare("SELECT prog, done FROM farm_task WHERE sid=? AND day=? AND id=?");
    const up = db.prepare("INSERT INTO farm_task(sid,day,id,prog,done) VALUES(?,?,?,?,?) ON CONFLICT(sid,day,id) DO UPDATE SET prog=excluded.prog, done=excluded.done");
    for (const q of list) {
      if (q.c !== c) continue;
      const cur = row.get(sid, day, q.id) || { prog: 0, done: 0 }; if (cur.done) continue;
      const prog = Math.min(q.goal, cur.prog + v), done = prog >= q.goal ? 1 : 0;
      up.run(sid, day, q.id, prog, done);
      if (done) { got += q.rew; log(sid, "task", q.id, -q.rew); }
    }
    if (got && !row.get(sid, day, "all") && list.every(q => (row.get(sid, day, q.id) || {}).done)) { up.run(sid, day, "all", 1, 1); got += TASK_ALL; log(sid, "task", "all", -TASK_ALL); }
    return got;
  }
  function tasks(sid, t = now()) {
    const day = mskDay(t), row = db.prepare("SELECT prog, done FROM farm_task WHERE sid=? AND day=? AND id=?");
    const list = tasksFor(day).map(q => { const r = (sid && row.get(sid, day, q.id)) || { prog: 0, done: 0 }; return { id: q.id, n: q.n, lv: q.lv, goal: q.goal, prog: Math.floor(r.prog), done: !!r.done, rew: q.rew }; });
    return { list, all: TASK_ALL, allDone: !!(sid && row.get(sid, day, "all")) };
  }

  // GTX 1660 убрана из магазина: у кого она стояла, получают RTX 3060 с тем же износом (бесплатно)
  try { db.prepare("UPDATE farm_gpu SET model='rtx3060' WHERE model='gtx1660'").run(); } catch (e) { /* таблиц ещё нет */ }
  // старые фермы: если карты уже не влезают в блок питания — бесплатно ставим нужный блок, а если и максимального мало — снимаем разгон
  (function fixPower() {
    try {
      for (const r of db.prepare("SELECT DISTINCT sid FROM farm_gpu").all()) {
        const f = getF(r.sid), list = gpus(r.sid); let l = load(list);
        if (l <= cap(f)) continue;
        let lv = PSU.findIndex(p => p.w >= l);
        if (lv < 0) { db.prepare("UPDATE farm_gpu SET oc=0 WHERE sid=?").run(r.sid); l = load(list.map(g => ({ ...g, oc: 0 }))); lv = PSU.findIndex(p => p.w >= l); if (lv < 0) lv = PSU.length - 1; }
        f.psu = Math.max(f.psu || 0, lv); putF(f);
      }
    } catch (e) { /* таблиц ещё нет — не страшно */ }
  })();

  // события журнала: кто реально играет
  function apply(ev, warm) {
    if (!ev || warm) return;
    const t = ev.t || now(), human = p => p && p.sid && !p.bot;
    // фраг и помощь засчитываются только по живым игрокам (боты не в счёт), бомба — всегда
    if (((ev.e === "kill" || ev.e === "assist") && human(ev.a) && ev.v && !ev.v.bot) || ((ev.e === "plant" || ev.e === "defuse") && human(ev.a))) act.set(ev.a.sid, t);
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
        const base = rackRate(list) * boost / 60;
        const h = Math.min(left, base);
        const wear = (1 / 60) / (f.cool ? COOL_MULT : 1);
        for (const g of list) db.prepare("UPDATE farm_gpu SET used=MIN(?, used+?) WHERE id=?").run(LIFE_H, wear * (g.oc ? OC_WEAR : 1), g.id);
        db.prepare("INSERT INTO farm_week(week,base) VALUES(?,?) ON CONFLICT(week) DO UPDATE SET base=base+excluded.base").run(weekOf(t), base);
        f.hash += h; f.day_h += h; f.last_mine = t; f.total_h = (f.total_h || 0) + h;
        f.hash += bump(sid, "min", 1, t) + (list.some(g => g.oc) ? bump(sid, "oc", 1, t) : 0);
        db.prepare("INSERT INTO farm_month(sid,month,h) VALUES(?,?,?) ON CONFLICT(sid,month) DO UPDATE SET h=h+excluded.h").run(sid, monthOf(t), h); // без округления: по 0,075 в минуту набегает ошибка
        putF(f);
      });
    }
  }

  const repairCost = g => Math.max(1, Math.ceil(GPU.get(g.model).rate * REPAIR_H * (g.used / LIFE_H)));
  const sellPrice = g => Math.floor((g.cur === "hash" ? GPU.get(g.model).h : GPU.get(g.model).p) * SELL_RATIO * (1 - g.used / LIFE_H));

  function state(sid, t = now()) {
    const f = sid ? getF(sid) : getF("");
    const dayH = f.day === mskDay(t) ? f.day_h : 0;
    const list = sid ? gpus(sid) : [];
    // место карты в стойке → множитель (сломанные не считаются)
    return {
      hash: Math.floor(f.hash * 10) / 10, slots: f.slots, maxSlots: MAX_SLOTS, cool: !!f.cool, dayH: Math.floor(dayH * 10) / 10, cap: DAY_CAP,
      mining: !!f.last_mine && t - f.last_mine < 3 * 60e3,
      rate: r2(rackRate(list.filter(g => g.used < LIFE_H && GPU.has(g.model))) * ((f.boost_until || 0) > t ? BOOST_MULT : 1)),
      boostUntil: (f.boost_until || 0) > t ? f.boost_until : 0,
      gpus: list.filter(g => GPU.has(g.model)).map(g => ({ id: g.id, k: g.model, used: r2(g.used), broken: g.used >= LIFE_H, repair: g.used > 0 ? repairCost(g) : 0, sell: sellPrice(g), cur: g.cur, oc: !!g.oc, w: cardWatt(g), rate: r2(cardRate(g)), pos: 1, eff: r2(cardRate(g)) })),
      power: { used: load(list), cap: cap(f), lv: f.psu || 0, levels: PSU.map(p => p.w), next: (f.psu || 0) < PSU.length - 1 ? PSU[(f.psu || 0) + 1] : null },
      oc: { rate: OC_RATE, wear: OC_WEAR, watt: OC_WATT },
      tasks: tasks(sid, t),
      catalog: GPUS, life: LIFE_H, repairH: REPAIR_H, coolMult: COOL_MULT, coolPrice: COOL_PRICE,
      slotPrice: f.slots < TK_SLOTS ? SLOT_PRICES[f.slots - BASE_SLOTS] : 0,
      starter: !!sid && !f.starter, total: Math.floor((f.total_h || 0) * 10) / 10, month: sid ? Math.floor(((db.prepare("SELECT h FROM farm_month WHERE sid=? AND month=?").get(sid, monthOf(t)) || {}).h || 0) * 10) / 10 : 0,
      shop: SHOP.map(x => ({ k: x.k, t: x.t, n: x.n, h: x.h, ...(x.days ? { days: x.days } : {}), own: x.t === "cos" ? !!(sid && ownsCos(sid, x.k)) : x.t === "slot" ? f.slots >= x.to : false })),
    };
  }

  const what = w => ({ what: w });
  function buy(u, k, cur = "tk") {
    if (cur !== "tk" && cur !== "hash") bad("Неизвестная валюта");
    const g = GPU.get(k); if (!g) bad("Нет такой видеокарты");
    return tx(() => {
      const f = getF(u.steamid);
      const list = gpus(u.steamid);
      if (list.length >= f.slots) bad("Все слоты заняты — купи новый слот или продай карту");
      const free = cap(f) - load(list); if (g.w > free) bad(`Не хватит питания: карте нужно ${g.w} Вт, свободно ${free} Вт. Поставь блок помощнее`);
      if (cur === "hash") {
        if (f.hash < g.h) bad(`Не хватает ${ru(g.h - f.hash)} Хэш`);
        f.hash = r2(f.hash - g.h);
      } else addMoney(u.id, "tk", -g.p, "farm", "gpu:" + k, what("Видеокарта " + g.n));
      db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at,cur) VALUES(?,?,0,?,?)").run(u.steamid, k, now(), cur);
      putF(f); log(u.steamid, "gpu", k, cur === "hash" ? g.h : 0, cur === "hash" ? 0 : g.p);
      return { ok: true };
    });
  }
  function slot(u) {
    return tx(() => {
      const f = getF(u.steamid);
      if (f.slots >= TK_SLOTS) bad(f.slots >= MAX_SLOTS ? "Больше слотов не бывает" : "7-й и 8-й слоты — только на Крипторынке");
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
  const own = (u, id) => { const g = db.prepare("SELECT id, model, used, oc, cur FROM farm_gpu WHERE id=? AND sid=?").get(+id || 0, u.steamid); if (!g || !GPU.has(g.model)) bad("Это не твоя видеокарта"); return g; };
  function repair(u, id) {
    return tx(() => {
      const g = own(u, id), f = getF(u.steamid);
      if (!(g.used > 0)) bad("Карта как новая");
      const c = repairCost(g);
      if (f.hash < c) bad(`Не хватает ${ru(c - f.hash)} Хэш`);
      f.hash = r2(f.hash - c + bump(u.steamid, "rep", 1)); putF(f); log(u.steamid, "repair", g.model, c);
      db.prepare("UPDATE farm_gpu SET used=0 WHERE id=?").run(g.id);
      return { ok: true, cost: c };
    });
  }
  function sell(u, id) {
    return tx(() => {
      const g = own(u, id), p = sellPrice(g);
      const h = g.cur === "hash";
      if (p > 0 && h) { const f = getF(u.steamid); f.hash = r2(f.hash + p); putF(f); }
      else if (p > 0) addMoney(u.id, "tk", p, "farm", "sell:" + g.model, what("Продажа видеокарты " + GPU.get(g.model).n));
      db.prepare("DELETE FROM farm_gpu WHERE id=?").run(g.id); log(u.steamid, "sell", g.model, h ? -p : 0, h ? 0 : -p);
      return { ok: true, got: p, cur: h ? "hash" : "tk" };
    });
  }
  // Крипторынок
  function market(u, k, days) {
    const x0 = SHOP_BY.get(k); if (!x0) bad("Нет такого товара");
    let x = x0;
    if (x0.t === "wmodel") { const d = days == null ? x0.days : Number(days); if (!WM_DAYS.includes(d)) bad("Срок: 7 дней, 30 дней или год"); x = { ...x0, days: d, h: wmPrice(x0.h, d) }; }
    return tx(() => {
      const f = getF(u.steamid);
      if (x.t === "cos" && ownsCos(u.steamid, x.k)) bad("Уже есть");
      if (x.t === "slot" && f.slots >= x.to) bad("Слот уже открыт");
      if (x.t === "slot" && f.slots < x.to - 1) bad(x.to - 1 > TK_SLOTS ? `Сначала открой ${x.to - 1}-й слот` : "Сначала открой слоты 3–6 за TasherCoins");
      if (f.hash < x.h) bad(`Не хватает ${ru(x.h - f.hash)} Хэш`);
      f.hash = r2(f.hash - x.h);
      if (x.t === "cos") giveCos(u, x.k);
      if (x.t === "boost") f.boost_until = Math.max(f.boost_until || 0, now()) + BOOST_DAYS * 864e5;
      if (x.t === "slot") f.slots = x.to;
      if (x.t === "wmodel") giveModel(u, x.k, x.days);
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
      const list = gpus(u.steamid);
      if (list.length >= f.slots) bad("Освободи слот");
      if (GPU.get("gt1030").w > cap(f) - load(list)) bad("Не хватит питания — поставь блок помощнее");
      db.prepare("INSERT INTO farm_gpu(sid,model,used,created_at) VALUES(?,'gt1030',0,?)").run(u.steamid, now());
      f.starter = 1; putF(f); log(u.steamid, "starter", "gt1030");
      return { ok: true };
    });
  }
  // разгон одной карты: включить или выключить
  function oc(u, id) {
    return tx(() => {
      const g = own(u, id), f = getF(u.steamid);
      if (!g.oc) { const extra = cardWatt({ ...g, oc: 1 }) - cardWatt(g), free = cap(f) - load(gpus(u.steamid)); if (extra > free) bad(`Для разгона нужно ещё ${extra} Вт, свободно ${free} Вт. Поставь блок помощнее`); }
      db.prepare("UPDATE farm_gpu SET oc=? WHERE id=?").run(g.oc ? 0 : 1, g.id); log(u.steamid, g.oc ? "oc_off" : "oc_on", g.model);
      return { ok: true, on: !g.oc };
    });
  }
  // блок питания: следующий уровень за Хэши
  function psu(u) {
    return tx(() => {
      const f = getF(u.steamid), lv = f.psu || 0;
      if (lv >= PSU.length - 1) bad("Это самый мощный блок");
      const x = PSU[lv + 1];
      if (f.hash < x.h) bad(`Не хватает ${ru(x.h - f.hash)} Хэш`);
      f.hash = r2(f.hash - x.h); f.psu = lv + 1; putF(f); log(u.steamid, "psu", String(x.w), x.h);
      return { ok: true, w: x.w };
    });
  }
  // клановый пул: сумма Хэшей участников за месяц (кто сейчас в клане)
  function clanTop(month = monthOf(now()), n = 10) {
    try {
      return db.prepare(`SELECT c.id, c.tag, c.name, c.color, SUM(fm.h) h, COUNT(*) n FROM clans c JOIN clan_members m ON m.clan_id=c.id JOIN users u ON u.id=m.user_id
        JOIN farm_month fm ON fm.sid=u.steamid AND fm.month=? AND fm.h>0 GROUP BY c.id ORDER BY h DESC LIMIT ?`).all(month, n)
        .map((r, i) => ({ place: i + 1, id: r.id, tag: r.tag, name: r.name, color: r.color, h: Math.floor(r.h * 10) / 10, n: r.n }));
    } catch (e) { return []; }
  }
  function runClanAwards(t = now()) {
    const prev = monthOf(new Date(monthOf(t) + "-01T00:00:00Z").getTime() - 24 * 3600e3 - 3 * 3600e3);
    if (db.prepare("SELECT 1 FROM farm_clan_award WHERE month=? LIMIT 1").get(prev)) return 0;
    const list = clanTop(prev, CLAN_AWARDS.length); if (!list.length) return 0;
    return tx(() => {
      list.forEach((c, i) => {
        const ms = db.prepare(`SELECT u.id FROM clan_members m JOIN users u ON u.id=m.user_id JOIN farm_month fm ON fm.sid=u.steamid AND fm.month=? AND fm.h>0 WHERE m.clan_id=?`).all(prev, c.id);
        const each = Math.floor(CLAN_AWARDS[i] / Math.max(1, ms.length));
        for (const m of ms) addMoney(m.id, "tk", each, "farm_clan", "clan:" + c.id, { what: `Клановый пул фермы: ${i + 1} место [${c.tag}] за ${prev}` });
        db.prepare("INSERT INTO farm_clan_award(month,place,clan_id,tag,name,h,prize,t) VALUES(?,?,?,?,?,?,?,?)").run(prev, i + 1, c.id, c.tag, c.name, c.h, CLAN_AWARDS[i], t);
      });
      return list.length;
    });
  }
  // топ майнеров месяца
  function top(month = monthOf(now()), n = 10, nameOf = () => "") {
    return db.prepare("SELECT sid, h FROM farm_month WHERE month=? AND h>0 ORDER BY h DESC LIMIT ?").all(month, n).map((r, i) => ({ place: i + 1, sid: r.sid, n: nameOf(r.sid), h: Math.floor(r.h * 10) / 10 }));
  }
  // награды за прошлый месяц: топ-3 получают Хэши (один раз)
  function runAwards(t = now()) {
    const prev = monthOf(new Date(monthOf(t) + "-01T00:00:00Z").getTime() - 24 * 3600e3 - 3 * 3600e3);
    if (db.prepare("SELECT 1 FROM farm_award WHERE month=?").get(prev)) return runClanAwards(t);
    return tx(() => {
      const list = top(prev, 3);
      list.forEach((r, i) => { const f = getF(r.sid); f.hash += AWARDS[i]; putF(f); db.prepare("INSERT INTO farm_log(sid,kind,k,h,tk,t) VALUES(?,?,?,?,?,?)").run(r.sid, "award", prev + ":" + (i + 1), -AWARDS[i], 0, t); });
      db.prepare("INSERT INTO farm_award(month,t) VALUES(?,?)").run(prev, t);
      return list.length;
    }) + runClanAwards(t);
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
      week: weekNow(t), oc: one("SELECT COUNT(*) n FROM farm_gpu WHERE oc=1").n || 0,
      psu: db.prepare("SELECT psu lv, COUNT(*) n FROM farm GROUP BY psu ORDER BY psu").all().map(r => ({ w: PSU[Math.min(PSU.length - 1, r.lv)].w, n: r.n })),
      tasksToday: one("SELECT COUNT(*) n FROM farm_task WHERE day=? AND done=1 AND id<>'all'", mskDay(t)).n || 0,
    };
  }
  // для команды !farm в игре
  function brief(sid, t = now()) {
    const f = db.prepare("SELECT * FROM farm WHERE sid=?").get(sid); if (!f) return null;
    const list = gpus(sid).filter(g => GPU.has(g.model));
    if (!list.length && !f.hash) return null;
    const boost = (f.boost_until || 0) > t ? BOOST_MULT : 1;
    return { h: Math.floor(f.hash * 10) / 10, r: r2(rackRate(list.filter(g => g.used < LIFE_H)) * boost), d: Math.floor((f.day === mskDay(t) ? f.day_h : 0) * 10) / 10,
      m: f.last_mine && t - f.last_mine < 3 * 60e3 ? 1 : 0, g: list.length, b: list.filter(g => g.used >= LIFE_H).length, x: boost > 1 ? 1 : 0 };
  }
  // админ: выдать или списать Хэши (не ниже нуля); возвращает новый баланс
  function adminHash(sid, delta, by = "", reason = "") {
    const f = getF(sid);
    if (delta < 0 && f.hash + delta < 0) bad(`У игрока только ${ru(f.hash)} Хэш`);
    f.hash = r2(f.hash + delta); putF(f); log(sid, "admin", String(by).slice(0, 40) + ": " + String(reason).slice(0, 80), -delta);
    return f.hash;
  }
  return { apply, minute, state, buy, adminHash, slot, cool, repair, sell, market, starter, top, clanTop, runAwards, adminStats, brief, oc, psu, tasks, _act: act };
  // (цены моделей на 7/30/365 дней — wmPrice)
}

module.exports = { AWARDS, CLAN_AWARDS, makeFarm, GPUS, SHOP, LIFE_H, DAY_CAP, SLOT_PRICES, COOL_PRICE, REPAIR_H, BASE_SLOTS, TK_SLOTS, MAX_SLOTS, BOOST_MULT,
  OC_RATE, OC_WEAR, OC_WATT, PSU, POS_MULT, TASKS, WM_DAYS, wmPrice, TASK_REW, TASK_ALL, weekOf, tasksFor };
