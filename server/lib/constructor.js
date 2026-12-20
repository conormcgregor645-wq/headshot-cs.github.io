"use strict";
// Сборка: игрок выбирает оружие, крутит его части (ствол, корпус, рукоять…) за TasherCoins и собирает скин.
// Оружие, части и пулы скинов — в data/ctor.json. Цена части — доля цены скина (у каждого оружия свои доли).
// Картинки скинов в Steam лежат наискосок: rot — угол, на который их поворачиваем, bb — рамка оружия после поворота.
// Шанс скина в прокрутке пропорционален цене^(−ALPHA): дешёвые чаще, дорогие реже (ALPHA<1 — дорогие чуть чаще,
// чем при строгой обратной пропорции). Прокрутка стоит долю средней (по этим шансам) цены пула ×EDGE.
// Все части одного скина → этот скин. Разные → скин любого оружия на сумму частей минус штраф, остаток TasherCoins.
const G = require("./game");
const CFG = require("../data/ctor.json");

const EDGE = 0.9;                        // 17.12.2026: прокрутка −10% от средней стоимости части; доход сайта — штраф за разные части (возврат игроку ≤ ~100% при любой тактике)
const PEN_ALL_DIFF = 0.20, PEN_SOME = 0.08; // все разные −20%, есть совпадения −8%, все одинаковые — без штрафа
const CUT_CHEAP = 3;                     // 20.12.2026: из каждой категории убраны 3 самых дешёвых скина
const MIN_SPIN = 5, ALPHA = 2.5;          // 19.12.2026: топ-скины выпадают примерно в 4 раза чаще, прокрутка +7% (было 3)
// самые некрасивые камуфляжи не выпадают в сборке (их почти никто не хочет)
const BAD_SKINS = new Set(["Safari Mesh", "Boreal Forest", "Forest DDPAT", "Urban Masked", "Scorched", "Rust Coat", "Stained", "Night", "Black Laminate", "Blue Steel"]);
const IW = 360, IH = 270;                // размер картинок скинов (img/sk)

const aspectOf = bb => ((bb[2] - bb[0]) * IW) / ((bb[3] - bb[1]) * IH);
// расширяем рамку картинки до пропорций рамки оружия, чтобы нож другой формы не растягивался
function fitBB(bb, A) {
  let [x0, y0, x1, y1] = bb; const a = aspectOf(bb);
  if (a < A) { const w = (y1 - y0) * IH * A / IW, c = (x0 + x1) / 2; x0 = c - w / 2; x1 = c + w / 2; }
  else { const h = (x1 - x0) * IW / A / IH, c = (y0 + y1) / 2; y0 = c - h / 2; y1 = c + h / 2; }
  return [x0, y0, x1, y1].map(v => Math.round(v * 1e4) / 1e4);
}
const median = l => { const s = l.slice().sort((a, b) => a - b); return s[s.length >> 1]; };

const POOLS = new Map();
for (const c of CFG) {
  const pool = [];
  for (const x of c.pool) {
    const w = G.W.find(a => a.n === x.w), sk = w && w.skins.find(k => k[0] === x.s), p = sk && sk[9] && sk[9][x.i];
    if (!p || BAD_SKINS.has(x.s)) continue;
    pool.push({ w: x.w, s: x.s, i: x.i, p, r: sk[5] || 0, k: x.w + "|" + x.s, bb: x.bb || null, rot: x.rot || 0 });
  }
  if (pool.length < 4) continue;
  const A = c.bb ? aspectOf(c.bb) : median(pool.map(x => aspectOf(x.bb)));
  for (const x of pool) if (x.bb) x.bb = fitBB(x.bb, A);
  pool.sort((a, b) => a.p - b.p);
  pool.splice(0, CUT_CHEAP);                                  // 20.12.2026: самые дешёвые ножи убраны из каждой категории
  const inv = pool.reduce((s, x) => s + Math.pow(x.p, -ALPHA), 0);
  for (const x of pool) x.ch = Math.pow(x.p, -ALPHA) / inv;  // шанс выпасть в одной прокрутке
  const hm = pool.reduce((s, x) => s + x.ch * x.p, 0);         // средняя цена скина в прокрутке
  const shares = c.parts.map(p => p.f), cost = shares.map(f => Math.max(MIN_SPIN, Math.round(f * hm * EDGE)));
  POOLS.set(c.id, { id: c.id, n: c.n, parts: c.parts, bb: c.bb || null, rot: c.rot || 0, aspect: Math.round(A * 1000) / 1000, pool, hm, cost, shares, by: new Map(pool.map(x => [x.k, x])) });
}

