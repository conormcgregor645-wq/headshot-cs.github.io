"use strict";
// TasherCoin — ровно один коин, TasherCoins — несколько
const tcw = n => Math.abs(+n) === 1 ? "TasherCoin" : "TasherCoins";
// TASHER: сервер сайта. Node.js 22+, без сторонних библиотек.
// Запуск: node --env-file=.env app.js   (или через systemd, см. deploy/)
process.removeAllListeners("warning");
process.on("warning", w => { if (w.name !== "ExperimentalWarning") console.warn(w); });

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { open, tx } = require("./lib/db");
const steam = require("./lib/steam");
const G = require("./lib/game");
const WP = require("./lib/wp");
const A2S = require("./lib/a2s");
const GL = require("./lib/gamelog");
const JOURNAL = require("./lib/journal");
const RCON = require("./lib/rcon");
const { makeControl } = require("./lib/control");
const { cleanNick } = require("./lib/nick");
const VIP = require("./lib/vip");
const { makeEarn } = require("./lib/earn");
const { makeFarm } = require("./lib/farm");
const { makeWheel } = require("./lib/wheel");
const { makeJackpot } = require("./lib/jackpot");
const { makeClans } = require("./lib/clans");
const STYLE = require("./lib/style");
const { makeQuests } = require("./lib/quests");
const { makeAchievements } = require("./lib/achievements");
const INFO = require("./lib/gameinfo");
const { makeMarket } = require("./lib/market");
const SKILLM = require("./lib/skill");
// UPD: лиги выключены, данные оставляем для возможного возврата без потери истории.
const LEAGUES_ENABLED = process.env.TASHER_LEAGUES_ENABLED === "1";
const { makeEvents } = require("./lib/events");
const { makePass } = require("./lib/pass");
const { makeFun } = require("./lib/fun");

// ---------- настройки ----------
const ENV = process.env;
const CFG = {
  port: +(ENV.PORT || 8080),
  host: ENV.HOST || "127.0.0.1",
  site: (ENV.SITE_URL || "http://localhost:8080").replace(/\/+$/, ""),
  db: ENV.DB_PATH || path.join(__dirname, "var", "tasher.db"),
  staticDir: path.resolve(ENV.STATIC_DIR || path.join(__dirname, "..")),
  steamKey: ENV.STEAM_API_KEY || "",
  owners: new Set((ENV.OWNER_STEAMIDS || "").split(/[,\s]+/).filter(Boolean)),
  startTk: Math.max(0, +(ENV.START_TK ?? 3000) || 0), // стартовый бонус TasherCoins новым игрокам
  sessionDays: +(ENV.SESSION_DAYS || 30),
  devLogin: ENV.DEV_LOGIN === "1",
  // связь с WeaponPaints: файл настроек mysql (пусто — выключено) и файл номеров раскрасок
  wpCnf: ENV.WP_MYSQL_CNF || "",
  wpPaints: ENV.WP_PAINTS || "/var/lib/tasher/paints.json",
  mysqlBin: ENV.MYSQL_BIN || "mysql",
  // игровые серверы для списка на сайте: "Название|адрес для игроков|адрес для опроса;..."
  gameServers: A2S.parse(ENV.GAME_SERVERS),
  gameRcon: ENV.GAME_RCON_PASS || "",
  // ключ для меню сервера в игре (панель «Мои скины»): тот же ключ лежит у плагина в tasher_site.txt
  gameApiKey: ENV.GAME_API_KEY || "",
  // статистика: служба игрового сервера, консоль которой читаем из системного журнала (пусто — выключено)
  gameLogUnit: ENV.GAME_LOG_UNIT || "",
  journalBin: ENV.JOURNALCTL_BIN || "journalctl",
  statsBots: ENV.GAME_STATS_BOTS !== "0",
  // карты для смены из админки (пусто — стандартный список)
  gameMaps: (ENV.GAME_MAPS || "").split(/[,\s]+/).filter(Boolean),
  // владелец сайта и оператор персональных данных — для подвала, оферты и политики (заполняется в .env после регистрации ИП/самозанятости)
  owner: { kind: ENV.OWNER_KIND || "", name: ENV.OWNER_NAME || "", inn: ENV.OWNER_INN || "", ogrn: ENV.OWNER_OGRN || "", email: ENV.OWNER_EMAIL || "", addr: ENV.OWNER_ADDR || "", phone: ENV.OWNER_PHONE || "" },
};
// редакция согласия на обработку ПДн: при изменении текста согласия на сайте поменять и здесь — игроков попросят согласиться заново
const PD_VER = "2026-11-27";
const SECURE = CFG.site.startsWith("https://");
if (CFG.devLogin && SECURE) { console.error("DEV_LOGIN нельзя включать на боевом сайте (SITE_URL https)."); process.exit(1); }

const db = open(CFG.db);
// владельцы задаются только в настройках (OWNER_STEAMIDS): при запуске роли приводятся в соответствие с ними
{
  const own = [...CFG.owners].filter(s => /^\d{17}$/.test(s)), ph = own.map(() => "?").join(",");
  db.prepare("UPDATE users SET role='player' WHERE role='owner'" + (own.length ? ` AND steamid NOT IN (${ph})` : "")).run(...own);
  if (own.length) db.prepare(`UPDATE users SET role='owner' WHERE steamid IN (${ph})`).run(...own);
}
const now = () => Date.now();
const PAINTS_N = WP.loadPaints(CFG.wpPaints);
const STICKERS_N = WP.loadStickers(path.join(path.dirname(CFG.wpPaints), "stickers.json"));
// после записи скинов плагин сам применяет их в игре (таблица wp_player_refresh, см. lib/wp.js)
const wpSync = WP.makeSync({ cnf: CFG.wpCnf, bin: CFG.mysqlBin });
const STATS = GL.makeStats(db, { bots: CFG.statsBots });
// лига игрока сменилась — новый тег в чате игры (не чаще раза в 5 секунд)
let styleT = null;
const SKILL = SKILLM.makeSkill({ db, onLeague: () => { if (styleT) return; styleT = setTimeout(() => { styleT = null; styleSync(); }, 5000); styleT.unref(); } });
// ники на сайте тоже приводим к чистому виду
{ const fix = db.prepare("UPDATE users SET name=? WHERE id=?"); for (const r of db.prepare("SELECT id, name FROM users").all()) { const c = cleanNick(r.name); if (c !== r.name) fix.run(c, r.id); } }
// статусы -> VIP-плагин в игре (та же база, что и скины; после записи игроку на сервере статус применяется сразу)
let vipSync = () => null, styleSync = () => null;
// команда RCON на все игровые серверы (плагины и настройки у них общие); ответ — первого, кто ответил
const rconAll = cmd => CFG.gameServers.length && CFG.gameRcon
  ? Promise.allSettled(CFG.gameServers.map(sv => A2S.rconExec(sv, CFG.gameRcon, cmd, 3000))).then(rs => { const ok = rs.find(r => r.status === "fulfilled"); if (ok) return ok.value; throw rs[0].reason; })
  : null;
const CTL = makeControl({ db, tx: fn => tx(db, fn), stats: STATS, month: GL.month, rcon: { pass: CFG.gameRcon, exec: A2S.rconExec, parseStatus: RCON.parseStatus }, servers: CFG.gameServers, maps: CFG.gameMaps, onStatusChange: () => { vipSync(); styleSync(); }, payRub: (sid, rub, what) => { const u = db.prepare("SELECT id FROM users WHERE steamid=?").get(sid); if (!u) return false; addMoney(u.id, "rub", rub, "award", "rating", { what }); return true; }, onSanction: () => infoSoon(true) });
vipSync = VIP.makeVipSync({ cnf: CFG.wpCnf, bin: CFG.mysqlBin, getStatuses: () => CTL.statuses(),
  reload: sid => rconAll("css_reload_vip_player " + sid) });
if (CFG.wpCnf && require.main === module) { setTimeout(() => vipSync(), 3000).unref(); setInterval(() => vipSync(), 60e3).unref(); } // раз в минуту: истёкшие статусы и выдачи, сделанные пока сервер был недоступен
const mskDay = (t = now()) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

// ---------- HTTP-помощники ----------
// Аватары Steam отдаём со своего сервера: браузер посетителя не обращается к серверам Valve (США),
// его IP не уходит за границу (152-ФЗ, трансграничная передача). В JSON адрес Steam заменяется на /api/av/<файл>.
const AV_STEAM = /https:\/\/[a-z0-9.-]+\.(?:steamstatic\.com|akamaihd\.net)\/(?:steamcommunity\/public\/images\/avatars\/[0-9a-f]{2}\/)?([0-9a-f]{40}(?:_medium|_full)?\.jpg)/g;
const localAv = js => js.replace(AV_STEAM, CFG.site + "/api/av/$1");
function send(res, code, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  const data = isJson ? localAv(JSON.stringify(body)) : body;
  res.writeHead(code, { "content-type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(data);
}
const fail = (res, code, msg, extra) => send(res, code, { error: msg, ...extra });
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg, code = 400) => { throw new HttpError(code, msg); };

function readRaw(req, limit) {
  return new Promise((ok, no) => {
    let n = 0; const ch = [];
    req.on("data", c => { n += c.length; if (n > limit) { no(new HttpError(413, "Слишком большой запрос")); req.destroy(); } else ch.push(c); });
    req.on("end", () => ok(Buffer.concat(ch).toString("utf8")));
    req.on("error", no);
  });
}
async function readBody(req, limit = 32 * 1024) {
  const t = await readRaw(req, limit); if (!t) return {};
  try { return JSON.parse(t); } catch (e) { throw new HttpError(400, "Неверный JSON"); }
}
function cookies(req) {
  // чужие cookie с битой кодировкой не должны ронять запрос
  const o = {}; (req.headers.cookie || "").split(";").forEach(p => { const i = p.indexOf("="); if (i > 0) { const v = p.slice(i + 1).trim(); try { o[p.slice(0, i).trim()] = decodeURIComponent(v); } catch (e) { o[p.slice(0, i).trim()] = v; } } });
  return o;
}
function clientIp(req) {
  const ra = req.socket.remoteAddress || "";
  if ((ra === "127.0.0.1" || ra === "::1" || ra === "::ffff:127.0.0.1") && req.headers["x-forwarded-for"]) return String(req.headers["x-forwarded-for"]).split(",")[0].trim();
  return ra;
}

// простая защита от спама запросами: N действий за окно на ключ
const RL = new Map();
function rateLimit(key, n, ms) {
  const t = now(); let a = RL.get(key); if (!a) RL.set(key, a = []);
  while (a.length && a[0] < t - ms) a.shift();
  if (a.length >= n) bad("Слишком часто, подожди немного", 429);
  a.push(t);
}
setInterval(() => { const t = now(); for (const [k, a] of RL) if (!a.length || a[a.length - 1] < t - 600e3) RL.delete(k); }, 60e3).unref();

// ---------- сессии ----------
const SID = "tsid";
function sessionUser(req) {
  const tok = cookies(req)[SID]; if (!tok || tok.length > 100) return null;
  const s = db.prepare("SELECT s.user_id, s.expires_at FROM sessions s WHERE s.token_hash=?").get(sha(tok));
  if (!s || s.expires_at < now()) return null;
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(s.user_id);
  if (!u || u.banned) return null;
  return u;
}
function startSession(res, req, userId) {
  const tok = crypto.randomBytes(32).toString("base64url"); const t = now(), exp = t + CFG.sessionDays * 864e5;
  db.prepare("INSERT INTO sessions(token_hash,user_id,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?)").run(sha(tok), userId, t, exp, clientIp(req), String(req.headers["user-agent"] || "").slice(0, 200));
  return `${SID}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${CFG.sessionDays * 86400}${SECURE ? "; Secure" : ""}`;
}
setInterval(() => { try { db.prepare("DELETE FROM sessions WHERE expires_at<?").run(now()); } catch (e) {} }, 3600e3).unref();

// ---------- деньги и предметы ----------
function addMoney(uid, cur, delta, kind, ref, meta) {
  if (!["tk", "rub"].includes(cur) || !Number.isInteger(delta)) throw new Error("bad money op");
  const u = db.prepare(`SELECT ${cur} AS v FROM users WHERE id=?`).get(uid);
  const after = u.v + delta; if (after < 0) bad(cur === "tk" ? `Не хватает ${(-after).toLocaleString("ru-RU")} ${tcw((-after))}` : `Не хватает ${(-after).toLocaleString("ru-RU")} ₽`, 402);
  db.prepare(`UPDATE users SET ${cur}=? WHERE id=?`).run(after, uid);
  db.prepare("INSERT INTO ledger(user_id,cur,delta,after,kind,ref,meta,created_at) VALUES(?,?,?,?,?,?,?,?)").run(uid, cur, delta, after, kind, ref || null, meta ? JSON.stringify(meta) : null, now());
  return after;
}
const insItem = db.prepare("INSERT INTO items(id,user_id,w,s,r,wear,st,sv,sp,fx,seed,src,src_ref,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'inv',?)");
function giveItem(uid, it, src, ref) {
  insItem.run(it.id, uid, it.w, it.s, it.r, it.wear, it.st ? 1 : 0, it.sv ? 1 : 0, it.sp || null, it.fx || 0, it.seed || 0, src, ref || null, now());
  if (it.sv && !it.stk) { const stk = souvenirStk(); if (stk) { it.stk = stk; db.prepare("UPDATE items SET stk=? WHERE id=?").run(JSON.stringify(stk), it.id); } }
  return it;
}

// Сувенирные предметы, как в игре, идут с золотыми наклейками турнира: две команды финала, автограф игрока и логотип турнира.
// Турнир и команды выбираются случайно при выдаче предмета; названия — из общего списка наклеек (img/stk.json).
const SOUV_EVENTS = [
  ["Cologne 2026", "IEM"], ["Austin 2025", "BLAST.tv"], ["Budapest 2025", "StarLadder"], ["Shanghai 2024", "Perfect World"],
  ["Copenhagen 2024", "PGL"], ["Paris 2023", "BLAST.tv"], ["Rio 2022", "IEM"], ["Antwerp 2022", "PGL"],
];
const SOUV_TEAMS = ["Natus Vincere", "FaZe Clan", "Vitality", "G2 Esports", "MOUZ", "Team Spirit", "The MongolZ", "Aurora", "FURIA", "Eternal Fire",
  "Team Liquid", "Astralis", "Heroic", "Virtus.pro", "Cloud9", "MIBR", "paiN Gaming", "Imperial Esports", "Apeks", "ENCE", "BIG", "3DMAX", "Falcons"];
let SOUV = null;
function souvenirPools() {
  if (SOUV) return SOUV;
  let names = [];
  try { names = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "img", "stk.json"), "utf8")).map(x => x[0]); } catch (e) {}
  const have = new Set(names);
  SOUV = SOUV_EVENTS.map(([e, org]) => {
    const tail = " (Gold) | " + e, teams = SOUV_TEAMS.filter(t => have.has(t + tail)).map(t => t + tail);
    const players = names.filter(n => n.endsWith(tail) && !/[,|]/.test(n.slice(0, -tail.length)) && !teams.includes(n) && !n.startsWith(org + " ("));
    return { org: have.has(org + tail) ? org + tail : null, teams, players };
  }).filter(x => x.org && x.teams.length >= 2 && x.players.length);
  return SOUV;
}
function souvenirStk() {
  const ev = souvenirPools(); if (!ev.length) return null;
  const pick = a => a[crypto.randomInt(0, a.length)];
  const e = pick(ev), t1 = pick(e.teams); let t2 = pick(e.teams); while (t2 === t1) t2 = pick(e.teams);
  return [t1, t2, pick(e.players), e.org].map(n => ({ n, wear: 0 })).concat([null]);
}
const pubItem = r => ({ id: r.id, w: r.w, s: r.s, r: r.r, wear: r.wear, st: !!r.st, sv: !!r.sv, sp: r.sp || undefined, fx: r.fx || undefined, seed: r.seed, stk: stkOf(r), t: r.created_at });
function stkOf(r) { if (!r.stk) return undefined; try { const a = JSON.parse(r.stk); return Array.isArray(a) && a.some(Boolean) ? a : undefined; } catch (e) { return undefined; } }
function userItems(uid) { return db.prepare("SELECT * FROM items WHERE user_id=? AND state='inv' ORDER BY created_at").all(uid).map(pubItem); }
function takeItems(uid, ids, state) {
  if (!Array.isArray(ids) || ids.length > 200 || ids.some(x => typeof x !== "string" || x.length > 40)) bad("Неверный список предметов");
  const uniq = [...new Set(ids)]; const rows = [];
  for (const id of uniq) {
    const r = db.prepare("SELECT * FROM items WHERE id=? AND user_id=? AND state='inv'").get(id, uid);
    if (!r) bad("Предмет не найден или уже использован", 409);
    rows.push(r);
  }
  const t = now(); for (const r of rows) { db.prepare("UPDATE items SET state=?, closed_at=? WHERE id=?").run(state, t, r.id); db.prepare("DELETE FROM loadout WHERE item_id=?").run(r.id); }
  return rows;
}
// ---------- надетые скины ----------
const T_ONLY = new Set(["AK-47", "Galil AR", "SG 553", "G3SG1", "Glock-18", "Tec-9", "MAC-10", "Sawed-Off", "Агент T"]);
const CT_ONLY = new Set(["M4A4", "M4A1-S", "FAMAS", "AUG", "SCAR-20", "USP-S", "P2000", "Five-SeveN", "MP9", "MAG-7", "Агент CT"]);
const W_CAT = new Map(G.W.map(w => [w.n, w.c]));
const slotOf = w => { const c = W_CAT.get(w); return c === "knife" || c === "gloves" ? c : w; };
const teamsOf = w => T_ONLY.has(w) ? ["t"] : CT_ONLY.has(w) ? ["ct"] : ["ct", "t"];
const userLoadout = uid => db.prepare("SELECT team, item_id id FROM loadout WHERE user_id=? ORDER BY team, slot").all(uid).map(r => ({ team: r.team, id: r.id }));
function syncGame(u) {
  wpSync(u.steamid, () => {
    // своя модель игрока надета — перчатки в игру не отдаём: на чужой модели они ложатся криво (а на моделях
    // привилегий проступали даже после снятия плагином). Снял модель — перчатки вернутся при следующей синхронизации.
    const fu = db.prepare("SELECT * FROM users WHERE id=?").get(u.id) || u;
    const eq = cosState(fu).eq, noGloves = !!eq.model;
    const kc = side => { const k = COSM.get(eq["w_knife_" + side]); return k && WKNIFE_CLS[k.v]; };
    const out = db.prepare("SELECT l.team, i.w, i.s, i.wear, i.seed, i.st, i.stk FROM loadout l JOIN items i ON i.id=l.item_id WHERE l.user_id=? AND i.state='inv'").all(u.id)
      .filter(r => !(noGloves && W_CAT.get(r.w) === "gloves"))
      .map(r => ({ team: r.team, it: { w: r.w, s: r.s, wear: r.wear, seed: r.seed, st: !!r.st, stk: stkOf(r) } }));
    for (const side of ["ct", "t"]) if (kc(side)) out.push({ team: side, knifeCls: kc(side) });
    return out;
  });
}
const pubUser = u => ({ id: u.id, steamid: u.steamid, n: u.name || ("Player" + u.id), av: u.avatar, role: u.role, tk: u.tk, balance: u.rub, created: u.created_at, dailyUsed: u.daily_day === mskDay() });
const isAdmin = u => u && (u.role === "admin" || u.role === "owner");

