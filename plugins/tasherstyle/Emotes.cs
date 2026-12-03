// Эмоции и танцы (плагин Fortnite Emotes & Dances от Cruze03): покупаются на сайте за рубли, навсегда.
// Сайт пишет купленные ключи в таблицу tasher_emotes (steamid -> ключи через запятую, в порядке покупки).
// Здесь: блокируем чужие эмоции (меню !emotes/!dances, бинды css_emotes, триггеры чата) и даём свою команду
// !e — список своих эмоций с номерами, !e <номер или название> — включить; для бинда: bind x "css_e 1".
// Плагин эмоций необязателен: если его нет, всё это просто выключено (EmoteBridge не загружается).
using System.Runtime.CompilerServices;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Utils;
using FortniteEmotes.API;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace TasherStyle;

public partial class TasherStyle
{
    // steamid -> купленные ключи эмоций в порядке покупки
    private volatile Dictionary<ulong, string[]> _emotes = new();
    private EmoteBridge? _emoteBridge;

    // названия, как их показывает плагин эмоций (его lang/en.json) — по ним API включает эмоцию
    internal static readonly Dictionary<string, string> EmoteNames = new()
    {
        ["DanceMoves"] = "Dance Moves",
        ["ElectroShuffle"] = "Electro Shuffle",
        ["Emote_AerobicChamp"] = "Aerobic",
        ["Emote_Bendy"] = "Bendy",
        ["Emote_BandOfTheFort"] = "Best Mates",
        ["Emote_BlowKiss"] = "Blow Kiss",
        ["Emote_BoogieDown"] = "Boogie Down",
        ["Emote_Bring_It_On"] = "Come To Me",
        ["Emote_Calculated"] = "Calculated",
        ["Emote_Capoeira"] = "Capoeira",
        ["Emote_Celebration"] = "Celebration",
        ["Emote_Charleston"] = "Flapper",
        ["Emote_Chicken"] = "Chicken",
        ["Emote_Confused"] = "Confused",
        ["Emote_Chug"] = "Chug",
        ["Emote_Cry"] = "Cry",
        ["Emote_Dab"] = "Dab",
        ["Emote_Dance_Breakdance"] = "Break Dance",
        ["Emote_Dance_Disco_T3"] = "Disco Fever",
        ["Emote_Dance_Loser"] = "Take The L",
        ["Emote_Dance_NoBones"] = "Boneless",
        ["Emote_Dance_Pump"] = "Pump",
        ["Emote_Dance_RideThePony"] = "Ride The Pony",
        ["Emote_Dance_Shoot"] = "Hype",
        ["Emote_Dance_SwipeIt"] = "Shake It Up",
        ["Emote_DG_Disco"] = "Disco Fever 2",
        ["Emote_Dance_Worm"] = "The Worm",
        ["Emote_DustingOffHands"] = "Band of the Fort",
        ["Emote_DustOffShoulders"] = "Shake It Up 2",
        ["Emote_EasternBloc"] = "Eastern Bloc",
        ["Emote_Facepalm"] = "Facepalm",
        ["Emote_FancyFeet"] = "Dream Feet",
        ["Emote_Fishing"] = "On the Hook",
        ["Emote_Flex"] = "Flex",
        ["Emote_FlippnSexy"] = "Flippn",
        ["Emote_FlossDance"] = "Floss",
        ["Emote_Fonzie_Pistol"] = "Finger Guns",
        ["Emote_Fresh"] = "Fresh",
        ["Emote_golfclap"] = "Golf Clap",
        ["Emote_GrooveJam"] = "Groove Jam",
        ["Emote_guitar"] = "Guitar",
        ["Emote_HandSignals"] = "Hand Signals",
        ["Emote_HeelClick"] = "Click!",
        ["Emote_Hillbilly_Shuffle"] = "Shuffle",
        ["Emote_Hip_Hop"] = "Hip Hop",
        ["Emote_Hula"] = "Hula Hop",
        ["Emote_Hotstuff"] = "Hot Stuff",
        ["Emote_IBreakYou"] = "Breaking Point",
        ["Emote_IHeartYou"] = "True Love",
        ["Emote_InfiniDab"] = "Infinite Dab",
        ["Emote_Intensity"] = "Intensity",
        ["Emote_IrishJig"] = "Turkish Dabke",
        ["Emote_KoreanEagle"] = "Eagle",
        ["Emote_Kpop"] = "True Heart",
        ["Emote_Laugh"] = "Laugh",
        ["Emote_LivingLarge"] = "Living Large",
        ["Emote_Luchador"] = "Luchador",
        ["Emote_Make_It_Rain"] = "Make It Rain",
        ["Emote_Maracas"] = "Maracas",
        ["Emote_Mask_Off"] = "Orange Justice",
        ["Emote_NotToday"] = "Not Today",
        ["Emote_PopLock"] = "Pop Lock",
        ["Emote_PopRock"] = "Star Power",
        ["Emote_RobotDance"] = "Robot",
        ["Emote_RockPaperScissor_Rock"] = "Rock",
        ["Emote_RockPaperScissor_Paper"] = "Paper",
        ["Emote_RockPaperScissor_Scissor"] = "Scissors",
        ["Emote_Salt"] = "Salt",
        ["Emote_Salute"] = "Salute",
        ["Emote_SmoothDrive"] = "Drive Car",
        ["Emote_Snap"] = "Snap",
        ["Emote_StageBow"] = "Stage Bow",
        ["Emote_TechnoZombie"] = "Reanimated",
        ["Emote_ThumbsDown"] = "Thumbs Down",
        ["Emote_ThumbsUp"] = "Thumbs Up",
        ["Emote_Twist"] = "Twist",
        ["Emote_WarehouseDance"] = "Ware House",
        ["Emote_Wave"] = "Wave",
        ["Emote_Wiggle"] = "Wiggle",
        ["Emote_Yeet"] = "Yeet",
        ["Emote_Youre_Awesome"] = "You're Awesome",
        ["Emote_Zippy_Dance"] = "Rambunctious"
    };
    internal static string EmoteName(string key) => EmoteNames.TryGetValue(key, out var n) ? n : key;

