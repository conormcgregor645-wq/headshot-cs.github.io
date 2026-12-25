"use strict";
// Проверка оплаты (Robokassa): node test/pay.js — подписи, сумма, зачисление один раз, покупка после оплаты, сверка, тестовый режим
const { spawn } = require("node:child_process"), crypto = require("node:crypto"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const DB = require("../lib/db"), { makePay } = require("../lib/pay"), { makePromo } = require("../lib/promo");
const h = s => crypto.createHash("sha256").update(s).digest("hex");
let bad = 0; const ok = (c, t) => { console.log(c ? "  ok  " + t : "  ОШИБКА  " + t); if (!c) bad++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasher-pay-"));
const quiet = { log() {}, error() {} };

async function unit() {
  const db = DB.open(path.join(dir, "u.db"));
  db.prepare("INSERT INTO users(steamid,name,role,created_at,last_login) VALUES('76561190000000001','a','player',0,0)").run();
  const u = db.prepare("SELECT * FROM users").get(), rub = () => db.prepare("SELECT rub FROM users").get().rub;
  const addMoney = (id, c, d) => db.prepare("UPDATE users SET rub=rub+? WHERE id=?").run(d, id);
  let T = 1e12, xml = "", asked = "";
  const mk = env => makePay({ db, tx: f => DB.tx(db, f), env, addMoney, fulfil: () => { throw new Error("нет"); }, log: quiet, now: () => T, fetchFn: async url => { asked = url; return { text: async () => xml }; } });
  const E = { ROBOKASSA_LOGIN: "shop", ROBOKASSA_PASS1: "p1", ROBOKASSA_PASS2: "p2", ROBOKASSA_TEST_PASS1: "t1", ROBOKASSA_TEST_PASS2: "t2" };
  ok(!mk({}).ready && !mk({ ...E, ROBOKASSA_PASS2: "" }).ready, "без настроек оплата выключена");
  const P = mk(E), o = P.create(u, 300, "Пополнение", null, "a@b.ru");
  ok(o.fields.SignatureValue === h(`shop:300.00:${o.id}:p1`) && !o.fields.IsTest, "подпись заказа");
  const n = (sum, p, id = o.id) => ({ OutSum: sum, InvId: String(id), SignatureValue: h(`${sum}:${id}:${p}`).toUpperCase() });
  ok(P.result(n("300.000000", "p1")) === null && P.result(n("300.000000", "t2")) === null && rub() === 0, "чужая подпись отклонена");
  ok(P.result(n("1.000000", "p2")) === null && rub() === 0, "другая сумма отклонена");
  ok(P.result(n("300.000000", "p2")) === "OK" + o.id && rub() === 300, "верное уведомление зачисляет деньги");
  ok(P.result(n("300.000000", "p2")) === "OK" + o.id && rub() === 300, "повтор уведомления ничего не добавляет");
  ok(P.result(n("300.000000", "p2", 999)) === null, "неизвестный заказ отклонён");
  const b = P.create(u, 100, "Привилегия", { tier: "X" }, ""); P.result(n("100.000000", "p2", b.id));
  ok(rub() === 400 && P.order(b.id, u.id).done === 0, "покупка не прошла — деньги остались на балансе");
  // потерянное уведомление
  const s = P.create(u, 500, "Пополнение", null, ""); const X = (st, sum) => `<OperationStateResponse><Result><Code>0</Code></Result><State><Code>${st}</Code></State><Info><OutSum>${sum}</OutSum></Info></OperationStateResponse>`;
  xml = X(100, "500.000000"); await P.sweep(); ok(asked === "" && rub() === 400, "сверка не раньше чем через 5 минут");
  T += 6 * 60e3; xml = X(5, "500.000000"); await P.sweep(); ok(asked.includes("Signature=" + h(`shop:${s.id}:p2`)) && rub() === 400, "неоплаченный заказ не зачисляется");
  T += 11 * 60e3; xml = X(100, "5.000000"); await P.sweep(); ok(rub() === 400, "сверка: чужая сумма не зачисляется");
  T += 60 * 60e3; xml = X(100, "500.000000"); await P.sweep(); ok(rub() === 900, "сверка зачисляет потерянный платёж");
  await P.sweep(); P.result(n("500.000000", "p2", s.id)); ok(rub() === 900, "после сверки уведомление не зачисляет второй раз");
  // промокоды
  { const er = (m => { throw new Error(m); }), no = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } }, got = {};
    const M = makePromo({ db, tx: f => DB.tx(db, f), addMoney: (id, c, d) => { got[c] = (got[c] || 0) + d; if (c === "rub") addMoney(id, c, d); }, bad: er, caseByK: k => k === "pistol" ? { k, n: "Пистолетный", p: 3000 } : null, now: () => T });
    const PP = makePay({ db, tx: f => DB.tx(db, f), env: E, addMoney, takePromo: M.take, fulfil() {}, log: quiet, now: () => T }), a = { id: 1, name: "adm" }, u2 = { id: 77 };
    ok(/^[A-Z0-9]{8}$/.test(M.create(a, { kind: "tk", val: 10, max: 1 })), "код придумывается сам");
    M.create(a, { kind: "pct", val: 15, max: 5, min: 200, code: "tg-15" }); M.create(a, { kind: "tk", val: 500, max: 1, code: "COINS" }); M.create(a, { kind: "case", val: 2, k: "pistol", max: 9, days: 1, code: "CASE" });
    ok(no(() => M.create(a, { kind: "tk", val: 5, max: 5, code: "coins" }), /уже есть/) && no(() => M.create(a, { kind: "pct", val: 101, max: 5 }), /от 1 до 100/) && no(() => M.create(a, { kind: "rub", val: 1.5, max: 5 }), /Значение/), "неверные промокоды не создаются");
    ok(M.redeem(u, " coins ").kind === "tk" && got.tk === 500 && no(() => M.redeem(u, "COINS"), /уже использовал/) && no(() => M.redeem(u2, "COINS"), /разобрали/), "подарок выдаётся один раз, лимит активаций работает");
    M.redeem(u, "CASE"); ok(db.prepare("SELECT n FROM case_free WHERE k='pistol'").get().n === 2, "кейсы по промокоду"); T += 2 * 864e5; ok(no(() => M.redeem(u2, "CASE"), /Срок/), "срок промокода");
    ok(no(() => M.bonusFor(u, "TG-15", 100), /от 200/) && M.redeem(u, "TG-15").val === 15, "процент: минимальная сумма, проверка не тратит код");
    const w0 = rub(), mkO = () => PP.create(u, 333, "x", null, "", M.bonusFor(u, "TG-15", 333)), o1 = mkO(), o2 = mkO();
    ok(rub() === w0, "до оплаты бонуса нет"); PP.result(n("333.00", "p2", o1.id)); PP.result(n("333.00", "p2", o1.id)); ok(rub() === w0 + 333 + 49, "бонус 15% приходит вместе с платежом, один раз");
    PP.result(n("333.00", "p2", o2.id)); ok(rub() === w0 + 666 + 49 && PP.order(o2.id, u.id).bonus === 0, "второй заказ с тем же кодом — без бонуса");
    ok(no(() => M.remove("COINS"), /только выключить/) && (M.toggle("TG-15", false), no(() => M.redeem(u2, "TG-15"), /нет/)), "использованный код не удалить, выключенный не работает");
    db.prepare("UPDATE users SET rub=900").run(); }
  // тестовый режим
  const Q = mk({ ...E, ROBOKASSA_TEST: "1" }), live = P.create(u, 700, "x", null, ""), t = Q.create(u, 50, "x", null, "");
  ok(!Q.can(u) && Q.can({ role: "owner" }) && !Q.can(null), "тестовую оплату видит только администрация");
  ok(t.fields.IsTest === "1" && Q.result(n("700.000000", "t2", live.id)) === null && P.result(n("50.000000", "p2", t.id)) === null && rub() === 900, "тест и бой не смешиваются");
  const R = mk({ ...E, ROBOKASSA_RECEIPT: "1" }).create(u, 90, "Привилегия KING", null, "");
  ok(R.fields.SignatureValue === h(`shop:90.00:${R.id}:${R.fields.Receipt}:p1`) && JSON.parse(decodeURIComponent(R.fields.Receipt)).items[0].sum === 90, "состав чека входит в подпись");
  db.close();
}

