// Команды в игре (!rank, !top, !tk, !quests), сообщения о выполненных заданиях и приветствие игроков со статусом.
// Данные готовит сайт: таблицы tasher_player (кто на сервере и у кого статус) и tasher_top (топ-10 месяца).
using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace TasherStyle;

public class QuestItem
{
    [JsonPropertyName("n")] public string N { get; set; } = "";
    [JsonPropertyName("h")] public int H { get; set; }
    [JsonPropertyName("g")] public int G { get; set; }
    [JsonPropertyName("r")] public int R { get; set; }
    [JsonPropertyName("d")] public int D { get; set; }
}

public class QuestDay
{
    [JsonPropertyName("l")] public List<QuestItem> L { get; set; } = new();
    [JsonPropertyName("b")] public int B { get; set; }
    [JsonPropertyName("bt")] public int Bt { get; set; }
}

public class PassInfo
{
    [JsonPropertyName("s")] public string S { get; set; } = "";
    [JsonPropertyName("lv")] public int Lv { get; set; }
    [JsonPropertyName("xp")] public int Xp { get; set; }
    [JsonPropertyName("need")] public int Need { get; set; }
    [JsonPropertyName("max")] public int Max { get; set; }
    [JsonPropertyName("prem")] public int Prem { get; set; }
    [JsonPropertyName("un")] public int Un { get; set; }
    [JsonPropertyName("to")] public long To { get; set; }
}

// ферма: h — Хэши на балансе, r — Хэш в час, d — намайнено сегодня, m — майнит сейчас, g — карт, b — сломано, x — разгон
public class FarmInfo
{
    [JsonPropertyName("h")] public double H { get; set; }
    [JsonPropertyName("r")] public double R { get; set; }
    [JsonPropertyName("d")] public double D { get; set; }
    [JsonPropertyName("m")] public int M { get; set; }
    [JsonPropertyName("g")] public int G { get; set; }
    [JsonPropertyName("b")] public int B { get; set; }
    [JsonPropertyName("x")] public int X { get; set; }
}

public record PlayerInfo(string Name, string Tier, int Place, int Pts, int Kills, int Deaths, int Hs,
    long Tk, int TkPending, int EarnToday, int EarnCap, string EarnMult, QuestDay? Quests,
    string League = "", int Sr = 0, string LeagueInfo = "", string Pass = "", string Farm = "", int PtsAll = -1);

public record TopRow(int Place, string Name, int Pts, int Kills, int Deaths);

public partial class TasherStyle
{
    private volatile Dictionary<ulong, PlayerInfo> _info = new();
    private volatile List<TopRow> _top = new();
    private volatile bool _infoLoaded;
    private volatile bool _infoExt; // в tasher_player есть колонки лиги и пропуска (1.3)
    private readonly ConcurrentDictionary<ulong, DateTime> _greeted = new();

    private static readonly Dictionary<string, string> TierColor = new()
    {
        ["VIP"] = "silver", ["PREMIUM"] = "lightblue", ["ELITE"] = "green", ["LEGEND"] = "purple", ["TITAN"] = "orange", ["KING"] = "gold",
    };

    private string Prefix => $" {ChatColors.Green}[TASHER]{ChatColors.Default} ";

    private void LoadInfo()
    {
        RegisterEventHandler<EventPlayerConnectFull>((e, _) =>
        {
            var p = e.Userid;
            if (p is { IsValid: true, IsBot: false, IsHLTV: false })
            {
                var sid = p.SteamID;
                // через 3 с игрок мог уже выйти — ищем его заново по SteamID, а не берём старый объект
                AddTimer(3f, () => Welcome(sid), CounterStrikeSharp.API.Modules.Timers.TimerFlags.STOP_ON_MAPCHANGE);
            }
            return HookResult.Continue;
        });
    }

