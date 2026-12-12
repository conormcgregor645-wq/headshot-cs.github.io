"use strict";
// Сборка: игрок выбирает оружие, крутит три части (ствол, корпус, рукоять) за TasherCoins и собирает скин.
// Каждая прокрутка даёт случайный скин этого оружия для одной части. Цена части — доля цены скина.
// Все три части одного скина → этот скин. Разные → скин любого оружия на сумму частей минус штраф
// (две одинаковые −8%, все разные −20%), остаток возвращается TasherCoins.
const G = require("./game");

const SHARE = [0.35, 0.20, 0.45];        // ствол, корпус, рукоять — доля цены скина
const EDGE = 1.0;                         // прокрутка стоит как средняя цена части; доход сайта — только штраф за разные части
const PEN = { 3: 0, 2: 0.08, 1: 0.20 };   // штраф по числу одинаковых частей
const CATS = new Set(["knife", "pistol", "smg", "rifle", "sniper", "heavy"]);
const MIN_POOL = 4, MIN_SPIN = 10;

// качество для пула: «После полевых» (2), если есть, иначе ближайшее доступное
function poolWear(sk) {
  const a = sk[9] || [], l = [0, 1, 2, 3, 4].filter(i => a[i] > 0 && (sk[7] || 0) < [0.07, 0.15, 0.38, 0.45, 1][i] && (sk[8] == null ? 1 : sk[8] || 1) > [0, 0.07, 0.15, 0.38, 0.45][i]);
  if (!l.length) return null;
  return l.sort((x, y) => Math.abs(x - 2) - Math.abs(y - 2) || x - y)[0];
}
const POOLS = new Map();
for (const w of G.W) {
  if (!CATS.has(w.c)) continue;
  const pool = [];
  for (const sk of w.skins) { if (sk[0] === "Vanilla") continue; const i = poolWear(sk); if (i == null) continue; pool.push({ s: sk[0], r: sk[5] || 0, i, p: sk[9][i] }); }
  if (pool.length < MIN_POOL) continue;
  pool.sort((a, b) => a.p - b.p);
  const mean = pool.reduce((s, x) => s + x.p, 0) / pool.length;
  const cost = SHARE.map(f => Math.max(MIN_SPIN, Math.round(f * mean * EDGE)));
  POOLS.set(w.n, { w: w.n, c: w.c, pool, mean, cost, by: new Map(pool.map(x => [x.s, x])) });
}

// все предметы для награды за разную сборку (как цели апгрейда, обычные без StatTrak), по возрастанию цены
const OFFERS = [];
for (const w of G.W) {
  if (w.c === "agent" || w.c === "item" || w.c === "equip") continue;
  for (const sk of w.skins) { const i = poolWear(sk); if (i == null) continue; OFFERS.push({ key: `${w.n}|${sk[0]}|${i}|0`, w: w.n, s: sk[0], r: sk[5] || 0, i, p: sk[9][i] }); }
}
OFFERS.sort((a, b) => a.p - b.p);

const partVal = (P, s, k) => { const x = s && P.by.get(s); return x ? Math.round(x.p * SHARE[k]) : 0; };
function evalParts(P, parts) {
  const vals = parts.map((s, k) => partVal(P, s, k)), sum = vals.reduce((a, b) => a + b, 0);
  const filled = parts.filter(Boolean);
  let same = 0; for (const s of filled) same = Math.max(same, filled.filter(x => x === s).length);
  const full = filled.length === 3 && same === 3;
  const pen = filled.length === 3 ? PEN[same] : null;
  const value = full ? P.by.get(parts[0]).p : pen == null ? 0 : Math.floor(sum * (1 - pen));
  return { vals, sum, same, full, pen, value };
}
function offersFor(budget, n = 24) {
  let lo = 0, hi = OFFERS.length; while (lo < hi) { const m = (lo + hi) >> 1; if (OFFERS[m].p <= budget) lo = m + 1; else hi = m; }
  const out = [], seen = new Set();
  for (let j = lo - 1; j >= 0 && out.length < n; j--) { const o = OFFERS[j], k = o.w + "|" + o.s; if (seen.has(k)) continue; seen.add(k); out.push(o); }
  return out;
}