    public override void OnAllPluginsLoaded(bool hotReload)
    {
        try { _emoteBridge = HookEmotes(); }
        catch (Exception e) { _emoteBridge = null; Logger.LogInformation("[TASHER Style] эмоции выключены: плагин FortniteEmotes не найден ({Error})", e.Message); }
        if (_emoteBridge != null) Logger.LogInformation("[TASHER Style] эмоции: подключено к FortniteEmotes");
    }

    // отдельный метод: если сборки FortniteEmotesNDancesAPI нет, ошибка случится при его вызове и будет поймана выше
    [MethodImpl(MethodImplOptions.NoInlining)]
    private EmoteBridge? HookEmotes() => EmoteBridge.TryCreate(this);

    internal static async Task CreateEmotesTableAsync(MySqlConnection c)
    {
        await using var cmd = c.CreateCommand();
        cmd.CommandText = "CREATE TABLE IF NOT EXISTS tasher_emotes (steamid BIGINT UNSIGNED NOT NULL PRIMARY KEY, emotes TEXT NOT NULL) DEFAULT CHARSET=utf8mb4";
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task LoadEmotesAsync(MySqlConnection c)
    {
        var map = new Dictionary<ulong, string[]>();
        await using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT steamid, emotes FROM tasher_emotes";
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            map[r.GetUInt64(0)] = r.GetString(1).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        _emotes = map;
    }

    internal string[] EmotesOf(ulong sid) => _emotes.TryGetValue(sid, out var l) ? l : Array.Empty<string>();
    // главный админ (@css/root) может включать любые — например, чтобы записать превью танцев для сайта
    internal bool EmoteOwned(CCSPlayerController p, string key) => !p.IsBot && (EmotesOf(p.SteamID).Contains(key, StringComparer.OrdinalIgnoreCase)
        || CounterStrikeSharp.API.Modules.Admin.AdminManager.PlayerHasPermissions(p, "@css/root"));
    internal void EmoteDenied(CCSPlayerController p, string key) =>
        p.PrintToChat($"{Prefix}{ChatColors.Red}«{EmoteName(key)}» не куплена.{ChatColors.Default} Эмоции и танцы — на {ChatColors.Lime}{Config.Site}{ChatColors.Default}, твои: {ChatColors.Lime}!e");

    [ConsoleCommand("css_e", "Мои эмоции и танцы: !e — список, !e <номер> — включить")]
    [ConsoleCommand("css_emote", "Мои эмоции и танцы: !e — список, !e <номер> — включить")]
    public void OnEmoteCommand(CCSPlayerController? player, CommandInfo cmd)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (_emoteBridge == null) { player.PrintToChat($"{Prefix}Эмоции на этом сервере пока выключены."); return; }
        var mine = EmotesOf(player.SteamID);
        var arg = cmd.ArgCount > 1 ? cmd.ArgString.Trim() : "";
        if (arg.Length == 0)
        {
            if (mine.Length == 0) { player.PrintToChat($"{Prefix}У тебя пока нет эмоций. Купить — на {ChatColors.Lime}{Config.Site}{ChatColors.Default} (Магазин → Эмоции)"); return; }
            player.PrintToChat($"{Prefix}Твои эмоции ({mine.Length}) — включить: {ChatColors.Lime}!e <номер>{ChatColors.Default}, бинд: {ChatColors.Lime}bind x \"css_e 1\"");
            for (var i = 0; i < mine.Length; i += 4)
                player.PrintToChat(" " + string.Join("   ", mine.Skip(i).Take(4).Select((k, j) => $"{ChatColors.Gold}{i + j + 1}{ChatColors.Default} {EmoteName(k)}")));
            return;
        }
        string? key = null;
        if (int.TryParse(arg, out var n)) { if (n >= 1 && n <= mine.Length) key = mine[n - 1]; }
        else key = mine.FirstOrDefault(k => EmoteName(k).Equals(arg, StringComparison.OrdinalIgnoreCase) || k.Equals(arg, StringComparison.OrdinalIgnoreCase))
                ?? mine.FirstOrDefault(k => EmoteName(k).Contains(arg, StringComparison.OrdinalIgnoreCase));
        if (key == null) { player.PrintToChat($"{Prefix}Нет такой эмоции в твоём списке. Список: {ChatColors.Lime}!e"); return; }
        try
        {
            if (!PlayEmote(player, key, out var err) && !string.IsNullOrEmpty(err)) player.PrintToChat(err);
        }
        catch (Exception e) { Logger.LogWarning("[TASHER Style] эмоция {Key}: {Error}", key, e.Message); player.PrintToChat($"{Prefix}Не получилось включить «{EmoteName(key)}»."); }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private bool PlayEmote(CCSPlayerController p, string key, out string err) => _emoteBridge!.Play(p, key, out err);
    [MethodImpl(MethodImplOptions.NoInlining)]
    private string[] AllDances() => _emoteBridge?.Dances() ?? Array.Empty<string>();
    [MethodImpl(MethodImplOptions.NoInlining)]
    private void StopDance(CCSPlayerController p) => _emoteBridge?.Stop(p);

    // ---------- колесо танцев (рисует VIPCore: Menus/TasherHud.cs, команда css_dw) ----------
    //   tasher:dances     — танцы игрока по порядку покупки (ключ плагина, название); главному админу — все
    //   tasher:dance_play — включить танец по ключу, ответ: "" или текст ошибки
    //   tasher:dance_stop — остановить танец
    public static readonly PluginCapability<Func<CCSPlayerController, (string Key, string Name)[]>> DancesCap = new("tasher:dances");
    public static readonly PluginCapability<Func<CCSPlayerController, string, string>> DancePlayCap = new("tasher:dance_play");
    public static readonly PluginCapability<Action<CCSPlayerController>> DanceStopCap = new("tasher:dance_stop");

    private static string NoColors(string s) => new string(s.Where(ch => ch >= ' ').ToArray()).Trim();

    private void RegisterDanceCaps()
    {
        Func<CCSPlayerController, (string Key, string Name)[]> list = p =>
        {
            if (p is not { IsValid: true } || _emoteBridge == null) return Array.Empty<(string, string)>();
            IEnumerable<string> keys = EmotesOf(p.SteamID);
            if (CounterStrikeSharp.API.Modules.Admin.AdminManager.PlayerHasPermissions(p, "@css/root"))
                try { keys = keys.Concat(AllDances().OrderBy(EmoteName, StringComparer.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase); } catch { }
            return keys.Select(k => (k, EmoteName(k))).ToArray();
        };
        Func<CCSPlayerController, string, string> play = (p, key) =>
        {
            if (p is not { IsValid: true }) return "";
            if (_emoteBridge == null) return "Танцы на сервере пока выключены";
            if (!EmoteOwned(p, key)) return $"«{EmoteName(key)}» не куплен — {Config.Site}";
            try { return PlayEmote(p, key, out var err) ? "" : NoColors(err).Length > 0 ? NoColors(err) : "Сейчас танцевать нельзя"; }
            catch (Exception e) { Logger.LogWarning("[TASHER Style] танец {Key}: {Error}", key, e.Message); return "Не получилось включить танец"; }
        };
        Action<CCSPlayerController> stop = p => { try { if (p is { IsValid: true }) StopDance(p); } catch { } };
        Capabilities.RegisterPluginCapability(DancesCap, () => list);
        Capabilities.RegisterPluginCapability(DancePlayCap, () => play);
        Capabilities.RegisterPluginCapability(DanceStopCap, () => stop);
    }

    // ---------- клавиша F (осмотр оружия): зажать — колесо танцев, дважды — меню ----------
    // Сервер не может назначить игроку клавишу (bind), поэтому используем ту, что игра и так присылает: осмотр оружия.
    private readonly Dictionary<int, (float Held, bool Fired, float LastTap)> _inspect = new();
    // F «взведена»: видели её отпущенной у живого игрока в команде. При заходе (выбор команды, наблюдение)
    // поле «зажата F» бывает true само по себе — без этого колесо танцев открывалось при входе на сервер
    private readonly HashSet<int> _inspArmed = new();
    private const float HoldToWheel = 0.35f, DoubleTap = 0.45f;

    private void LoadDanceKeys()
    {
        RegisterDanceCaps();
        RegisterListener<Listeners.OnTick>(InspectTick);
        RegisterListener<Listeners.OnClientDisconnect>(slot => { _inspect.Remove(slot); _inspArmed.Remove(slot); });
        RegisterEventHandler<EventInspectWeapon>((e, _) =>
        {
            if (e.Userid is not { IsValid: true, IsBot: false } p) return HookResult.Continue;
            // без поля «зажата F» — двойное F открывает колесо танцев; с ним — меню (если включено в настройках)
            var cmd = _holdUnknown ? (PrefOn(p.SteamID, OffDanceKey) && _emoteBridge != null ? "css_dw" : "")
                : ItemOn(p.SteamID, SettingsItems.First(i => i.Bit == OnMenuKey)) ? "css_menu" : "";
            if (cmd.Length == 0) return HookResult.Continue;
            var now = Server.CurrentTime;
            var st = _inspect.GetValueOrDefault(p.Slot);
            if (now - st.LastTap <= DoubleTap) { st.LastTap = 0; _inspect[p.Slot] = st; Server.NextFrame(() => { if (p.IsValid) p.ExecuteClientCommandFromServer(cmd); }); }
            else { st.LastTap = now; _inspect[p.Slot] = st; }
            return HookResult.Continue;
        });
    }

    // зажата ли F: поле m_bIsHoldingLookAtWeapon у WeaponServices (читаем по схеме игры; если его нет — null,
    // тогда колесо открывается двойным нажатием F, а меню на F отключается)
    private bool _holdUnknown;
    private static bool? HoldingInspect(CCSPlayerPawn pawn)
    {
        try
        {
            var ws = pawn.WeaponServices;
            if (ws == null || ws.Handle == IntPtr.Zero) return false;
            return CounterStrikeSharp.API.Modules.Memory.Schema.GetSchemaValue<bool>(ws.Handle, "CCSPlayer_WeaponServices", "m_bIsHoldingLookAtWeapon");
        }
        catch { return null; }
    }

    private void InspectTick()
    {
        if (_holdUnknown || Server.TickCount % 4 != 0) return;
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false } || p.PlayerPawn.Value is not { IsValid: true } pawn) continue;
            var st = _inspect.GetValueOrDefault(p.Slot);
            // выбирает команду, мёртв или наблюдает — колесо не открываем и ждём, пока F снова будет отпущена
            if (p.TeamNum < 2 || !p.PawnIsAlive)
            {
                _inspArmed.Remove(p.Slot);
                if (st.Held > 0 || st.Fired) _inspect[p.Slot] = (0, false, st.LastTap);
                continue;
            }
            var held = HoldingInspect(pawn);
            if (held == null) { _holdUnknown = true; return; }
            if (held == false) { _inspArmed.Add(p.Slot); if (st.Held > 0 || st.Fired) _inspect[p.Slot] = (0, false, st.LastTap); continue; }
            if (!_inspArmed.Contains(p.Slot)) continue; // «зажата» с самого появления — это не нажатие
            var now = Server.CurrentTime;
            if (st.Held <= 0) { _inspect[p.Slot] = (now, false, st.LastTap); continue; }
            if (st.Fired || now - st.Held < HoldToWheel || !PrefOn(p.SteamID, OffDanceKey) || _emoteBridge == null) continue;
            _inspect[p.Slot] = (st.Held, true, 0); // зажатие — не «двойное нажатие» для меню
            p.ExecuteClientCommandFromServer("css_dw");
        }
    }
}