// ---------- маршруты ----------
const R = { GET: new Map(), POST: new Map() };
const get = (p, f) => R.GET.set(p, f), post = (p, f) => R.POST.set(p, f);
function needUser(ctx) { if (!ctx.user) bad("Нужно войти через Steam", 401); return ctx.user; }
function needAdmin(ctx) { const u = needUser(ctx); if (!isAdmin(u)) bad("Нет доступа", 403); return u; }

get("/api/health", () => ({ ok: true, t: now() }));

get("/api/me", ctx => {
  if (!ctx.user) return { user: null };
  return { tiers: CTL.tiersOf(ctx.user.steamid), user: pubUser(ctx.user), items: userItems(ctx.user.id), loadout: userLoadout(ctx.user.id), cos: userCos(ctx.user), purchases: userPurchases(ctx.user.id), freeCases: freeCases(ctx.user.id), wheel: WHEEL.state(ctx.user), earn: EARN.today(ctx.user.steamid), quests: QUESTS.state(ctx.user.steamid), achPaid: (ACH.check(ctx.user.steamid), ACH.paid(ctx.user.steamid)), achProg: ACH.progress(ctx.user.steamid), pass: PASS.state(ctx.user.steamid), farm: FARM.state(ctx.user.steamid) };
});

// надеть / снять предмет за сторону (ct или t) — с сайта и из меню в игре
function equipItem(u, body) {
  const id = typeof body.id === "string" && body.id.length <= 40 ? body.id : bad("Неверный предмет");
  const team = ["ct", "t"].includes(body.team) ? body.team : bad("Сторона: ct или t");
  const on = body.on !== false;
  const out = tx(db, () => {
    const it = db.prepare("SELECT * FROM items WHERE id=? AND user_id=? AND state='inv'").get(id, u.id);
    if (!it) bad("Предмет не найден", 404);
    if (!teamsOf(it.w).includes(team)) bad(team === "ct" ? "Этот предмет только для террористов" : "Этот предмет только для спецназа");
    if (on) db.prepare("INSERT OR REPLACE INTO loadout(user_id,team,slot,item_id) VALUES(?,?,?,?)").run(u.id, team, slotOf(it.w), id);
    else db.prepare("DELETE FROM loadout WHERE user_id=? AND team=? AND item_id=?").run(u.id, team, id);
    return { loadout: userLoadout(u.id) };
  });
  syncGame(u);
  return out;
}
post("/api/equip", ctx => { const u = needUser(ctx); rateLimit("eq:" + u.id, 30, 10e3); return equipItem(u, ctx.body); });

// ---------- меню сервера в игре: панель «Мои скины» (плагин VIPCore ходит сюда по ключу GAME_API_KEY) ----------
// картинка скина в меню — пара классов из файлов игры (tools/menu/gen-skins.js): "defindex|раскраска" -> [оружие, раскраска, редкость]
let HUDIMG = {};
try { HUDIMG = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "hudimg.json"), "utf8")); } catch (e) { HUDIMG = {}; }
const GAME_CATS = ["knife", "gloves", "rifle", "sniper", "pistol", "smg", "heavy"];
function needGame(ctx) {
  const key = CFG.gameApiKey, got = String(ctx.req.headers["x-game-key"] || "");
  if (!key) bad("Связь с игрой выключена", 503);
  const a = Buffer.from(sha(got)), b = Buffer.from(sha(key));
  if (!crypto.timingSafeEqual(a, b)) bad("Нет доступа", 403);
}
function gameUser(sid) {
  if (!/^\d{17}$/.test(sid)) bad("Неверный SteamID");
  return db.prepare("SELECT * FROM users WHERE steamid=?").get(sid) || bad("Игрок не заходил на сайт", 404);
}
function hudImg(it) {
  const def = WP.defOf(it.w); if (!def) return null;
  const paint = WP.paintOf(def, it.s, it.seed);
  // раскраски нет в таблице (новый скин) — хотя бы картинка самого оружия
  return HUDIMG[def + "|" + (paint || 0)] || HUDIMG[def + "|0"] || null;
}
get("/api/game/inv", ctx => {
  needGame(ctx);
  const u = gameUser(String(ctx.query.get("sid") || ""));
  const eq = new Map(); for (const l of userLoadout(u.id)) { const e = eq.get(l.id) || {}; e[l.team] = true; eq.set(l.id, e); }
  const items = db.prepare("SELECT * FROM items WHERE user_id=? AND state='inv'").all(u.id)
    .filter(r => GAME_CATS.includes(W_CAT.get(r.w) || ""))
    .map(r => { const img = hudImg(r), e = eq.get(r.id) || {}, teams = teamsOf(r.w);
      return { id: r.id, w: r.w, s: r.s, st: !!r.st, cat: W_CAT.get(r.w), img: img ? [img[0], img[1]] : null, r: img ? img[2] : 0, t: teams.includes("t"), ct: teams.includes("ct"), et: !!e.t, ect: !!e.ct }; })
    .sort((a, b) => (b.et || b.ect) - (a.et || a.ect) || GAME_CATS.indexOf(a.cat) - GAME_CATS.indexOf(b.cat) || b.r - a.r || a.w.localeCompare(b.w));
  return { items };
});
post("/api/game/equip", ctx => {
  needGame(ctx);
  const u = gameUser(String(ctx.body.sid || "")); rateLimit("geq:" + u.id, 30, 10e3);
  const r = equipItem(u, ctx.body);
  const e = { t: false, ct: false }; for (const l of r.loadout) if (l.id === ctx.body.id) e[l.team] = true;
  return { ok: true, et: e.t, ect: e.ct };
});
// топ-10 рейтинга и своё место (месяц или всё время)
get("/api/game/top", ctx => {
  needGame(ctx);
  const sid = String(ctx.query.get("sid") || ""), period = ctx.query.get("period") === "all" ? "all" : GL.month(now());
  const all = statsTop(period), row = (p, i) => ({ p: i + 1, n: p.n || "Игрок", pts: p.pts || 0, k: period === "all" ? p.k || 0 : p.mk || 0, d: period === "all" ? p.d || 0 : p.md || 0 });
  const i = all.findIndex(p => p.sid === sid);
  return { period, list: all.slice(0, 10).map(row), me: i >= 0 ? row(all[i], i) : null };
});
// задания дня и недели игрока (по SteamID — аккаунт на сайте не нужен)
get("/api/game/quests", ctx => {
  needGame(ctx);
  const sid = String(ctx.query.get("sid") || ""); if (!/^\d{17}$/.test(sid)) bad("Неверный SteamID");
  const q = QUESTS.state(sid), m = x => ({ n: x.n, l: x.lvn, g: x.goal, h: x.have, d: x.done, r: x.reward });
  return { list: q.list.map(m), bonus: q.bonus, bonusTk: q.bonusTk, ends: q.ends, x: q.x, week: { ends: q.week.ends, list: q.week.list.map(m) }, now: now() };
});
// баланс TasherCoins и боевой пропуск для меню в игре (по SteamID: у кого нет аккаунта — копится «ждут на сайте»)
get("/api/game/wallet", ctx => {
  needGame(ctx);
  const sid = String(ctx.query.get("sid") || ""); if (!/^\d{17}$/.test(sid)) bad("Неверный SteamID");
  const u = db.prepare("SELECT tk, rub FROM users WHERE steamid=?").get(sid), e = EARN.today(sid), ps = PASS.state(sid);
  const st = CTL.statuses().find(x => x.sid === sid);
  const pass = ps.season ? { n: ps.season.n, to: ps.season.to, max: ps.levels, need: ps.xpLevel, cap: ps.dayCap,
    lv: ps.me ? ps.me.lv : 0, into: ps.me ? ps.me.into : 0, prem: !!(ps.me && ps.me.prem), today: ps.me ? ps.me.today : 0, un: ps.me ? ps.me.unclaimed : 0 } : null;
  return { account: !!u, tk: u ? u.tk : 0, rub: u ? u.rub : 0, pending: e.pending, today: e.base, cap: e.cap, mult: e.mult, tier: st ? st.t : "", stkDisc: stkDisc(sid), pass, ...(fb => ({ hash: fb.h, hashRate: fb.r }))(FARM.brief(sid) || { h: 0, r: 0 }), now: now() };
});
// модели игрока: купленные (со сроком) и модели привилегии; надетая — eq
get("/api/game/models", ctx => {
  needGame(ctx);
  const u = gameUser(String(ctx.query.get("sid") || "")), c = cosState(u), own = new Set(c.own);
  const list = [...COSM.values()].filter(it => it.cat === "model" && own.has(it.id))
    .map(it => ({ id: it.id, n: it.n, v: it.v, vip: it.vip || "", until: c.until[it.id] || 0, on: c.eq.model === it.id }))
    .sort((a, b) => b.on - a.on || (a.vip ? 0 : 1) - (b.vip ? 0 : 1) || a.n.localeCompare(b.n, "ru"));
  return { list, now: now() };
});
post("/api/game/model", ctx => {
  needGame(ctx);
  const u = gameUser(String(ctx.body.sid || "")); rateLimit("gmd:" + u.id, 20, 10e3);
  const r = cosEquip(u, "model", ctx.body.id == null ? null : String(ctx.body.id), true);
  return { ok: true, eq: r.eq.model || null };
});

// кейсы из пропуска, которые можно открыть бесплатно: { k: сколько }
const freeCases = uid => Object.fromEntries(db.prepare("SELECT k, n FROM case_free WHERE user_id=? AND n>0").all(uid).map(r => [r.k, r.n]));
get("/api/cases", () => ({ cases: Object.fromEntries(G.CASES.map(c => [c.k, c.p])) }));

post("/api/cases/open", ctx => {
  const u = needUser(ctx); rateLimit("open:" + u.id, 8, 10e3);
  const c = G.CASE_BY_K.get(String(ctx.body.k || "")); if (!c) bad("Кейс не найден", 404);
  const nRaw = ctx.body.n === undefined ? 1 : ctx.body.n; if (!Number.isInteger(nRaw) || nRaw < 1 || nRaw > 5) bad("Можно открыть от 1 до 5 кейсов");
  const n = c.p ? nRaw : 1, fromPass = ctx.body.free === true;
  return tx(db, () => {
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
    if (fromPass) {
      const have = (db.prepare("SELECT n FROM case_free WHERE user_id=? AND k=?").get(u.id, c.k) || {}).n || 0;
      if (have < n) bad(have ? `Бесплатных осталось только ${have}` : "Бесплатных кейсов нет", 409);
      db.prepare("UPDATE case_free SET n=n-? WHERE user_id=? AND k=?").run(n, u.id, c.k);
    } else if (!c.p) {
      if (fresh.daily_day === mskDay()) bad("Бесплатный кейс уже открыт сегодня", 409);
      db.prepare("UPDATE users SET daily_day=? WHERE id=?").run(mskDay(), u.id);
    }
    const price = fromPass ? 0 : c.p * n;
    const ref = "case:" + c.k + ":" + crypto.randomBytes(4).toString("hex");
    if (price) addMoney(u.id, "tk", -price, "case", ref, { k: c.k, n });
    const items = Array.from({ length: n }, () => giveItem(u.id, G.rollCase(c), fromPass ? "pass" : "case", c.k));
    const value = items.reduce((s, it) => s + G.itemValue(it), 0);
    db.prepare("INSERT INTO case_opens(user_id,case_k,n,price,value,created_at) VALUES(?,?,?,?,?,?)").run(u.id, c.k, n, price, value, now());
    const after = db.prepare("SELECT tk FROM users WHERE id=?").get(u.id).tk;
    return { items: items.map(it => ({ ...it, t: now() })), tk: after, price, freeCases: freeCases(u.id) };
  });
});

// ---------- цены наклеек ----------
// Цена — средняя по площадкам (tools/prices_stickers.json, обновляет tools/fetch_prices.py) в долларах, переводим в TasherCoins
// по тому же курсу, что у скинов (≈76 ТК за $1). Нет цены — по типу наклейки. Привилегии дают скидку (до 20% у KING).
const STK_TK_PER_USD = 76, STK_MIN = 5, STK_DEF = [15, 60, 120, 250, 40, 60, 80]; // обычная, голо, фольга, золотая, блёстки, лентикулярная, вышитая
const STK_DISC = { VIP: 5, PREMIUM: 8, ELITE: 11, LEGEND: 14, TITAN: 17, KING: 20 };
const STK_VAR = new Map(); try { for (const x of JSON.parse(fs.readFileSync(path.join(__dirname, "..", "img", "stk.json"), "utf8"))) STK_VAR.set(x[0], x[1] | 0); } catch (e) {}
let STK_USD = {}; try { STK_USD = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tools", "prices_stickers.json"), "utf8")); } catch (e) {}
// Редких наклеек (часто золотых и голо старых турниров) на площадках нет. Их цену оцениваем: обычная версия той же наклейки ×
// типичная наценка этого вида (голо, фольга, золото…) на том же турнире; нет обычной — средняя цена этого вида на турнире.
const STK_EST = (() => {
  const nm = n => String(n).replace(/\s+/g, " ").trim();
  const parse = n => { const m = nm(n).match(/^(.*?)\s*\(([^)]+)\)\s*(?:\|\s*(.*))?$/); return m ? { base: m[1] + (m[3] ? " | " + m[3] : ""), kind: m[2], ev: m[3] || "" } : { base: nm(n), kind: "", ev: (nm(n).split(" | ")[1] || "") }; };
  const usd = new Map(); for (const [k, v] of Object.entries(STK_USD)) if (+v > 0) usd.set(nm(k), +v);
  const med = a => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y), h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };
  const ratio = new Map(), kindEv = new Map(); // "вид|турнир" → наценки к обычной; "вид|турнир" → цены
  for (const [k, v] of usd) {
    const p = parse(k); if (!p.kind) continue;
    const key = p.kind + "|" + p.ev, base = usd.get(p.base);
    if (base) (ratio.get(key) || ratio.set(key, []).get(key)).push(v / base), (ratio.get(p.kind + "|") || ratio.set(p.kind + "|", []).get(p.kind + "|")).push(v / base);
    (kindEv.get(key) || kindEv.set(key, []).get(key)).push(v);
  }
  const out = new Map();
  for (const n of STK_VAR.keys()) {
    if (usd.has(nm(n))) continue;
    const p = parse(n); if (!p.kind) continue;
    const base = usd.get(p.base), r = (ratio.get(p.kind + "|" + p.ev) || []).length >= 3 ? med(ratio.get(p.kind + "|" + p.ev)) : med(ratio.get(p.kind + "|") || []);
    const v = base && r ? base * r : med(kindEv.get(p.kind + "|" + p.ev) || []);
    if (v > 0) out.set(n, v);
  }
  return out;
})();
const stkPrice = n => { const u = +STK_USD[n] || +STK_USD[String(n).replace(/\s+/g, " ")] || STK_EST.get(n) || 0; return u > 0 ? Math.max(STK_MIN, Math.round(u * STK_TK_PER_USD)) : STK_DEF[STK_VAR.get(n) || 0] || STK_DEF[0]; };
// наклейки на предмете в TasherCoins; у сувенирных наклейки выданы даром — в цену лота их не засчитываем
const stkValOf = r => { if (!r || r.sv) return 0; const a = stkOf(r); return a ? a.reduce((s, x) => s + (x && STK_VAR.has(x.n) ? stkPrice(x.n) : 0), 0) : 0; };
const stkDisc = sid => { const s = sid ? CTL.statuses().find(x => x.sid === sid) : null; return s ? STK_DISC[s.t] || 0 : 0; };
let STK_PRICES = null;
get("/api/stickers/prices", ctx => {
  if (!STK_PRICES) { STK_PRICES = {}; for (const n of STK_VAR.keys()) STK_PRICES[n] = stkPrice(n); }
  return { prices: STK_PRICES, disc: ctx.user ? stkDisc(ctx.user.steamid) : 0, discs: STK_DISC };
});