function makeConstructor({ db, tx, addMoney, giveItem, bad, now }) {
  const get = uid => db.prepare("SELECT * FROM ctor WHERE user_id=?").get(uid);
  const pub = (r) => {
    if (!r) return null;
    const P = POOLS.get(r.w); if (!P) return null;
    const parts = JSON.parse(r.parts), e = evalParts(P, parts);
    return { w: r.w, parts, spent: r.spent, spins: r.spins, cost: P.cost, ...e };
  };
  function weapons() {
    return [...POOLS.values()].map(P => ({ w: P.w, c: P.c, n: P.pool.length, cost: P.cost, min: P.pool[0].p, max: P.pool[P.pool.length - 1].p }));
  }
  function pool(wn) { const P = POOLS.get(wn); if (!P) bad("Оружие не найдено"); return { w: P.w, cost: P.cost, share: SHARE, pen: PEN, pool: P.pool }; }
  function state(uid) { return pub(get(uid)); }
  function spin(uid, wn, k) {
    k = +k; if (![0, 1, 2].includes(k)) bad("Неверная часть");
    const P = POOLS.get(wn); if (!P) bad("Оружие не найдено");
    return tx(() => {
      let r = get(uid);
      if (r && r.w !== wn) { if (r.spins) bad("Сначала забери текущую сборку"); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); r = null; }
      if (!r) { db.prepare("INSERT INTO ctor(user_id,w,t) VALUES(?,?,?)").run(uid, wn, now()); r = get(uid); }
      const cost = P.cost[k];
      addMoney(uid, "tk", -cost, "ctor", null, { w: wn, part: k });
      const x = P.pool[Math.floor(G.rnd() * P.pool.length)];
      const parts = JSON.parse(r.parts); parts[k] = x.s;
      db.prepare("UPDATE ctor SET parts=?, spent=spent+?, spins=spins+1 WHERE user_id=?").run(JSON.stringify(parts), cost, uid);
      const tk = db.prepare("SELECT tk FROM users WHERE id=?").get(uid).tk;
      return { got: x, k, tk, s: pub(get(uid)) };
    });
  }
  // сброс без прокруток (смена оружия) — бесплатно; с прокрутками нельзя, только забрать
  function reset(uid) { const r = get(uid); if (r && r.spins) bad("Сначала забери текущую сборку"); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); return { ok: true }; }
  function offers(uid) {
    const s = pub(get(uid)); if (!s || s.pen == null) bad("Собери все три части");
    return { value: s.value, full: s.full, list: s.full ? [] : offersFor(s.value) };
  }
  // pick: ключ предмета из offers, или "tk" — забрать всё TasherCoins
  function finish(uid, pick) {
    return tx(() => {
      const r = get(uid), s = pub(r); if (!s || s.pen == null) bad("Собери все три части");
      const P = POOLS.get(r.w); let item = null, back = 0;
      if (s.full) {
        const x = P.by.get(s.parts[0]); const t = G.upTarget(`${r.w}|${x.s}|${x.i}|0`); if (!t) bad("Скин недоступен");
        item = giveItem(uid, G.upItem(t), "ctor", r.w);
      } else if (pick === "tk") back = s.value;
      else {
        const t = typeof pick === "string" && G.upTarget(pick); if (!t || t.st || t.sv || t.sp || t.fx) bad("Выбери предмет из списка");
        if (t.p > s.value) bad("Предмет дороже сборки");
        item = giveItem(uid, G.upItem(t), "ctor", r.w); back = s.value - t.p;
      }
      if (back > 0) addMoney(uid, "tk", back, "ctor", null, { w: r.w, back: 1 });
      db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid);
      const tk = db.prepare("SELECT tk FROM users WHERE id=?").get(uid).tk;
      return { item, back, value: s.value, full: s.full, tk };
    });
  }
  return { weapons, pool, state, spin, reset, offers, finish };
}

module.exports = { makeConstructor, POOLS, SHARE, PEN, EDGE, evalParts, offersFor };
