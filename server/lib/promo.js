"use strict";
// Промокоды: создаёт администрация, раздаём в Телеграме. Один код — один раз на аккаунт.
// kind: pct — +val% к пополнению картой (бонус начисляется вместе с платежом), tk — TasherCoins, rub — рубли на баланс, case — val кейсов k.
const crypto = require("node:crypto");
const LIM = { pct: 100, tk: 1000000, rub: 10000, case: 20 };
const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // без похожих знаков
const norm = s => String(s == null ? "" : s).trim().toUpperCase();

function makePromo({ db, tx, addMoney, bad, caseByK, now = Date.now }) {
  const get = c => db.prepare("SELECT * FROM promo WHERE code=?").get(c);
  const what = p => p.kind === "pct" ? `+${p.val}% к пополнению` : p.kind === "tk" ? `${p.val.toLocaleString("ru-RU")} TasherCoins` : p.kind === "rub" ? `${p.val.toLocaleString("ru-RU")} ₽ на баланс`
    : `Кейс «${(caseByK(p.k) || { n: p.k }).n}»${p.val > 1 ? ` ×${p.val}` : ""}`;
  // код годится этому игроку? Все отказы — с понятной причиной
  function check(u, raw) {
    const code = norm(raw); if (!/^[A-Z0-9_-]{4,24}$/.test(code)) bad("Такого промокода нет");
    const p = get(code); if (!p || !p.active) bad("Такого промокода нет");
    if (p.until && p.until <= now()) bad("Срок промокода закончился");
    if (db.prepare("SELECT 1 FROM promo_use WHERE code=? AND user_id=?").get(code, u.id)) bad("Ты уже использовал этот промокод");
    if (p.used >= p.max) bad("Промокод уже разобрали");
    return p;
  }
  // отметить использование (внутри транзакции); false — этот игрок код уже использовал
  function take(code, uid) {
    if (!db.prepare("INSERT OR IGNORE INTO promo_use(code,user_id,t) VALUES(?,?,?)").run(code, uid, now()).changes) return false;
    db.prepare("UPDATE promo SET used=used+1 WHERE code=?").run(code); return true;
  }
  // активировать: подарок выдаётся сразу, а «% к пополнению» только проверяется — он сработает при оплате
  function redeem(u, raw) {
    return tx(() => {
      const p = check(u, raw), w = what(p);
      if (p.kind === "pct") return { kind: "pct", code: p.code, val: p.val, min: p.min, what: w };
      if (!take(p.code, u.id)) bad("Ты уже использовал этот промокод");
      const meta = { what: `Промокод ${p.code}: ${w}` };
      if (p.kind === "case") db.prepare("INSERT INTO case_free(user_id,k,n) VALUES(?,?,?) ON CONFLICT(user_id,k) DO UPDATE SET n=n+excluded.n").run(u.id, p.k, p.val);
      else addMoney(u.id, p.kind, p.val, "promo", "promo:" + p.code, meta);
      return { kind: p.kind, code: p.code, val: p.val, what: w };
    });
  }
  // бонус к платежу: фиксируется в заказе, поэтому после оплаты придёт ровно то, что игрок видел
  function bonusFor(u, raw, sum) {
    const p = check(u, raw); if (p.kind !== "pct") bad("Этот промокод активируется сразу, без пополнения");
    if (sum < p.min) bad(`Промокод действует от ${p.min} ₽`);
    return { promo: p.code, bonus: Math.floor(sum * p.val / 100), pct: p.val };
  }
  function create(a, b) {
    const kind = Object.hasOwn(LIM, b.kind) ? b.kind : bad("Выбери, что даёт промокод");
    const int = (v, lo, hi, msg) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) bad(msg); return n; };
    const val = int(b.val, 1, LIM[kind], `Значение: от 1 до ${LIM[kind].toLocaleString("ru-RU")}`), max = int(b.max, 1, 100000, "Активаций: от 1 до 100 000");
    const min = kind === "pct" ? int(b.min || 0, 0, 15000, "Минимальная сумма: до 15 000 ₽") : 0, days = int(b.days || 0, 0, 365, "Срок: до 365 дней");
    let k = null; if (kind === "case") { const c = caseByK(String(b.k || "")); if (!c || !c.p) bad("Выбери кейс"); k = c.k; }
    let code = norm(b.code); if (!code) do code = Array.from({ length: 8 }, () => ABC[crypto.randomInt(ABC.length)]).join(""); while (get(code));
    if (!/^[A-Z0-9_-]{4,24}$/.test(code)) bad("Код: 4–24 знака, латиница, цифры, - и _");
    if (get(code)) bad("Такой код уже есть");
    db.prepare("INSERT INTO promo(code,kind,val,k,min,max,until,by_name,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(code, kind, val, k, min, max, days ? now() + days * 864e5 : 0, a.name || "Player" + a.id, now());
    return code;
  }
  const list = () => db.prepare("SELECT * FROM promo ORDER BY created_at DESC, code LIMIT 200").all().map(p => ({ code: p.code, what: what(p), min: p.min, used: p.used, max: p.max, until: p.until, on: !!p.active, by: p.by_name }));
  const toggle = (code, on) => { if (!db.prepare("UPDATE promo SET active=? WHERE code=?").run(on ? 1 : 0, norm(code)).changes) bad("Такого промокода нет", 404); };
  // использованный код не удаляем, а выключаем: иначе его можно было бы создать и активировать снова
  function remove(code) { const p = get(norm(code)); if (!p) bad("Такого промокода нет", 404); if (p.used) bad("Код уже активировали, его можно только выключить"); db.prepare("DELETE FROM promo WHERE code=?").run(p.code); }
  return { redeem, bonusFor, take, create, list, toggle, remove };
}
module.exports = { makePromo };
