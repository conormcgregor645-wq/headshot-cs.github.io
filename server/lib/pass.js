"use strict";
// TasherCoin — ровно один коин, TasherCoins — несколько
const tcw = n => Math.abs(+n) === 1 ? "TasherCoin" : "TasherCoins";
// Боевой пропуск: сезон, 50 уровней по 2000 опыта. Опыт — за игру на сервере (по журналу), выигранные раунды и задания дня.
// Две ветки наград: бесплатная и премиум (покупается за рубли с баланса, открывает премиум-награды всех уровней, в том числе уже пройденных).
// Награды забираются кнопкой на сайте до конца сезона.

const LEVELS = 50, XP_LEVEL = 2000, DAY_CAP = 1500, PREMIUM_PRICE = 599;
// опыт за игру (до множителя события «Выходные опыта»), в сутки по Москве не больше DAY_CAP
const XP = { kill: 10, killBot: 2, hs: 3, assist: 5, plant: 10, defuse: 15, roundWin: 10, minute: 5 };
// за задания дня — без суточного лимита
const XP_QUEST = { easy: 150, medium: 300, hard: 500, all: 300, week: 800 };
const MSK = 3 * 3600e3;
const SEASONS = [
  { id: "s1", n: "Сезон 1 · Зима", from: Date.UTC(2026, 10, 19, 21), to: Date.UTC(2027, 0, 31, 21) }, // 20.11.2026 00:00 — 01.02.2027 00:00 МСК
];
const mskDay = t => new Date(t + MSK).toISOString().slice(0, 10);

// награды по уровням: t — tk | case | cos | status | boost (k: tk2 — ×2 TasherCoins за игру, xp2 — ×2 опыт пропуска; h — часов)
// Бесплатная ветка — кейсы подешевле, обычное оформление из магазина и VIP на 3 дня в конце; премиум — дорогие кейсы,
// все эксклюзивы сезона (Winter Ops)
// (ножи, перчатки, Prime/«цветные» люксы) и немного статусов (ELITE/LEGEND на 3 дня, KING на 7). Все кейсы — из server/data/cases.json,
// оформление — из cosmetics.json; уже купленное оформление конвертируется в TasherCoins через give().
function rewards() {
  const C = k => ({ t: "case", k }), O = (id, d) => (d ? { t: "cos", id, d } : { t: "cos", id }), S = (tier, d) => ({ t: "status", tier, d }), B = (k, h) => ({ t: "boost", k, h });
  // Обычная ветка: в основном TasherCoins, редкие недорогие кейсы и оформление, VIP на 3 дня в конце.
  const FREE = {
    3: O("nk_2"), 5: C("pistol"), 6: B("xp2", 24), 10: O("sm_0"), 12: C("cblackandwhite"), 15: C("cgreen"), 16: B("tk2", 24), 20: C("pistol"), 23: O("tc_1"),
    25: B("tk2", 48), 28: C("cblue"), 30: O("tr_4"), 35: C("cblue"), 38: O("pt_lime"), 40: C("pistol"), 42: B("xp2", 24), 45: C("cgreen"), 48: C("forb"), 49: S("ELITE", 3),
    // оружие и танцы: эпический AK на 7 дней и два танца
    33: O("wm_aklaffey", 7), 18: O("em_chicken"), 37: O("em_worm"),
  };
  // Премиум: модель «Санта» на 30 дней уже на 5 уровне, эксклюзивы Winter Ops, несколько сильных кейсов, статусы.
  const PREM = {
    2: C("fire"), 5: O("md_santa", 7), 6: B("xp2", 48), 8: C("sniper"), 10: C("tasher"), 12: C("cvanilla"), 13: O("tr_neon"), 15: S("ELITE", 3), 18: O("tr_wops"), 20: C("cpremium1"),
    22: O("nk_wops"), 24: O("pt_aurora"), 25: C("knife"), 27: C("ccasehardened"), 28: O("tc_flame"), 30: C("cpremium3"), 32: O("kl_storm"), 33: O("sm_wops"), 35: S("LEGEND", 3), 37: O("bg_i_wops"),
    38: O("tc_wops"), 40: C("cpremium5"), 42: C("cdoppler"), 43: O("sm_rainbow"), 45: C("gloves"), 46: O("fr_wops"), 48: O("fr_winter"), 49: S("KING", 7),
    // оружие и танцы: легендарные AK и нож на 7 дней, пять танцев
    44: O("wm_akhina", 7), 36: O("wm_bayonetice", 7), 4: O("em_breakdance"), 14: O("em_kpop"), 23: O("em_infinidab"), 31: O("em_electroshuffle"), 41: O("em_luchador"),
  };
  const free = [], prem = [];
  for (let lv = 1; lv <= LEVELS; lv++) {
    free.push(lv === 50 ? [O("md_jokechrist", 7)] : [FREE[lv] || { t: "tk", v: 100 + 10 * lv }]);
    prem.push(lv === 50 ? [O("md_mikuxmas", 7)] : [PREM[lv] || { t: "tk", v: 200 + 20 * lv }]);
  }
  return { free, prem };
}
const REWARDS = rewards();

