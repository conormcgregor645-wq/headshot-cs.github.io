"use strict";
// База данных: встроенный в Node.js SQLite, один файл.
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

function open(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
  `);
  const ver = +((db.prepare("SELECT v FROM meta WHERE k='schema'").get() || {}).v || 0);
  const MIG = [
    // 1: пользователи, сессии, предметы, журнал операций
    `CREATE TABLE users(
       id INTEGER PRIMARY KEY,
       steamid TEXT NOT NULL UNIQUE,
       name TEXT NOT NULL DEFAULT '',
       avatar TEXT NOT NULL DEFAULT '',
       role TEXT NOT NULL DEFAULT 'player',
       tk INTEGER NOT NULL DEFAULT 0 CHECK(tk>=0),
       rub INTEGER NOT NULL DEFAULT 0 CHECK(rub>=0),
       daily_day TEXT NOT NULL DEFAULT '',
       banned INTEGER NOT NULL DEFAULT 0,
       created_at INTEGER NOT NULL,
       last_login INTEGER NOT NULL
     );
     CREATE TABLE sessions(
       token_hash TEXT PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       created_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       ip TEXT, ua TEXT
     );
     CREATE INDEX sessions_user ON sessions(user_id);
     CREATE TABLE items(
       id TEXT PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id),
       w TEXT NOT NULL, s TEXT NOT NULL, r INTEGER NOT NULL,
       wear REAL NOT NULL, st INTEGER NOT NULL DEFAULT 0, sv INTEGER NOT NULL DEFAULT 0,
       sp TEXT, fx INTEGER NOT NULL DEFAULT 0, seed INTEGER NOT NULL DEFAULT 0,
       src TEXT NOT NULL, src_ref TEXT,
       state TEXT NOT NULL DEFAULT 'inv',
       created_at INTEGER NOT NULL, closed_at INTEGER
     );
     CREATE INDEX items_user ON items(user_id, state);
     CREATE INDEX items_created ON items(created_at);
     CREATE TABLE ledger(
       id INTEGER PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id),
       cur TEXT NOT NULL, delta INTEGER NOT NULL, after INTEGER NOT NULL,
       kind TEXT NOT NULL, ref TEXT, meta TEXT,
       created_at INTEGER NOT NULL
     );
     CREATE INDEX ledger_user ON ledger(user_id, id);
     CREATE TABLE case_opens(
       id INTEGER PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id),
       case_k TEXT NOT NULL, n INTEGER NOT NULL, price INTEGER NOT NULL,
       value INTEGER NOT NULL, created_at INTEGER NOT NULL
     );
     CREATE INDEX case_opens_user ON case_opens(user_id, id);`,
    // 2: обращения в поддержку
    `CREATE TABLE tickets(
       id INTEGER PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id),
       topic TEXT NOT NULL, subj TEXT NOT NULL,
       state TEXT NOT NULL DEFAULT 'wait',
       created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
     );
     CREATE INDEX tickets_user ON tickets(user_id, updated_at);
     CREATE INDEX tickets_upd ON tickets(updated_at);
     CREATE TABLE ticket_msgs(
       id INTEGER PRIMARY KEY,
       ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
       user_id INTEGER NOT NULL REFERENCES users(id),
       staff INTEGER NOT NULL DEFAULT 0,
       body TEXT NOT NULL, created_at INTEGER NOT NULL
     );
     CREATE INDEX ticket_msgs_ticket ON ticket_msgs(ticket_id, id);`,
    // 3: надетые скины (по сторонам CT/T); отсюда они уходят в WeaponPaints на игровом сервере
    `CREATE TABLE loadout(
       user_id INTEGER NOT NULL REFERENCES users(id),
       team TEXT NOT NULL CHECK(team IN ('ct','t')),
       slot TEXT NOT NULL,
       item_id TEXT NOT NULL REFERENCES items(id),
       PRIMARY KEY(user_id, team, slot)
     );
     CREATE INDEX loadout_item ON loadout(item_id);`,
    // 4: баны (действуют в игре), статусы игроков, итоги месяца
    `CREATE TABLE bans(
       id INTEGER PRIMARY KEY,
       sid TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
       reason TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       until INTEGER NOT NULL DEFAULT 0,
       by_id INTEGER, by_name TEXT NOT NULL DEFAULT '',
       lifted_at INTEGER, lifted_by TEXT
     );
     CREATE INDEX bans_sid ON bans(sid);
     CREATE TABLE grants(
       id INTEGER PRIMARY KEY,
       sid TEXT NOT NULL, tier TEXT NOT NULL,
       src TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
       created_at INTEGER NOT NULL, from_at INTEGER NOT NULL, until INTEGER NOT NULL,
       by_name TEXT NOT NULL DEFAULT '', revoked_at INTEGER
     );
     CREATE INDEX grants_sid ON grants(sid);
     CREATE TABLE awards(
       period TEXT NOT NULL, place INTEGER NOT NULL,
       sid TEXT NOT NULL, name TEXT NOT NULL, pts INTEGER NOT NULL,
       created_at INTEGER NOT NULL,
       PRIMARY KEY(period, place)
     );`,
    // 5: магазин — купленное оформление профиля и что надето
    `CREATE TABLE cos_own(
       user_id INTEGER NOT NULL REFERENCES users(id),
       item_id TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       PRIMARY KEY(user_id, item_id)
     );
     ALTER TABLE users ADD COLUMN cos_eq TEXT NOT NULL DEFAULT '{}';`,
    // 6: TasherCoins за игру, Фортуна, джекпот, кланы, свой тег в чате
    `CREATE TABLE earn_day(sid TEXT NOT NULL, day TEXT NOT NULL, base INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sid, day));
     CREATE TABLE earn_pending(sid TEXT PRIMARY KEY, tk REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
     CREATE TABLE wheel(
       user_id INTEGER PRIMARY KEY REFERENCES users(id),
       last TEXT NOT NULL DEFAULT '', streak INTEGER NOT NULL DEFAULT 0, again INTEGER NOT NULL DEFAULT 0,
       prize INTEGER, updated_at INTEGER NOT NULL
     );
     CREATE TABLE jp_rounds(
       id INTEGER PRIMARY KEY,
       created_at INTEGER NOT NULL, cd INTEGER NOT NULL DEFAULT 0, spin INTEGER NOT NULL DEFAULT 0,
       win_user INTEGER, pt REAL, total INTEGER NOT NULL DEFAULT 0,
       state TEXT NOT NULL DEFAULT 'open'
     );
     CREATE TABLE jp_bets(
       id INTEGER PRIMARY KEY,
       round_id INTEGER NOT NULL REFERENCES jp_rounds(id),
       user_id INTEGER NOT NULL REFERENCES users(id),
       item_id TEXT NOT NULL, value INTEGER NOT NULL, created_at INTEGER NOT NULL
     );
     CREATE INDEX jp_bets_round ON jp_bets(round_id);
     CREATE TABLE clans(
       id INTEGER PRIMARY KEY,
       name TEXT NOT NULL UNIQUE COLLATE NOCASE, tag TEXT NOT NULL UNIQUE COLLATE NOCASE,
       color TEXT NOT NULL, emb TEXT NOT NULL DEFAULT '', descr TEXT NOT NULL DEFAULT '',
       ava TEXT, cover TEXT,
       leader_id INTEGER NOT NULL REFERENCES users(id),
       slots INTEGER NOT NULL DEFAULT 30, bank INTEGER NOT NULL DEFAULT 0 CHECK(bank>=0),
       created_at INTEGER NOT NULL
     );
     CREATE TABLE clan_members(
       user_id INTEGER PRIMARY KEY REFERENCES users(id),
       clan_id INTEGER NOT NULL REFERENCES clans(id),
       joined_at INTEGER NOT NULL
     );
     CREATE INDEX clan_members_clan ON clan_members(clan_id);
     CREATE TABLE clan_apps(
       id INTEGER PRIMARY KEY,
       clan_id INTEGER NOT NULL REFERENCES clans(id),
       user_id INTEGER NOT NULL REFERENCES users(id),
       created_at INTEGER NOT NULL,
       UNIQUE(clan_id, user_id)
     );
     CREATE TABLE clan_log(
       id INTEGER PRIMARY KEY, clan_id INTEGER NOT NULL, user_id INTEGER, delta INTEGER NOT NULL, what TEXT NOT NULL, created_at INTEGER NOT NULL
     );
     CREATE INDEX clan_log_clan ON clan_log(clan_id, id);
     CREATE TABLE clan_awards(
       period TEXT NOT NULL, place INTEGER NOT NULL, clan_id INTEGER NOT NULL,
       name TEXT NOT NULL, pts INTEGER NOT NULL, prize INTEGER NOT NULL, created_at INTEGER NOT NULL,
       PRIMARY KEY(period, place)
     );
     ALTER TABLE users ADD COLUMN cos_tag TEXT NOT NULL DEFAULT '';`,
    // 7: ежедневные задания
    `CREATE TABLE quest_prog(
       sid TEXT NOT NULL, day TEXT NOT NULL, qid TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(sid, day, qid)
     );`,
    // 8: мут (голос) и гег (чат) — в той же таблице, что баны
    `ALTER TABLE bans ADD COLUMN kind TEXT NOT NULL DEFAULT 'ban';
     CREATE INDEX bans_kind ON bans(kind, sid);`,
    // 9: торговая площадка
    `CREATE TABLE market(
       id INTEGER PRIMARY KEY, item_id TEXT NOT NULL, seller_id INTEGER NOT NULL REFERENCES users(id), price INTEGER NOT NULL CHECK(price>0),
       state TEXT NOT NULL DEFAULT 'open', buyer_id INTEGER, fee INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, closed_at INTEGER
     );
     CREATE INDEX market_state ON market(state, id);
     CREATE INDEX market_seller ON market(seller_id, state);
     CREATE INDEX market_buyer ON market(buyer_id);
     CREATE UNIQUE INDEX market_item_open ON market(item_id) WHERE state='open';`,
    // 10: лиги — рейтинг силы игроков
    `CREATE TABLE skill(sid TEXT PRIMARY KEY, sr REAL NOT NULL, n INTEGER NOT NULL DEFAULT 0, peak REAL NOT NULL, updated_at INTEGER NOT NULL);
     CREATE INDEX skill_sr ON skill(sr);`,
    // 11: события по расписанию (время московское); три стандартных включены сразу
    `CREATE TABLE events(
       id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, once INTEGER NOT NULL DEFAULT 0,
       days TEXT NOT NULL DEFAULT '', start_min INTEGER NOT NULL DEFAULT 0, end_min INTEGER NOT NULL DEFAULT 0,
       from_at INTEGER NOT NULL DEFAULT 0, to_at INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
       created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0
     );
     INSERT INTO events(kind,title,days,start_min,end_min) VALUES ('tk2','Счастливый час','0,1,2,3,4,5,6',1200,1260);
     INSERT INTO events(kind,title,days,start_min,end_min) VALUES ('quest2','Пятница заданий','5',0,1440);
     INSERT INTO events(kind,title,days,start_min,end_min) VALUES ('xp2','Выходные опыта','6,0',0,1440);`,
    // 12: боевой пропуск
    `CREATE TABLE pass(
       sid TEXT NOT NULL, season TEXT NOT NULL, xp INTEGER NOT NULL DEFAULT 0, prem INTEGER NOT NULL DEFAULT 0, claimed TEXT NOT NULL DEFAULT '',
       day TEXT NOT NULL DEFAULT '', day_xp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sid, season)
     );`,
    // 13: игровые бонусы (первая кровь, эйс, награда за голову, особые раунды) — суточный лимит
    `CREATE TABLE fun_day(sid TEXT NOT NULL, day TEXT NOT NULL, tk INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sid, day));`,
    // 14: достижения — за какие уже выплачены TasherCoins (один раз на игрока и достижение)
    `CREATE TABLE ach_paid(sid TEXT NOT NULL, name TEXT NOT NULL, tk INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(sid, name));`,
    // 15: бусты из боевого пропуска (tk2 — ×2 TasherCoins за игру, xp2 — ×2 опыт пропуска) до момента until
    `CREATE TABLE boost(sid TEXT NOT NULL, kind TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY(sid, kind));`,
    // 16: кейсы из боевого пропуска — не открываются сразу, а копятся и открываются бесплатно во вкладке «Кейсы»
    `CREATE TABLE case_free(user_id INTEGER NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(user_id, k));`,
    // 17: наклейки на предмете: JSON [{n: название, wear: 0..1} | null] × 5 слотов — уходят в игру через WeaponPaints
    `ALTER TABLE items ADD COLUMN stk TEXT;`,
    // 18: рубли за призы, если у игрока ещё нет аккаунта на сайте — зачисляются при первом входе
    `CREATE TABLE cash_pending(sid TEXT PRIMARY KEY, rub INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);`,
    // 19: счётчики бонусов за игру для достижений: fb — первая кровь, ace — эйс
    `CREATE TABLE fun_count(sid TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sid, kind));`,
    // 20: кейс «Армейский» убран — накопленные бесплатные армейские кейсы из пропуска становятся пистолетными
    `INSERT INTO case_free(user_id, k, n) SELECT user_id, 'pistol', n FROM case_free WHERE k='army' AND n>0
       ON CONFLICT(user_id, k) DO UPDATE SET n = n + excluded.n;
     DELETE FROM case_free WHERE k='army';`,
    // 21: свои картинки для рейтинга (фон на подиуме и полоска в таблице) — проходят проверку админом
    `CREATE TABLE cos_img(sid TEXT NOT NULL, cat TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'wait', at INTEGER NOT NULL, PRIMARY KEY(sid, cat));`,
    // 22: согласия на обработку персональных данных (152-ФЗ): кто, какую редакцию, когда, с какого IP — доказательство согласия
    `CREATE TABLE pd_consent(id INTEGER PRIMARY KEY, sid TEXT NOT NULL, ver TEXT NOT NULL, at INTEGER NOT NULL, ip TEXT, ua TEXT, revoked_at INTEGER);
     CREATE INDEX pd_consent_sid ON pd_consent(sid);`,
    // 23: убраны модели ножей «Роза» (старая модель без AnimGraph2) и «Синий тигр» (модель повёрнута) — снимаем с игроков
    `DELETE FROM cos_own WHERE item_id IN ('wm_rose','wm_tiger');
     UPDATE users SET cos_eq = json_remove(cos_eq, '$.wknife') WHERE json_extract(cos_eq, '$.wknife') IN ('wm_rose','wm_tiger');`,
    // 24: модели оружия убраны совсем — в магазине только модели персонажей
    `DELETE FROM cos_own WHERE item_id LIKE 'wm\\_%' ESCAPE '\\';
     UPDATE users SET cos_eq = json_remove(cos_eq, '$.wknife', '$.wpistol', '$.wgun') WHERE cos_eq LIKE '%"w%';`,
    // 25: модели привилегий не надеваются вручную — в игре они ставятся по статусу
    `UPDATE users SET cos_eq = json_remove(cos_eq, '$.model') WHERE json_extract(cos_eq, '$.model') IN ('md_spiderman','md_flash','md_batman');`,
    // 26: модели персонажей продаются на срок (7 дней, 30 дней, год): until — до какого времени (NULL — навсегда, так остаются купленные раньше)
    `ALTER TABLE cos_own ADD COLUMN until INTEGER;`,
    // 27: привилегии копятся: у игрока может быть несколько (TITAN и KING), включена ровно одна, время идёт только у неё.
    // active=1 — включена, действует до until; active=0 — на паузе, осталось left_ms. grants — журнал выдач (кто, когда, откуда).
    // Переносим действующие выдачи: у каждой привилегии остаток = её конец − сейчас; включит старшую сам сайт (control.normalize).
    `CREATE TABLE tier_own(sid TEXT NOT NULL, tier TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0, until INTEGER NOT NULL DEFAULT 0,
       left_ms INTEGER NOT NULL DEFAULT 0, since INTEGER NOT NULL, src TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', PRIMARY KEY(sid, tier));
     INSERT INTO tier_own(sid, tier, active, until, left_ms, since, src, note)
       SELECT sid, tier, 0, 0, MAX(until) - CAST(strftime('%s','now') AS INTEGER) * 1000, MIN(from_at), MAX(src), MAX(note)
       FROM grants WHERE revoked_at IS NULL AND until > CAST(strftime('%s','now') AS INTEGER) * 1000 GROUP BY sid, tier;`,
    // 28: ферма — видеокарты майнят Хэши за активную игру (lib/farm.js)
    `CREATE TABLE farm(sid TEXT PRIMARY KEY, hash REAL NOT NULL DEFAULT 0, slots INTEGER NOT NULL DEFAULT 2, cool INTEGER NOT NULL DEFAULT 0,
       day TEXT NOT NULL DEFAULT '', day_h REAL NOT NULL DEFAULT 0, last_mine INTEGER NOT NULL DEFAULT 0);
     CREATE TABLE farm_gpu(id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT NOT NULL, model TEXT NOT NULL, used REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
     CREATE INDEX farm_gpu_sid ON farm_gpu(sid);`,
    // 29: Крипторынок — разгон фермы до этого времени
    `ALTER TABLE farm ADD COLUMN boost_until INTEGER NOT NULL DEFAULT 0;`,
    // 30: ферма — стартовая карта, всего намайнено, учёт за месяц (топ майнеров), журнал покупок, выданные награды месяца
    `ALTER TABLE farm ADD COLUMN starter INTEGER NOT NULL DEFAULT 0;
     ALTER TABLE farm ADD COLUMN total_h REAL NOT NULL DEFAULT 0;
     CREATE TABLE farm_month(sid TEXT NOT NULL, month TEXT NOT NULL, h REAL NOT NULL DEFAULT 0, PRIMARY KEY(sid, month));
     CREATE TABLE farm_log(id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT NOT NULL, kind TEXT NOT NULL, k TEXT NOT NULL DEFAULT '', h REAL NOT NULL DEFAULT 0, tk INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL);
     CREATE INDEX farm_log_t ON farm_log(t);
     CREATE TABLE farm_award(month TEXT PRIMARY KEY, t INTEGER NOT NULL);`,
    // 31: ферма 2 — разгон карты, блок питания, сложность сети по неделям, задания фермы, клановый пул
    `ALTER TABLE farm_gpu ADD COLUMN oc INTEGER NOT NULL DEFAULT 0;
     ALTER TABLE farm ADD COLUMN psu INTEGER NOT NULL DEFAULT 0;
     CREATE TABLE farm_week(week TEXT PRIMARY KEY, base REAL NOT NULL DEFAULT 0);
     CREATE TABLE farm_task(sid TEXT NOT NULL, day TEXT NOT NULL, id TEXT NOT NULL, prog REAL NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sid, day, id));
     CREATE TABLE farm_clan_award(month TEXT NOT NULL, place INTEGER NOT NULL, clan_id INTEGER NOT NULL, tag TEXT NOT NULL, name TEXT NOT NULL, h REAL NOT NULL, prize INTEGER NOT NULL, t INTEGER NOT NULL, PRIMARY KEY(month, place));`,
    // 32: сборка — текущая сборка игрока (оружие и три части)
    `CREATE TABLE ctor(user_id INTEGER PRIMARY KEY, w TEXT NOT NULL, parts TEXT NOT NULL DEFAULT '[null,null,null]', spent INTEGER NOT NULL DEFAULT 0, spins INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL);`,
    // 33: перерыв между сборками (до какого времени нельзя начать новую)
    `CREATE TABLE ctor_cd(user_id INTEGER PRIMARY KEY, until INTEGER NOT NULL);`,
    // 34: на сборку 3 часа с первой прокрутки — уже начатым сборкам часы пускаем с момента обновления
    `UPDATE ctor SET t = CAST(strftime('%s','now') AS INTEGER) * 1000;`,
    // 35: оплата картой и СБП — заказы (sum в рублях; buy — что купить сразу после оплаты; done — покупка выполнена)
    `CREATE TABLE pay_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), sum INTEGER NOT NULL CHECK(sum>0), what TEXT NOT NULL, buy TEXT,
       test INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'new', done INTEGER NOT NULL DEFAULT 0, via TEXT, tries INTEGER NOT NULL DEFAULT 0, next_check INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER);
     CREATE INDEX pay_orders_state ON pay_orders(state, next_check);`,
    // 36: видеокарты за Хэши — помним валюту покупки, чтобы при продаже вернуть её же
    `ALTER TABLE farm_gpu ADD COLUMN cur TEXT NOT NULL DEFAULT 'tk';`,
    // 37: промокоды (lib/promo.js) и бонус к платежу
    `CREATE TABLE promo(code TEXT PRIMARY KEY, kind TEXT NOT NULL, val INTEGER NOT NULL CHECK(val>0), k TEXT, min INTEGER NOT NULL DEFAULT 0, max INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
       until INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, by_name TEXT, created_at INTEGER NOT NULL);
     CREATE TABLE promo_use(code TEXT NOT NULL, user_id INTEGER NOT NULL, t INTEGER NOT NULL, PRIMARY KEY(code, user_id));
     ALTER TABLE pay_orders ADD COLUMN promo TEXT;
     ALTER TABLE pay_orders ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;`
  ];
  for (let v = ver; v < MIG.length; v++) {
    db.exec("BEGIN");
    try { db.exec(MIG[v]); db.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('schema',?)").run(String(v + 1)); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return db;
}

// транзакция: всё внутри либо выполняется целиком, либо откатывается
function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { try { db.exec("ROLLBACK"); } catch (_) {} throw e; }
}

module.exports = { open, tx };