    private async Task CreateInfoTablesAsync(MySqlConnection c)
    {
        await using var cmd = c.CreateCommand();
        cmd.CommandText = @"CREATE TABLE IF NOT EXISTS tasher_player (
                steamid BIGINT UNSIGNED NOT NULL PRIMARY KEY,
                name VARCHAR(64) NOT NULL DEFAULT '',
                tier VARCHAR(16) NOT NULL DEFAULT '',
                place INT NOT NULL DEFAULT 0,
                pts INT NOT NULL DEFAULT 0,
                kills INT NOT NULL DEFAULT 0,
                deaths INT NOT NULL DEFAULT 0,
                hs INT NOT NULL DEFAULT 0,
                tk BIGINT NOT NULL DEFAULT -1,
                tk_pending INT NOT NULL DEFAULT 0,
                earn_today INT NOT NULL DEFAULT 0,
                earn_cap INT NOT NULL DEFAULT 0,
                earn_mult VARCHAR(8) NOT NULL DEFAULT '1',
                quests TEXT
            ) DEFAULT CHARSET=utf8mb4";
        await cmd.ExecuteNonQueryAsync();
        await using var cmd2 = c.CreateCommand();
        cmd2.CommandText = @"CREATE TABLE IF NOT EXISTS tasher_top (
                place INT NOT NULL PRIMARY KEY,
                steamid BIGINT UNSIGNED NOT NULL,
                name VARCHAR(64) NOT NULL DEFAULT '',
                pts INT NOT NULL DEFAULT 0,
                kills INT NOT NULL DEFAULT 0,
                deaths INT NOT NULL DEFAULT 0
            ) DEFAULT CHARSET=utf8mb4";
        await cmd2.ExecuteNonQueryAsync();
        // колонки 1.3: лига и боевой пропуск
        var ok = true;
        foreach (var (col, def) in new[] { ("league", "VARCHAR(16) NOT NULL DEFAULT ''"), ("sr", "INT NOT NULL DEFAULT 0"), ("league_info", "VARCHAR(160) NOT NULL DEFAULT ''"), ("pass", "TEXT"), ("farm", "TEXT"), ("pts_all", "INT NOT NULL DEFAULT -1") })
        {
            await using var chk = c.CreateCommand();
            chk.CommandText = "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='tasher_player' AND COLUMN_NAME=@c";
            chk.Parameters.AddWithValue("@c", col);
            if (Convert.ToInt64(await chk.ExecuteScalarAsync()) > 0) continue;
            try
            {
                await using var alter = c.CreateCommand();
                alter.CommandText = $"ALTER TABLE tasher_player ADD COLUMN `{col}` {def}";
                await alter.ExecuteNonQueryAsync();
            }
            catch (Exception e) { ok = false; Logger.LogError("[TASHER Style] не удалось добавить колонку {Col}: {Error}", col, e.Message); }
        }
        _infoExt = ok;
    }

    private async Task LoadInfoAsync(MySqlConnection c)
    {
        var map = new Dictionary<ulong, PlayerInfo>();
        await using (var cmd = c.CreateCommand())
        {
            var ext = _infoExt;
            cmd.CommandText = "SELECT steamid, name, tier, place, pts, kills, deaths, hs, tk, tk_pending, earn_today, earn_cap, earn_mult, quests" + (ext ? ", league, sr, league_info, pass, farm, pts_all" : "") + " FROM tasher_player";
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                QuestDay? q = null;
                if (!r.IsDBNull(13))
                {
                    var js = r.GetString(13);
                    if (js.Length > 0) { try { q = JsonSerializer.Deserialize<QuestDay>(js); } catch { q = null; } }
                }
                map[r.GetUInt64(0)] = new PlayerInfo(r.GetString(1), r.GetString(2), r.GetInt32(3), r.GetInt32(4), r.GetInt32(5), r.GetInt32(6), r.GetInt32(7),
                    r.GetInt64(8), r.GetInt32(9), r.GetInt32(10), r.GetInt32(11), r.GetString(12), q,
                    ext ? r.GetString(14) : "", ext ? r.GetInt32(15) : 0, ext ? r.GetString(16) : "", ext && !r.IsDBNull(17) ? r.GetString(17) : "", ext && !r.IsDBNull(18) ? r.GetString(18) : "", ext ? r.GetInt32(19) : -1);
            }
        }
        var top = new List<TopRow>();
        await using (var cmd = c.CreateCommand())
        {
            cmd.CommandText = "SELECT place, name, pts, kills, deaths FROM tasher_top ORDER BY place LIMIT 10";
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) top.Add(new TopRow(r.GetInt32(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3), r.GetInt32(4)));
        }
        var old = _info;
        var first = !_infoLoaded;
        _info = map; _top = top; _infoLoaded = true;
        // Сайт обновляет месячные очки; применяем в штатное поле Premier на главном потоке.
        Server.NextFrame(() =>
        {
            foreach (var player in Utilities.GetPlayers()) ApplyPremierRanking(player);
            if (!first) NotifyQuests(old, map);
            NotifyFarm(map);
        });
    }

    private PlayerInfo? InfoOf(CCSPlayerController p) => _info.TryGetValue(p.SteamID, out var i) ? i : null;

    private static PassInfo? PassOf(PlayerInfo? i)
    {
        if (i == null || i.Pass.Length == 0) return null;
        try { return JsonSerializer.Deserialize<PassInfo>(i.Pass); } catch { return null; }
    }

    // --- выполненные задания: сообщаем игроку сразу, как сайт засчитал ---
    private void NotifyQuests(Dictionary<ulong, PlayerInfo> before, Dictionary<ulong, PlayerInfo> after)
    {
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false, IsHLTV: false }) continue;
            if (!before.TryGetValue(p.SteamID, out var a) || !after.TryGetValue(p.SteamID, out var b)) continue;
            // новый уровень боевого пропуска
            var pa = PassOf(a); var pb = PassOf(b);
            if (pa != null && pb != null && pa.S == pb.S && pb.Lv > pa.Lv)
                p.PrintToChat($"{Prefix}{ChatColors.Gold}Новый уровень пропуска: {pb.Lv}!{ChatColors.Default} Награда ждёт на {ChatColors.Lime}{Config.Site}");
            if (a.Quests is not { } qa || b.Quests is not { } qb || qa.L.Count != qb.L.Count) continue;
            // другой день — другие задания, ничего не сравниваем
            var sameDay = true;
            for (var i = 0; i < qa.L.Count; i++) if (qa.L[i].N != qb.L[i].N) { sameDay = false; break; }
            if (!sameDay) continue;
            for (var i = 0; i < qb.L.Count; i++)
                if (qa.L[i].D == 0 && qb.L[i].D == 1)
                    p.PrintToChat($"{Prefix}{ChatColors.Lime}Задание выполнено:{ChatColors.Default} {qb.L[i].N} — {ChatColors.Gold}+{qb.L[i].R} {Tc(qb.L[i].R)}");
            if (qa.B == 0 && qb.B == 1)
                p.PrintToChat($"{Prefix}{ChatColors.Gold}Все задания дня выполнены!{ChatColors.Default} Бонус {ChatColors.Gold}+{qb.Bt} {Tc(qb.Bt)}");
        }
    }

    // --- приветствие при входе ---
    private void Welcome(ulong sid)
    {
        var p = Utilities.GetPlayers().FirstOrDefault(x => x is { IsValid: true, IsBot: false } && x.SteamID == sid);
        if (p == null) return;
        ApplyPremierRanking(p);
        p.PrintToChat($"{Prefix}Меню сервера: {ChatColors.Lime}!menu{ChatColors.Default} (или {ChatColors.Lime}!vip{ChatColors.Default}) — привилегия, настройки, рейтинг, задания и пропуск");
        var info = InfoOf(p);
        if (info == null || info.Tier.Length == 0) return;
        var now = DateTime.UtcNow;
        if (_greeted.TryGetValue(sid, out var last) && (now - last).TotalMinutes < Math.Max(0, Config.GreetCooldownMinutes)) return;
        _greeted[sid] = now;
        var col = TagColors.ColorChar(TierColor.GetValueOrDefault(info.Tier, "default"), p.Team);
        Server.PrintToChatAll($" {col}[{info.Tier}] {StripControl(p.PlayerName)}{ChatColors.Default} заходит на сервер!");
        // UPD: вход игрока сопровождается сообщением, без дополнительного звука.
        // В игре слышны только приобретённые звуки убийства.
    }

    // --- команды ---
    private bool InfoReady(CCSPlayerController p, out PlayerInfo info)
    {
        info = InfoOf(p)!;
        if (info != null) return true;
        p.PrintToChat($"{Prefix}Данные ещё обновляются — попробуй через минуту.");
        return false;
    }

    private static char LeagueColor(string league) => league switch
    {
        "Железо" => ChatColors.Grey, "Бронза" => ChatColors.Orange, "Серебро" => ChatColors.Silver, "Золото" => ChatColors.Gold,
        "Платина" => ChatColors.LightBlue, "Алмаз" => ChatColors.Blue, "Мастер" => ChatColors.Purple, "Легенда" => ChatColors.Red,
        _ => ChatColors.Default,
    };

    private static string Kd(int k, int d) => d == 0 ? k.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture) : ((double)k / d).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
    private static string Num(long v) => v.ToString("#,0", System.Globalization.CultureInfo.InvariantCulture).Replace(",", " ");

    [ConsoleCommand("css_rank", "Твоё место в рейтинге месяца")]
    public void OnRank(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!InfoReady(player, out var i)) return;
        // UPD: лиги не показываем; !rank оставляем для очков, места и K/D месячного рейтинга.
        if (i.Place == 0)
        {
            player.PrintToChat($"{Prefix}В этом месяце у тебя пока нет очков рейтинга — сыграй пару раундов.");
            return;
        }
        player.PrintToChat($"{Prefix}Ты {ChatColors.Gold}#{i.Place}{ChatColors.Default} в рейтинге месяца · {ChatColors.Lime}{i.Pts}{ChatColors.Default} очков");
        player.PrintToChat($"{Prefix}Убийств {i.Kills}, смертей {i.Deaths}, K/D {Kd(i.Kills, i.Deaths)}, в голову {i.Hs}. Весь рейтинг: {Config.Site}");
    }

    [ConsoleCommand("css_top", "Топ-10 игроков месяца")]
    public void OnTop(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        var top = _top;
        if (top.Count == 0) { player.PrintToChat($"{Prefix}В этом месяце рейтинг пока пуст."); return; }
        player.PrintToChat($"{Prefix}{ChatColors.Gold}Топ-10 месяца:");
        foreach (var t in top)
        {
            var c = t.Place switch { 1 => ChatColors.Gold, 2 => ChatColors.Silver, 3 => ChatColors.Orange, _ => ChatColors.Default };
            player.PrintToChat($" {c}{t.Place}. {StripControl(t.Name)}{ChatColors.Default} — {t.Pts} очк., K/D {Kd(t.Kills, t.Deaths)}");
        }
    }

    // TasherCoin — ровно один коин, TasherCoins — несколько
    private static string Tc(long n) => Math.Abs(n) == 1 ? "TasherCoin" : "TasherCoins";

    [ConsoleCommand("css_tk", "Твой баланс TasherCoins")]
    public void OnTk(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!InfoReady(player, out var i)) return;
        if (i.Tk < 0)
        {
            player.PrintToChat($"{Prefix}Ты ещё не заходил на {ChatColors.Lime}{Config.Site}{ChatColors.Default} — там тебя ждут {ChatColors.Gold}{Num(i.TkPending)} {Tc(i.TkPending)}{ChatColors.Default} за игру. Войди через Steam!");
            return;
        }
        var mult = i.EarnMult is "1" or "" ? "" : $" (×{i.EarnMult} за статус)";
        player.PrintToChat($"{Prefix}Баланс: {ChatColors.Gold}{Num(i.Tk + i.TkPending)} {Tc(i.Tk + i.TkPending)}{ChatColors.Default} · сегодня за игру {i.EarnToday}{(i.EarnCap > 0 ? $"/{i.EarnCap}" : "")}{mult}");
    }

    [ConsoleCommand("css_quests", "Задания дня")]
    public void OnQuests(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!InfoReady(player, out var i)) return;
        if (i.Quests is not { L.Count: > 0 } q) { player.PrintToChat($"{Prefix}Задания дня появятся через минуту."); return; }
        player.PrintToChat($"{Prefix}{ChatColors.Gold}Задания дня{ChatColors.Default} (новые в 00:00 по Москве):");
        foreach (var x in q.L)
        {
            var state = x.D == 1 ? $"{ChatColors.Lime}выполнено" : $"{ChatColors.Yellow}{x.H}/{x.G}";
            player.PrintToChat($" {state}{ChatColors.Default} · {x.N} · {ChatColors.Gold}+{x.R} {Tc(x.R)}");
        }
        player.PrintToChat(q.B == 1
            ? $" {ChatColors.Lime}Бонус за все три получен: +{q.Bt} {Tc(q.Bt)}"
            : $" За все три задания — ещё {ChatColors.Gold}+{q.Bt} {Tc(q.Bt)}");
    }

    [ConsoleCommand("css_pass", "Боевой пропуск")]
    public void OnPass(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!InfoReady(player, out var i)) return;
        var ps = PassOf(i);
        if (ps == null) { player.PrintToChat($"{Prefix}Сейчас сезон боевого пропуска не идёт."); return; }
        var days = Math.Max(0, (int)((ps.To - DateTimeOffset.UtcNow.ToUnixTimeSeconds()) / 86400));
        player.PrintToChat($"{Prefix}{ChatColors.Gold}{ps.S}{ChatColors.Default}: уровень {ChatColors.Lime}{ps.Lv}/{ps.Max}{ChatColors.Default}" +
            (ps.Lv >= ps.Max ? " — максимум!" : $" · {ps.Xp}/{ps.Need} опыта до следующего"));
        player.PrintToChat($"{Prefix}{(ps.Prem == 1 ? $"{ChatColors.Gold}Премиум" : "Бесплатный")}{ChatColors.Default} · до конца сезона {days} дн." +
            (ps.Un > 0 ? $" · ждут наград: {ChatColors.Lime}{ps.Un}{ChatColors.Default} — забери на {Config.Site}" : ""));
    }

    // ---------- ферма ----------
    private static FarmInfo? FarmOf(PlayerInfo? i)
    {
        if (i == null || i.Farm.Length == 0) return null;
        try { return JsonSerializer.Deserialize<FarmInfo>(i.Farm); } catch { return null; }
    }
    private static string H(double v) => v.ToString("0.#", System.Globalization.CultureInfo.GetCultureInfo("ru-RU"));

    [ConsoleCommand("css_farm", "Твоя ферма")]
    public void OnFarm(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!InfoReady(player, out var i)) return;
        var f = FarmOf(i);
        if (f == null || f.G == 0)
        {
            player.PrintToChat($"{Prefix}У тебя пока нет фермы. Забери {ChatColors.Lime}бесплатную видеокарту{ChatColors.Default} на {ChatColors.Lime}{Config.Site}{ChatColors.Default} → Ферма");
            return;
        }
        player.PrintToChat($"{Prefix}Ферма: {ChatColors.LightBlue}{H(f.H)} Хэш{ChatColors.Default} · {H(f.R)} в час{(f.X == 1 ? " (разгон ×1,5)" : "")} · сегодня {ChatColors.LightBlue}+{H(f.D)}");
        player.PrintToChat(f.M == 1
            ? $" {ChatColors.Lime}Майнит{ChatColors.Default} — карт: {f.G}{(f.B > 0 ? $", {ChatColors.Red}сломано {f.B}{ChatColors.Default} — почини на сайте" : "")}"
            : $" Стоит: делай фраги, помогай или ставь бомбу — ферма майнит только у активных");
    }

    // раз в 15 минут — сколько намайнила ферма
    private readonly Dictionary<ulong, (double D, DateTime T)> _farmSeen = new();
    private void NotifyFarm(Dictionary<ulong, PlayerInfo> map)
    {
        var now = DateTime.UtcNow;
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false } || !map.TryGetValue(p.SteamID, out var i)) continue;
            var f = FarmOf(i); if (f == null || f.G == 0) continue;
            if (!_farmSeen.TryGetValue(p.SteamID, out var s) || f.D < s.D) { _farmSeen[p.SteamID] = (f.D, now); continue; }
            if (now - s.T < TimeSpan.FromMinutes(15)) continue;
            var got = f.D - s.D;
            _farmSeen[p.SteamID] = (f.D, now);
            if (got >= 0.1) p.PrintToChat($"{Prefix}Ферма намайнила {ChatColors.LightBlue}+{H(got)} Хэш{ChatColors.Default} · баланс {H(f.H)} · !farm");
        }
    }

    [ConsoleCommand("css_daily", "Задания дня")]
    public void OnDaily(CCSPlayerController? player, CommandInfo cmd) => OnQuests(player, cmd);
}