// наклейки на предмет: 5 слотов, в каждом {n: название наклейки, wear: 0..1} или null; надетый предмет сразу обновляется в игре.
// Новая наклейка в слоте стоит TasherCoins (со скидкой привилегии); снять или поменять потёртость — бесплатно.
post("/api/items/stickers", ctx => {
  const u = needUser(ctx); rateLimit("stk:" + u.id, 30, 60e3);
  const id = typeof ctx.body.id === "string" && ctx.body.id.length <= 40 ? ctx.body.id : bad("Неверный предмет");
  const raw = ctx.body.stk; if (raw != null && (!Array.isArray(raw) || raw.length > 5)) bad("Неверные наклейки");
  const stk = Array.from({ length: 5 }, (_, i) => { const x = raw && raw[i]; if (!x) return null;
    const n = typeof x.n === "string" ? x.n.trim().slice(0, 120) : ""; if (!n) bad("Неверная наклейка");
    return { n, wear: Math.round(Math.min(1, Math.max(0, +x.wear || 0)) * 100) / 100 }; });
  const it = db.prepare("SELECT * FROM items WHERE id=? AND user_id=? AND state='inv'").get(id, u.id); if (!it) bad("Предмет не найден", 404);
  if (it.sv) bad("На сувенирном предмете наклейки турнира, их нельзя менять", 409);
  for (const x of stk) if (x && !STK_VAR.has(x.n)) bad("Такой наклейки нет");
  const old = stkOf(it) || [];
  const disc = stkDisc(u.steamid);
  const added = stk.filter((x, i) => x && !(old[i] && old[i].n === x.n));
  const full = added.reduce((a, x) => a + stkPrice(x.n), 0), cost = Math.ceil(full * (100 - disc) / 100);
  const val = stk.some(Boolean) ? JSON.stringify(stk) : null;
  const tk = tx(db, () => {
    let left = db.prepare("SELECT tk FROM users WHERE id=?").get(u.id).tk;
    if (cost > 0) {
      if (left < cost) bad(`Не хватает ${cost - left} ТК: наклейки стоят ${cost} ТК`, 409);
      left = addMoney(u.id, "tk", -cost, "sticker", id, { what: `Наклейки (${added.length} шт.)${disc ? ` со скидкой ${disc}%` : ""}: ${cost} ${tcw(cost)}` });
    }
    db.prepare("UPDATE items SET stk=? WHERE id=?").run(val, id);
    return left;
  });
  if (db.prepare("SELECT 1 FROM loadout WHERE user_id=? AND item_id=?").get(u.id, id)) syncGame(u);
  return { item: pubItem({ ...it, stk: val }), cost, disc, tk };
});

post("/api/items/sell", ctx => {
  const u = needUser(ctx); rateLimit("sell:" + u.id, 20, 10e3);
  const out = tx(db, () => {
    const rows = takeItems(u.id, ctx.body.ids, "sold");
    const sum = rows.reduce((s, r) => s + Math.max(1, G.itemValue(r)), 0);
    const tk = addMoney(u.id, "tk", sum, "sell", null, { ids: rows.map(r => r.id) });
    return { sold: rows.map(r => r.id), sum, tk };
  });
  syncGame(u); return out;
});

// ---------- торговая площадка ----------
const MARKET = makeMarket({ db, tx: fn => tx(db, fn), addMoney, itemValue: G.itemValue, stkVal: stkValOf, stkOf, catOf: w => W_CAT.get(w) || "" });
const mkCall = f => { try { return f(); } catch (e) { if (!(e instanceof HttpError) && Number.isInteger(e.code)) bad(e.message, e.code); throw e; } };
get("/api/market", ctx => { const g = k => String(ctx.query.get(k) || ""); return { ...MARKET.browse({ q: g("q"), cat: g("cat"), r: g("r"), sort: g("sort"), offset: +g("offset") || 0 }), feed: MARKET.feed(), fee: MARKET.FEE }; });
get("/api/market/my", ctx => { const u = needUser(ctx); return MARKET.mine(u); });
post("/api/market/list", ctx => {
  const u = needUser(ctx); rateLimit("mk:" + u.id, 20, 60e3);
  const r = mkCall(() => MARKET.listItem(u, ctx.body.id, ctx.body.price));
  if (r.unequipped) syncGame(u);
  return { ...r, items: userItems(u.id), loadout: userLoadout(u.id), my: MARKET.mine(u) };
});
post("/api/market/cancel", ctx => {
  const u = needUser(ctx); rateLimit("mk:" + u.id, 20, 60e3);
  mkCall(() => MARKET.cancel(u, ctx.body.id));
  return { items: userItems(u.id), my: MARKET.mine(u) };
});
post("/api/market/buy", ctx => {
  const u = needUser(ctx); rateLimit("mkb:" + u.id, 10, 10e3);
  const r = mkCall(() => MARKET.buy(u, ctx.body.id, ctx.body.price));
  return { tk: r.tk, item: r.item, price: r.price, items: userItems(u.id), my: MARKET.mine(u) };
});

post("/api/upgrade", ctx => {
  const u = needUser(ctx); rateLimit("up:" + u.id, 6, 10e3);
  const t = G.upTarget(ctx.body.target); if (!t) bad("Цель апгрейда не найдена");
  const tkStake = Math.floor(+ctx.body.tk || 0); if (!(tkStake >= 0 && tkStake <= 1e9)) bad("Неверная ставка TasherCoins");
  const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids : []; if (ids.length > 6) bad("Можно поставить до 6 скинов");
  const out = tx(db, () => {
    const rows = ids.length ? takeItems(u.id, ids, "upgraded") : [];
    const stake = rows.reduce((s, r) => s + G.itemValue(r), 0) + tkStake;
    if (stake <= 0) bad("Выбери ставку");
    if (t.p <= stake * 1.05) bad("Цель должна стоить дороже ставки");
    if (tkStake) addMoney(u.id, "tk", -tkStake, "upgrade", null, { target: ctx.body.target });
    const chance = G.upChance(stake, t.p), roll = G.rnd() * 100, win = roll < chance;
    let item = null; if (win) item = giveItem(u.id, G.upItem(t), "upgrade", ctx.body.target);
    const tk = db.prepare("SELECT tk FROM users WHERE id=?").get(u.id).tk;
    return { win, chance, roll, item: item && { ...item, t: now() }, tk, stake, price: t.p };
  });
  if (ids.length) syncGame(u);
  return out;
});

// сборка: прокрутка частей оружия и сборка скина (lib/constructor.js)
const CTOR = require("./lib/constructor").makeConstructor({ db, tx: fn => tx(db, fn), addMoney, giveItem, bad, now });
get("/api/ctor", ctx => ({ weapons: CTOR.weapons(), s: ctx.user ? CTOR.state(ctx.user.id) : null }));
get("/api/ctor/pool", ctx => CTOR.pool(String(ctx.query.get("w") || "")));
post("/api/ctor/spin", ctx => { const u = needUser(ctx); rateLimit("ctor:" + u.id, 8, 10e3); return CTOR.spin(u.id, String(ctx.body.w || ""), ctx.body.k); });
post("/api/ctor/reset", ctx => CTOR.reset(needUser(ctx).id));
get("/api/ctor/offers", ctx => CTOR.offers(needUser(ctx).id));
post("/api/ctor/finish", ctx => { const u = needUser(ctx); rateLimit("ctorf:" + u.id, 4, 10e3); return CTOR.finish(u.id, ctx.body.pick); });

// игровые серверы: опрашиваем раз в 10 секунд, сайту отдаём последний результат
let GS = null;
async function pollServers() {
  if (!CFG.gameServers.length) return;
  try {
    // забаненный на сервере (например, бан выдан, пока сервер был недоступен) — выгоняем
    const r = await A2S.poll(CFG.gameServers, 1500, CFG.gameRcon, (s, st) => { const si = CFG.gameServers.indexOf(s); for (const p of st) if (!p.bot) { const sid = STATS.sidByName(p.n); if (sid) CTL.enforce(sid, p.id, si); } });
    // счёт на карте и сторона игрока — из журнала своего сервера (GAME_LOG_UNIT — службы в том же порядке, что GAME_SERVERS)
    const logged = CFG.gameLogUnit ? CFG.gameLogUnit.split(",").filter(x => x.trim()).length : 0;
    r.forEach((s, i) => {
      for (const p of s.list) { const x = STATS.liveScore(p.n, i); if (x) { p.k = x.k; p.d = x.d; } }
      if (s.online && i < logged) { for (const p of s.list) p.team = STATS.teamOf(p.n, i); s.score = STATS.match(i); }
    });
    // аватарки игроков на сервере (Steam, как в рейтинге)
    try { const sidOf = new Map(); for (const s of r) for (const p of s.list) if (!p.bot) { const sid = STATS.sidByName(p.n); if (sid) sidOf.set(p, sid); }
      const av = steamAvatars([...new Set(sidOf.values())]); for (const [p, sid] of sidOf) if (av.get(sid)) p.av = av.get(sid); } catch (e) {}
    GS = r;
  } catch (e) {}
}
if (CFG.gameServers.length && require.main === module) { pollServers(); setInterval(pollServers, 10e3).unref(); }
get("/api/servers", async () => { if (!GS && CFG.gameServers.length) await pollServers(); return { servers: GS || [], online: siteOnline() }; });

// ---------- статистика игроков ----------
// лига игрока: sr — сила, lg — номер лиги (null — калибровка), cl — сколько событий осталось до конца калибровки
const withSkill = p => { if (!p || !LEAGUES_ENABLED) return p; const k = SKILL.info(p.sid); return { ...p, sr: k.sr, lg: k.lg, cl: k.left, nx: k.next }; };
get("/api/leagues", () => LEAGUES_ENABLED ? SKILL.board(20) : { leagues: [], calib: 0, total: 0, top: [] });
let TOP_CACHE = { t: 0, period: "", v: null };
function statsTop(period) {
  if (TOP_CACHE.v && TOP_CACHE.period === period && now() - TOP_CACHE.t < 5000) return TOP_CACHE.v;
  const online = new Set((GS || []).flatMap(s => s.list.filter(p => !p.bot).map(p => p.n)));
  // надетое оформление для рейтинга: bg — фон профиля (виден в профиле), rbg — фон на подиуме, rrow — полоска в строке таблицы
  const look = new Map(); for (const r of db.prepare("SELECT steamid, cos_eq FROM users WHERE cos_eq LIKE '%\"bg\"%' OR cos_eq LIKE '%\"rbg\"%' OR cos_eq LIKE '%\"rrow\"%' OR cos_eq LIKE '%\"mbadge\"%'").all()) {
    try { const e = JSON.parse(r.cos_eq), o = {}; for (const k of ["bg", "rbg", "rrow", "mbadge"]) if (typeof e[k] === "string") o[k] = e[k]; look.set(r.steamid, o); } catch (e) {} }
  // свои картинки: видны другим только после проверки (rbgu / rrowu — время загрузки, для адреса картинки)
  for (const r of db.prepare("SELECT sid, cat, at FROM cos_img WHERE status='ok'").all()) { const o = look.get(r.sid); if (o && o[r.cat] === COS_IMG[r.cat].item) o[r.cat + "u"] = r.at; }
  for (const o of look.values()) for (const c of ["rbg", "rrow"]) if (o[c] === COS_IMG[c].item && !o[c + "u"]) delete o[c];
  const top = STATS.top(period, 200);
  const av = steamAvatars(top.map(p => p.sid));
  const v = top.map(p => withSkill({ ...p, on: online.has(p.n), ...(look.get(p.sid) || {}), ...(av.get(p.sid) ? { av: av.get(p.sid) } : {}) }));
  TOP_CACHE = { t: now(), period, v }; return v;
}
// Steam-аватары игроков рейтинга: с сайта (кто входил через Steam) — из базы, остальные — из Steam API раз в 6 часов (в фоне, не задерживая ответ)
const AV_CACHE = new Map(); let AV_BUSY = false;
function steamAvatars(sids) {
  const out = new Map(), stale = [], t = now();
  const rows = sids.length ? db.prepare(`SELECT steamid, avatar FROM users WHERE avatar<>'' AND steamid IN (${sids.map(() => "?").join(",")})`).all(...sids) : [];
  for (const r of rows) out.set(r.steamid, r.avatar);
  for (const s of sids) {
    if (out.has(s)) continue;
    const c = AV_CACHE.get(s);
    if (c) { if (c.av) out.set(s, c.av); if (t - c.t < 6 * 3600e3) continue; }
    stale.push(s);
  }
  if (stale.length && CFG.steamKey && !AV_BUSY && require.main === module) {
    AV_BUSY = true;
    steam.avatars(CFG.steamKey, stale).then(m => {
      for (const s of stale) AV_CACHE.set(s, { av: m.get(s) || (AV_CACHE.get(s) || {}).av || "", t: now() });
      if (m.size) TOP_CACHE.v = null;
    }).catch(() => {}).finally(() => { AV_BUSY = false; });
  }
  return out;
}
get("/api/stats", ctx => {
  const q = String(ctx.query.get("period") || ""); const period = /^\d{4}-\d{2}$/.test(q) || q === "all" ? q : GL.month(now());
  return { period, players: statsTop(period) };
});
// рейтинг по TasherCoins (без призов): у кого больше всего TasherCoins на балансе сайта, кэш на 30 секунд
let TK_TOP = { t: 0, v: null };
get("/api/top/tk", () => {
  if (!TK_TOP.v || now() - TK_TOP.t > 30e3) {
    const online = new Set((GS || []).flatMap(s => s.list.filter(p => !p.bot).map(p => p.n)));
    const rows = db.prepare("SELECT steamid sid, name n, avatar av, tk, cos_eq FROM users WHERE tk>0 AND banned=0 ORDER BY tk DESC, last_login DESC LIMIT 100").all();
    TK_TOP = { t: now(), v: rows.map(r => ({ sid: r.sid, n: r.n || "Игрок", av: /^https:\/\//.test(r.av) ? r.av : "", tk: r.tk, on: online.has(r.n), ...(m => m ? { mbadge: m } : {})((() => { try { const e = JSON.parse(r.cos_eq || "{}"); return typeof e.mbadge === "string" ? e.mbadge : null; } catch (e) { return null; } })()) })) };
  }
  return { players: TK_TOP.v };
});
// значок у ника (Майнер и т. п.) — его видят все
const badgeOf = sid => { try { const r = db.prepare("SELECT cos_eq FROM users WHERE steamid=?").get(sid); const e = JSON.parse((r && r.cos_eq) || "{}"); return typeof e.mbadge === "string" ? e.mbadge : null; } catch (e) { return null; } };
get("/api/stats/player", ctx => {
  const sid = String(ctx.query.get("sid") || ""); if (!/^\d{17}$/.test(sid)) bad("Неверный SteamID");
  const p = STATS.player(sid); if (!p) bad("Игрок ещё не играл на сервере", 404);
  return { player: withSkill({ ...p, ...(badgeOf(sid) ? { mbadge: badgeOf(sid) } : {}) }) };
});
// надетые скины другого игрока (вкладка «Скины» в его профиле): только то, что он сам надел на сайте
get("/api/loadout", ctx => {
  const sid = String(ctx.query.get("sid") || ""); if (!/^\d{17}$/.test(sid)) bad("Неверный SteamID");
  const u = db.prepare("SELECT id FROM users WHERE steamid=?").get(sid); if (!u) return { loadout: [] };
  return { loadout: db.prepare("SELECT l.team, i.w, i.s, i.wear, i.seed, i.st, i.stk FROM loadout l JOIN items i ON i.id=l.item_id WHERE l.user_id=? AND i.state='inv' ORDER BY l.team, l.slot").all(u.id)
    .map(r => ({ team: r.team, w: r.w, s: r.s, wear: r.wear, seed: r.seed, st: !!r.st, stk: stkOf(r) })) };
});
if (CFG.gameLogUnit && require.main === module) {
  const curRow = db.prepare("SELECT v FROM meta WHERE k='jcursor'").get();
  const saveCur = db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('jcursor',?)");
  JOURNAL.follow({ unit: CFG.gameLogUnit, bin: CFG.journalBin, cursor: curRow ? curRow.v : "", onCursor: c => saveCur.run(c),
    onLine: (msg, t, sys, srv = 0) => {
      if (sys) { if (/^(Stopped|Stopping|Started|Starting) |Main process exited|Failed with result/.test(msg)) STATS.serverStop(t, srv); return; }
      const FUN = funOf(srv);
      // строка плагина TasherStyle: итог особого раунда
      if (msg.startsWith("TASHERFUN ")) { try { FUN.marker(msg.trim(), t, STATS.stateOf(srv).warm); } catch (e) { console.error("[fun]", e.message); } return; }
      if (msg.charCodeAt(0) !== 76 /* L */) return;
      const ev = GL.parseLine(msg), warm = STATS.stateOf(srv).warm; STATS.apply(ev, srv);
      // TasherCoins за игру (разминку не считаем)
      try {
        EARN.apply(ev, warm);
        FARM.apply(ev, warm);
        QUESTS.apply(ev, warm);
        if (LEAGUES_ENABLED) SKILL.apply(ev, warm);
        PASS.apply(ev, warm);
        FUN.apply(ev, warm);
        if (ev && ev.e === "round" && !warm) {
          const inGame = STATS.inGame(srv);
          const winners = inGame.filter(([, team]) => team === ev.win).map(([sid]) => sid), losers = inGame.filter(([, team]) => team !== ev.win).map(([sid]) => sid);
          EARN.roundWin(winners, ev.t || t); QUESTS.roundWin(winners, ev.t || t); if (LEAGUES_ENABLED) SKILL.round(winners, losers); PASS.roundWin(winners, ev.t || t);
        }
      } catch (e) { console.error("[earn]", e.message); }
      // зашёл игрок — данные для !rank/!tk/!quests нужны ему сразу
      if (ev && (ev.e === "enter" || ev.e === "connect") && now() - t < 120e3) infoSoon();
      // забаненный зашёл — выгоняем (только по свежим строкам, не при перечитывании старого журнала)
      if (ev && ev.e !== "leave" && now() - t < 120e3) for (const p of [ev.a, ev.v]) if (p && p.sid) CTL.enforce(p.sid, p.uid, srv);
    } });
}

// итоги месяца (игроки и кланы): проверяем при запуске и каждые 10 минут (сработает один раз после конца месяца)
const runAllAwards = () => { try { CTL.runAwards(); } catch (e) { console.error("[awards]", e); } try { FARM.runAwards(); } catch (e) { console.error("[farm awards]", e); } try { if (CLANS.runAwards()) styleSync(); } catch (e) { console.error("[clan awards]", e); } };
if (CFG.gameLogUnit && require.main === module) { setTimeout(runAllAwards, 15e3).unref(); setInterval(runAllAwards, 600e3).unref(); }

// ---------- TasherCoins за игру ----------
const statusTier = (() => { let m = new Map(), at = 0; return sid => { if (now() - at > 30e3) { m = new Map(CTL.statuses().map(s => [s.sid, s.t])); at = now(); } return m.get(sid) || null; }; })();
const EVENTS = makeEvents({ db });
// ---------- боевой пропуск ----------
const PASS = makePass({ db, tx: fn => tx(db, fn), addMoney, giveItem, rollCase: G.rollCase, caseByK: k => G.CASE_BY_K.get(k), cosById: id => COSM.get(id),
  addGrant: (...a) => CTL.addGrant(...a), onGrant: () => { vipSync(); styleSync(); }, eventMult: t => EVENTS.mult("xp", t) });
// новый сезон пропуска — мягкий сброс лиг (один раз; первый сезон только запоминаем)
function seasonCheck() {
  const ss = PASS.season(); if (!ss) return;
  const m = db.prepare("SELECT v FROM meta WHERE k='season'").get();
  if (m && m.v === ss.id) return;
  if (m && LEAGUES_ENABLED) { SKILL.softReset(0.5); console.log(`[season] начался ${ss.n}: лиги сброшены наполовину`); }
  db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('season',?)").run(ss.id);
}
try { seasonCheck(); } catch (e) { console.error("[season]", e.message); }
if (require.main === module) setInterval(() => { try { seasonCheck(); } catch (e) {} }, 3600e3).unref();
// ---------- игровые бонусы: первая кровь, эйс, особые раунды ----------
// сообщения в чат игры — по очереди, чтобы не перепутался порядок
// srv — номер сервера (сообщение только туда), без него — на все серверы
const gameSay = (() => { let q = Promise.resolve(); return (m, srv) => {
  if (!CFG.gameServers.length || !CFG.gameRcon || require.main !== module) return;
  const list = srv == null ? CFG.gameServers : [CFG.gameServers[srv]].filter(Boolean), cmd = "say " + require("./lib/control").consoleText(m, 180);
  q = q.then(() => Promise.allSettled(list.map(sv => A2S.rconExec(sv, CFG.gameRcon, cmd, 3000)))).catch(() => {});
}; })();
// первая кровь, эйс и особые раунды считаются внутри раунда — у каждого сервера свой счётчик
const FUNS = new Map();
const funOf = srv => { let f = FUNS.get(srv); if (!f) FUNS.set(srv, f = makeFun({ db, tx: fn => tx(db, fn), addMoney, addXp: (sid, v, t) => PASS.addXp(sid, v, t), eventMult: t => EVENTS.mult("tk", t),
  inGame: () => STATS.inGame(srv), say: m => gameSay(m, srv) })); return f; };
get("/api/fun", () => funOf(0).info());
// ---------- ферма ----------
get("/api/farm", ctx => FARM.state(ctx.user ? ctx.user.steamid : null));
const farmOut = u => { try { ACH.check(u.steamid); } catch (e) {} const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id); return { farm: FARM.state(u.steamid), user: pubUser(fresh) }; };
post("/api/farm/buy", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); FARM.buy(u, String((ctx.body || {}).k || ""), (ctx.body || {}).cur === undefined ? "tk" : String(ctx.body.cur)); return farmOut(u); });
post("/api/farm/slot", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); FARM.slot(u); return farmOut(u); });
post("/api/farm/cool", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); FARM.cool(u); return farmOut(u); });
post("/api/farm/repair", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); const r = FARM.repair(u, (ctx.body || {}).id); return { ...farmOut(u), cost: r.cost }; });
post("/api/farm/market", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); const k = String((ctx.body || {}).k || ""), r = FARM.market(u, k, (ctx.body || {}).days); infoSoon(); if (COSM.has(k)) { styleSync(); if (COSM.get(k).cat === "wknife") syncGame(u); } const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id); return { ...farmOut(u), n: r.n, cos: userCos(fresh), statuses: CTL.statuses() }; });
post("/api/farm/oc", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); const r = FARM.oc(u, (ctx.body || {}).id); return { ...farmOut(u), on: r.on }; });
post("/api/farm/psu", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); const r = FARM.psu(u); return { ...farmOut(u), w: r.w }; });
post("/api/farm/starter", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); FARM.starter(u); return farmOut(u); });
get("/api/farm/top", ctx => { const nm = db.prepare("SELECT name FROM users WHERE steamid=?"); const nameOf = sid => { const p = STATS.player(sid); return (p && p.n) || ((nm.get(sid) || {}).name) || "Игрок"; }; return { list: FARM.top(undefined, 20, nameOf), awards: require("./lib/farm").AWARDS, clans: FARM.clanTop(undefined, 20), clanAwards: require("./lib/farm").CLAN_AWARDS,
  myClan: ctx.user ? (CLANS.clanOfUser(ctx.user.id) || null) : null }; });