// награда за разную сборку: случайный предмет на сумму сборки (от 85% до 100%), остаток — TasherCoins. Все предметы (кроме агентов и снаряжения), обычные без StatTrak, по возрастанию цены
function wearIdx(sk) {
  const a = sk[9] || [], l = [0, 1, 2, 3, 4].filter(i => a[i] > 0);
  if (!l.length) return null;
  return l.sort((x, y) => Math.abs(x - 2) - Math.abs(y - 2) || x - y)[0];
}
const OFFERS = [];
for (const w of G.W) {
  if (w.c === "agent" || w.c === "item" || w.c === "equip") continue;
  for (const sk of w.skins) { const i = wearIdx(sk); if (i == null) continue; OFFERS.push({ key: `${w.n}|${sk[0]}|${i}|0`, w: w.n, s: sk[0], r: sk[5] || 0, i, p: sk[9][i] }); }
}
OFFERS.sort((a, b) => a.p - b.p);

function pick(P, rnd) { let t = rnd * 1, acc = 0; for (const x of P.pool) { acc += x.ch; if (t < acc) return x; } return P.pool[P.pool.length - 1]; }
const partVal = (P, k, j) => { const x = k && P.by.get(k); return x ? Math.round(x.p * P.shares[j]) : 0; };
function evalParts(P, parts) {
  const vals = parts.map((k, j) => partVal(P, k, j)), sum = vals.reduce((a, b) => a + b, 0);
  const filled = parts.filter(Boolean), n = parts.length;
  let same = 0; for (const k of filled) same = Math.max(same, filled.filter(x => x === k).length);
  const done = filled.length === n, full = done && same === n;
  const pen = !done ? null : full ? 0 : same > 1 ? PEN_SOME : PEN_ALL_DIFF;
  const value = !done ? 0 : full ? P.by.get(parts[0]).p : Math.floor(sum * (1 - pen));
  return { vals, sum, same, full, pen, value };
}
function offersFor(budget, n = 24) {
  let lo = 0, hi = OFFERS.length; while (lo < hi) { const m = (lo + hi) >> 1; if (OFFERS[m].p <= budget) lo = m + 1; else hi = m; }
  const out = [], seen = new Set();
  for (let j = lo - 1; j >= 0 && out.length < n; j--) { const o = OFFERS[j], k = o.w + "|" + o.s; if (seen.has(k)) continue; seen.add(k); out.push(o); }
  return out;
}

