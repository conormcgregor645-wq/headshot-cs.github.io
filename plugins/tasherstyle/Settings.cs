// Личные настройки эффектов в игре: трассеры, след гранат, урон у прицела, своя модель, эффект и звук убийства.
// Показываются во вкладке «Настройки» общего меню !menu / !vip (его рисует VIPCore, см. RegisterSettingsCaps).
// Белые трассеры и след гранат есть у всех. Эффекты, звуки и цветные варианты покупаются на сайте.
// Кто не купил, у того пункт выключен; попытка включить — сообщение в чат со ссылкой на сайт.
// Выбор хранится в таблице tasher_prefs (биты «выключено»), поэтому сохраняется между картами и заходами.
using System.Collections.Concurrent;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace TasherStyle;

public partial class TasherStyle
{
    // биты в tasher_prefs.off: 1 — трассеры, 2 — след гранат, 4 — эффект убийства, 8 — звук убийства, 16 — звук MVP, 32 — урон у прицела, 64 — своя модель, 128 — своё оружие, 256 — трейл за игроком,
    // 512 — колесо танцев на зажатую F (выкл), 1024 — меню на двойное F (это бит «включено»: по умолчанию выключено)
    private const int OffTracer = 1, OffTrail = 2, OffKillFx = 4, OffKillSnd = 8, OffMvp = 16, OffDamage = 32, OffModel = 64, OffWModel = 128, OffPTrail = 256,
        OffDanceKey = 512, OnMenuKey = 1024;
    private readonly ConcurrentDictionary<ulong, int> _prefs = new();
    // белый по умолчанию — у всех, без покупки
    private const string DefaultWhite = "255 255 255";

    // Inv — бит означает «включено» (пункт по умолчанию выключен)
    private record MenuItem(int Bit, string Name, string Shop, Func<PlayerStyle?, bool> Owned, bool Inv = false);

    private static readonly MenuItem[] SettingsItems =
    {
        new(OffTracer, "Трассеры пуль", "", _ => true),
        new(OffTrail, "След гранат", "", _ => true),
        new(OffDamage, "Урон у прицела", "", _ => true),
        new(OffModel, "Своя модель", "своей модели игрока", s => s is { Model.Length: > 0 }),
        new(OffKillFx, "Эффект убийства", "эффекты убийства", s => s is { KillFx.Length: > 0 }),
        new(OffKillSnd, "Звук убийства", "звуки убийства", s => s is { KillSnd.Length: > 0 }),
        new(OffPTrail, "Трейл за игроком", "трейла за игроком", s => s is { PTrail.Length: > 0 }),
        new(OffDanceKey, "Танцы на F", "", _ => true),
        new(OnMenuKey, "Меню на F дважды", "", _ => true, true),
    };

    private bool PrefOn(ulong sid, int bit) => !(_prefs.TryGetValue(sid, out var f) && (f & bit) != 0);
    private bool ItemOn(ulong sid, MenuItem it) => it.Inv ? !PrefOn(sid, it.Bit) : PrefOn(sid, it.Bit);

    private static async Task CreatePrefsTableAsync(MySqlConnection c)
    {
        await using var cmd = c.CreateCommand();
        cmd.CommandText = "CREATE TABLE IF NOT EXISTS tasher_prefs (steamid BIGINT UNSIGNED NOT NULL PRIMARY KEY, off INT NOT NULL DEFAULT 0) DEFAULT CHARSET=utf8mb4";
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task LoadPrefsAsync(MySqlConnection c)
    {
        await using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT steamid, off FROM tasher_prefs";
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) _prefs[r.GetUInt64(0)] = r.GetInt32(1);
    }

    private void SavePref(ulong sid, int off)
    {
        _prefs[sid] = off;
        Task.Run(async () =>
        {
            try
            {
                await using var c = new MySqlConnection(ConnString);
                await c.OpenAsync();
                await CreatePrefsTableAsync(c);
                await using var cmd = c.CreateCommand();
                cmd.CommandText = "INSERT INTO tasher_prefs (steamid, off) VALUES (@s, @o) ON DUPLICATE KEY UPDATE off=@o";
                cmd.Parameters.AddWithValue("@s", sid);
                cmd.Parameters.AddWithValue("@o", off);
                await cmd.ExecuteNonQueryAsync();
            }
            catch (Exception e) { Logger.LogError("[TASHER Style] не удалось сохранить настройки: {Error}", e.Message); }
        });
    }

    // Само меню (!menu и !vip — одно на двоих, с вкладками) рисует VIPCore. Отсюда ему отдаются пункты настроек:
    //   tasher:settings        — список (название, состояние: 1 вкл, 0 выкл, -1 не куплено)
    //   tasher:settings_toggle — переключить пункт по номеру (сообщение в чат пишет Toggle)
    // Типы — только из .NET и CounterStrikeSharp, поэтому плагинам не нужна общая библиотека.
    public static readonly PluginCapability<Func<CCSPlayerController, (string Name, int State)[]>> SettingsCap = new("tasher:settings");
    public static readonly PluginCapability<Action<CCSPlayerController, int>> SettingsToggleCap = new("tasher:settings_toggle");

    private void RegisterSettingsCaps()
    {
        Func<CCSPlayerController, (string Name, int State)[]> list = p =>
        {
            var style = StyleOf(p);
            return SettingsItems.Select(it => (it.Name, it.Owned(style) ? (ItemOn(p.SteamID, it) ? 1 : 0) : -1)).ToArray();
        };
        Action<CCSPlayerController, int> toggle = (p, i) => { if (i >= 0 && i < SettingsItems.Length) Toggle(p, SettingsItems[i]); };
        Capabilities.RegisterPluginCapability(SettingsCap, () => list);
        Capabilities.RegisterPluginCapability(SettingsToggleCap, () => toggle);
    }

    private void Toggle(CCSPlayerController p, MenuItem it)
    {
        if (!p.IsValid) return;
        if (!it.Owned(StyleOf(p)))
        {
            p.PrintToChat($"{Prefix}У тебя нет {it.Shop} — купить можно на {ChatColors.Lime}{Config.Site}{ChatColors.Default} в разделе «Оформление».");
            return;
        }
        var off = _prefs.GetValueOrDefault(p.SteamID) ^ it.Bit;
        SavePref(p.SteamID, off);
        var on = ((off & it.Bit) == 0) != it.Inv;
        p.PrintToChat($"{Prefix}{it.Name}: {(on ? $"{ChatColors.Lime}включено" : $"{ChatColors.Red}выключено")}");
    }
}