get("/api/admin/farm", ctx => { needAdmin(ctx); return FARM.adminStats(); });
post("/api/farm/sell", ctx => { const u = needUser(ctx); rateLimit("farm:" + u.id, 30, 60e3); const r = FARM.sell(u, (ctx.body || {}).id); return { ...farmOut(u), got: r.got, cur: r.cur }; });

const passCall = f => { try { return f(); } catch (e) { if (!(e instanceof HttpError) && Number.isInteger(e.code)) bad(e.message, e.code); throw e; } };
get("/api/pass", ctx => PASS.state(ctx.user ? ctx.user.steamid : null));
post("/api/pass/buy", ctx => { const u = needUser(ctx); rateLimit("pass:" + u.id, 10, 60e3); const r = passCall(() => PASS.buyPremium(u)); infoSoon(); return { ...r, pass: PASS.state(u.steamid), purchases: userPurchases(u.id) }; });
post("/api/pass/claim", ctx => {
  const u = needUser(ctx); rateLimit("pass:" + u.id, 30, 60e3);
  const r = passCall(() => PASS.claim(u, ctx.body || {}));
  const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
  infoSoon();
  return { ...r, pass: PASS.state(u.steamid), user: pubUser(fresh), items: userItems(u.id), cos: userCos(fresh), freeCases: freeCases(u.id), statuses: r.status ? CTL.statuses() : undefined };
});
get("/api/events", () => EVENTS.state());
get("/api/admin/events", ctx => { needAdmin(ctx); return { events: EVENTS.list(), kinds: Object.entries(EVENTS.KINDS).map(([k, v]) => ({ k, n: v.n })) }; });
post("/api/admin/events", ctx => {
  const a = needAdmin(ctx); const b = ctx.body || {};
  const r = b.act === "create" ? EVENTS.create(a, b) : b.act === "toggle" ? EVENTS.toggle(b.id, !!b.on) : b.act === "remove" ? EVENTS.remove(b.id) : { error: "Неизвестное действие" };
  if (r.error) bad(r.error, r.code || 400);
  console.log(`[admin] ${a.name}(${a.id}) события: ${b.act} ${b.id || b.title || ""}`);
  setImmediate(eventTick);
  return { ...r, state: EVENTS.state() };
});
// начало и конец события — объявление в чате игры; пока идёт — напоминание раз в 30 минут
// то, что уже идёт при запуске сайта, не объявляем как «началось»; события, добавленные админом позже, — объявляем
let evPrev = (() => { try { return new Map(EVENTS.active().map(a => [a.id, a])); } catch (e) { return new Map(); } })(), evRemind = 0;
const evUntil = t => new Date(t + 3 * 3600e3).toISOString().slice(11, 16);
async function eventTick() {
  let act; try { act = EVENTS.active(); } catch (e) { return; }
  const ids = new Map(act.map(a => [a.id, a]));
  const say = [];
  for (const [id, a] of ids) if (!evPrev.has(id)) say.push(`[TASHER] Началось событие ${a.title}: ${a.what} до ${evUntil(a.to)} МСК`);
  for (const [id, a] of evPrev) if (!ids.has(id)) say.push(`[TASHER] Событие ${a.title} закончилось. Следующие — на tashercs.ru`);
  if (!say.length && ids.size && now() - evRemind > 30 * 60e3) say.push(...[...ids.values()].map(a => `[TASHER] Идёт событие ${a.title}: ${a.what} до ${evUntil(a.to)} МСК`));
  evPrev = ids;
  if (!say.length || !CFG.gameServers.length || !CFG.gameRcon) return;
  evRemind = now();
  for (const m of say) { try { await rconAll("say " + require("./lib/control").consoleText(m, 180)); } catch (e) {} }
}
if (require.main === module) { setTimeout(eventTick, 3000).unref(); setInterval(eventTick, 30e3).unref(); }
const EARN = makeEarn({ db, tx: fn => tx(db, fn), addMoney, statusOf: statusTier, eventMult: t => EVENTS.mult("tk", t), boostMult: (sid, t) => PASS.boostMult(sid, "tk2", t) });
const FARM = makeFarm({ db, tx: fn => tx(db, fn), addMoney, bad,
  ownsCos: (sid, id) => !!db.prepare("SELECT 1 FROM cos_own o JOIN users u ON u.id=o.user_id WHERE u.steamid=? AND o.item_id=?").get(sid, id),
  giveCos: (u, id) => { db.prepare("INSERT OR IGNORE INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, id, now()); },
  // модель оружия с Крипторынка: на срок, как из магазина (продление прибавляет дни), сразу надевается
  giveModel: (u, id, days) => { const it = COSM.get(id); if (!it) bad("Такой модели нет");
    const own = db.prepare("SELECT until FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, id);
    if (own && !own.until) bad(`«${it.n}» у тебя навсегда`, 409);
    const until = Math.max(now(), own ? own.until : 0) + days * 86400e3;
    if (own) db.prepare("UPDATE cos_own SET until=? WHERE user_id=? AND item_id=?").run(until, u.id, id);
    else db.prepare("INSERT INTO cos_own(user_id,item_id,created_at,until) VALUES(?,?,?,?)").run(u.id, id, now(), until);
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id), eq = cosState(fresh).eq;
    for (const s of wSlots(it)) eq[s] = it.id;
    db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), u.id); },
  addGrant: (...a) => { const g = CTL.addGrant(...a); vipSync(); styleSync(); return g; } });
if (CFG.gameLogUnit && require.main === module) {
  // минута в игре: всем, кто сейчас на сервере (если сервер живой — журнал писался за последние 3 минуты)
  setInterval(() => { try { if (now() - STATS.state.lastT < 180e3) { const on = [...STATS.state.sess.keys()]; EARN.minute(on, now()); FARM.minute(on, now()); QUESTS.minute(on, now()); PASS.minute(on, now()); } } catch (e) { console.error("[earn]", e.message); } }, 60e3).unref();
  setInterval(() => { try { EARN.flush(); } catch (e) { console.error("[earn]", e.message); } }, 30e3).unref();
}

// ---------- ежедневные задания ----------
const QUESTS = makeQuests({ db, tx: fn => tx(db, fn), addMoney, eventMult: t => EVENTS.mult("quest", t), onDone: done => {
  for (const d of done) { console.log(`[quests] ${d.sid} выполнил${d.week ? " задание недели" : ""} «${d.q.n}» +${d.reward} ${tcw(d.reward)}`); try { PASS.quest(d.sid, d.q.id === "all" ? "all" : d.q.lv); } catch (e) { console.error("[pass]", e.message); } }
  infoSoon(); // плагин сразу напишет игроку «Задание выполнено»
} });
get("/api/quests", ctx => ({ quests: QUESTS.state(ctx.user ? ctx.user.steamid : null) }));
// ---------- достижения: разовая награда TasherCoins за каждое выполненное ----------
const ACH = makeAchievements({ db, tx: fn => tx(db, fn), addMoney, PTS: GL.PTS });
// при запуске — проверить всех (в том числе выплатить за уже выполненное), потом раз в минуту — тех, кто играет
setTimeout(() => { try { ACH.checkAll(); } catch (e) { console.error("[ach]", e.message); } }, 20e3).unref();
setInterval(() => { try { for (const sid of STATS.state.sess.keys()) ACH.check(sid); } catch (e) { console.error("[ach]", e.message); } }, 60e3).unref();

// ---------- данные для команд в игре (!rank, !top, !tk, !quests) и приветствия статусов ----------
const ruPlural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
// лига для команды !rank: название и строка «до следующей лиги» или «калибровка»
function leagueFor(sid) {
  if (!LEAGUES_ENABLED) return { league: "", sr: 0, leagueInfo: "" };
  const k = SKILL.info(sid);
  if (k.lg == null) return { league: "", sr: k.sr, leagueInfo: `калибровка: ещё ${k.left} ${ruPlural(k.left, "событие", "события", "событий")} (убийства и смерти)` };
  return { league: SKILLM.LEAGUES[k.lg].n, sr: k.sr, leagueInfo: k.next ? `до лиги ${k.next.n}: ${k.next.need} очк.` : "высшая лига" };
}
function infoRows() {
  const st = new Map(CTL.statuses().map(s => [s.sid, s.t]));
  const top = STATS.top(GL.month(now()), 2000), place = new Map(top.map((p, i) => [p.sid, i + 1]));
  const monthRating = new Map(top.map(p => [p.sid, p.pts]));
  const allRating = new Map(STATS.top("all", 5000).map(p => [p.sid, p.pts])); // для TAB в игре — рейтинг за всё время
  const sids = new Set([...STATS.state.uid.keys(), ...st.keys()]);
  const user = db.prepare("SELECT tk, name FROM users WHERE steamid=?"), pend = db.prepare("SELECT tk FROM earn_pending WHERE sid=?");
  const players = [...sids].map(sid => {
    const p = STATS.player(sid) || {}, u = user.get(sid), on = STATS.state.uid.get(sid);
    return { sid, n: (on && on.n) || p.n || (u && u.name) || "", tier: st.get(sid) || "", place: place.get(sid) || 0, pts: monthRating.get(sid) || 0, ptsAll: Math.max(0, allRating.get(sid) || 0), k: p.mk || 0, d: p.md || 0, hs: p.mhs || 0,
      tk: u ? u.tk : null, pending: Math.floor((pend.get(sid) || {}).tk || 0), earn: EARN.today(sid), quests: QUESTS.state(sid), ...leagueFor(sid), pass: PASS.brief(sid), farm: FARM.brief(sid) };
  });
  return { players, top: top.slice(0, 10).map(p => ({ sid: p.sid, n: p.n, pts: p.pts, k: p.mk, d: p.md })), sanctions: CTL.activeSanctions() };
}
const infoSync = INFO.makeInfoSync({ cnf: CFG.wpCnf, bin: CFG.mysqlBin, collect: infoRows,
  reload: () => rconAll("css_tasher_style_reload") });
let infoT = null;
// fast — мут или гег: применить в игре почти сразу
function infoSoon(fast) {
  if (!CFG.wpCnf) return;
  if (fast) { clearTimeout(infoT); infoT = null; setImmediate(() => infoSync(true)); return; }
  if (infoT) return; infoT = setTimeout(() => { infoT = null; infoSync(); }, 3000); infoT.unref();
}
if (CFG.wpCnf && require.main === module) { setTimeout(() => infoSync(), 5000).unref(); setInterval(() => infoSync(), 30e3).unref(); }

// ---------- Фортуна ----------
const WHEEL = makeWheel({ db, tx: fn => tx(db, fn), addMoney, addGrant: (...a) => CTL.addGrant(...a), statusOf: sid => (CTL.statuses().find(s => s.sid === sid) || {}).t || null });
post("/api/wheel/spin", ctx => {
  const u = needUser(ctx); rateLimit("wheel:" + u.id, 5, 10e3);
  let r; try { r = WHEEL.spin(u); } catch (e) { if (e.code) bad(e.message, e.code); throw e; }
  if (r.tier) { vipSync(); styleSync(); }
  return { ...r, wheel: WHEEL.state(u), statuses: r.tier ? CTL.statuses() : undefined };
});

// ---------- джекпот ----------
const AGENTS = new Set(G.W.filter(w => w.c === "agent").map(w => w.n));
const JP = makeJackpot({ db, tx: fn => tx(db, fn), takeItems, itemValue: r => G.itemValue(r), isAgent: w => AGENTS.has(w), pubItem, onLock: u => syncGame(u) });
if (require.main === module) setInterval(() => { try { JP.tick(); } catch (e) { console.error("[jackpot]", e); } }, 500).unref();
get("/api/jackpot", ctx => JP.view(ctx.user));
post("/api/jackpot/bet", ctx => {
  const u = needUser(ctx); rateLimit("jp:" + u.id, 10, 10e3);
  let r; try { r = JP.bet(u, ctx.body.ids); } catch (e) { if (e.code) bad(e.message, e.code); throw e; }
  return { ...r, view: JP.view(u), items: userItems(u.id) };
});

// ---------- кланы ----------
const CLANS = makeClans({ db, tx: fn => tx(db, fn), addMoney, month: GL.month, prevMonth: require("./lib/control").prevMonth });
// картинки клана хранятся в базе как data:image/...; сайту отдаём ссылками, чтобы список кланов был лёгким
const clanImgUrl = (c, k) => c[k] ? `/api/clans/img?id=${c.id}&k=${k}&v=${crypto.createHash("sha1").update(c[k]).digest("hex").slice(0, 10)}` : null;
function clansOut(u) {
  const L = CLANS.list(u);
  for (const c of L.clans) { c.ava = c.ava ? clanImgUrl(c, "ava") : null; c.cover = c.cover ? clanImgUrl(c, "cover") : null; }
  return L;
}
function clanImg(req, res, url) {
  const id = +url.searchParams.get("id"), k = url.searchParams.get("k");
  const c = (k === "ava" || k === "cover") && Number.isInteger(id) ? db.prepare(`SELECT ${k} v FROM clans WHERE id=?`).get(id) : null;
  const m = c && c.v && /^data:(image\/(?:webp|jpeg|png));base64,(.+)$/.exec(c.v);
  if (!m) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": m[1], "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
  return res.end(Buffer.from(m[2], "base64"));
}
const clanAct = fn => ctx => {
  const u = needUser(ctx); rateLimit("clan:" + u.id, 30, 60e3);
  try { fn(u, ctx.body); } catch (e) { if (e.code) bad(e.message, e.code); throw e; }
  styleSync();
  return { ...clansOut(u), me: pubUser(db.prepare("SELECT * FROM users WHERE id=?").get(u.id)) };
};
get("/api/clans", ctx => clansOut(ctx.user));
post("/api/clans/create", clanAct((u, b) => CLANS.create(u, b)));
post("/api/clans/apply", clanAct((u, b) => CLANS.apply(u, +b.id)));
post("/api/clans/cancel", clanAct((u, b) => CLANS.cancelApp(u, +b.id)));
post("/api/clans/decide", clanAct((u, b) => CLANS.decide(u, +b.id, !!b.accept)));
post("/api/clans/leave", clanAct(u => CLANS.leave(u)));
post("/api/clans/kick", clanAct((u, b) => CLANS.kick(u, +b.user)));
post("/api/clans/transfer", clanAct((u, b) => CLANS.transfer(u, +b.user)));
post("/api/clans/edit", clanAct((u, b) => CLANS.edit(u, b)));
post("/api/clans/deposit", clanAct((u, b) => CLANS.deposit(u, +b.v)));
post("/api/clans/upgrade", clanAct((u, b) => CLANS.upgrade(u, b)));