function makePass({ db, tx, addMoney, giveItem, rollCase, caseByK, cosById, addGrant, onGrant = () => {}, eventMult = () => 1, now = Date.now, log = console }) {
  const season = (t = now()) => SEASONS.find(s => s.from <= t && t < s.to) || null;
  const nextSeason = (t = now()) => SEASONS.filter(s => s.from > t).sort((a, b) => a.from - b.from)[0] || null;
  const getQ = db.prepare("SELECT * FROM pass WHERE sid=? AND season=?");
  const row = (sid, s) => getQ.get(sid, s) || { sid, season: s, xp: 0, prem: 0, claimed: "", day: "", day_xp: 0 };
  const save = r => db.prepare(`INSERT INTO pass(sid,season,xp,prem,claimed,day,day_xp,updated_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(sid,season) DO UPDATE SET xp=excluded.xp, prem=excluded.prem, claimed=excluded.claimed, day=excluded.day, day_xp=excluded.day_xp, updated_at=excluded.updated_at`)
    .run(r.sid, r.season, r.xp, r.prem, r.claimed, r.day, r.day_xp, now());
  const levelOf = xp => Math.min(LEVELS, Math.floor(xp / XP_LEVEL));
  // бусты: множитель ×2, пока не истёк; повторная награда продлевает срок
  const boostQ = db.prepare("SELECT until FROM boost WHERE sid=? AND kind=?");
  const boostUntil = (sid, kind) => (sid && (boostQ.get(sid, kind) || {}).until) || 0;
  const boostMult = (sid, kind, t = now()) => boostUntil(sid, kind) > t ? 2 : 1;
  const boosts = (sid, t = now()) => { const o = {}; for (const k of ["tk2", "xp2"]) { const u = boostUntil(sid, k); if (u > t) o[k] = u; } return o; };

  // начислить опыт; game — опыт за игру (с суточным лимитом), иначе за задания
  function addXp(sid, base, t = now(), game = true) {
    const s = season(t); if (!s || !sid || !(base > 0)) return 0;
    const r = row(sid, s.id), day = mskDay(t);
    if (r.day !== day) { r.day = day; r.day_xp = 0; }
    let b = base;
    if (game) { b = Math.min(b, DAY_CAP - r.day_xp); if (b <= 0) return 0; r.day_xp += b; }
    const gain = Math.round(b * eventMult(t) * boostMult(sid, "xp2", t));
    const before = levelOf(r.xp);
    r.xp = Math.min(LEVELS * XP_LEVEL, r.xp + gain); save(r);
    const after = levelOf(r.xp);
    if (after > before) log.log(`[pass] ${sid}: уровень ${after}`);
    return gain;
  }
  // админка: выдать или снять опыт пропуска без суточного лимита и множителей
  function adminXp(sid, delta, t = now()) {
    const s = season(t); if (!s) throw Object.assign(new Error("Сезон пропуска сейчас не идёт"), { code: 409 });
    const r = row(sid, s.id); r.xp = Math.max(0, Math.min(LEVELS * XP_LEVEL, r.xp + delta)); save(r);
    return { xp: r.xp, lv: levelOf(r.xp) };
  }
  function apply(ev, warm) {
    if (!ev || warm) return;
    const t = ev.t || now(), human = p => p && p.sid && !p.bot;
    switch (ev.e) {
      case "kill":
        if (human(ev.a) && ev.v && ev.a.sid !== ev.v.sid && !(ev.a.team && ev.v.team && ev.a.team === ev.v.team))
          addXp(ev.a.sid, (ev.v.bot ? XP.killBot : XP.kill) + (ev.hs && !ev.v.bot ? XP.hs : 0), t);
        break;
      case "assist": if (human(ev.a) && ev.v && !ev.v.bot && !(ev.a.team && ev.v.team && ev.a.team === ev.v.team)) addXp(ev.a.sid, XP.assist, t); break;
      case "plant": if (human(ev.a)) addXp(ev.a.sid, XP.plant, t); break;
      case "defuse": if (human(ev.a)) addXp(ev.a.sid, XP.defuse, t); break;
    }
  }
  const roundWin = (sids, t = now()) => { for (const s of sids) addXp(s, XP.roundWin, t); };
  const minute = (sids, t = now()) => { for (const s of sids) addXp(s, XP.minute, t); };
  // задание дня выполнено: lv — easy / medium / hard, «all» — все три
  const quest = (sid, lv, t = now()) => addXp(sid, XP_QUEST[lv] || 0, t, false);

  const claimedSet = r => new Set(String(r.claimed || "").split(",").filter(Boolean));
  function state(sid, t = now()) {
    const s = season(t);
    const base = { levels: LEVELS, xpLevel: XP_LEVEL, price: PREMIUM_PRICE, dayCap: DAY_CAP, xp: XP, xpQuest: XP_QUEST, rewards: REWARDS };
    if (!s) { const n = nextSeason(t); return { ...base, season: null, next: n ? { n: n.n, from: n.from } : null }; }
    const r = sid ? row(sid, s.id) : null, lv = r ? levelOf(r.xp) : 0;
    return { ...base, season: { id: s.id, n: s.n, from: s.from, to: s.to },
      me: r ? { boosts: boosts(sid, t), xp: r.xp, lv, into: r.xp - lv * XP_LEVEL, prem: !!r.prem, claimed: [...claimedSet(r)], today: r.day === mskDay(t) ? r.day_xp : 0, unclaimed: unclaimedOf(r, lv) } : null };
  }
  function unclaimedOf(r, lv) {
    const c = claimedSet(r); let n = 0;
    for (let i = 1; i <= lv; i++) { if (!c.has("f" + i)) n++; if (r.prem && !c.has("p" + i)) n++; }
    return n;
  }

  // выдать одну награду (внутри транзакции); возвращает текст
  function give(u, rw, lv) {
    const note = `Боевой пропуск, уровень ${lv}`;
    switch (rw.t) {
      case "tk": addMoney(u.id, "tk", rw.v, "pass", "lv" + lv, { what: `${note}: ${rw.v} ${tcw(rw.v)}` }); return `${rw.v} ${tcw(rw.v)}`;
      case "case": {
        const c = caseByK(rw.k); if (!c) { addMoney(u.id, "tk", 500, "pass", "lv" + lv, { what: `${note}: 500 TasherCoins` }); return "500 TasherCoins"; }
        // кейс не открывается сразу: он копится и открывается бесплатно во вкладке «Кейсы»
        db.prepare("INSERT INTO case_free(user_id,k,n) VALUES(?,?,1) ON CONFLICT(user_id,k) DO UPDATE SET n=n+1").run(u.id, c.k);
        return `Кейс «${c.n}» — открой бесплатно во вкладке «Кейсы»`;
      }
      case "cos": {
        const it = cosById(rw.id);
        if (!it) return "";
        const own = db.prepare("SELECT until FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id);
        if (rw.d) { // временная награда (модель на N дней): продлевает срок, навсегда купленное — в ТК
          const days = `${rw.d} ${rw.d === 1 ? "день" : rw.d < 5 ? "дня" : "дней"}`;
          if (own && own.until == null) { const v = it.p * 5; addMoney(u.id, "tk", v, "pass", "lv" + lv, { what: `${note}: «${it.n}» уже есть навсегда — ${v} ${tcw(v)}` }); return `${v} ${tcw(v)} вместо «${it.n}» (уже есть)`; }
          const until = Math.max(own ? own.until : 0, now()) + rw.d * 864e5;
          if (own) db.prepare("UPDATE cos_own SET until=? WHERE user_id=? AND item_id=?").run(until, u.id, it.id);
          else db.prepare("INSERT INTO cos_own(user_id,item_id,created_at,until) VALUES(?,?,?,?)").run(u.id, it.id, now(), until);
          return `Модель «${it.n}» на ${days}`;
        }
        if (own) {
          const v = it.p * 10; addMoney(u.id, "tk", v, "pass", "lv" + lv, { what: `${note}: «${it.n}» уже было — ${v} ${tcw(v)}` }); return `${v} ${tcw(v)} вместо «${it.n}» (уже было)`;
        }
        db.prepare("INSERT INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, it.id, now()); return `«${it.n}»`;
      }
      case "status": addGrant(u.steamid, rw.tier, rw.d, "pass", note, "Боевой пропуск"); return `${rw.tier} на ${rw.d} ${rw.d === 1 ? "день" : rw.d < 5 ? "дня" : "дн."}`;
      case "boost": {
        const t = now(), until = Math.max(boostUntil(u.steamid, rw.k), t) + rw.h * 3600e3;
        db.prepare("INSERT INTO boost(sid,kind,until) VALUES(?,?,?) ON CONFLICT(sid,kind) DO UPDATE SET until=excluded.until").run(u.steamid, rw.k, until);
        return `${rw.k === "tk2" ? "×2 TasherCoins за игру" : "×2 опыт пропуска"} на ${rw.h} ч`;
      }
    }
    return "";
  }
  // забрать награды: track f|p и уровень, или all — всё доступное
  function claim(u, body) {
    const s = season(); if (!s) throw Object.assign(new Error("Сезон закончился"), { code: 409 });
    const got = [];
    let status = false;
    tx(() => {
      const r = row(u.steamid, s.id), lv = levelOf(r.xp), c = claimedSet(r);
      const want = [];
      if (body.all) { for (let i = 1; i <= lv; i++) { want.push(["f", i]); if (r.prem) want.push(["p", i]); } }
      else {
        const tr = body.track === "p" ? "p" : body.track === "f" ? "f" : null, l = Number(body.lv);
        if (!tr || !Number.isInteger(l) || l < 1 || l > LEVELS) throw Object.assign(new Error("Неверная награда"), { code: 400 });
        if (l > lv) throw Object.assign(new Error(`Нужен уровень ${l}`), { code: 409 });
        if (tr === "p" && !r.prem) throw Object.assign(new Error("Это награда премиум-пропуска"), { code: 409 });
        if (c.has(tr + l)) throw Object.assign(new Error("Уже получено"), { code: 409 });
        want.push([tr, l]);
      }
      for (const [tr, l] of want) {
        if (c.has(tr + l)) continue;
        for (const rw of (tr === "f" ? REWARDS.free : REWARDS.prem)[l - 1]) { const txt = give(u, rw, l); if (txt) got.push({ lv: l, track: tr, txt }); if (rw.t === "status") status = true; }
        c.add(tr + l);
      }
      r.claimed = [...c].join(","); save(r);
    });
    if (status) onGrant();
    return { got, status };
  }
  function buyPremium(u) {
    const s = season(); if (!s) throw Object.assign(new Error("Сезон закончился"), { code: 409 });
    return tx(() => {
      const r = row(u.steamid, s.id); if (r.prem) throw Object.assign(new Error("Премиум уже куплен"), { code: 409 });
      const balance = addMoney(u.id, "rub", -PREMIUM_PRICE, "shop", "pass:" + s.id, { what: `Премиум-пропуск: ${s.n}` });
      r.prem = 1; save(r);
      log.log(`[pass] ${u.name || u.id} купил премиум (${s.id})`);
      return { balance };
    });
  }
  // для команды !pass в игре
  function brief(sid, t = now()) {
    const s = season(t); if (!s) return null;
    const r = getQ.get(sid, s.id); const xp = r ? r.xp : 0, lv = levelOf(xp);
    return { s: s.n, lv, xp: lv >= LEVELS ? XP_LEVEL : xp - lv * XP_LEVEL, need: XP_LEVEL, max: LEVELS, prem: r && r.prem ? 1 : 0, un: r ? unclaimedOf(r, lv) : 0, to: Math.floor(s.to / 1000) };
  }
  return { apply, roundWin, minute, quest, addXp, adminXp, state, claim, buyPremium, brief, season, boostMult, boosts };
}

module.exports = { makePass, REWARDS, LEVELS, XP_LEVEL, DAY_CAP, PREMIUM_PRICE, SEASONS, XP, XP_QUEST };
