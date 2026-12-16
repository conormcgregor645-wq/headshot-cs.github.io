// Тестовые (ненастоящие) кланы и игроки — посмотреть, как выглядят вкладки «Кланы», «Рейтинг» и топ Хэша.
//   node demo-data.js on   — добавить 10 кланов (с аватарками и обложками) и 40 игроков, у 15 — очки в рейтинге и Хэш за месяц
//   node demo-data.js off  — убрать всё тестовое (по SteamID 7656119000000xxxx — таких настоящих аккаунтов нет)
// Перед концом месяца обязательно выключи: иначе тестовые игроки займут призовые места.
"use strict";
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const DB = process.env.DB_PATH || path.join(__dirname, "..", "var", "tasher.db");
const SITE = (process.env.SITE_URL || "https://tashercs.ru").replace(/\/$/, "");
const IMG = path.join(__dirname, "..", "..", "img", "demo");
const PRE = "7656119000000", sidOf = i => PRE + String(i).padStart(4, "0");
const db = new DatabaseSync(DB); db.exec("PRAGMA busy_timeout=5000");
const month = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 7);
const has = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

function off() {
  const ids = db.prepare("SELECT id FROM users WHERE steamid LIKE ?").all(PRE + "%").map(r => r.id);
  const q = a => a.map(() => "?").join(",") || "NULL";
  const clans = ids.length ? db.prepare(`SELECT id FROM clans WHERE leader_id IN (${q(ids)})`).all(...ids).map(r => r.id) : [];
  db.exec("BEGIN");
  for (const t of ["clan_members", "clan_apps", "clan_log"]) if (clans.length) db.prepare(`DELETE FROM ${t} WHERE clan_id IN (${q(clans)})`).run(...clans);
  if (clans.length) db.prepare(`DELETE FROM clans WHERE id IN (${q(clans)})`).run(...clans);
  for (const t of ["gstats", "gplayers", "gweapons", "farm_month", "farm"]) if (has(t)) db.prepare(`DELETE FROM ${t} WHERE sid LIKE ?`).run(PRE + "%");
  if (ids.length) { db.prepare(`DELETE FROM clan_members WHERE user_id IN (${q(ids)})`).run(...ids); db.prepare(`DELETE FROM clan_apps WHERE user_id IN (${q(ids)})`).run(...ids);
    db.prepare(`DELETE FROM users WHERE id IN (${q(ids)})`).run(...ids); }
  db.exec("COMMIT");
  return { users: ids.length, clans: clans.length };
}

const NICKS = ["s1mpleFan", "Krasavchik", "Zheka_AWP", "NightOwl", "deagle_god", "Ментос", "Baba_Yaga", "HS_only", "lime_rush", "Kotик", "Пельмень", "flick3r",
  "SilentStep", "Вася_Клатч", "ez4ence", "Rush_B_Bro", "SmokeKing", "Gl0ck18", "Ледокол", "PinkPanther", "Тапок", "sprayNpray", "ninja_def", "Олежа",
  "Snowball", "Мираж_навсегда", "AK_Maniac", "Бублик", "zxc_mid", "eco_round", "Фонарик", "toxic_no", "Kit_Kat", "Медведь", "one_tap", "Шашлык",
  "Ghost_T", "Пиксель", "fragmaster", "Чайник"];

function on() {
  const r = off(), t = Date.now(), mon = month(t);
  const clans = JSON.parse(fs.readFileSync(path.join(__dirname, "demo-clans.json"), "utf8"));
  const b64 = f => "data:image/webp;base64," + fs.readFileSync(path.join(IMG, f)).toString("base64");
  db.exec("BEGIN");
  const addU = db.prepare("INSERT INTO users(steamid,name,avatar,created_at,last_login) VALUES(?,?,?,?,?)");
  const uid = [];
  for (let i = 1; i <= 40; i++) uid[i] = Number(addU.run(sidOf(i), NICKS[i - 1], `${SITE}/img/demo/p${String(i).padStart(2, "0")}.webp`, t - i * 86400e3, t - i * 3600e3).lastInsertRowid);
  // рейтинг месяца и Хэш — у первых 15
  const gp = db.prepare("INSERT INTO gplayers(sid,name,first_seen,last_seen) VALUES(?,?,?,?)");
  const gs = db.prepare("INSERT INTO gstats(sid,period,k,d,hs,a,pl,df,rw,rp,pt,rpt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
  const gw = db.prepare("INSERT INTO gweapons(sid,w,k) VALUES(?,?,?)");
  const fm = has("farm_month") ? db.prepare("INSERT INTO farm_month(sid,month,h) VALUES(?,?,?)") : null;
  for (let i = 1; i <= 15; i++) {
    const s = sidOf(i), k = 620 - i * 33, d = Math.round(k * (0.55 + i * 0.04)), hs = Math.round(k * 0.48), a = Math.round(k * 0.2), rw = 90 - i * 4;
    const pts = Math.max(0, k * 2 + hs + a + rw - d * 3 + 900 - i * 40);
    gp.run(s, NICKS[i - 1], t - 30 * 86400e3, t - i * 3600e3);
    for (const per of [mon, "all"]) gs.run(s, per, k, d, hs, a, 3, 2, rw, rw * 2, (40 - i) * 3600, pts);
    for (const [w, n] of [["ak47", Math.round(k * .4)], ["m4a1_silencer", Math.round(k * .25)], ["awp", Math.round(k * .2)], ["deagle", Math.round(k * .1)]]) gw.run(s, w, n);
    if (fm) fm.run(s, mon, Math.round((2400 - i * 140) * 10) / 10);
  }
  // кланы: лидер + участники (в каждом 1–2 игрока из рейтинга)
  const addC = db.prepare("INSERT INTO clans(name,tag,color,emb,descr,ava,cover,leader_id,slots,bank,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  const addM = db.prepare("INSERT INTO clan_members(user_id,clan_id,joined_at) VALUES(?,?,?)");
  let next = 16;
  clans.forEach((c, i) => {
    const n = i + 1, f = String(n).padStart(2, "0");
    const ms = [n <= 15 ? n : null, n + 10 <= 15 ? n + 10 : null].filter(Boolean);
    while (ms.length < 3 + (n % 3) && next <= 40) ms.push(next++);
    const cid = Number(addC.run(c.n, c.t, c.c, c.e, c.d, b64(`clan${f}_ava.webp`), b64(`clan${f}_cover.webp`), uid[ms[0]], 30, 5000 - n * 300, t - n * 5 * 86400e3).lastInsertRowid);
    ms.forEach((m, j) => addM.run(uid[m], cid, t - n * 5 * 86400e3 + j * 3600e3));
  });
  db.exec("COMMIT");
  return { removedBefore: r, users: 40, rating: 15, clans: clans.length };
}

const mode = process.argv[2];
if (mode === "on") console.log("Тестовые данные добавлены:", JSON.stringify(on()));
else if (mode === "off") console.log("Тестовые данные убраны:", JSON.stringify(off()));
else { console.log("используй: node demo-data.js on | off"); process.exit(1); }