// ---------- стиль в игре (плагин TASHER Style) ----------
function styleRows() {
  expireModels(true, true);
  const st = new Map(CTL.statuses().map(s => [s.sid, s.t])), rows = new Map();
  const row = sid => { let r = rows.get(sid); if (!r) rows.set(sid, r = { sid, tier: st.get(sid) || null, clanTag: "", clanColor: "", nick: "", tag: "", smokeHex: "", killFx: "", killSnd: "", trailHex: "", tracerHex: "", mvpSnd: "", model: "", wmodel: "", ptrailHex: "" }); return r; };
  for (const sid of st.keys()) row(sid);
  // UPD: в Tab только название привилегии (лиг и чисел нет); очки месяца идут отдельно через tasher_player.pts (lib/gameinfo.js).
  for (const c of db.prepare("SELECT u.steamid sid, c.tag, c.color FROM clan_members m JOIN clans c ON c.id=m.clan_id JOIN users u ON u.id=m.user_id").all()) { const r = row(c.sid); r.clanTag = c.tag; r.clanColor = c.color; }
  for (const u of db.prepare("SELECT steamid, cos_eq, cos_tag FROM users WHERE cos_eq<>'{}' OR cos_tag<>''").all()) {
    let eq = {}; try { eq = JSON.parse(u.cos_eq || "{}"); } catch (e) {}
    wNorm(eq);
    const it = cat => { const x = COSM.get(eq[cat]); return x && x.cat === cat ? x : null; };
    // модели оружия для плагина: ключи через запятую, нож со стороной — ct:ключ / t:ключ
    const wm = Object.keys(eq).filter(k => k.startsWith("w_") && wKeyOk(k)).map(k => { const x = COSM.get(eq[k]); return x && W_CATS.includes(x.cat) && wSlots(x).includes(k) ? (k === "w_knife_ct" ? "ct:" : k === "w_knife_t" ? "t:" : "") + x.v : null; }).filter(Boolean).join(",");
    const nick = it("nick"), smoke = it("smoke"), kill = it("kill"), snd = it("snd"), trail = it("trail"), ptrail = it("ptrail"), tracer = it("tracer"), mvp = it("mvp"), model = it("model"), wmodel = wm, tag = eq.tag && u.cos_tag ? u.cos_tag : "";
    if (!nick && !smoke && !kill && !snd && !trail && !ptrail && !tracer && !mvp && !model && !wmodel && !tag) continue;
    const r = row(u.steamid);
    if (nick) r.nick = nick.id; if (smoke) r.smokeHex = smoke.v; if (tag) r.tag = tag;
    if (kill) r.killFx = kill.v; if (snd) r.killSnd = snd.id.slice(3); if (trail) r.trailHex = trail.v; if (ptrail) r.ptrailHex = ptrail.v; if (tracer) r.tracerHex = tracer.v; if (mvp) r.mvpSnd = mvp.id.slice(3); if (model && (!model.vip || vipModelOk(u.steamid, model.vip))) r.model = model.v; if (wmodel) r.wmodel = wmodel;
  }
  // модели привилегий сами не надеваются: игрок выбирает их в «Моих вещах» на сайте или в меню в игре
  return [...rows.values()];
}
// купленные эмоции и танцы: steamid -> ключи плагина в порядке покупки (номер для !e в игре)
function emoteRows() {
  const m = new Map();
  for (const r of db.prepare("SELECT u.steamid sid, o.item_id id FROM cos_own o JOIN users u ON u.id=o.user_id WHERE o.item_id LIKE 'em\\_%' ESCAPE '\\' ORDER BY o.created_at, o.rowid").all()) {
    const it = COSM.get(r.id); if (!it || it.cat !== "emote" || !r.sid) continue;
    if (!m.has(r.sid)) m.set(r.sid, []); m.get(r.sid).push(it.v);
  }
  return [...m].map(([sid, keys]) => ({ sid, keys }));
}
styleSync = STYLE.makeStyleSync({ cnf: CFG.wpCnf, bin: CFG.mysqlBin, collect: styleRows, emotes: emoteRows,
  reload: () => rconAll("css_tasher_style_reload") });
if (CFG.wpCnf && require.main === module) { setTimeout(() => styleSync(), 4000).unref(); setInterval(() => styleSync(), 60e3).unref(); }

// ---------- магазин: статусы и оформление профиля за рубли с баланса ----------
// 08.12.2026: VIP и PREMIUM больше не продаются (у кого уже есть — работают до конца срока)
const TIER_P = { ELITE: 199, LEGEND: 399, TITAN: 599, KING: 799 };
// модели привилегий (it.vip): не продаются и не видны на сайте; модель доступна только при этой самой активной привилегии
// (активен KING — только Бэтмен, не модель TITAN) и надевается вручную в игре: !menu → Игра → Модели (cosState)
const TIER_ORD = Object.keys(TIER_P);
const vipModelOk = (sid, tier) => { const s = sid && CTL.statuses().find(x => x.sid === sid); return !!s && s.t === tier; };
const PERIODS = { 30: 0, 90: 0.1, 180: 0.2, 365: 0.3 };
const tierPrice = (tier, days) => Math.round(TIER_P[tier] * days / 30 * (1 - PERIODS[days]) / 10) * 10 - 1;
// предметы, убранные из магазина: один раз возвращаем деньги за купленные (₽ на баланс), за полученные из пропуска — 500 TasherCoins
function retireItems(key, ids, why, { freeTk = 500 } = {}) {
  if (db.prepare("SELECT 1 FROM meta WHERE k=?").get(key)) return;
  tx(db, () => {
    const own = db.prepare(`SELECT user_id, item_id FROM cos_own WHERE ${ids.like ? "item_id LIKE ? ESCAPE '\\'" : `item_id IN (${ids.list.map(() => "?").join(",")})`}`).all(...(ids.like ? [ids.like] : ids.list));
    for (const r of own) {
      const paid = db.prepare("SELECT -delta p FROM ledger WHERE user_id=? AND kind='shop' AND cur='rub' AND ref=? ORDER BY id DESC LIMIT 1").get(r.user_id, "cos:" + r.item_id);
      if (paid && paid.p > 0) addMoney(r.user_id, "rub", paid.p, "refund", "cos:" + r.item_id, { what: "Возврат: " + why });
      else if (freeTk > 0) addMoney(r.user_id, "tk", freeTk, "refund", "cos:" + r.item_id, { what: "Компенсация: " + why });
      db.prepare("DELETE FROM cos_own WHERE user_id=? AND item_id=?").run(r.user_id, r.item_id);
    }
    db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES(?, '1')").run(key);
  });
}
retireItems("badge_refund", { like: "bd\\_%" }, "значки убраны с сайта"); // 24.11.2026
retireItems("white_fx_refund", { list: ["tr_0", "tc_0"] }, "белые трассеры и след гранат теперь у всех бесплатно"); // 25.11.2026
retireItems("mvp_refund", { like: "mv\\_%" }, "звуки MVP убраны с сервера"); // 25.11.2026
retireItems("hero_models_vip", { list: ["md_spiderman", "md_flash", "md_batman"] }, "Человек-паук, Флэш и Бэтмен стали моделями привилегий TITAN, LEGEND и KING", { freeTk: 0 }); // 27.11.2026
retireItems("emotes_dances_only", { list: ["em_bendy", "em_bandofthefort", "em_blowkiss", "em_bring_it_on", "em_calculated", "em_celebration", "em_confused", "em_chug", "em_cry", "em_dab", "em_loser", "em_dustingoffhands", "em_dustoffshoulders", "em_facepalm", "em_fishing", "em_flex", "em_fonzie_pistol", "em_golfclap", "em_handsignals", "em_heelclick", "em_ibreakyou", "em_iheartyou", "em_laugh", "em_make_it_rain", "em_nottoday", "em_rockpaperscissor_rock", "em_rockpaperscissor_paper", "em_rockpaperscissor_scissor", "em_salt", "em_salute", "em_snap", "em_stagebow", "em_thumbsdown", "em_thumbsup", "em_wave", "em_yeet", "em_youre_awesome"] }, "эмоции убраны из магазина, остались только танцы"); // 01.12.2026
retireItems("trail_cleanup_refund", { list: ["tr_3", "tr_7", "sm_9"] }, "оранжевый и золотой трейлы и графитовый дым убраны из магазина"); // 25.11.2026
// 25.11.2026: сувенирные предметы без наклеек турнира получают их (и сразу обновляются в игре, если надеты)
(function fixSouvenirStickers() {
  if (db.prepare("SELECT 1 FROM meta WHERE k='sv_stk_fix'").get()) return;
  const touched = new Set();
  tx(db, () => {
    for (const r of db.prepare("SELECT id, user_id FROM items WHERE sv=1 AND (stk IS NULL OR stk='')").all()) {
      const stk = souvenirStk(); if (!stk) return; // списка наклеек нет — попробуем при следующем запуске
      db.prepare("UPDATE items SET stk=? WHERE id=?").run(JSON.stringify(stk), r.id); touched.add(r.user_id);
    }
    db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('sv_stk_fix','1')").run();
  });
  setTimeout(() => { for (const uid of touched) { const u = db.prepare("SELECT * FROM users WHERE id=?").get(uid); if (u) try { syncGame(u); } catch (e) {} } }, 3000);
})();
// 25.11.2026: у предметов Blue Gem / Fade 100% сид был случайным — в игре узор не совпадал. Ставим настоящий сид паттерна.
(function fixPatternSeeds() {
  if (db.prepare("SELECT 1 FROM meta WHERE k='sp_seed_fix2'").get()) return; // 2: сиды Blue Gem уточнены (сид №1, синий с обеих сторон)
  const touched = new Set();
  tx(db, () => {
    for (const r of db.prepare("SELECT id, user_id, w, sp, seed FROM items WHERE sp IN ('bg','f100')").all()) {
      const l = G.SP_SEEDS[r.sp] && G.SP_SEEDS[r.sp][r.w];
      if (!l || l.includes(r.seed)) continue;
      db.prepare("UPDATE items SET seed=? WHERE id=?").run(l[0], r.id);
      touched.add(r.user_id);
    }
    db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('sp_seed_fix2','1')").run();
  });
  setTimeout(() => { for (const uid of touched) { const u = db.prepare("SELECT * FROM users WHERE id=?").get(uid); if (u) try { syncGame(u); } catch (e) {} } }, 3000);
})();
const COSM = new Map(JSON.parse(fs.readFileSync(path.join(__dirname, "data", "cosmetics.json"), "utf8")).map(x => [x.id, x]));
const COS_EQ_CATS = ["mbadge", "frame", "bg", "rbg", "rrow", "nick", "smoke", "tag", "kill", "snd", "trail", "ptrail", "tracer", "model"]; // что надевается (свой тег покупается отдельно — /api/cos/tag)
// продаются на срок: модели персонажей и модели оружия (нож, пистолет, основное — по одной на слот)
const MDL_CATS = ["model", "wknife", "wpistol", "wgun"];
// модели оружия: свой слот у каждого оружия (w_ak47, w_mp7…), нож — отдельно за КТ и за Т (w_knife_ct, w_knife_t)
const W_CATS = ["wknife", "wpistol", "wgun"];
const wKeyOk = k => /^w_(knife_(ct|t)|[a-z0-9]{2,12})$/.test(k);
const wSlots = it => it.cat === "wknife" ? ["w_knife_ct", "w_knife_t"] : it.ws ? ["w_" + it.ws] : [];
function wNorm(eq) { // старые слоты (один на нож, пистолет, основное) → новые
  for (const k of W_CATS) if (eq[k]) { const it = COSM.get(eq[k]); if (it) for (const s of wSlots(it)) if (!eq[s]) eq[s] = it.id; delete eq[k]; }
  return eq;
}
// под какой нож сделана модель ножа: WeaponPaints выдаёт нож этого типа, плагин меняет на нём модель
const WKNIFE_CLS = { sakura: "weapon_bayonet", bayonetprs: "weapon_bayonet", bayonetice: "weapon_bayonet", m9pink: "weapon_knife_m9_bayonet" };
// модели на срок: цена от базовой цены модели (it.p) — неделя 35 %, месяц 70 %, год 5 цен (на 40 % выгоднее помесячно)
const MDL_DAYS = { 7: 0.35, 30: 0.7, 365: 5 };
const mdlPrice = (it, days) => Math.max(19, Math.round(it.p * MDL_DAYS[days] / 10) * 10 - 1);
// истёкшие модели: забираем и снимаем с игрока (раз в минуту и перед каждым показом оформления)
let MDL_SWEEP = 0;
function expireModels(force, quiet) {
  const t = now(); if (!force && t - MDL_SWEEP < 5000) return; MDL_SWEEP = t;
  const gone = db.prepare("SELECT user_id, item_id FROM cos_own WHERE until IS NOT NULL AND until<=?").all(t);
  if (!gone.length) return;
  const resync = new Set();
  tx(db, () => {
    for (const r of gone) {
      db.prepare("DELETE FROM cos_own WHERE user_id=? AND item_id=?").run(r.user_id, r.item_id);
      const u = db.prepare("SELECT cos_eq FROM users WHERE id=?").get(r.user_id); let eq = {}; try { eq = JSON.parse(u && u.cos_eq || "{}"); } catch (e) {}
      wNorm(eq);
      const slots = Object.keys(eq).filter(k => eq[k] === r.item_id && (k === "model" || k.startsWith("w_")));
      if (slots.length) { for (const k of slots) delete eq[k]; db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), r.user_id); }
      if (slots.some(k => k === "model" || k.startsWith("w_knife"))) resync.add(r.user_id); // перчатки и тип ножа в WeaponPaints
    }
  });
  console.log(`[shop] истёк срок моделей: ${gone.length}`);
  for (const id of resync) { const u = db.prepare("SELECT * FROM users WHERE id=?").get(id); if (u) try { syncGame(u); } catch (e) {} }
  if (!quiet) styleSync();
}
if (require.main === module) setInterval(() => expireModels(true), 60e3).unref();
// полное состояние оформления (для игры и для сохранения); сайту — userCos, без моделей привилегий
function cosState(u) {
  expireModels(); let eq = {}; try { eq = JSON.parse(u.cos_eq || "{}"); } catch (e) {} delete eq.badge;
  const rows = db.prepare("SELECT item_id, until FROM cos_own WHERE user_id=? ORDER BY created_at").all(u.id);
  const until = {}; for (const r of rows) if (r.until) until[r.item_id] = r.until;
  // модель привилегии — только у игрока с этой активной привилегией; надевается в игре
  const vipOwn = [...COSM.values()].filter(x => x.cat === "model" && x.vip && u.steamid && vipModelOk(u.steamid, x.vip)).map(x => x.id);
  const own = [...rows.map(r => r.item_id), ...vipOwn];
  if (eq.model && !own.includes(eq.model)) delete eq.model; // срок модели истёк или статус кончился
  wNorm(eq);
  for (const k of Object.keys(eq)) if (k.startsWith("w_") && (!wKeyOk(k) || !own.includes(eq[k]))) delete eq[k];
  // эмоции и танцы — в порядке покупки: номер в списке = номер для бинда в игре (css_e 3)
  const em = rows.map(r => r.item_id).filter(id => (COSM.get(id) || {}).cat === "emote");
  return { own, until, eq, tag: u.cos_tag || "", img: cosImgState(u.steamid), em };
}
const isVipModel = id => !!(COSM.get(id) || {}).vip;
function userCos(u) {
  const c = cosState(u), eq = { ...c.eq };
  if (eq.model && isVipModel(eq.model)) delete eq.model;
  return { ...c, own: c.own.filter(id => !isVipModel(id)), eq };
}