// на сборку 3 часа с первой прокрутки; не успел забрать — сборка закрывается сама:
// собранные части зачисляются TasherCoins по стоимости сборки (если собраны не все части — сумма частей −20%)
const LIMIT_MS = 3 * 3600e3;
function makeConstructor({ db, tx, addMoney, giveItem, bad, now }) {
  const get = uid => db.prepare("SELECT * FROM ctor WHERE user_id=?").get(uid);

  // сборка по оружию, которого больше нет (старый формат): возвращаем потраченное и закрываем
  function clean(uid) {
    const r = get(uid);
    if (r && POOLS.has(r.w) && r.spins > 0 && now() - r.t > LIMIT_MS) {
      const P = POOLS.get(r.w); let parts = JSON.parse(r.parts); if (parts.length !== P.parts.length) parts = P.parts.map(() => null);
      const e = evalParts(P, parts), pay = e.pen == null ? Math.floor(e.sum * (1 - PEN_ALL_DIFF)) : e.value;
      tx(() => { if (pay > 0) addMoney(uid, "tk", pay, "ctor", null, { w: r.w, expired: 1 }); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); });
      return null;
    }
    if (!r || POOLS.has(r.w)) return r;
    tx(() => { if (r.spent > 0) addMoney(uid, "tk", r.spent, "ctor", null, { refund: 1 }); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); });
    return null;
  }
  const pub = r => {
    if (!r) return null; const P = POOLS.get(r.w); if (!P) return null;
    let parts = JSON.parse(r.parts); if (parts.length !== P.parts.length) parts = P.parts.map(() => null);
    return { w: r.w, parts, spent: r.spent, spins: r.spins, cost: P.cost, left: r.spins ? Math.max(0, r.t + LIMIT_MS - now()) : LIMIT_MS, ...evalParts(P, parts) };
  };
  function weapons() {
    return [...POOLS.values()].map(P => ({ id: P.id, n: P.n, cost: P.cost, min: Math.min(...P.cost), top: P.pool[P.pool.length - 1].k, cnt: P.pool.length }));
  }
  function pool(id) {
    const P = POOLS.get(id); if (!P) bad("Оружие не найдено");
    return { id: P.id, n: P.n, parts: P.parts, aspect: P.aspect, bb: P.bb, rot: P.rot, cost: P.cost, pen: { some: PEN_SOME, diff: PEN_ALL_DIFF }, pool: P.pool.map(({ w, s, i, p, r, k, bb, rot, ch }) => ({ w, s, i, p, r, k, bb, rot, ch })) };
  }
  function state(uid) { return pub(clean(uid)); }
  function spin(uid, id, j) {
    const P = POOLS.get(id); if (!P) bad("Оружие не найдено");
    j = +j; if (!Number.isInteger(j) || j < 0 || j >= P.parts.length) bad("Неверная часть");
    clean(uid);
    return tx(() => {
      let r = get(uid);
      if (r && !r.spins) db.prepare("UPDATE ctor SET t=? WHERE user_id=?").run(now(), uid); // часы идут с первой прокрутки
      if (r && r.w !== id) { if (r.spins) bad("Сначала забери текущую сборку"); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); r = null; }
      if (!r) { db.prepare("INSERT INTO ctor(user_id,w,parts,t) VALUES(?,?,?,?)").run(uid, id, JSON.stringify(P.parts.map(() => null)), now()); r = get(uid); }
      const cost = P.cost[j];
      addMoney(uid, "tk", -cost, "ctor", null, { w: id, part: j });
      const x = pick(P, G.rnd());
      let parts = JSON.parse(r.parts); if (parts.length !== P.parts.length) parts = P.parts.map(() => null);
      parts[j] = x.k;
      db.prepare("UPDATE ctor SET parts=?, spent=spent+?, spins=spins+1 WHERE user_id=?").run(JSON.stringify(parts), cost, uid);
      const tk = db.prepare("SELECT tk FROM users WHERE id=?").get(uid).tk;
      return { got: x.k, j, tk, s: pub(get(uid)) };
    });
  }
  function reset(uid) { const r = clean(uid); if (r && r.spins) bad("Сначала забери текущую сборку"); db.prepare("DELETE FROM ctor WHERE user_id=?").run(uid); return { ok: true }; }
  function randomOffer(budget) {
    const l = []; for (let j = OFFERS.length - 1; j >= 0; j--) { const o = OFFERS[j]; if (o.p > budget) continue; if (o.p < budget * 0.85) break; l.push(o); }
    return l.length ? l[Math.floor(G.rnd() * l.length)] : null;
  }
  function offers(uid) {
    const s = pub(clean(uid)); if (!s || s.pen == null) bad("Собери все части");
    return { value: s.value, full: s.full, list: s.full ? [] : offersFor(s.value) };
  }
  // pick: ключ предмета из offers или "tk" — забрать всё TasherCoins; при полной сборке — сам скин
  function finish(uid, pickKey) {
    clean(uid);
    return tx(() => {
      const r = get(uid), s = pub(r); if (!s || s.pen == null) bad("Собери все части");
      const P = POOLS.get(r.w); let item = null, back = 0;
      if (s.full && pickKey !== "tk") {
        const x = P.by.get(s.parts[0]); const t = G.upTarget(`${x.w}|${x.s}|${x.i}|0`); if (!t) bad("Скин недоступен");
        item = giveItem(uid, G.upItem(t), "ctor", r.w);
      } else if (pickKey === "tk") back = s.value;
      else if (pickKey == null || pickKey === "rand") {
        const o = randomOffer(s.value), t = o && G.upTarget(o.key);
        if (t) { item = giveItem(uid, G.upItem(t), "ctor", r.w); back = s.value - t.p; } else back = s.value;
      } else {
        const t = typeof pickKey === "string" && G.upTarget(pickKey); if (!t || t.st || t.sv || t.sp || t.fx) bad("Выбери предмет из списка");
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

module.exports = { LIMIT_MS, makeConstructor, POOLS, EDGE, PEN_ALL_DIFF, PEN_SOME, evalParts, offersFor, pick };