async function http() {
  const PORT = 8193, B = "http://localhost:" + PORT;
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><head><title>t</title></head><body></body></html>");
  const p = spawn(process.execPath, [path.join(__dirname, "../app.js")], { env: { ...process.env, PORT, SITE_URL: B, DB_PATH: path.join(dir, "h.db"), STATIC_DIR: dir, DEV_LOGIN: "1", ROBOKASSA_LOGIN: "shop", ROBOKASSA_PASS1: "p1", ROBOKASSA_PASS2: "p2" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(B + "/api/health"); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const r = await fetch(B + "/auth/dev?steamid=76561190000000005", { redirect: "manual" }), ck = r.headers.getSetCookie().map(x => x.split(";")[0]).join("; ");
    const api = async (u, b) => { const r = await fetch(B + u, { method: b ? "POST" : "GET", headers: { cookie: ck, "x-tasher": "1", "content-type": "application/json" }, body: b && JSON.stringify(b) }); return { s: r.status, d: await r.json() }; };
    ok((await api("/api/pay/create", { sum: 300, email: "a@b.ru" })).s === 400, "без согласия с офертой заказа нет");
    ok((await api("/api/pay/create", { sum: 1, email: "a@b.ru", agree: true })).s === 400 && (await api("/api/pay/create", { sum: 99.5, email: "a@b.ru", agree: true })).s === 400, "неверная сумма отклонена");
    const o = (await api("/api/pay/create", { tier: "ELITE", days: 30, email: "a@b.ru", agree: true })).d, sum = o.fields.OutSum;
    const send = sig => fetch(B + "/pay/result", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ OutSum: sum, InvId: o.id, SignatureValue: sig }) });
    ok((await send("0".repeat(64))).status === 400 && (await api("/api/pay/order?id=" + o.id)).d.state === "new", "поддельное уведомление отклонено");
    const g = await send(h(`${sum}:${o.id}:p2`)); ok(g.status === 200 && await g.text() === "OK" + o.id, "ответ Robokassa: OK и номер заказа");
    const me = (await api("/api/me")).d;
    ok(me.user.balance === 0 && me.tiers.some(x => x.t === "ELITE") && me.purchases.length === 2, "привилегия выдана сразу после оплаты, история записана");
    ok((await api("/api/pay/order?id=" + o.id)).d.done === true, "заказ выполнен");
    const x = await fetch(B + "/pay/ok?InvId=" + o.id, { redirect: "manual" }); ok(x.status === 303 && x.headers.get("location") === `/?pay=${o.id}#me`, "возврат на сайт");
    const o2 = (await fetch(B + "/auth/dev?steamid=76561190000000006", { redirect: "manual" })).headers.getSetCookie().map(x => x.split(";")[0]).join("; ");
    ok((await fetch(B + "/api/pay/order?id=" + o.id, { headers: { cookie: o2 } })).status === 404, "чужой заказ не виден");
  } finally { p.kill(); }
}
(async () => { try { await unit(); await http(); } catch (e) { console.error(e); bad++; } fs.rmSync(dir, { recursive: true, force: true }); console.log(bad ? "ОШИБОК: " + bad : "Оплата: все проверки пройдены"); process.exit(bad ? 1 : 0); })();