// ---- свои картинки для рейтинга: «Свой фон рейтинга» (подиум) и «Своя полоска» (строка таблицы) ----
// Размер строго как у картинок магазина — сайт сам предлагает обрезать и сжимает в JPEG этого размера.
// Новая картинка ждёт проверки админом: до одобрения её видит только владелец, остальные — без фона.
const COS_IMG = { rbg: { w: 1200, h: 660, item: "rbg_custom" }, rrow: { w: 1400, h: 240, item: "rr_custom" } };
function cosImgState(sid) {
  const o = {}; if (!sid) return o;
  for (const r of db.prepare("SELECT cat, status, at FROM cos_img WHERE sid=?").all(sid)) o[r.cat] = { status: r.status, at: r.at };
  return o;
}
// размер JPEG по маркеру SOF
function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}
// Своя картинка рейтинга — это и есть покупка: за одну оплату игрок ставит одну картинку (она уходит на проверку).
// Сменить её можно только новой покупкой. Поэтому здесь и списываем деньги, и выдаём предмет, и сохраняем картинку.
post("/api/cos/img", ctx => {
  const u = needUser(ctx); rateLimit("cosimg:" + u.id, 10, 3600e3);
  const cat = String(ctx.body.cat || ""), spec = COS_IMG[cat]; if (!spec) bad("Неизвестная картинка");
  const item = COSM.get(spec.item); if (!item) bad("Предмет не найден");
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(ctx.body.data || "")); if (!m) bad("Нужна картинка JPEG");
  const buf = Buffer.from(m[1], "base64"); if (buf.length > 1.5 * 1024 * 1024) bad("Картинка больше 1,5 МБ");
  const sz = jpegSize(buf); if (!sz || sz.w !== spec.w || sz.h !== spec.h) bad(`Нужен размер ${spec.w}×${spec.h}`);
  const balance = tx(db, () => {
    const bal = item.p > 0 ? addMoney(u.id, "rub", -item.p, "shop", "cos:" + item.id, { what: `Оформление: ${item.n}` }) : u.rub;
    if (!db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, item.id))
      db.prepare("INSERT INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, item.id, now());
    db.prepare(`INSERT INTO cos_img(sid, cat, data, status, at) VALUES(?,?,?,'wait',?) ON CONFLICT(sid, cat) DO UPDATE SET data=excluded.data, status='wait', at=excluded.at`).run(u.steamid, cat, m[1], now());
    return bal;
  });
  TOP_CACHE.v = null;
  return { balance, cos: userCos(db.prepare("SELECT * FROM users WHERE id=?").get(u.id)), purchases: userPurchases(u.id) };
});
// /api/av/<хеш>_full.jpg — копия аватара Steam в кэше на диске (качаем один раз, потом отдаём сами)
const AV_DIR = path.join(path.dirname(CFG.db), "avcache");
const AV_WAIT = new Map();
async function avServe(req, res, url) {
  const f = url.pathname.slice(8);
  if (!/^[0-9a-f]{40}(?:_medium|_full)?\.jpg$/.test(f)) { res.writeHead(404); return res.end(); }
  const file = path.join(AV_DIR, f);
  const out = buf => { res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "public, max-age=604800", "content-length": buf.length, "x-content-type-options": "nosniff" }); res.end(req.method === "HEAD" ? undefined : buf); };
  try { return out(fs.readFileSync(file)); } catch (e) {}
  let p = AV_WAIT.get(f);
  if (!p) {
    p = (async () => {
      const r = await fetch("https://avatars.steamstatic.com/" + f, { signal: AbortSignal.timeout(8000) });
      if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "")) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 1024 * 1024) return null;
      try { fs.mkdirSync(AV_DIR, { recursive: true }); fs.writeFileSync(file, buf); } catch (e) {}
      return buf;
    })().catch(() => null).finally(() => AV_WAIT.delete(f));
    AV_WAIT.set(f, p);
  }
  const buf = await p;
  if (!buf) { res.writeHead(404, { "cache-control": "no-store" }); return res.end(); }
  return out(buf);
}

// /api/skin/<id>.png — оригинал картинки скина из Steam (512×384) в кэше на диске. Отдаём со своего домена,
// чтобы «Сборка» могла замерить рамку пушки на холсте (Steam не даёт CORS) и показать её без мыла.
// id — тот же короткий хеш, что у img/sk (skId), берём только картинки скинов из js/data.js.
const SK_DIR = path.join(path.dirname(CFG.db), "skcache");
const SK_WAIT = new Map();
let SK_MAP = null;
function skMap() {
  if (SK_MAP) return SK_MAP;
  SK_MAP = new Map();
  try {
    const vm = require("node:vm"), c = { window: {} }; vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(CFG.staticDir, "js", "data.js"), "utf8") + ";this.W=W", c);
    const skId = h => { let a = 0x811c9dc5, b = 0x5bd1e995; for (let i = 0; i < h.length; i++) { const x = h.charCodeAt(i); a = Math.imul(a ^ x, 16777619) >>> 0; b = Math.imul(b ^ x, 2246822519) >>> 0; } return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0"); };
    for (const w of c.W) for (const sk of w.skins || []) if (sk[6] && !String(sk[6]).startsWith("http")) SK_MAP.set(skId(sk[6]), sk[6]);
  } catch (e) { console.error("skMap", e.message); }
  return SK_MAP;
}
async function skServe(req, res, url) {
  const m = /^\/api\/skin\/([0-9a-f]{16})\.png$/.exec(url.pathname), h = m && skMap().get(m[1]);
  if (!h) { res.writeHead(404); return res.end(); }
  const file = path.join(SK_DIR, m[1] + ".png");
  const out = buf => { res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable", "content-length": buf.length, "x-content-type-options": "nosniff" }); res.end(req.method === "HEAD" ? undefined : buf); };
  try { return out(fs.readFileSync(file)); } catch (e) {}
  let p = SK_WAIT.get(m[1]);
  if (!p) {
    p = (async () => {
      const r = await fetch("https://community.akamai.steamstatic.com/economy/image/" + h + "/512fx384f", { signal: AbortSignal.timeout(10000) });
      if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "")) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 3 * 1024 * 1024) return null;
      try { fs.mkdirSync(SK_DIR, { recursive: true }); fs.writeFileSync(file, buf); } catch (e) {}
      return buf;
    })().catch(() => null).finally(() => SK_WAIT.delete(m[1]));
    SK_WAIT.set(m[1], p);
  }
  const buf = await p;
  if (!buf) { res.writeHead(404, { "cache-control": "no-store" }); return res.end(); }
  return out(buf);
}

function cosImgServe(req, res, url) {
  const sid = String(url.searchParams.get("sid") || ""), cat = String(url.searchParams.get("cat") || "");
  const r = COS_IMG[cat] && /^\d{17}$/.test(sid) ? db.prepare("SELECT data, status FROM cos_img WHERE sid=? AND cat=?").get(sid, cat) : null;
  const me = r && r.status !== "ok" ? sessionUser(req) : null;
  if (!r || (r.status !== "ok" && !(me && (me.steamid === sid || me.role === "admin" || me.role === "owner")))) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "image/jpeg", "cache-control": r.status === "ok" ? "public, max-age=31536000, immutable" : "private, no-store", "x-content-type-options": "nosniff" });
  return res.end(Buffer.from(r.data, "base64"));
}
get("/api/admin/cosimg", ctx => { needAdmin(ctx); return { list: db.prepare("SELECT c.sid, c.cat, c.at, u.name FROM cos_img c LEFT JOIN users u ON u.steamid=c.sid WHERE c.status='wait' ORDER BY c.at").all() }; });
post("/api/admin/cosimg", ctx => {
  needAdmin(ctx);
  const sid = String(ctx.body.sid || ""), cat = String(ctx.body.cat || "");
  if (!COS_IMG[cat] || !/^\d{17}$/.test(sid)) bad("Нет такой картинки");
  if (ctx.body.ok) db.prepare("UPDATE cos_img SET status='ok' WHERE sid=? AND cat=?").run(sid, cat);
  else db.prepare("DELETE FROM cos_img WHERE sid=? AND cat=?").run(sid, cat);
  TOP_CACHE.v = null;
  return { list: db.prepare("SELECT c.sid, c.cat, c.at, u.name FROM cos_img c LEFT JOIN users u ON u.steamid=c.sid WHERE c.status='wait' ORDER BY c.at").all() };
});
function userPurchases(uid) {
  return db.prepare("SELECT delta, meta, created_at FROM ledger WHERE user_id=? AND kind IN('shop','topup','promo') AND cur='rub' ORDER BY id DESC LIMIT 50").all(uid)
    .map(r => { let m = {}; try { m = JSON.parse(r.meta || "{}"); } catch (e) {} return { t: r.created_at, what: String(m.what || "Покупка"), p: -r.delta }; });
}
// кому покупка: себе или другу (SteamID, ссылка или ник)
function giftTo(u, gift) {
  if (gift == null || !String(gift).trim()) return { sid: u.steamid, gname: "" };
  const r = CTL.resolve(gift); if (r.error) bad(r.error);
  if (r.sid === u.steamid) bad("Это твой SteamID — выбери «Себе»");
  return { sid: r.sid, gname: r.name || "Игрок" };
}
// покупка привилегии с баланса; price — цена, зафиксированная при оплате картой
function buyTier(u, { tier, days, sid, gname, price = tierPrice(tier, days) }) {
  const what = `Статус ${tier} на ${days} дней` + (gname ? ` в подарок ${gname}` : "");
  const out = tx(db, () => {
    const balance = addMoney(u.id, "rub", -price, "shop", "tier:" + tier, { what, tier, days, sid });
    const g = CTL.addGrant(sid, tier, days, "shop", gname ? `подарок от ${u.name || "игрока"}` : "покупка", u.name || ("Player" + u.id));
    return { balance, until: g.until, extended: g.extended };
  });
  console.log(`[shop] ${u.name}(${u.id}) ${what} за ${price} ₽`);
  vipSync();
  return { ...out, price, what };
}

// ---------- промокоды (lib/promo.js) ----------
const PROMO = require("./lib/promo").makePromo({ db, tx: fn => tx(db, fn), addMoney, bad, caseByK: k => G.CASE_BY_K.get(k) });
post("/api/promo", ctx => {
  const u = needUser(ctx); rateLimit("promo:" + u.id, 10, 10 * 60e3); // перебирать коды бессмысленно
  const r = PROMO.redeem(u, ctx.body.code), v = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
  if (r.kind !== "pct") console.log(`[promo] ${u.name}(${u.id}) ${r.code}: ${r.what}`);
  return { ...r, tk: v.tk, balance: v.rub, freeCases: freeCases(u.id) };
});
get("/api/admin/promo", ctx => { needAdmin(ctx); return { list: PROMO.list(), cases: G.CASES.filter(c => c.p).map(c => ({ k: c.k, n: c.n })) }; });
post("/api/admin/promo", ctx => {
  const a = needAdmin(ctx), op = ctx.body.op; rateLimit("promoa:" + a.id, 30, 60e3); let code = String(ctx.body.code || "");
  if (op === "create") code = PROMO.create(a, ctx.body); else if (op === "toggle") PROMO.toggle(code, ctx.body.on === true); else if (op === "delete") PROMO.remove(code); else bad("Неизвестное действие");
  console.log(`[admin] ${a.name}(${a.id}) промокод ${op} ${code.toUpperCase().slice(0, 24)}`);
  return { code, list: PROMO.list() };
});

// ---------- оплата картой и СБП (Robokassa, lib/pay.js) ----------
const PAY = require("./lib/pay").makePay({ db, tx: fn => tx(db, fn), env: ENV, addMoney, takePromo: PROMO.take,
  fulfil: (uid, b) => buyTier(db.prepare("SELECT * FROM users WHERE id=?").get(uid), b) });
if (require.main === module && PAY.ready) setInterval(() => PAY.sweep().catch(e => console.error("[pay]", e.message)), 60e3).unref();
post("/api/pay/create", ctx => {
  const u = needUser(ctx); rateLimit("pay:" + u.id, 10, 10 * 60e3);
  if (!PAY.can(u)) bad("Оплата картой пока не подключена", 503);
  if (ctx.body.agree !== true) bad("Нужно принять оферту");
  const email = String(ctx.body.email || "").trim(); if (email.length > 100 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad("Проверь почту — на неё придёт чек");
  if (ctx.body.tier != null) { // сразу привилегия: платёж на её полную цену
    const tier = Object.hasOwn(TIER_P, ctx.body.tier) ? ctx.body.tier : bad("Неизвестный статус");
    const days = Number(ctx.body.days); if (!Object.hasOwn(PERIODS, days)) bad("Срок: 30, 90, 180 или 365 дней");
    const { sid, gname } = giftTo(u, ctx.body.gift), price = tierPrice(tier, days);
    return PAY.create(u, price, `Привилегия ${tier} на ${days} дней`, { tier, days, sid, gname, price }, email);
  }
  const sum = Number(ctx.body.sum); if (!Number.isInteger(sum) || sum < PAY.MIN || sum > PAY.MAX) bad(`Сумма от ${PAY.MIN} до ${PAY.MAX.toLocaleString("ru-RU")} ₽`);
  const promo = ctx.body.promo ? PROMO.bonusFor(u, ctx.body.promo, sum) : null;
  return PAY.create(u, sum, "Пополнение баланса на сайте TASHER", null, email, promo);
});
get("/api/pay/order", ctx => {
  const u = needUser(ctx); rateLimit("payo:" + u.id, 60, 60e3);
  const o = PAY.order(+ctx.query.get("id") || 0, u.id) || bad("Заказ не найден", 404);
  return { state: o.state, sum: o.sum, what: o.what, bonus: o.bonus, buy: !!o.buy, done: !!o.done };
});
// запросы от Robokassa и возврат покупателя: здесь нет ни заголовка x-tasher, ни JSON
async function payRoutes(req, res, url) {
  if (url.pathname === "/pay/result") {
    let q = Object.fromEntries(url.searchParams);
    if (req.method === "POST") q = Object.fromEntries(new URLSearchParams(await readRaw(req, 16 * 1024)));
    const ok = PAY.result(q);
    return ok ? send(res, 200, ok) : send(res, 400, "bad sign");
  }
  const id = String(url.searchParams.get("InvId") || "").replace(/\D/g, "").slice(0, 15);
  if (url.pathname === "/pay/ok" || url.pathname === "/pay/fail") { res.writeHead(303, { location: `/?${url.pathname === "/pay/ok" ? "pay" : "payfail"}=${id || 0}#me`, "cache-control": "no-store" }); return res.end(); }
  return send(res, 404, "Not found");
}
post("/api/shop/tier", ctx => {
  const u = needUser(ctx); rateLimit("shop:" + u.id, 10, 60e3);
  const tier = Object.hasOwn(TIER_P, ctx.body.tier) ? ctx.body.tier : bad("Неизвестный статус");
  const days = Number(ctx.body.days); if (!Object.hasOwn(PERIODS, days)) bad("Срок: 30, 90, 180 или 365 дней");
  const { sid, gname } = giftTo(u, ctx.body.gift);
  const { price, what, ...out } = buyTier(u, { tier, days, sid, gname });
  return { ...out, price, what, statuses: CTL.statuses(), tiers: CTL.tiersOf(u.steamid), purchases: userPurchases(u.id) };
});
// переключить включённую привилегию на другую свою (у прежней время встаёт на паузу); выключить все нельзя
post("/api/tier/switch", ctx => {
  const u = needUser(ctx); rateLimit("tsw:" + u.id, 10, 60e3);
  const r = CTL.switchTier(u.steamid, String(ctx.body.tier || ""));
  if (r.error) bad(r.error, 409);
  vipSync(); styleSync(); TOP_CACHE.v = null;
  return r;
});
post("/api/shop/cos", ctx => {
  const u = needUser(ctx); rateLimit("cos:" + u.id, 30, 60e3);
  const out = (() => {
  const it = COSM.get(String(ctx.body.id || "")); if (!it || !COS_EQ_CATS.includes(it.cat) || it.cat === "tag") bad("Такого предмета нет");
  if (it.previewOnly) bad("Предмет пока доступен только для примерки", 409);
  if (it.v === "img:custom") bad("Загрузи свою картинку кнопкой на карточке — это и есть покупка", 409);
  if (it.vip) bad(`«${it.n}» не продаётся — это модель привилегии ${it.vip}`, 403);
  if (MDL_CATS.includes(it.cat) && !db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) bad("Модели покупаются на срок — выбери срок на карточке", 409);
  if (it.ex && !db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) bad(it.ex === "Крипторынок" ? `«${it.n}» продаётся только на Крипторынке за Хэши` : `«${it.n}» не продаётся — это награда пропуска «${it.ex}», уровень ${it.lv}`);
  return tx(db, () => {
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
    let balance = fresh.rub;
    if (!db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) {
      if (it.p > 0) balance = addMoney(u.id, "rub", -it.p, "shop", "cos:" + it.id, { what: `Оформление: ${it.n}` });
      db.prepare("INSERT INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, it.id, now());
    }
    const eq = cosState(fresh).eq; eq[it.cat] = it.id;
    db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), u.id);
    return { balance, cos: userCos({ ...fresh, cos_eq: JSON.stringify(eq) }), purchases: userPurchases(u.id) };
  });
  })();
  styleSync(); return out;
});
// эмоция или танец в игре — навсегда; ничего не надевается: в игре !e — список купленных, !e <номер> — включить
post("/api/shop/emote", ctx => {
  const u = needUser(ctx); rateLimit("cos:" + u.id, 30, 60e3);
  // танцы временно выключены на проекте (09.12.2026); включить: TASHER_DANCES=1 в окружении сервера
  if (process.env.TASHER_DANCES !== "1") bad("Танцы временно недоступны");
  const it = COSM.get(String(ctx.body.id || "")); if (!it || it.cat !== "emote") bad("Такого танца нет");
  const out = tx(db, () => {
    if (db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) bad(`«${it.n}» уже у тебя`, 409);
    const balance = addMoney(u.id, "rub", -it.p, "shop", "cos:" + it.id, { what: `${it.k === "d" ? "Танец" : "Эмоция"} «${it.n}»` });
    db.prepare("INSERT INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, it.id, now());
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
    return { balance, cos: userCos(fresh), purchases: userPurchases(u.id) };
  });
  console.log(`[shop] ${u.name}(${u.id}) эмоция ${it.v} за ${it.p} ₽`);
  styleSync();
  return out;
});
// модель персонажа или оружия на срок: 7 дней, 30 дней или год; повторная покупка продлевает срок, модель сразу надевается
post("/api/shop/model", ctx => {
  const u = needUser(ctx); rateLimit("mdl:" + u.id, 20, 60e3);
  const it = COSM.get(String(ctx.body.id || "")); if (!it || !MDL_CATS.includes(it.cat)) bad("Такой модели нет");
  if (it.vip) bad(`«${it.n}» не продаётся — это модель привилегии ${it.vip}`, 403);
  if (it.ex === "Крипторынок") bad(`«${it.n}» продаётся только на Крипторынке за Хэши`, 403);
  const days = Number(ctx.body.days); if (!Object.hasOwn(MDL_DAYS, days)) bad("Срок: 7 дней, 30 дней или год");
  expireModels(true);
  const price = mdlPrice(it, days), what = `Модель «${it.n}» на ${days === 365 ? "год" : days + " дней"}`;
  const out = tx(db, () => {
    const own = db.prepare("SELECT until FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id);
    if (own && !own.until) bad(`«${it.n}» у тебя навсегда — продлевать не нужно`, 409);
    const balance = addMoney(u.id, "rub", -price, "shop", "mdl:" + it.id, { what, days });
    const until = Math.max(now(), own ? own.until : 0) + days * 86400e3;
    if (own) db.prepare("UPDATE cos_own SET until=? WHERE user_id=? AND item_id=?").run(until, u.id, it.id);
    else db.prepare("INSERT INTO cos_own(user_id,item_id,created_at,until) VALUES(?,?,?,?)").run(u.id, it.id, now(), until);
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id), eq = cosState(fresh).eq;
    if (W_CATS.includes(it.cat)) for (const s of wSlots(it)) eq[s] = it.id; else eq[it.cat] = it.id;
    db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), u.id);
    return { balance, until, extended: !!own, cos: userCos({ ...fresh, cos_eq: JSON.stringify(eq) }) };
  });
  console.log(`[shop] ${u.name}(${u.id}) ${what} за ${price} ₽`);
  styleSync();
  if (it.cat === "model" || it.cat === "wknife") syncGame(u);
  return { ...out, price, what, purchases: userPurchases(u.id) };
});
// свой тег в чате: латиница и цифры, до 6 символов; каждая смена платная, снять — бесплатно
post("/api/cos/tag", ctx => {
  const u = needUser(ctx); rateLimit("cos:" + u.id, 30, 60e3);
  const it = COSM.get("tag"); if (!it) bad("Тег сейчас недоступен");
  const tag = String(ctx.body.tag == null ? "" : ctx.body.tag).toUpperCase().trim();
  const out = tx(db, () => {
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
    let eq = {}; try { eq = JSON.parse(fresh.cos_eq || "{}"); } catch (e) {}
    if (!tag) bad("Впиши тег");
    if (!/^[A-Z0-9]{1,6}$/.test(tag)) bad("Тег: латинские буквы и цифры, до 6 символов");
    if (tag === fresh.cos_tag) bad("Такой тег уже стоит");
    // теги уникальны: чужой тег игрока, тег клана или название привилегии — «занято»
    if (["VIP", "PREMIUM", "ELITE", "LEGEND", "TITAN", "KING", "ADMIN", "TASHER"].includes(tag)
      || db.prepare("SELECT 1 FROM users WHERE UPPER(cos_tag)=? AND id<>?").get(tag, u.id)
      || db.prepare("SELECT 1 FROM clans WHERE UPPER(tag)=?").get(tag)) bad(`Тег [${tag}] уже занят, выбери другой`);
    const balance = addMoney(u.id, "rub", -it.p, "shop", "cos:tag", { what: `Свой тег в чате [${tag}]` });
    db.prepare("INSERT OR IGNORE INTO cos_own(user_id,item_id,created_at) VALUES(?,?,?)").run(u.id, "tag", now());
    eq.tag = "tag";
    db.prepare("UPDATE users SET cos_tag=?, cos_eq=? WHERE id=?").run(tag, JSON.stringify(eq), u.id);
    return { balance };
  });
  styleSync();
  const u2 = db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
  return { ...out, cos: userCos(u2), purchases: userPurchases(u.id) };
});
function cosEquip(u, catIn, id, game = false) {
  if (typeof catIn === "string" && catIn.startsWith("w_")) { // модель оружия: слот оружия или нож за сторону
    if (!wKeyOk(catIn)) bad("Неверный раздел");
    const eq = cosState(u).eq;
    if (id == null) delete eq[catIn];
    else {
      const it = COSM.get(String(id)); if (!it || !W_CATS.includes(it.cat) || !wSlots(it).includes(catIn)) bad("Такого предмета нет");
      if (!db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) bad("Сначала купи этот предмет", 409);
      eq[catIn] = it.id;
    }
    db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), u.id);
    styleSync();
    if (catIn.startsWith("w_knife")) syncGame(u);
    return { cos: userCos({ ...u, cos_eq: JSON.stringify(eq) }), eq };
  }
  const cat = COS_EQ_CATS.includes(catIn) ? catIn : bad("Неверный раздел");
  const eq = cosState(u).eq;
  if (id == null) delete eq[cat];
  else {
    const it = COSM.get(String(id)); if (!it || it.cat !== cat) bad("Такого предмета нет");
    if (it.vip) { if (!game) bad(`«${it.n}» надевается только в игре: !menu → Игра → Модели`, 403); if (!vipModelOk(u.steamid, it.vip)) bad(`«${it.n}» — модель привилегии ${it.vip}, она доступна, пока ${it.vip} — твоя активная привилегия`, 403); }
    else if (!db.prepare("SELECT 1 FROM cos_own WHERE user_id=? AND item_id=?").get(u.id, it.id)) bad("Сначала купи этот предмет", 409);
    if (it.v === "img:custom" && !db.prepare("SELECT 1 FROM cos_img WHERE sid=? AND cat=?").get(u.steamid, cat)) bad("Сначала загрузи свою картинку", 409);
    eq[cat] = it.id;
  }
  db.prepare("UPDATE users SET cos_eq=? WHERE id=?").run(JSON.stringify(eq), u.id);
  styleSync();
  if (catIn === "model" || catIn === "wknife") syncGame(u); // перчатки при модели; тип ножа при модели ножа
  return { cos: userCos({ ...u, cos_eq: JSON.stringify(eq) }), eq };
}
post("/api/cos/eq", ctx => cosEquip(needUser(ctx), ctx.body.cat, ctx.body.id));

