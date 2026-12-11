// TASHER: связь меню сервера с сайтом — инвентарь скинов игрока и надевание из игры (панель «Мои скины»).
// Адрес и ключ — в configs/plugins/VIPCore/tasher_site.txt (пишет deploy/vip-setup.sh):
//   url=http://127.0.0.1:8080
//   key=<GAME_API_KEY из /etc/tasher.env>
// Запросы идут в фоне; результат применяется на следующем кадре игры (Server.NextFrame в TasherHud).
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace VIPCore.Menus;

public static class TasherSite
{
    public sealed class Skin
    {
        [JsonPropertyName("id")] public string Id { get; set; } = "";
        [JsonPropertyName("w")] public string Weapon { get; set; } = "";
        [JsonPropertyName("s")] public string Name { get; set; } = "";
        [JsonPropertyName("st")] public bool StatTrak { get; set; }
        [JsonPropertyName("cat")] public string Cat { get; set; } = "";
        [JsonPropertyName("img")] public int[]? Img { get; set; }
        [JsonPropertyName("r")] public int Rarity { get; set; }
        [JsonPropertyName("t")] public bool T { get; set; }
        [JsonPropertyName("ct")] public bool Ct { get; set; }
        [JsonPropertyName("et")] public bool OnT { get; set; }
        [JsonPropertyName("ect")] public bool OnCt { get; set; }
        [JsonPropertyName("key")] public string Key { get; set; } = ""; // для моделей — ключ портрета (mdl-<ключ>)
    }

    public sealed class TopRow
    {
        [JsonPropertyName("p")] public int Place { get; set; }
        [JsonPropertyName("n")] public string Name { get; set; } = "";
        [JsonPropertyName("pts")] public long Pts { get; set; }
        [JsonPropertyName("k")] public int Kills { get; set; }
        [JsonPropertyName("d")] public int Deaths { get; set; }
    }
    public sealed class TopReply
    {
        [JsonPropertyName("list")] public List<TopRow> List { get; set; } = new();
        [JsonPropertyName("me")] public TopRow? Me { get; set; }
    }
    public sealed class Quest
    {
        [JsonPropertyName("n")] public string Name { get; set; } = "";
        [JsonPropertyName("l")] public string Level { get; set; } = "";
        [JsonPropertyName("g")] public int Goal { get; set; }
        [JsonPropertyName("h")] public int Have { get; set; }
        [JsonPropertyName("d")] public bool Done { get; set; }
        [JsonPropertyName("r")] public long Reward { get; set; }
    }
    public sealed class QuestWeek
    {
        [JsonPropertyName("ends")] public long Ends { get; set; }
        [JsonPropertyName("list")] public List<Quest> List { get; set; } = new();
    }
    public sealed class QuestReply
    {
        [JsonPropertyName("list")] public List<Quest> List { get; set; } = new();
        [JsonPropertyName("bonus")] public bool Bonus { get; set; }
        [JsonPropertyName("bonusTk")] public long BonusTk { get; set; }
        [JsonPropertyName("ends")] public long Ends { get; set; }
        [JsonPropertyName("now")] public long Now { get; set; }
        [JsonPropertyName("week")] public QuestWeek Week { get; set; } = new();
    }
    public sealed class Model
    {
        [JsonPropertyName("id")] public string Id { get; set; } = "";
        [JsonPropertyName("n")] public string Name { get; set; } = "";
        [JsonPropertyName("v")] public string Key { get; set; } = "";
        [JsonPropertyName("vip")] public string Vip { get; set; } = "";
        [JsonPropertyName("until")] public long Until { get; set; }
        [JsonPropertyName("on")] public bool On { get; set; }
    }
    public sealed class PassInfo
    {
        [JsonPropertyName("n")] public string Name { get; set; } = "";
        [JsonPropertyName("to")] public long To { get; set; }
        [JsonPropertyName("max")] public int Max { get; set; }
        [JsonPropertyName("need")] public int Need { get; set; }
        [JsonPropertyName("cap")] public int Cap { get; set; }
        [JsonPropertyName("lv")] public int Level { get; set; }
        [JsonPropertyName("into")] public int Into { get; set; }
        [JsonPropertyName("prem")] public bool Premium { get; set; }
        [JsonPropertyName("today")] public int Today { get; set; }
        [JsonPropertyName("un")] public int Unclaimed { get; set; }
    }
    public sealed class WalletReply
    {
        [JsonPropertyName("account")] public bool Account { get; set; }
        [JsonPropertyName("tk")] public long Tk { get; set; }
        [JsonPropertyName("rub")] public long Rub { get; set; }
        [JsonPropertyName("pending")] public long Pending { get; set; }
        [JsonPropertyName("today")] public long Today { get; set; }
        [JsonPropertyName("cap")] public long Cap { get; set; }
        [JsonPropertyName("mult")] public double Mult { get; set; }
        [JsonPropertyName("tier")] public string Tier { get; set; } = "";
        [JsonPropertyName("stkDisc")] public int StkDisc { get; set; }
        [JsonPropertyName("hash")] public double Hash { get; set; }
        [JsonPropertyName("hashRate")] public double HashRate { get; set; }
        [JsonPropertyName("pass")] public PassInfo? Pass { get; set; }
        [JsonPropertyName("now")] public long Now { get; set; }
    }

    private sealed class ModelsReply
    {
        [JsonPropertyName("list")] public List<Model>? List { get; set; }
        [JsonPropertyName("now")] public long Now { get; set; }
    }

