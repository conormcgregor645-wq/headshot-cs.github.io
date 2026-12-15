"use strict";
const { MODES: FUN_MODES } = require("./fun");
// Управление сервером с сайта: баны (действуют в игре), статусы игроков, итоги месяца, команды RCON.
const { cleanNick } = require("./nick");

const STEAM64 = 76561197960265728n;
const TIERS = ["VIP", "PREMIUM", "ELITE", "LEGEND", "TITAN", "KING"];
const DAY = 864e5;
// карты, на которые админ может переключить сервер с сайта (настройка GAME_MAPS заменяет список)
const DEFAULT_MAPS = ["de_mirage", "de_dust2", "de_inferno", "de_nuke", "de_ancient", "de_anubis", "de_vertigo", "de_overpass", "de_train", "cs_office", "cs_italy"];

// SteamID в любом виде -> SteamID64 (строка) или null
function toSid64(v) {
  const s = String(v == null ? "" : v).trim();
  let m;
  if ((m = s.match(/^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})\/?$/i))) return m[1];
  if (/^7656119\d{10}$/.test(s)) return s;
  if ((m = s.match(/^STEAM_[0-5]:([01]):(\d{1,10})$/i))) return String(STEAM64 + BigInt(m[2]) * 2n + BigInt(m[1]));
  if ((m = s.match(/^\[?U:1:(\d{1,10})\]?$/i))) return String(STEAM64 + BigInt(m[1]));
  return null;
}
// SteamID64 -> STEAM_1:Y:Z (так SteamID показывают в банлистах)
function toSteam2(sid) {
  try { const n = BigInt(sid) - STEAM64; if (n < 0n) return sid; return `STEAM_1:${n % 2n}:${n / 2n}`; } catch (e) { return String(sid); }
}
const MONTHS_RU = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const monthRu = p => { const [y, m] = String(p).split("-").map(Number); return (MONTHS_RU[m - 1] || "") + " " + y; };
const prevMonth = p => { const [y, m] = p.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
// текст для консоли сервера: без кавычек, точек с запятой и переводов строк (иначе можно дописать свою команду)
const consoleText = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f\u2028\u2029"';\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function makeControl({ db, tx, stats, month, rcon, servers, maps, log = console, now = Date.now, onStatusChange = () => {}, onSanction = () => {}, payRub = null }) {
  const MAPS = (maps && maps.length ? maps : DEFAULT_MAPS).filter(m => /^[a-z0-9_]{3,40}$/.test(m));
  const srvAt = i => servers[Number(i) || 0] || null;

  // ---------- имена ----------
  function nameOf(sid) {
    const g = db.prepare("SELECT name FROM gplayers WHERE sid=?").get(sid); if (g && g.name) return g.name;
    const u = db.prepare("SELECT name FROM users WHERE steamid=?").get(sid); if (u && u.name) return u.name;
    return "";
  }
  // цель из формы: SteamID в любом виде или ник игрока, который заходил на сервер или на сайт
  function resolve(target) {
    const raw = String(target == null ? "" : target).trim().slice(0, 100);
    if (!raw) return { error: "Укажи SteamID или ник игрока" };
    const sid = toSid64(raw); if (sid) return { sid, name: nameOf(sid) };
    const n = cleanNick(raw); if (!n) return { error: "Укажи SteamID или ник игрока" };
    const rows = db.prepare("SELECT sid, name FROM gplayers WHERE name = ? COLLATE NOCASE ORDER BY last_seen DESC").all(n);
    const urows = db.prepare("SELECT steamid sid, name FROM users WHERE name = ? COLLATE NOCASE").all(n);
    const sids = [...new Set([...rows, ...urows].map(r => r.sid))];
    if (sids.length === 1) return { sid: sids[0], name: (rows[0] || urows[0]).name };
    if (sids.length > 1) return { error: `Игроков с ником «${n}» несколько — укажи SteamID` };
    return { error: `Игрок «${n}» не найден. Укажи SteamID (STEAM_1:…, 7656… или ссылку на профиль)` };
  }

  // ---------- баны, муты, геги ----------
  // kind: ban — не пускать на сервер; mute — без голоса; gag — без чата; silence — мут и гег сразу
  const KINDS = { ban: "Бан", mute: "Мут", gag: "Гег", silence: "Мут и гег" };
  const activeBanQ = db.prepare("SELECT * FROM bans WHERE sid=? AND kind='ban' AND lifted_at IS NULL AND (until=0 OR until>?) ORDER BY id DESC LIMIT 1");
  const activeBan = sid => activeBanQ.get(sid, now()) || null;
  const activeOfQ = db.prepare("SELECT * FROM bans WHERE sid=? AND kind IN (SELECT value FROM json_each(?)) AND lifted_at IS NULL AND (until=0 OR until>?) ORDER BY until=0 DESC, until DESC LIMIT 1");
  const activeMute = sid => activeOfQ.get(sid, '["mute","silence"]', now()) || null;
  const activeGag = sid => activeOfQ.get(sid, '["gag","silence"]', now()) || null;
  const pubBan = b => {
    const t = now(), active = !b.lifted_at && (b.until === 0 || b.until > t), kind = KINDS[b.kind] ? b.kind : "ban";
    const mins = b.until ? Math.max(1, Math.round((b.until - b.created_at) / 60e3)) : 0;
    return { id: b.id, kind, kindRu: KINDS[kind], sid: b.sid, sid2: toSteam2(b.sid), n: b.name || "Игрок", reason: b.reason, d: b.created_at, until: b.until, perm: b.until === 0,
      days: b.until ? Math.max(1, Math.round((b.until - b.created_at) / DAY)) : 0, mins, by: b.by_name || "Админ", active, lifted: !!b.lifted_at };
  };
  // все действующие муты и геги (для плагина в игре): sid -> {mute, gag} с причиной и сроком
  function activeSanctions() {
    const t = now(), out = new Map();
    for (const b of db.prepare("SELECT * FROM bans WHERE kind IN ('mute','gag','silence') AND lifted_at IS NULL AND (until=0 OR until>?) ORDER BY id").all(t)) {
      const x = out.get(b.sid) || { sid: b.sid, n: b.name }; out.set(b.sid, x);
      const put = k => { const cur = x[k]; if (!cur || (cur.until !== 0 && (b.until === 0 || b.until > cur.until))) x[k] = { until: b.until, reason: b.reason }; };
      if (b.kind === "mute" || b.kind === "silence") put("mute");
      if (b.kind === "gag" || b.kind === "silence") put("gag");
    }
    return [...out.values()];
  }
  const listBans = (limit = 300) => db.prepare("SELECT * FROM bans ORDER BY id DESC LIMIT ?").all(limit).map(pubBan);

  // si — номер сервера в GAME_SERVERS
  async function rconCmd(cmd, si = 0) {
    const s = srvAt(si); if (!s || !rcon.pass) throw new Error("RCON не настроен");
    return rcon.exec(s, rcon.pass, cmd, 3000);
  }
  async function status(si = 0) { return rcon.parseStatus(await rconCmd("status", si)); }

  // выгнать игрока по SteamID: номер на сервере берём из status по нику (точнее всего), иначе из журнала
  const lastKick = new Map();
  async function kickSid(sid, msg, hintUid, hintSrv = 0) {
    const on = stats.online().get(sid);
    const name = on ? on.n : nameOf(sid);
    // ищем игрока по нику на каждом сервере; не нашли — номер из журнала, на первом сервере
    let id = null, si = 0;
    for (let i = 0; i < servers.length && id == null; i++) {
      try { const st = (await status(i)).filter(p => !p.bot && p.n === name); if (st.length === 1) { id = st[0].id; si = i; } } catch (e) {}
    }
    if (id == null) { id = Number.isInteger(hintUid) ? hintUid : on ? on.uid : null; si = Number(hintSrv) || 0; }
    if (id == null) return false;
    const out = await rconCmd(`kickid ${id} "${consoleText(msg, 120)}"`, si);
    if (/unknown command/i.test(out)) throw new Error("сервер не знает команду kickid");
    log.log(`[ban] выгнан ${name || sid} (${sid}), номер ${id}`);
    return true;
  }
  // забаненный появился в журнале или в списке игроков — выгоняем (не чаще раза в 5 секунд на игрока:
  // подключение и вход в игру идут друг за другом, а переподключение после кика занимает дольше)
  async function enforce(sid, hintUid, hintSrv = 0) {
    if (!sid || !rcon.pass) return false;
    const b = activeBan(sid); if (!b) return false;
    const t = now(); if (t - (lastKick.get(sid) || 0) < 5e3) return false;
    lastKick.set(sid, t);
    const left = b.until ? `до ${new Date(b.until + 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} МСК` : "навсегда";
    try { return await kickSid(sid, `Бан ${left}. Причина: ${b.reason}. tashercs.ru/#bans`, hintUid, hintSrv); }
    catch (e) { log.error("[ban] не удалось выгнать:", e.message); return false; }
  }
  setInterval(() => { const t = now(); for (const [k, v] of lastKick) if (t - v > 60e3) lastKick.delete(k); }, 60e3).unref();

  // срок: mins (минуты, для мута и гега) или days (дни); 0 — навсегда
  async function ban(admin, body) {
    const kind = body.kind == null ? "ban" : String(body.kind); if (!KINDS[kind]) return { error: "Неизвестный тип наказания" };
    const r = resolve(body.target); if (r.error) return { error: r.error };
    const reason = consoleText(body.reason, 100); if (reason.length < 2) return { error: "Укажи причину" };
    let ms;
    if (body.mins != null) { const m = Number(body.mins); if (!Number.isInteger(m) || m < 0 || m > 3650 * 1440) return { error: "Срок: от 1 минуты до 10 лет или 0 — навсегда" }; ms = m * 60e3; }
    else { const days = Number(body.days); if (!Number.isInteger(days) || days < 0 || days > 3650) return { error: "Срок: от 1 до 3650 дней или 0 — навсегда" }; ms = days * DAY; }
    const name = cleanNick(body.name) || r.name || "Игрок";
    if (kind === "ban" && activeBan(r.sid)) return { error: `У ${name} уже есть активный бан`, code: 409 };
    if ((kind === "mute" || kind === "silence") && activeMute(r.sid)) return { error: `У ${name} уже есть активный мут`, code: 409 };
    if ((kind === "gag" || kind === "silence") && activeGag(r.sid)) return { error: `У ${name} уже есть активный гег`, code: 409 };
    const t = now();
    const id = db.prepare("INSERT INTO bans(sid,name,reason,created_at,until,by_id,by_name,kind) VALUES(?,?,?,?,?,?,?,?)")
      .run(r.sid, name, reason, t, ms ? t + ms : 0, admin.id, admin.name || ("Player" + admin.id), kind).lastInsertRowid;
    log.log(`[admin] ${admin.name}(${admin.id}) ${KINDS[kind].toLowerCase()} ${name} ${r.sid} на ${ms ? Math.round(ms / 60e3) + " мин." : "∞"}: ${reason}`);
    const out = { ban: pubBan(db.prepare("SELECT * FROM bans WHERE id=?").get(id)), kicked: false };
    if (kind === "ban") {
      lastKick.delete(r.sid);
      // если игрок сейчас на сервере — сразу выгоняем (номер по журналу, а если сайт его ещё не видел — по нику в status)
      out.kicked = rcon.pass ? await enforce(r.sid) : false;
    } else onSanction();
    return out;
  }
  function unban(admin, id) {
    const r = db.prepare("UPDATE bans SET lifted_at=?, lifted_by=? WHERE id=? AND lifted_at IS NULL").run(now(), admin.name || ("Player" + admin.id), Number.isInteger(id) ? id : -1);
    if (!r.changes) return { error: "Бан не найден или уже снят", code: 404 };
    const b = db.prepare("SELECT * FROM bans WHERE id=?").get(id);
    log.log(`[admin] ${admin.name}(${admin.id}) снял ${(KINDS[b.kind] || "Бан").toLowerCase()} #${id}`);
    if (b.kind !== "ban") onSanction();
    return { ban: pubBan(b) };
  }

  // ---------- статусы ----------
  // Привилегии копятся (tier_own): включена ровно одна, у остальных время стоит. Кончилась включённая — сама
  // включается старшая из оставшихся. Выключить все нельзя: переключаться можно только на другую свою.
  const rank = t => TIERS.indexOf(t);
  const activeOf = sid => db.prepare("SELECT * FROM tier_own WHERE sid=? AND active=1").get(sid);
  function activate(sid, tier, t) {
    const cur = activeOf(sid);
    if (cur && cur.tier === tier) return;
    if (cur) db.prepare("UPDATE tier_own SET active=0, until=0, left_ms=? WHERE sid=? AND tier=?").run(Math.max(0, cur.until - t), sid, cur.tier);
    const r = db.prepare("SELECT * FROM tier_own WHERE sid=? AND tier=?").get(sid, tier);
    if (r) db.prepare("UPDATE tier_own SET active=1, until=?, left_ms=0 WHERE sid=? AND tier=?").run(t + Math.max(0, r.left_ms), sid, tier);
  }
  let normAt = -1;
  function normalize(force) {
    const t = now(); if (!force && normAt >= 0 && t - normAt < 5000 && t >= normAt) return; normAt = t;
    db.prepare("DELETE FROM tier_own WHERE (active=1 AND until<=?) OR (active=0 AND left_ms<=0)").run(t);
    for (const { sid } of db.prepare("SELECT sid FROM tier_own GROUP BY sid HAVING SUM(active)=0").all()) {
      const top = db.prepare("SELECT tier FROM tier_own WHERE sid=?").all(sid).sort((a, b) => rank(b.tier) - rank(a.tier))[0];
      if (top) activate(sid, top.tier, t);
    }
  }
  // включённые привилегии всех игроков (для сервера, сайта, рейтинга)
  function statuses() {
    normalize(); const t = now();
    return db.prepare("SELECT * FROM tier_own WHERE active=1 AND until>?").all(t)
      .map(r => ({ sid: r.sid, t: r.tier, u: r.until, f: r.since, src: r.src, note: r.note, n: nameOf(r.sid) || "Игрок", sid2: toSteam2(r.sid) }))
      .sort((a, b) => rank(b.t) - rank(a.t) || b.u - a.u);
  }
  // все привилегии игрока: включённая и на паузе (для «Услуг» в профиле)
  function tiersOf(sid) {
    normalize(); const t = now();
    return db.prepare("SELECT * FROM tier_own WHERE sid=?").all(sid)
      .map(r => ({ t: r.tier, on: !!r.active, left: r.active ? Math.max(0, r.until - t) : r.left_ms, u: r.active ? r.until : 0, f: r.since }))
      .filter(x => x.left > 0).sort((a, b) => rank(b.t) - rank(a.t));
  }
  // переключиться на другую свою привилегию (у включённой время встаёт на паузу)
  function switchTier(sid, tier) {
    normalize(true);
    if (!TIERS.includes(tier) || !db.prepare("SELECT 1 FROM tier_own WHERE sid=? AND tier=? AND (active=1 OR left_ms>0)").get(sid, tier)) return { error: "Такой привилегии у тебя нет" };
    tx(() => activate(sid, tier, now()));
    onStatusChange();
    return { tiers: tiersOf(sid), statuses: statuses() };
  }
  // выдать привилегию: та же — продлевается (включённой — срок, на паузе — остаток), новая — добавляется.
  // Включается сразу, если она не младше включённой сейчас; младшая ждёт на паузе.
  function addGrant(sid, tier, days, src, note, by) {
    normalize(true);
    const t = now(), d = days * DAY;
    db.prepare("INSERT INTO grants(sid,tier,src,note,created_at,from_at,until,by_name) VALUES(?,?,?,?,?,?,?,?)").run(sid, tier, src, consoleText(note, 100), t, t, t + d, by || "");
    const r = db.prepare("SELECT * FROM tier_own WHERE sid=? AND tier=?").get(sid, tier);
    if (r && r.active) db.prepare("UPDATE tier_own SET until=until+? WHERE sid=? AND tier=?").run(d, sid, tier);
    else if (r) db.prepare("UPDATE tier_own SET left_ms=left_ms+? WHERE sid=? AND tier=?").run(d, sid, tier);
    else db.prepare("INSERT INTO tier_own(sid,tier,active,until,left_ms,since,src,note) VALUES(?,?,0,0,?,?,?,?)").run(sid, tier, d, t, src, consoleText(note, 100));
    const cur = activeOf(sid);
    if (!cur || rank(tier) >= rank(cur.tier)) activate(sid, tier, t);
    const fin = db.prepare("SELECT * FROM tier_own WHERE sid=? AND tier=?").get(sid, tier);
    return { extended: !!r, active: !!fin.active, until: fin.active ? fin.until : t + fin.left_ms, left: fin.active ? fin.until - t : fin.left_ms };
  }
  function grant(admin, body) {
    const r = resolve(body.target); if (r.error) return { error: r.error };
    const tier = TIERS.includes(body.tier) ? body.tier : null; if (!tier) return { error: "Статус: " + TIERS.join(", ") };
    const days = Number(body.days); if (!Number.isInteger(days) || days < 1 || days > 3650) return { error: "Срок: от 1 до 3650 дней" };
    const by = admin.name || ("Player" + admin.id);
    const res = tx(() => addGrant(r.sid, tier, days, "admin", body.note, by));
    log.log(`[admin] ${by}(${admin.id}) статус ${tier} на ${days} дн. -> ${r.name || r.sid} (${res.extended ? "продлён" : "выдан"})`);
    onStatusChange();
    return { sid: r.sid, name: r.name || "Игрок", extended: res.extended, statuses: statuses() };
  }
  function revoke(admin, sid) {
    if (!/^\d{17}$/.test(String(sid || ""))) return { error: "Неверный SteamID" };
    normalize(true);
    const r = db.prepare("DELETE FROM tier_own WHERE sid=?").run(sid);
    db.prepare("UPDATE grants SET revoked_at=? WHERE sid=? AND revoked_at IS NULL AND until>?").run(now(), sid, now());
    if (!r.changes) return { error: "У игрока нет действующего статуса", code: 404 };
    log.log(`[admin] ${admin.name}(${admin.id}) снял статусы с ${sid}`);
    onStatusChange();
    return { statuses: statuses() };
  }

  // ---------- итоги месяца ----------
  // после конца месяца (по Москве): 1 место — KING, 2–3 — TITAN на 30 дней, 4–10 — 500 ₽ на баланс сайта; весь топ-10 — медали
  const PRIZE = place => place === 1 ? { tier: "KING" } : place <= 3 ? { tier: "TITAN" } : { rub: 500 };
  function runAwards(t = now()) {
    const prev = prevMonth(month(t));
    if (db.prepare("SELECT 1 FROM awards WHERE period=? LIMIT 1").get(prev)) return null;
    const top = stats.top(prev, 10).filter(p => p.pts > 0);
    if (!top.length) return null;
    tx(() => {
      top.forEach((p, i) => {
        const place = i + 1, pz = PRIZE(place), note = `${place} место · ${monthRu(prev)}`;
        db.prepare("INSERT INTO awards(period,place,sid,name,pts,created_at) VALUES(?,?,?,?,?,?)").run(prev, place, p.sid, p.n, p.pts, t);
        if (pz.tier) addGrant(p.sid, pz.tier, 30, "award", note, "Итоги месяца");
        // рубли: на баланс сразу, а если аккаунта на сайте ещё нет — при первом входе
        else if (!(payRub && payRub(p.sid, pz.rub, "Приз рейтинга: " + note)))
          db.prepare("INSERT INTO cash_pending(sid,rub,note,updated_at) VALUES(?,?,?,?) ON CONFLICT(sid) DO UPDATE SET rub=rub+excluded.rub, note=excluded.note, updated_at=excluded.updated_at").run(p.sid, pz.rub, "Приз рейтинга: " + note, t);
      });
    });
    onStatusChange();
    log.log(`[awards] итоги ${prev}: ${top.map((p, i) => `${i + 1}. ${p.n} (${p.pts})`).join(", ")}`);
    return prev;
  }
  const listAwards = () => db.prepare("SELECT period, place, sid, name n, pts FROM awards ORDER BY period DESC, place LIMIT 240").all();

  // ---------- команды сервера ----------
  async function serverInfo(si = 0) {
    const st = await status(si);
    return { srv: Number(si) || 0, servers: servers.map((x, i) => ({ i, name: x.name, addr: x.addr })), players: st.map(p => ({ id: p.id, n: p.n, t: p.t, bot: p.bot, sid: p.bot ? null : stats.sidByName(p.n) })), maps: MAPS };
  }
  async function serverAct(admin, body) {
    const by = admin.name || ("Player" + admin.id);
    const si = Number(body.srv) || 0; if (!srvAt(si)) return { error: "Нет такого сервера" };
    const status = () => statusAt(si), rconCmd = cmd => rconAt(cmd, si);
    switch (body.act) {
      case "kick": {
        const id = Number(body.id); if (!Number.isInteger(id) || id < 0 || id > 255) return { error: "Неверный игрок" };
        const st = await status(); const p = st.find(x => x.id === id);
        // игрок мог выйти, а его место занял другой — сверяем ник
        if (!p || (body.n && p.n !== body.n)) return { error: "Игрок уже вышел с сервера", code: 409 };
        const reason = consoleText(body.reason, 80) || "Кик администратором";
        const out = await rconCmd(`kickid ${id} "${reason}"`);
        if (/unknown command/i.test(out)) return { error: "Сервер не знает команду kickid" };
        log.log(`[admin] ${by}(${admin.id}) кик ${p.n} (#${id}): ${reason}`);
        return { ok: true, msg: `${p.n} выгнан с сервера` };
      }
      case "map": {
        const m = String(body.map || ""); if (!MAPS.includes(m)) return { error: "Такой карты нет в списке" };
        await rconCmd(`changelevel ${m}`);
        log.log(`[admin] ${by}(${admin.id}) смена карты на ${m}`);
        return { ok: true, msg: `Сервер переключается на ${m}` };
      }
      case "restart": {
        await rconCmd("mp_restartgame 3");
        log.log(`[admin] ${by}(${admin.id}) рестарт матча`);
        return { ok: true, msg: "Матч перезапустится через 3 секунды" };
      }
      case "special": {
        const k = String(body.kind || "");
        if (k !== "random" && k !== "off" && !FUN_MODES[k]) return { error: "Неизвестный режим особого раунда" };
        const out = await rconCmd(`css_special ${k}`);
        if (/unknown command/i.test(out)) return { error: "На сервере старая версия плагина TASHER Style — запусти vip-setup.sh" };
        log.log(`[admin] ${by}(${admin.id}) особый раунд: ${k}`);
        return { ok: true, msg: k === "off" ? "Особый раунд отменён" : `Следующий раунд — особый: ${k === "random" ? "случайный режим" : FUN_MODES[k]}` };
      }
      case "say": {
        const text = consoleText(body.text, 120); if (!text) return { error: "Напиши сообщение" };
        await rconCmd(`say ${text}`);
        log.log(`[admin] ${by}(${admin.id}) say: ${text}`);
        return { ok: true, msg: "Сообщение отправлено в чат" };
      }
    }
    return { error: "Неизвестное действие" };
  }

  function statusAt(si) { return status(si); }
  function rconAt(cmd, si) { return rconCmd(cmd, si); }
  return { PRIZE, addGrant, tiersOf, switchTier, resolve, activeBan, activeMute, activeGag, activeSanctions, listBans, ban, unban, enforce, statuses, grant, revoke, runAwards, listAwards, serverInfo, serverAct, MAPS };
}

module.exports = { makeControl, toSid64, toSteam2, prevMonth, consoleText, TIERS, DEFAULT_MAPS };