// ---------- банлист, статусы, итоги месяца (публично) ----------
get("/api/bans", () => ({ bans: CTL.listBans() }));
get("/api/statuses", () => ({ statuses: CTL.statuses(), awards: CTL.listAwards() }));

// лента последних выпадений (для блока Live)
let DROPS_CACHE = { t: 0, v: null };
get("/api/drops", () => {
  if (DROPS_CACHE.v && now() - DROPS_CACHE.t < 2000) return DROPS_CACHE.v;
  const rows = db.prepare(`SELECT i.w,i.s,i.r,i.wear,i.st,i.sv,i.sp,i.src,i.src_ref,i.created_at,u.name,u.id uid FROM items i JOIN users u ON u.id=i.user_id
    WHERE i.src IN ('case','upgrade') ORDER BY i.created_at DESC LIMIT 30`).all();
  DROPS_CACHE = { t: now(), v: { drops: rows.map(r => ({ n: r.name || ("Player" + r.uid), w: r.w, s: r.s, r: r.r, wear: r.wear, st: !!r.st, sv: !!r.sv, sp: r.sp || undefined, src: r.src, c: r.src === "case" ? r.src_ref : null, t: r.created_at })) } };
  return DROPS_CACHE.v;
});

// ---------- поддержка ----------
const TOPICS = ["ban", "pay", "bug", "admin", "other"];
const cleanText = (v, max) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, "").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, max);
function ticketsOut(rows, withSid) {
  const q = db.prepare("SELECT staff, body, created_at FROM ticket_msgs WHERE ticket_id=? ORDER BY id");
  return rows.map(t => ({ id: t.id, uid: t.user_id, n: t.name || ("Player" + t.user_id), sid: withSid ? t.steamid : undefined, r: t.topic, subj: t.subj, st: t.state,
    msgs: q.all(t.id).map(m => ({ a: m.staff ? 1 : 0, t: m.body, d: new Date(m.created_at).toISOString() })) }));
}
get("/api/tickets", ctx => {
  const u = needUser(ctx); const all = ctx.query.get("all") === "1";
  if (all && u.role !== "owner") bad("Нет доступа", 403);
  const rows = all ? db.prepare("SELECT t.*, u.name, u.steamid FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.updated_at DESC LIMIT 300").all()
    : db.prepare("SELECT t.*, u.name, u.steamid FROM tickets t JOIN users u ON u.id=t.user_id WHERE t.user_id=? ORDER BY t.updated_at DESC LIMIT 50").all(u.id);
  return { tickets: ticketsOut(rows, all) };
});
post("/api/tickets", ctx => {
  const u = needUser(ctx);
  const topic = TOPICS.includes(ctx.body.r) ? ctx.body.r : bad("Выбери тему обращения");
  const subj = cleanText(ctx.body.subj, 100).replace(/\n/g, " "); if (subj.length < 3) bad("Коротко напиши, что случилось: хотя бы 3 символа");
  const text = cleanText(ctx.body.text, 2500); if (text.length < 10) bad("Опиши проблему подробнее: хотя бы 10 символов");
  rateLimit("tk:" + u.id, 3, 600e3);
  return tx(db, () => {
    const open = db.prepare("SELECT COUNT(*) c FROM tickets WHERE user_id=? AND state<>'closed'").get(u.id).c;
    if (open >= 5) bad("У тебя уже 5 открытых обращений. Дождись ответа или дополни одно из них", 409);
    const id = db.prepare("SELECT COALESCE(MAX(id),1000)+1 v FROM tickets").get().v, t = now();
    db.prepare("INSERT INTO tickets(id,user_id,topic,subj,state,created_at,updated_at) VALUES(?,?,?,?,'wait',?,?)").run(id, u.id, topic, subj, t, t);
    db.prepare("INSERT INTO ticket_msgs(ticket_id,user_id,staff,body,created_at) VALUES(?,?,0,?,?)").run(id, u.id, text, t);
    return { id };
  });
});
post("/api/tickets/reply", ctx => {
  const u = needUser(ctx); rateLimit("tkr:" + u.id, 10, 60e3);
  const text = cleanText(ctx.body.text, 1000); if (text.length < 2) bad("Напиши сообщение");
  const staff = ctx.body.staff === true;
  if (staff && u.role !== "owner") bad("Нет доступа", 403);
  return tx(db, () => {
    const t = db.prepare("SELECT * FROM tickets WHERE id=?").get(Number.isInteger(ctx.body.id) ? ctx.body.id : -1);
    if (!t || (!staff && t.user_id !== u.id)) bad("Обращение не найдено", 404);
    if (t.state === "closed") bad("Тикет закрыт", 409);
    const n = db.prepare("SELECT COUNT(*) c FROM ticket_msgs WHERE ticket_id=?").get(t.id).c; if (n >= 200) bad("В этом обращении слишком много сообщений, создай новое", 409);
    db.prepare("INSERT INTO ticket_msgs(ticket_id,user_id,staff,body,created_at) VALUES(?,?,?,?,?)").run(t.id, u.id, staff ? 1 : 0, text, now());
    db.prepare("UPDATE tickets SET state=?, updated_at=? WHERE id=?").run(staff ? "answered" : "wait", now(), t.id);
    return { ok: true };
  });
});
post("/api/tickets/state", ctx => {
  const u = needUser(ctx); if (u.role !== "owner") bad("Нет доступа", 403);
  const state = ["closed", "wait"].includes(ctx.body.state) ? ctx.body.state : bad("Состояние: closed или wait");
  const r = db.prepare("UPDATE tickets SET state=?, updated_at=? WHERE id=?").run(state, now(), Number.isInteger(ctx.body.id) ? ctx.body.id : -1);
  if (!r.changes) bad("Обращение не найдено", 404);
  return { ok: true };
});

// ---------- админка ----------
get("/api/admin/users", ctx => {
  needAdmin(ctx); const q = String(ctx.query.get("q") || "").trim().slice(0, 64);
  const rows = q ? db.prepare("SELECT * FROM users WHERE name LIKE ? OR steamid=? OR id=? ORDER BY last_login DESC LIMIT 50").all("%" + q.replace(/[%_]/g, "") + "%", q, +q || -1)
    : db.prepare("SELECT * FROM users ORDER BY last_login DESC LIMIT 50").all();
  return { users: rows.map(u => ({ ...pubUser(u), banned: !!u.banned, last: u.last_login })) };
});
post("/api/admin/balance", ctx => {
  const a = needAdmin(ctx);
  const cur = ["rub", "tk", "xp", "hash"].includes(ctx.body.cur) ? ctx.body.cur : bad("Валюта: tk, rub, xp или hash");
  const delta = Math.trunc(+ctx.body.delta); if (!delta || Math.abs(delta) > 1e8) bad("Неверная сумма");
  const reason = String(ctx.body.reason || "").trim().slice(0, 200); if (!reason) bad("Укажи причину");
  const target = db.prepare("SELECT * FROM users WHERE id=? OR steamid=?").get(+ctx.body.user || -1, String(ctx.body.user || ""));
  if (!target) bad("Игрок не найден", 404);
  if (cur === "xp") { // опыт боевого пропуска (2000 = 1 уровень)
    const r = tx(db, () => { const r = PASS.adminXp(target.steamid, delta);
      db.prepare("INSERT INTO ledger(user_id,cur,delta,after,kind,ref,meta,created_at) VALUES(?,?,?,?,?,?,?,?)").run(target.id, "xp", delta, r.xp, "admin", "by:" + a.id, JSON.stringify({ by: a.id, byName: a.name || ("Player" + a.id), reason }), now()); return r; });
    console.log(`[admin] ${a.name}(${a.id}) xp ${delta > 0 ? "+" : ""}${delta} -> ${target.name}(${target.id}): ${reason}`);
    return { user: pubUser(target), pass: r };
  }
  if (cur === "hash") { // Хэши фермы
    const left = tx(db, () => { const v = FARM.adminHash(target.steamid, delta, a.name || ("Player" + a.id), reason);
      db.prepare("INSERT INTO ledger(user_id,cur,delta,after,kind,ref,meta,created_at) VALUES(?,?,?,?,?,?,?,?)").run(target.id, "hash", delta, Math.floor(v), "admin", "by:" + a.id, JSON.stringify({ by: a.id, byName: a.name || ("Player" + a.id), reason }), now()); return v; });
    console.log(`[admin] ${a.name}(${a.id}) hash ${delta > 0 ? "+" : ""}${delta} -> ${target.name}(${target.id}): ${reason}`);
    return { user: pubUser(target), farm: FARM.state(target.steamid), hash: left };
  }
  const after = tx(db, () => addMoney(target.id, cur, delta, "admin", "by:" + a.id, { by: a.id, byName: a.name || ("Player" + a.id), reason }));
  console.log(`[admin] ${a.name}(${a.id}) ${cur} ${delta > 0 ? "+" : ""}${delta} -> ${target.name}(${target.id}): ${reason}`);
  return { user: pubUser({ ...target, [cur]: after }) };
});
post("/api/admin/role", ctx => {
  const a = needAdmin(ctx); if (a.role !== "owner") bad("Роли меняет только владелец", 403);
  const role = ["player", "admin"].includes(ctx.body.role) ? ctx.body.role : bad("Роль: player или admin");
  const target = db.prepare("SELECT * FROM users WHERE id=?").get(+ctx.body.user || -1); if (!target) bad("Игрок не найден", 404);
  if (target.role === "owner") bad("Нельзя менять роль владельца");
  db.prepare("UPDATE users SET role=? WHERE id=?").run(role, target.id);
  return { ok: true };
});
const ctlOut = r => { if (r && r.error) bad(r.error, r.code || 400); return r; };
post("/api/admin/ban", async ctx => { const a = needAdmin(ctx); rateLimit("ban:" + a.id, 20, 60e3); return ctlOut(await CTL.ban(a, ctx.body)); });
post("/api/admin/unban", ctx => { const a = needAdmin(ctx); return ctlOut(CTL.unban(a, ctx.body.id)); });
post("/api/admin/grant", ctx => { const a = needAdmin(ctx); return ctlOut(CTL.grant(a, ctx.body)); });
post("/api/admin/revoke", ctx => { const a = needAdmin(ctx); return ctlOut(CTL.revoke(a, String(ctx.body.sid || ""))); });
const rconOk = () => { if (!CFG.gameServers.length || !CFG.gameRcon) bad("Управление сервером не настроено (нет RCON)", 503); };
get("/api/admin/server", async ctx => {
  needAdmin(ctx); rconOk();
  const si = Math.max(0, Math.min(CFG.gameServers.length - 1, Number(ctx.query.get("srv")) || 0));
  try { return { ...(await CTL.serverInfo(si)), server: (GS || [])[si] || null }; } catch (e) { bad("Сервер не отвечает: " + e.message, 502); }
});
post("/api/admin/server", async ctx => {
  const a = needAdmin(ctx); rconOk(); rateLimit("srv:" + a.id, 20, 60e3);
  let r; try { r = await CTL.serverAct(a, ctx.body); } catch (e) { bad("Сервер не отвечает: " + e.message, 502); }
  return ctlOut(r);
});
get("/api/admin/ledger", ctx => {
  needAdmin(ctx); const uid = +ctx.query.get("user") || 0;
  const rows = uid ? db.prepare("SELECT * FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 100").all(uid) : db.prepare("SELECT * FROM ledger ORDER BY id DESC LIMIT 100").all();
  return { ledger: rows };
});
get("/api/admin/stats", ctx => {
  needAdmin(ctx); const day = now() - 864e5;
  const one = (sql, ...a) => Object.values(db.prepare(sql).get(...a))[0] || 0;
  return {
    users: one("SELECT COUNT(*) FROM users"), users24: one("SELECT COUNT(*) FROM users WHERE created_at>?", day),
    opens24: one("SELECT COALESCE(SUM(n),0) FROM case_opens WHERE created_at>?", day),
    spent24: one("SELECT COALESCE(SUM(price),0) FROM case_opens WHERE created_at>?", day),
    value24: one("SELECT COALESCE(SUM(value),0) FROM case_opens WHERE created_at>?", day),
    tkTotal: one("SELECT COALESCE(SUM(tk),0) FROM users"),
  };
});