    private sealed class InvReply { [JsonPropertyName("items")] public List<Skin>? Items { get; set; } }
    private sealed class ErrReply { [JsonPropertyName("error")] public string? Error { get; set; } }

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(6) };
    private static (string Url, string Key)? _cfg;
    private static DateTime _cfgRead;

    private static (string Url, string Key)? Config()
    {
        if (_cfg != null && DateTime.UtcNow - _cfgRead < TimeSpan.FromMinutes(1)) return _cfg;
        _cfgRead = DateTime.UtcNow; _cfg = null;
        try
        {
            var f = Path.Combine(VIPCore.Configs.ConfigSystem.CoreConfigDirectory, "tasher_site.txt");
            if (!File.Exists(f)) return null;
            string url = "", key = "";
            foreach (var line in File.ReadAllLines(f))
            {
                var i = line.IndexOf('='); if (i <= 0) continue;
                var k = line[..i].Trim(); var v = line[(i + 1)..].Trim();
                if (k == "url") url = v.TrimEnd('/'); else if (k == "key") key = v;
            }
            if (url.Length > 0 && key.Length > 0) _cfg = (url, key);
        }
        catch { }
        return _cfg;
    }

    public static bool Enabled => Config() != null;

    /// <summary>Скины игрока с сайта. Ошибка — понятный текст для игрока.</summary>
    public static async Task<(List<Skin>? Items, string Error)> Inventory(ulong steamId)
    {
        var c = Config();
        if (c == null) return (null, "Панель скинов ещё не подключена к сайту");
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"{c.Value.Url}/api/game/inv?sid={steamId}");
            req.Headers.Add("x-game-key", c.Value.Key);
            using var res = await Http.SendAsync(req);
            if (res.StatusCode == System.Net.HttpStatusCode.NotFound) return (null, "Зайди на tashercs.ru через Steam — там твой инвентарь");
            if (!res.IsSuccessStatusCode) return (null, "Сайт не ответил, попробуй через минуту");
            var r = await res.Content.ReadFromJsonAsync<InvReply>();
            return (r?.Items ?? new List<Skin>(), "");
        }
        catch { return (null, "Сайт не ответил, попробуй через минуту"); }
    }

    private static async Task<(T? Value, string Error)> GetJson<T>(string path, bool needAccount) where T : class
    {
        var c = Config();
        if (c == null) return (null, "Меню ещё не подключено к сайту");
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, c.Value.Url + path);
            req.Headers.Add("x-game-key", c.Value.Key);
            using var res = await Http.SendAsync(req);
            if (needAccount && res.StatusCode == System.Net.HttpStatusCode.NotFound) return (null, "Зайди на tashercs.ru через Steam — там твой инвентарь");
            if (!res.IsSuccessStatusCode) return (null, "Сайт не ответил, попробуй через минуту");
            return (await res.Content.ReadFromJsonAsync<T>(), "");
        }
        catch { return (null, "Сайт не ответил, попробуй через минуту"); }
    }

    public static Task<(TopReply? Value, string Error)> Top(ulong steamId, bool allTime) =>
        GetJson<TopReply>($"/api/game/top?sid={steamId}{(allTime ? "&period=all" : "")}", false);

    public static Task<(WalletReply? Value, string Error)> Wallet(ulong steamId) =>
        GetJson<WalletReply>($"/api/game/wallet?sid={steamId}", false);

    public static Task<(QuestReply? Value, string Error)> Quests(ulong steamId) =>
        GetJson<QuestReply>($"/api/game/quests?sid={steamId}", false);

    /// <summary>Модели игрока; Until — переведено в «сколько дней осталось» по часам сайта.</summary>
    public static async Task<(List<Model>? Items, long Now, string Error)> Models(ulong steamId)
    {
        var (r, err) = await GetJson<ModelsReply>($"/api/game/models?sid={steamId}", true);
        return (r?.List, r?.Now ?? 0, err);
    }

    /// <summary>Надеть модель (id) или снять (null). Пусто — получилось, иначе текст ошибки.</summary>
    public static async Task<string> SetModel(ulong steamId, string? id)
    {
        var c = Config();
        if (c == null) return "Меню ещё не подключено к сайту";
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{c.Value.Url}/api/game/model")
            {
                Content = JsonContent.Create(new { sid = steamId.ToString(), id })
            };
            req.Headers.Add("x-game-key", c.Value.Key);
            req.Headers.Add("x-tasher", "1");
            using var res = await Http.SendAsync(req);
            if (res.IsSuccessStatusCode) return "";
            try { var e = await res.Content.ReadFromJsonAsync<ErrReply>(); if (!string.IsNullOrEmpty(e?.Error)) return e!.Error!; } catch (JsonException) { }
            return "Не получилось, попробуй ещё раз";
        }
        catch { return "Сайт не ответил, попробуй через минуту"; }
    }

    /// <summary>Надеть или снять скин за сторону (t / ct). Пусто — получилось, иначе текст ошибки.</summary>
    public static async Task<string> Equip(ulong steamId, string id, string team, bool on)
    {
        var c = Config();
        if (c == null) return "Панель скинов ещё не подключена к сайту";
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{c.Value.Url}/api/game/equip")
            {
                Content = JsonContent.Create(new { sid = steamId.ToString(), id, team, on })
            };
            req.Headers.Add("x-game-key", c.Value.Key);
            req.Headers.Add("x-tasher", "1");
            using var res = await Http.SendAsync(req);
            if (res.IsSuccessStatusCode) return "";
            try { var e = await res.Content.ReadFromJsonAsync<ErrReply>(); if (!string.IsNullOrEmpty(e?.Error)) return e!.Error!; } catch (JsonException) { }
            return "Не получилось, попробуй ещё раз";
        }
        catch { return "Сайт не ответил, попробуй через минуту"; }
    }
}
