"use strict";
// Оплата через Robokassa: пополнение баланса и покупка привилегии картой или СБП.
// Деньги зачисляются только по подписанному уведомлению ResultURL (или по сверке через OpStateExt), один раз на заказ.
// Возврат игрока на сайт (SuccessURL) ничего не зачисляет.
const crypto = require("node:crypto");
const PAGE = "https://auth.robokassa.ru/Merchant/Index.aspx";
const STATE = "https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt";
const ALGO = new Set(["md5", "sha256", "sha384", "sha512"]);
const MIN = 50, MAX = 15000;

function makePay({ db, tx, env, addMoney, fulfil, takePromo = () => false, onPaid = () => {}, log = console, now = Date.now, fetchFn = fetch }) {
  const test = env.ROBOKASSA_TEST === "1";
  const login = env.ROBOKASSA_LOGIN || "";
  const p1 = (test ? env.ROBOKASSA_TEST_PASS1 : env.ROBOKASSA_PASS1) || "", p2 = (test ? env.ROBOKASSA_TEST_PASS2 : env.ROBOKASSA_PASS2) || "";
  const algo = (env.ROBOKASSA_HASH || "sha256").toLowerCase();
  const receipt = env.ROBOKASSA_RECEIPT === "1";
  const ready = !!(login && p1 && p2 && p1 !== p2 && ALGO.has(algo));
  const hash = s => crypto.createHash(algo).update(s, "utf8").digest("hex");
  const same = (got, want) => { const a = Buffer.from(String(got || "").toLowerCase()), b = Buffer.from(want); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  // тестовые платежи не стоят денег, поэтому в тестовом режиме оплата видна только администрации
  const can = u => ready && !!u && (!test || ["owner", "admin"].includes(u.role));

  // buy — что купить сразу после оплаты: {tier, days, sid, gname} или null (просто пополнение)
  // promo — {promo, bonus, pct}: сколько рублей добавить сверху, когда деньги придут
  function create(u, sum, what, buy, email, promo) {
    const id = Number(db.prepare("INSERT INTO pay_orders(user_id,sum,what,buy,test,state,created_at,next_check,promo,bonus) VALUES(?,?,?,?,?,'new',?,?,?,?)")
      .run(u.id, sum, what, buy ? JSON.stringify(buy) : null, test ? 1 : 0, now(), now() + 5 * 60e3, promo ? promo.promo : null, promo ? promo.bonus : 0).lastInsertRowid);
    const out = sum.toFixed(2), f = { MerchantLogin: login, OutSum: out, InvId: String(id), Description: what.replace(/[^\p{L}\p{N} .,()\-]/gu, "").slice(0, 100), Culture: "ru", Encoding: "utf-8" };
    let sig = `${login}:${out}:${id}`;
    if (receipt) { f.Receipt = encodeURIComponent(JSON.stringify({ items: [{ name: f.Description, quantity: 1, sum, payment_method: "full_payment", payment_object: "service", tax: "none" }] })); sig += ":" + f.Receipt; }
    f.SignatureValue = hash(sig + ":" + p1);
    if (email) f.Email = email;
    if (test) f.IsTest = "1";
    return { id, url: PAGE, fields: f };
  }

  // зачисление: заказ переходит в paid ровно один раз, поэтому повторное уведомление ничего не добавит
  function settle(id, via) {
    const r = tx(() => {
      const o = db.prepare("SELECT * FROM pay_orders WHERE id=?").get(id);
      if (!o || o.state !== "new") return null;
      db.prepare("UPDATE pay_orders SET state='paid', paid_at=?, via=? WHERE id=? AND state='new'").run(now(), via, id);
      addMoney(o.user_id, "rub", o.sum, "topup", "pay:" + id, { what: "Пополнение баланса", order: id, ...(o.test ? { test: 1 } : {}) });
      // бонус по промокоду — один раз на игрока, даже если он создал несколько заказов с одним кодом
      if (o.promo && o.bonus > 0) { if (takePromo(o.promo, o.user_id)) addMoney(o.user_id, "rub", o.bonus, "promo", "pay:" + id, { what: `Бонус по промокоду ${o.promo}`, order: id }); else { o.bonus = 0; db.prepare("UPDATE pay_orders SET bonus=0 WHERE id=?").run(id); } }
      return o;
    });
    if (!r) return false;
    log.log(`[pay] заказ ${id}: +${r.sum} ₽ ${r.bonus ? `+ бонус ${r.bonus} ₽ ` : ""}игроку ${r.user_id} (${via}${r.test ? ", тест" : ""})`);
    // покупка — отдельной транзакцией: если она не прошла, деньги остаются на балансе
    if (r.buy) try { fulfil(r.user_id, JSON.parse(r.buy)); db.prepare("UPDATE pay_orders SET done=1 WHERE id=?").run(id); } catch (e) { log.error(`[pay] заказ ${id}: деньги на балансе, покупка не прошла:`, e.message); }
    try { onPaid(r); } catch (e) { log.error("[pay]", e.message); }
    return true;
  }

  // уведомление Robokassa. Возвращает текст ответа или null — тогда уведомление отклонено
  function result(q) {
    if (!ready) return null;
    const out = String(q.OutSum || ""), id = String(q.InvId || "");
    if (!/^\d{1,9}(\.\d{1,6})?$/.test(out) || !/^\d{1,15}$/.test(id)) return null;
    const shp = Object.keys(q).filter(k => /^shp_/i.test(k)).sort().map(k => `:${k}=${q[k]}`).join("");
    if (!same(q.SignatureValue, hash(`${out}:${id}:${p2}${shp}`))) { log.error(`[pay] заказ ${id}: неверная подпись уведомления`); return null; }
    const o = db.prepare("SELECT sum, test FROM pay_orders WHERE id=?").get(+id);
    if (!o || !!o.test !== test || Math.round(+out * 100) !== o.sum * 100) { log.error(`[pay] заказ ${id}: не найден или сумма ${out} не совпала`); return null; }
    settle(+id, "уведомление");
    return "OK" + id;
  }

  // сверка: если уведомление потерялось, спрашиваем состояние сами (5 мин, 10, 20 … около 3,5 суток). В тестовом режиме метод не работает
  async function check(o) {
    db.prepare("UPDATE pay_orders SET tries=tries+1, next_check=? WHERE id=?").run(now() + 5 * 60e3 * 2 ** (o.tries + 1), o.id);
    const r = await fetchFn(`${STATE}?${new URLSearchParams({ MerchantLogin: login, InvoiceID: String(o.id), Signature: hash(`${login}:${o.id}:${p2}`) })}`, { signal: AbortSignal.timeout(10e3) });
    const x = await r.text(), code = (x.match(/<Result>[\s\S]*?<Code>(\d+)<\/Code>/) || [])[1], st = (x.match(/<State>[\s\S]*?<Code>(\d+)<\/Code>/) || [])[1], sum = (x.match(/<OutSum>([\d.]+)<\/OutSum>/) || [])[1];
    if (code !== "0" || st !== "100") return false;
    if (Math.round(+sum * 100) !== o.sum * 100) { log.error(`[pay] заказ ${o.id}: оплачен, но сумма ${sum} не совпала с ${o.sum} — проверь в кабинете Robokassa`); return false; }
    return settle(o.id, "сверка");
  }
  async function sweep() {
    if (!ready || test) return;
    for (const o of db.prepare("SELECT * FROM pay_orders WHERE state='new' AND test=0 AND tries<10 AND next_check<? ORDER BY next_check LIMIT 20").all(now()))
      try { await check(o); } catch (e) { log.error(`[pay] сверка заказа ${o.id}:`, e.message); }
  }
  const order = (id, uid) => db.prepare("SELECT id, sum, what, buy, state, done, bonus FROM pay_orders WHERE id=? AND user_id=?").get(id, uid);
  return { ready, test, can, create, result, sweep, order, MIN, MAX };
}
module.exports = { makePay };
