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