// ---------- вход ----------
const safeRet = r => (typeof r === "string" && /^\/(?!\/)[\w\-./#?=&%]*$/.test(r) && r.length < 200) ? r : "/";
async function loginUser(req, res, steamid, ret) {
  const t = now();
  let u = db.prepare("SELECT * FROM users WHERE steamid=?").get(steamid);
  if (u && u.banned) return send(res, 403, "Аккаунт заблокирован");
  const prof = await steam.profile(CFG.steamKey, steamid);
  let banned = false;
  tx(db, () => {
    u = db.prepare("SELECT * FROM users WHERE steamid=?").get(steamid);
    if (u && u.banned) { banned = true; return; }
    if (!u) {
      db.prepare("INSERT INTO users(steamid,name,avatar,role,created_at,last_login) VALUES(?,?,?,?,?,?)").run(steamid, prof ? prof.name : "", prof ? prof.avatar : "", CFG.owners.has(steamid) ? "owner" : "player", t, t);
      u = db.prepare("SELECT * FROM users WHERE steamid=?").get(steamid);
      if (CFG.startTk) addMoney(u.id, "tk", CFG.startTk, "welcome");
      // приз рейтинга, выигранный до регистрации на сайте
      const cp = db.prepare("SELECT rub, note FROM cash_pending WHERE sid=? AND rub>0").get(steamid);
      if (cp) { addMoney(u.id, "rub", cp.rub, "award", "rating", { what: cp.note }); db.prepare("DELETE FROM cash_pending WHERE sid=?").run(steamid); }
    } else {
      db.prepare("UPDATE users SET last_login=?, name=COALESCE(?,name), avatar=COALESCE(?,avatar), role=CASE WHEN ? THEN 'owner' ELSE role END WHERE id=?")
        .run(t, prof ? prof.name : null, prof ? prof.avatar : null, CFG.owners.has(steamid) ? 1 : 0, u.id);
    }
  });
  if (banned) return send(res, 403, "Аккаунт заблокирован");
  if (cookies(req).tpd === PD_VER) addConsent(req, steamid);
  syncGame(u); // при входе обновляем скины в игре (на случай, если база скинов была очищена)
  res.writeHead(302, { location: safeRet(ret), "set-cookie": [startSession(res, req, u.id), `tpd=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0${SECURE ? "; Secure" : ""}`], "cache-control": "no-store" }); res.end();
}
// согласие на обработку ПДн (152-ФЗ, ст. 9): храним редакцию, время, IP и браузер — чтобы подтвердить, что согласие было
const hasConsent = sid => !!db.prepare("SELECT 1 FROM pd_consent WHERE sid=? AND ver=? AND revoked_at IS NULL").get(sid, PD_VER);
function addConsent(req, sid) {
  if (hasConsent(sid)) return;
  db.prepare("INSERT INTO pd_consent(sid,ver,at,ip,ua) VALUES(?,?,?,?,?)").run(sid, PD_VER, now(), clientIp(req), String(req.headers["user-agent"] || "").slice(0, 300));
}
post("/api/consent", ctx => {
  const u = needUser(ctx);
  if (ctx.body.ver !== PD_VER) bad("Обнови страницу: текст согласия изменился");
  if (ctx.body.agree === true) { addConsent(ctx.req, u.steamid); return { ok: true }; }
  // отзыв согласия: отмечаем и выходим из аккаунта; данные удаляются по заявлению в поддержку (срок — 30 дней по ст. 21 152-ФЗ)
  db.prepare("UPDATE pd_consent SET revoked_at=? WHERE sid=? AND revoked_at IS NULL").run(now(), u.steamid);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
  return { ok: true, revoked: true };
});
async function authRoutes(req, res, url) {
  if (url.pathname === "/auth/steam") {
    // галочка согласия на обработку ПДн отмечена на сайте — запоминаем на время входа через Steam
    const h = { location: steam.loginUrl(CFG.site, safeRet(url.searchParams.get("ret") || "/")), "cache-control": "no-store" };
    if (url.searchParams.get("pd") === PD_VER) h["set-cookie"] = `tpd=${PD_VER}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=900${SECURE ? "; Secure" : ""}`;
    res.writeHead(302, h); return res.end(), true;
  }
  if (url.pathname === "/auth/steam/return") {
    rateLimit("login:" + clientIp(req), 20, 60e3);
    let sid = null; try { sid = await steam.verify(CFG.site, url.searchParams); } catch (e) { console.error("steam verify", e.message); }
    if (!sid) { send(res, 400, "Не удалось подтвердить вход через Steam. Попробуй ещё раз."); return true; }
    await loginUser(req, res, sid, url.searchParams.get("ret")); return true;
  }
  if (url.pathname === "/auth/dev" && CFG.devLogin) {
    const sid = String(url.searchParams.get("steamid") || "76561190000000001"); if (!/^\d{17}$/.test(sid)) { send(res, 400, "bad"); return true; }
    await loginUser(req, res, sid, url.searchParams.get("ret")); return true;
  }
  if (url.pathname === "/auth/logout" && req.method === "POST") {
    const tok = cookies(req)[SID]; if (tok) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(tok));
    send(res, 200, { ok: true }, { "set-cookie": `${SID}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE ? "; Secure" : ""}` }); return true;
  }
  return false;
}

// ---------- статика сайта ----------
const MIME = { ".wav": "audio/wav", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".xml": "application/xml; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".mp4": "video/mp4", ".webm": "video/webm" };
const DENY = /^\/(server|tools|\.git|\.github|node_modules)(\/|$)|\/\.[^/]/;
// несуществующий адрес: людям показываем страницу 404 (она же перенаправляет /shop на /#shop), программам — короткий текст
function notFound(req, res) {
  if (!String(req.headers.accept || "").includes("text/html")) return send(res, 404, "Not found");
  fs.readFile(path.join(CFG.staticDir, "404.html"), (e, buf) => {
    if (e) return send(res, 404, "Not found");
    res.writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "content-length": buf.length }); res.end(req.method === "HEAD" ? undefined : buf);
  });
}
function serveStatic(req, res, url) {
  let p; try { p = decodeURIComponent(url.pathname); } catch (e) { return send(res, 400, "bad path"); }
  if (p.includes("\0")) return send(res, 404, "Not found");
  if (DENY.test(p)) return send(res, 404, "Not found");
  p = path.posix.normalize("/" + p); // лишние «/» и «/./» убираем до проверки закрытых папок
  if (DENY.test(p)) return send(res, 404, "Not found");
  if (p.endsWith("/")) p += "index.html";
  if (p === "/index.html") return serveIndex(req, res);
  if (/^\/app-[0-9a-f]{12}\.(css|js)$/.test(p)) return serveApp(req, res, p);
  const file = path.join(CFG.staticDir, p);
  if (!file.startsWith(CFG.staticDir + path.sep)) return send(res, 404, "Not found");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(req, res);
    const ext = path.extname(file).toLowerCase();
    const longCache = url.search.includes("v=") || p.startsWith("/img/sk/");
    const head = { "content-type": MIME[ext] || "application/octet-stream", "cache-control": ext === ".html" ? "no-cache" : longCache ? "public, max-age=31536000, immutable" : "public, max-age=3600", "last-modified": st.mtime.toUTCString() };
    const since = Date.parse(req.headers["if-modified-since"] || "");
    if (since && Math.floor(st.mtimeMs / 1000) * 1000 <= since) { res.writeHead(304, head); return res.end(); }
    // большие текстовые файлы (js, css, json) — сжатыми заранее
    if ([".js", ".css", ".json", ".svg"].includes(ext) && st.size > 1024 && st.size < 4e6 && okBr(req) && !req.headers.range)
      return fs.readFile(file, (e, raw) => e ? send(res, 404, "Not found") : sendText(req, res, p + "|" + st.mtimeMs, raw, head));
    // видео (превью танцев): Safari запрашивает кусками — отвечаем на Range
    const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (rg && (ext === ".mp4" || ext === ".webm" || ext === ".wav")) {
      let a = rg[1] === "" ? st.size - Number(rg[2]) : Number(rg[1]), b = rg[1] !== "" && rg[2] !== "" ? Number(rg[2]) : st.size - 1;
      a = Math.max(0, a); b = Math.min(st.size - 1, b);
      if (a > b) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, "accept-ranges": "bytes", "content-range": `bytes ${a}-${b}/${st.size}`, "content-length": b - a + 1 });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(file, { start: a, end: b }).on("error", () => res.destroy()).pipe(res);
    }
    res.writeHead(200, { ...head, "accept-ranges": "bytes", "content-length": st.size });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
}

// «онлайн на сайте»: кто открывал страницу или обращался к сайту за последние 2 минуты (открытая вкладка опрашивает
// /api/servers раз в 15 секунд). Храним только в памяти хэш IP и время, на диск ничего не пишется.
const SEEN = new Map();
function siteSeen(req) { SEEN.set(sha(clientIp(req) || "?").slice(0, 16), now()); if (SEEN.size > 20000) for (const [k, t] of SEEN) if (now() - t > 120e3) SEEN.delete(k); }
function siteOnline() { const t = now(); let n = 0; for (const [k, v] of SEEN) { if (t - v > 120e3) SEEN.delete(k); else n++; } return n; }
// цифры для главной: игроков за всё время, убийств и часов за месяц, зарегистрировано на сайте (кэш на минуту)
let SITE_ST = { t: 0, v: null };
function siteStats() {
  if (SITE_ST.v && now() - SITE_ST.t < 60e3) return SITE_ST.v;
  const v = { users: db.prepare("SELECT COUNT(*) n FROM users").get().n };
  try {
    v.players = db.prepare("SELECT COUNT(*) n FROM gplayers").get().n;
    const m = db.prepare("SELECT COALESCE(SUM(k),0) k, COALESCE(SUM(pt),0) pt FROM gstats WHERE period=?").get(GL.month(now()));
    v.kills = m.k; v.hours = Math.round(m.pt / 3600);
  } catch (e) {} // журнала игры нет — только регистрации на сайте
  SITE_ST = { t: now(), v }; return v;
}
// главная страница: сервер вписывает в неё данные вошедшего игрока, чтобы сайт сразу открылся в нужном состоянии
let INDEX = { mtime: 0, a: "", b: "" };
// Стили и код лежат в index.html, но отдаём их отдельными файлами /app-<хеш>.css|js: страница с данными игрока меняется
// при каждом заходе, а эти файлы браузер хранит у себя, пока сайт не обновится. Лежат в корне — чтобы работали url(img/…).
const APP = new Map(); // "/app-<хеш>.css" → { buf, type }
function appFile(ext, text) {
  const p = `/app-${sha(text).slice(0, 12)}.${ext}`;
  if (!APP.has(p)) { if (APP.size > 24) APP.clear(); APP.set(p, { buf: Buffer.from(text), type: MIME["." + ext] }); brGet(p, APP.get(p).buf); }
  return p;
}
function splitApp(html) {
  const he = html.indexOf("</head>"); if (he < 0) return html;
  // соседние блоки стилей — в один файл, порядок правил сохраняется
  const head = html.slice(0, he).replace(/(?:<style>[\s\S]*?<\/style>\s*)+/g, m => {
    if (m.length < 20000) return m;
    const p = appFile("css", [...m.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(x => x[1]).join("\n"));
    return `<link rel="stylesheet" href="${p}">\n`;
  });
  let body = html.slice(he);
  const a = body.lastIndexOf("<script>"), z = a < 0 ? -1 : body.indexOf("</script>", a);
  if (z - a > 20000) {
    const p = appFile("js", body.slice(a + 8, z));
    body = body.slice(0, a) + `<script src="${p}">` + body.slice(z);
  }
  return head + body;
}
// сжатие brotli один раз на файл (сильнее, чем gzip на лету), результат — в памяти
const BR = new Map();
function brGet(key, raw) {
  let p = BR.get(key);
  if (!p) {
    if (BR.size > 80) BR.clear();
    const z = require("node:zlib");
    p = new Promise((ok, no) => z.brotliCompress(raw, { params: { [z.constants.BROTLI_PARAM_QUALITY]: 10, [z.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (e, b) => e ? no(e) : ok(b)));
    p.catch(() => BR.delete(key)); BR.set(key, p);
  }
  return p;
}
const okBr = req => /\bbr\b/.test(String(req.headers["accept-encoding"] || ""));
async function sendText(req, res, key, raw, head) {
  let buf = raw; const h = { ...head, vary: "Accept-Encoding" };
  if (okBr(req)) { try { buf = await brGet(key, raw); h["content-encoding"] = "br"; } catch (e) { buf = raw; } }
  res.writeHead(200, { ...h, "content-length": buf.length }); res.end(req.method === "HEAD" ? undefined : buf);
}
function serveApp(req, res, p) {
  if (!APP.size || !APP.has(p)) { try { fs.accessSync(path.join(CFG.staticDir, "index.html")); indexLoad(); } catch (e) {} }
  const f = APP.get(p); if (!f) return send(res, 404, "Not found");
  return sendText(req, res, p, f.buf, { "content-type": f.type, "cache-control": "public, max-age=31536000, immutable" });
}
function indexLoad() {
  const file = path.join(CFG.staticDir, "index.html"), st = fs.statSync(file);
  if (st.mtimeMs !== INDEX.mtime) {
    const html = fs.readFileSync(file, "utf8"); const i = html.indexOf("<head>") + 6;
    INDEX = { mtime: st.mtimeMs, a: html.slice(0, i), b: splitApp(html.slice(i)), tag: sha(html).slice(0, 16) };
  }
}
function serveIndex(req, res) {
  try { indexLoad(); } catch (e) { return send(res, 404, "Not found"); }
  const u = sessionUser(req);
  const data = u ? { user: pubUser(u), tiers: CTL.tiersOf(u.steamid), items: userItems(u.id), loadout: userLoadout(u.id), cos: userCos(u), purchases: userPurchases(u.id), freeCases: freeCases(u.id), wheel: WHEEL.state(u), earn: EARN.today(u.steamid), quests: QUESTS.state(u.steamid), achPaid: (ACH.check(u.steamid), ACH.paid(u.steamid)), achProg: ACH.progress(u.steamid), pass: PASS.state(u.steamid), farm: FARM.state(u.steamid) } : { user: null, quests: QUESTS.state(null), pass: PASS.state(null), farm: FARM.state(null) };
  // джекпот без отметки времени сервера — иначе страница никогда не отдавалась бы из кэша (время сверит первый опрос)
  data.pay = { on: PAY.can(u) || (PAY.ready && !PAY.test && !u), test: PAY.test, min: PAY.MIN, max: PAY.MAX };
  data.owner = CFG.owner; data.pdVer = PD_VER; if (u) data.pdOk = hasConsent(u.steamid);
  data.clans = clansOut(u); { const ev = EVENTS.state(); delete ev.now; data.events = ev; } { const v = JP.view(u); delete v.now; data.jackpot = v; }
  if (GS) data.servers = GS; else if (CFG.gameServers.length) data.servers = []; // опрос ещё не прошёл — страница сама запросит список
  data.bans = CTL.listBans(); data.statuses = CTL.statuses(); data.awards = CTL.listAwards();
  data.site = { ...siteStats(), online: siteOnline() };
  // статистика призёров прошлых месяцев (для их профилей и медалей), даже если в этом месяце они не играли
  if (CFG.gameLogUnit) data.awardsP = [...new Set(data.awards.map(a => a.sid))].slice(0, 60).map(sid => withSkill(STATS.player(sid))).filter(Boolean);
  if (CFG.gameLogUnit) { data.stats = { period: GL.month(now()), players: statsTop(GL.month(now())).slice(0, 100) }; if (u) data.myStats = withSkill(STATS.player(u.steamid)) || null; if (LEAGUES_ENABLED) { data.leagues = SKILL.board(10); if (u) data.mySkill = SKILL.info(u.steamid); } } // UPD: лиги выключены — их данные на страницу не отдаём
  const js = localAv(JSON.stringify(data)).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, "");
  // страница личная: браузер каждый раз сверяется с сервером и не качает её заново, если ничего не изменилось
  const etag = '"' + INDEX.tag + "-" + sha(js).slice(0, 16) + '"';
  const head = { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-cache", vary: "Cookie", etag };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, head); return res.end(); }
  const body = INDEX.a + "<script>window.TSRV=" + js + "</script>" + INDEX.b;
  res.writeHead(200, { ...head, "content-length": Buffer.byteLength(body) });
  res.end(req.method === "HEAD" ? undefined : body);
}

// ---------- сервер ----------
const BIG_BODY = new Set(["/api/clans/create", "/api/clans/edit", "/api/cos/img"]); // картинки клана и свои картинки рейтинга
const SEC_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "x-frame-options": "SAMEORIGIN", "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()" };
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SEC_HEADERS)) res.setHeader(k, v);
  let url; try { url = new URL(req.url, CFG.site); } catch (e) { return send(res, 400, "bad url"); }
  if (url.pathname === "/" || url.pathname.startsWith("/api/")) siteSeen(req);
  try {
    if (url.pathname.startsWith("/auth/")) { if (await authRoutes(req, res, url)) return; return send(res, 404, "Not found"); }
    if (url.pathname.startsWith("/pay/")) return await payRoutes(req, res, url);
    if (url.pathname === "/api/clans/img" && req.method === "GET") return clanImg(req, res, url);
    if (url.pathname === "/api/cos/img" && req.method === "GET") return cosImgServe(req, res, url);
    if (url.pathname.startsWith("/api/av/") && (req.method === "GET" || req.method === "HEAD")) return avServe(req, res, url);
    if (url.pathname.startsWith("/api/skin/") && (req.method === "GET" || req.method === "HEAD")) return skServe(req, res, url);
    if (url.pathname.startsWith("/api/")) {
      const h = (R[req.method] || new Map()).get(url.pathname);
      if (!h) return fail(res, 404, "Нет такого метода");
      if (req.method === "POST") {
        // защита от подделки запросов с чужих сайтов
        if (req.headers["x-tasher"] !== "1") return fail(res, 403, "Запрос отклонён");
        const o = req.headers.origin; if (o && o !== new URL(CFG.site).origin) return fail(res, 403, "Запрос отклонён");
      }
      const ctx = { req, res, url, query: url.searchParams, user: sessionUser(req), body: req.method === "POST" ? await readBody(req, BIG_BODY.has(url.pathname) ? 2 * 1024 * 1024 : undefined) : {} };
      if (ctx.body === null || typeof ctx.body !== "object") ctx.body = {};
      return send(res, 200, await h(ctx));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) return fail(res, e.code, e.message);
    console.error(new Date().toISOString(), req.method, req.url, e);
    return fail(res, 500, "Ошибка сервера, попробуй позже");
  }
});
server.headersTimeout = 15e3; server.requestTimeout = 30e3;
if (require.main === module) {
  try { indexLoad(); } catch (e) {} // стили и код готовим и сжимаем заранее
  server.listen(CFG.port, CFG.host, () => console.log(`TASHER server: ${CFG.site} (слушает ${CFG.host}:${CFG.port}), база ${CFG.db}, сайт из ${CFG.staticDir}, кейсов ${G.CASES.length}, скины в игру: ${CFG.wpCnf ? "включено, раскрасок " + PAINTS_N : "выключено"}, игровых серверов: ${CFG.gameServers.length}, статистика: ${CFG.gameLogUnit ? "из журнала " + CFG.gameLogUnit : "выключена"}`));
  const stop = () => { server.close(() => { try { db.close(); } catch (e) {} process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
}
module.exports = { server, db, CFG, WP, CTL, STATS };