// всё, что касается API плагина эмоций, — только здесь
internal sealed class EmoteBridge
{
    private readonly TasherStyle _p;
    private readonly IFortniteEmotesAPI _api;
    private EmoteBridge(TasherStyle p, IFortniteEmotesAPI api) { _p = p; _api = api; }

    public static EmoteBridge? TryCreate(TasherStyle p)
    {
        var api = new PluginCapability<IFortniteEmotesAPI>("FortniteEmotes").Get();
        if (api == null) return null;
        var b = new EmoteBridge(p, api);
        api.OnPlayerEmotePre += b.OnPre;
        return b;
    }

    // любая эмоция (меню, бинд, чат, команда админа) — только если игрок её купил
    private HookResult OnPre(CCSPlayerController player, Emote emote)
    {
        if (player is not { IsValid: true }) return HookResult.Continue;
        if (player.IsBot || _p.EmoteOwned(player, emote.Name)) return HookResult.Continue;
        _p.EmoteDenied(player, emote.Name);
        return HookResult.Handled;
    }

    public string[] Dances() => _api.GetDanceList().Select(x => x.Name).ToArray();
    public void Stop(CCSPlayerController p) => _api.StopEmote(p);

    public bool Play(CCSPlayerController p, string key, out string err)
    {
        var e = _api.GetEmoteList().FirstOrDefault(x => x.Name.Equals(key, StringComparison.OrdinalIgnoreCase));
        var d = e == null ? _api.GetDanceList().FirstOrDefault(x => x.Name.Equals(key, StringComparison.OrdinalIgnoreCase)) : null;
        err = "";
        if (e == null && d == null) { err = $" «{TasherStyle.EmoteName(key)}» нет на сервере"; return false; }
        var name = TasherStyle.EmoteName(key);
        return e != null ? _api.PlayEmote(p, name, ref err) : _api.PlayDance(p, name, ref err);
    }
}
