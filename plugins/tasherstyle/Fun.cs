// Особые раунды и звуки серий убийств.
// Особый раунд — после него минимум 2 обычных (не в разминку, не в пистолетный и не в овертайм).
// Режимы (15.12.2026): все с ВХ, аим, паутинка, радархак, телепорт по метке, смертельные флешки, в новогодние дни снежный бой — оружие и закупка обычные,
// режим добавляет правило на один раунд (SpecialExtra.cs).
// Итог раунда плагин пишет в консоль строкой «TASHERFUN special_win <режим> <ct|t>» — сайт читает журнал и начисляет TasherCoins победителям.
// UPD: дополнительных звуков в игре нет (ни серий, ни начала особого раунда) — слышен только купленный звук убийства (Effects.cs).
// Первая кровь и эйс по-прежнему дают TasherCoins и опыт пропуска — их считает сайт по журналу (server/lib/fun.js).
using System.Drawing;
using System.Globalization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Cvars;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Memory.DynamicFunctions;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;

namespace TasherStyle;

public partial class TasherStyle
{
    // Allow — номера предметов (item definition index), которые можно держать и подбирать, кроме ножа, бомбы, брони и щипцов.
    // Free — оружие обычное (закупка разрешена), режим меняет только правила.
    private sealed record SpecialMode(string Name, string Hint, string[] Give, ushort[] Allow, bool Armor, int Hp = 0, float Gravity = 0f, bool Free = false, string NeedCvar = "", bool NoKnife = false, bool Winter = false);

    // 15.12.2026: оставлены только эти режимы; у всех оружие обычное, режим меняет только правила (SpecialExtra.cs)
    private static readonly Dictionary<string, SpecialMode> SpecialModes = new()
    {
        ["wh"] = new("Все с ВХ", "все видят всех сквозь стены", Array.Empty<string>(), Array.Empty<ushort>(), false, Free: true),
        ["aim"] = new("У всех аим", "прицел сам ведёт в голову", Array.Empty<string>(), Array.Empty<ushort>(), false, Free: true),
        ["web"] = new("Паутинка у всех", "зажми E — летишь паутиной", Array.Empty<string>(), Array.Empty<ushort>(), false, Free: true),
        ["radar"] = new("Радархак", "все противники на радаре", Array.Empty<string>(), Array.Empty<ushort>(), false, Free: true),
        ["tp"] = new("Телепорт по метке", "ставь метку — телепорт на неё", Array.Empty<string>(), Array.Empty<ushort>(), false, Free: true),
        ["flash"] = new("Смертельные флешки", "только флешки: ослепил — убил", new[] { "weapon_flashbang", "weapon_flashbang" }, new ushort[] { 43 }, false, NoKnife: true),
        // только в новогодние дни (Snow.cs)
        ["snow"] = new("Снежный бой", "только снежки: два попадания — убил", new[] { "weapon_decoy" }, new[] { DefDecoy }, false, Hp: 100, NoKnife: true, Winter: true),
    };
    private const ushort DefC4 = 49, DefHe = 44;
    private static readonly ushort[] AlwaysAllowed = { DefC4, 50, 51, 55 }; // бомба, броня, броня со шлемом, щипцы
    private static bool IsKnifeDef(ushort d) => d is 41 or 42 or 59 or 80 || d is >= 500 and < 600;
    private static bool AllowedIn(SpecialMode m, ushort d) => m.Free || (IsKnifeDef(d) && !m.NoKnife) || Array.IndexOf(AlwaysAllowed, d) >= 0 || Array.IndexOf(m.Allow, d) >= 0;

    private SpecialMode? _special;
    private string _specialKind = "", _lastSpecial = "";
    private string? _forcedSpecial;
    private string _forcedBy = "";
    private ulong _forcedBySid; // SteamID KING, чей заказ стоит на следующий раунд (0 — заказ админа или нет заказа)
    private readonly Dictionary<ulong, int> _kingRoundAt = new(); // SteamID → с какого раунда (счётчик _roundNo из Balance.cs) KING снова может заказать особый раунд
    private DateTime _specialAt;
    private int _sinceSpecial, _specialGap = 3;
    private int _specialRound = -100; // номер раунда (TotalRoundsPlayed + 1) последнего особого: после него минимум 2 обычных
    private bool _acqHooked;
    private readonly Dictionary<string, string> _cvarOrig = new();
    private readonly Dictionary<int, (CBaseModelEntity R, CBaseModelEntity G)> _glows = new();
    private readonly HashSet<int> _resetNext = new(); // кто дожил до конца особого раунда — в следующем раунде забираем «подарочное» оружие
    private CCSGameRulesProxy? _rulesProxy;

    private void LoadFun()
    {
        _specialGap = NextGap();
        LoadSpecialExtra();
        RegisterEventHandler<EventRoundStart>(FunRoundStart);
        RegisterEventHandler<EventRoundFreezeEnd>((_, _) => { if (_special is { Free: false }) foreach (var p in Utilities.GetPlayers()) ArmPlayer(p, false, true); return HookResult.Continue; });
        RegisterEventHandler<EventRoundEnd>(FunRoundEnd);
        RegisterEventHandler<EventPlayerDeath>(FunPlayerDeath);
        RegisterEventHandler<EventPlayerSpawn>((e, _) =>
        {
            // зашёл посреди особого раунда — выдаём то же, что у всех
            if (_special != null && (DateTime.UtcNow - _specialAt).TotalSeconds > 1 && e.Userid is { IsValid: true } p)
            { var slot = p.Slot; AddTimer(0.3f, () => { var x = Utilities.GetPlayerFromSlot(slot); if (x != null) ArmPlayer(x, true); }, TimerFlags.STOP_ON_MAPCHANGE); }
            return HookResult.Continue;
        });
        RegisterEventHandler<EventItemPickup>((e, _) =>
        {
            // запасной вариант, если запрет через игру недоступен: подобрал чужое — отбираем
            if (_special is { Free: false } m && e.Userid is { IsValid: true } p && e.Defindex is >= 0 and <= ushort.MaxValue && !AllowedIn(m, (ushort)e.Defindex))
            { var slot = p.Slot; AddTimer(0.1f, () => { var x = Utilities.GetPlayerFromSlot(slot); if (x != null) ArmPlayer(x, false); }, TimerFlags.STOP_ON_MAPCHANGE); }
            return HookResult.Continue;
        });
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            _glows.Clear(); // сущности прошлой карты уже удалены
            RestoreSpecial(); _forcedSpecial = null; _forcedBy = ""; _forcedBySid = 0; _kingRoundAt.Clear(); _resetNext.Clear(); _sinceSpecial = 0; _specialGap = NextGap(); _rulesProxy = null; _specialRound = -100;
        });
        AddCommand("css_special", "Следующий раунд — особый: css_special <режим|random|off>", CmdSpecial);
        // запрет закупки и подбора чужого оружия на время особого раунда
        // перехват подбора предметов нужен только особым раундам; когда они выключены — не трогаем закупку и подбор вовсе
        // (лишний перехват мог сбивать иконку бомбы у игроков)
        if (!Config.FunEnabled) return;
        try { VirtualFunctions.CCSPlayer_ItemServices_CanAcquireFunc.Hook(OnCanAcquire, HookMode.Pre); _acqHooked = true; }
        catch (Exception ex) { Logger.LogWarning("Особые раунды: запрет закупки недоступен ({Err}) — лишнее оружие будет отбираться после закупки", ex.Message); }
    }

    public override void Unload(bool hotReload)
    {
        RestoreSpecial();
        UnhookWeaponGive();
        if (_acqHooked) { try { VirtualFunctions.CCSPlayer_ItemServices_CanAcquireFunc.Unhook(OnCanAcquire, HookMode.Pre); } catch { } _acqHooked = false; }
    }

    private int NextGap()
    {
        // особый раунд не чаще чем через 2 обычных (3 — особый и два обычных после него)
        int a = Math.Clamp(Config.SpecialEveryMin, 3, 50), b = Math.Clamp(Config.SpecialEveryMax, a, 50);
        return Random.Shared.Next(a, b + 1);
    }

    private CCSGameRules? Rules()
    {
        try
        {
            if (_rulesProxy is not { IsValid: true })
                _rulesProxy = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault();
            return _rulesProxy?.GameRules;
        }
        catch { return null; }
    }

    private static bool IsAlive(CCSPlayerController p)
    {
        var pawn = p.PlayerPawn.Value;
        return pawn is { IsValid: true } && pawn.LifeState == (byte)LifeState_t.LIFE_ALIVE;
    }

    private static bool Has(CCSPlayerController p, ushort def)
    {
        var ws = p.PlayerPawn.Value?.WeaponServices;
        if (ws == null) return false;
        foreach (var h in ws.MyWeapons) { var w = h.Value; if (w is { IsValid: true } && w.AttributeManager.Item.ItemDefinitionIndex == def) return true; }
        return false;
    }

    private static int ConInt(string name, int def)
    {
        try { var c = ConVar.Find(name); if (c == null) return def; int v = c.GetPrimitiveValue<int>(); return v; } catch { return def; }
    }

    // текущее значение квара строкой (для возврата после раунда)
    private static string? ReadCvar(string name)
    {
        try
        {
            var c = ConVar.Find(name); if (c == null) return null;
            switch (c.Type.ToString())
            {
                case "Bool": { bool v = c.GetPrimitiveValue<bool>(); return v ? "1" : "0"; }
                case "Int32": { int v = c.GetPrimitiveValue<int>(); return v.ToString(CultureInfo.InvariantCulture); }
                case "Float32": { float v = c.GetPrimitiveValue<float>(); return v.ToString(CultureInfo.InvariantCulture); }
                default: return null;
            }
        }
        catch { return null; }
    }

    private void SetCvar(string name, string value, string fallback)
    {
        if (!_cvarOrig.ContainsKey(name))
        {
            var cur = ReadCvar(name);
            _cvarOrig[name] = cur == null || cur == value ? fallback : cur;
        }
        // weapon_recoil_scale и weapon_accuracy_nospread — «читерские» переменные: без снятия флага сервер их не меняет
        try { var cv = ConVar.Find(name); if (cv != null && (cv.Flags & ConVarFlags.FCVAR_CHEAT) != 0) cv.Flags &= ~ConVarFlags.FCVAR_CHEAT; } catch { }
        Server.ExecuteCommand($"{name} {value}");
        ReplicateAll(name, value);
    }

    // Отдачу и разброс игра у игрока предсказывает сама, по своей копии переменной. Если она не совпадает с серверной,
    // прицел «уезжает» — поэтому значение отправляем каждому игроку напрямую.
    private static readonly HashSet<string> ClientCvars = new() { "weapon_recoil_scale", "weapon_accuracy_nospread" };
    private static void ReplicateAll(string name, string value)
    {
        if (!ClientCvars.Contains(name)) return;
        foreach (var pl in Utilities.GetPlayers())
            if (pl is { IsValid: true, IsBot: false }) try { pl.ReplicateConVar(name, value); } catch { }
    }

    private static int HumansInTeams() => Utilities.GetPlayers().Count(p => p is { IsValid: true, IsBot: false, IsHLTV: false } && p.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist);

    private bool ModeReady(SpecialMode m) => (!m.Winter || SnowOn()) && (m.NeedCvar.Length == 0 || ConVar.Find(m.NeedCvar) != null);

    // ---------- начало раунда: решаем, особый ли он ----------
    private HookResult FunRoundStart(EventRoundStart e, GameEventInfo info)
    {
        RestoreSpecial();
        var rules = Rules();
        if (rules == null || rules.WarmupPeriod) return HookResult.Continue;
        // забрать у выживших оружие прошлого особого раунда
        if (_resetNext.Count > 0)
        {
            var slots = _resetNext.ToArray(); _resetNext.Clear();
            AddTimer(0.2f, () => { if (_special is { Free: false }) return; foreach (var s in slots) { var p = Utilities.GetPlayerFromSlot(s); if (p != null) ResetLoadout(p); } }, TimerFlags.STOP_ON_MAPCHANGE);
        }
        // раунд, заказанный KING (или админом), запускается и когда случайные особые раунды выключены (FunEnabled)
        string? kind = null;
        if (_forcedSpecial != null) { kind = _forcedSpecial; _forcedSpecial = null; _forcedBy = ""; _forcedBySid = 0; }
        if (kind == null && !Config.FunEnabled) return HookResult.Continue;
        int round = rules.TotalRoundsPlayed + 1, max = ConInt("mp_maxrounds", 24), half = max / 2;
        if (round == 1) _specialRound = -100; // новый матч
        _sinceSpecial++;
        if (kind != null) { }
        else if (round != 1 && round != half + 1 && (max <= 0 || round <= max) && _sinceSpecial >= _specialGap && round >= _specialRound + 3 && HumansInTeams() >= Math.Max(1, Config.SpecialMinHumans))
        {
            // список из настроек сервера мог остаться со старыми режимами — берём все текущие
            var all = SpecialModes.Where(x => ModeReady(x.Value)).Select(x => x.Key).ToList();
            var pool = all.Where(k => k != _lastSpecial).ToList();
            if (pool.Count == 0) pool = all;
            if (pool.Count > 0) kind = pool[Random.Shared.Next(pool.Count)];
        }
        if (kind == null || !SpecialModes.TryGetValue(kind, out var m)) return HookResult.Continue;
        _sinceSpecial = 0; _specialGap = NextGap(); _lastSpecial = kind; _specialRound = round;
        StartSpecial(kind, m);
        return HookResult.Continue;
    }

    // Карточка начала раунда — панель меню-аддона (VIPCore, возможность tasher:special_card); если аддона нет —
    // запасная надпись по центру экрана. Бонус за победу — Config.SpecialWinTk (как SPECIAL.tk в server/lib/fun.js).
    private static readonly PluginCapability<Func<CCSPlayerController, string, string, string, int, bool>> SpecialCardCap = new("tasher:special_card");

    private static string Cap1(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];

    private string SpecialCardHtml(SpecialMode m) =>
        "<font class='fontSize-s fontWeight-Bold' color='#b5e853'>ОСОБЫЙ РАУНД</font><br>" +
        $"<font class='fontSize-xl fontWeight-Bold' color='#ffffff'>{m.Name}</font><br>" +
        $"<font class='fontSize-m' color='#c9d2db'>{Cap1(m.Hint)}</font><br>" +
        $"<font class='fontSize-m fontWeight-Bold' color='#f5c451'>за победу +{Config.SpecialWinTk} ТК</font>";

    private void ShowSpecialCard(string kind, SpecialMode m)
    {
        Func<CCSPlayerController, string, string, string, int, bool>? card = null;
        try { card = SpecialCardCap.Get(); } catch { }
        var html = SpecialCardHtml(m);
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false, IsHLTV: false }) continue;
            var shown = false;
            try { shown = card?.Invoke(p, kind, m.Name, Cap1(m.Hint), Config.SpecialWinTk) == true; } catch { }
            if (!shown) p.PrintToCenterHtml(html, 6);
        }
    }

    private void StartSpecial(string kind, SpecialMode m)
    {
        _special = m; _specialKind = kind; _specialAt = DateTime.UtcNow;
        if (m.Gravity > 0) SetCvar("sv_gravity", m.Gravity.ToString(CultureInfo.InvariantCulture), "800");
        if (kind == "aim") { SetCvar("weapon_recoil_scale", "0", "2"); SetCvar("weapon_accuracy_nospread", "1", "0"); }
        // объявление — карточкой на экране (не в чате), 6 секунд
        ShowSpecialCard(kind, m);
        AddTimer(0.3f, () => { if (_special == m) foreach (var p in Utilities.GetPlayers()) ArmPlayer(p, true); }, TimerFlags.STOP_ON_MAPCHANGE);
        Logger.LogInformation("Особый раунд: {Kind}", kind);
    }

    // выдать оружие и свойства режима; force — заново, иначе только если есть лишнее или не хватает нужного;
    // heal — выставить здоровье режима (не при отборе подобранного оружия: иначе подбор лечил бы посреди боя)
    private void ArmPlayer(CCSPlayerController p, bool force, bool heal = false)
    {
        if (_special is not { } m || p is not { IsValid: true } || p.IsHLTV) return;
        if (p.Team is not (CsTeam.Terrorist or CsTeam.CounterTerrorist) || !IsAlive(p)) return;
        var pawn = p.PlayerPawn.Value!;
        if (!m.Free)
        {
            bool hasC4 = false, extra = false;
            var have = new HashSet<ushort>();
            var ws = pawn.WeaponServices;
            if (ws != null)
                foreach (var h in ws.MyWeapons)
                {
                    var w = h.Value; if (w is not { IsValid: true }) continue;
                    var d = w.AttributeManager.Item.ItemDefinitionIndex;
                    if (d == DefC4) hasC4 = true; else if (!AllowedIn(m, d)) extra = true; else have.Add(d);
                }
            var missing = m.Allow.Any(a => !have.Contains(a)) && _specialKind is not ("flash" or "snow"); // флешки и снежки бросают — их отсутствие не повод всё перевыдавать
            if (force || extra || missing)
            {
                p.RemoveWeapons();
                if (!m.NoKnife) p.GiveNamedItem(p.Team == CsTeam.Terrorist ? "weapon_knife_t" : "weapon_knife");
                foreach (var g in m.Give) p.GiveNamedItem(g);
                if (hasC4) p.GiveNamedItem("weapon_c4");
            }
            if (force && m.Armor) p.GiveNamedItem("item_assaultsuit");
        }
        if (m.Hp > 0 && (force || heal))
        {
            pawn.Health = m.Hp; Utilities.SetStateChanged(pawn, "CBaseEntity", "m_iHealth");
            pawn.ArmorValue = 0; Utilities.SetStateChanged(pawn, "CCSPlayerPawn", "m_ArmorValue");
        }
        if (!force) return;
        if (_specialKind == "wh") AddGlow(p);
    }

    private static void SetAlpha(CCSPlayerPawn pawn, int alpha)
    {
        try
        {
            pawn.RenderMode = alpha >= 255 ? RenderMode_t.kRenderNormal : RenderMode_t.kRenderTransAlpha;
            pawn.Render = Color.FromArgb(alpha, 255, 255, 255);
            Utilities.SetStateChanged(pawn, "CBaseModelEntity", "m_nRenderMode");
            Utilities.SetStateChanged(pawn, "CBaseModelEntity", "m_clrRender");
        }
        catch { }
    }

    // «ВХ»: светящаяся копия модели игрока, видна всем сквозь стены
    private void AddGlow(CCSPlayerController p)
    {
        RemoveGlow(p.Slot);
        try
        {
            var pawn = p.PlayerPawn.Value; if (pawn is not { IsValid: true }) return;
            var model = pawn.CBodyComponent?.SceneNode?.GetSkeletonInstance().ModelState.ModelName ?? "";
            if (model.Length == 0) return;
            var r = Utilities.CreateEntityByName<CBaseModelEntity>("prop_dynamic");
            var g = Utilities.CreateEntityByName<CBaseModelEntity>("prop_dynamic");
            if (r == null || g == null) { r?.Remove(); g?.Remove(); return; }
            r.SetModel(model); r.Spawnflags = 256u; r.RenderMode = RenderMode_t.kRenderNone; r.DispatchSpawn();
            g.SetModel(model); g.Spawnflags = 256u; g.RenderMode = RenderMode_t.kRenderTransAlpha; g.Render = Color.FromArgb(1, 255, 255, 255); g.DispatchSpawn();
            g.Glow.GlowColorOverride = p.Team == CsTeam.Terrorist ? Color.FromArgb(255, 255, 170, 60) : Color.FromArgb(255, 90, 170, 255);
            g.Glow.GlowRange = 5000; g.Glow.GlowRangeMin = 20; g.Glow.GlowTeam = -1; g.Glow.GlowType = 3;
            r.AcceptInput("FollowEntity", pawn, r, "!activator");
            g.AcceptInput("FollowEntity", r, g, "!activator");
            _glows[p.Slot] = (r, g);
        }
        catch (Exception ex) { Logger.LogWarning("ВХ-подсветка не создалась: {Err}", ex.Message); }
    }

    private void RemoveGlow(int slot)
    {
        if (!_glows.Remove(slot, out var e)) return;
        try { if (e.G.IsValid) e.G.Remove(); } catch { }
        try { if (e.R.IsValid) e.R.Remove(); } catch { }
    }

    // после особого раунда: у выживших — нож и обычный пистолет, без бесплатной брони
    private void ResetLoadout(CCSPlayerController p)
    {
        if (p is not { IsValid: true } || p.IsHLTV || p.Team is not (CsTeam.Terrorist or CsTeam.CounterTerrorist) || !IsAlive(p)) return;
        var hasC4 = Has(p, DefC4);
        p.RemoveWeapons();
        p.GiveNamedItem(p.Team == CsTeam.Terrorist ? "weapon_knife_t" : "weapon_knife");
        p.GiveNamedItem(p.Team == CsTeam.Terrorist ? "weapon_glock" : "weapon_usp_silencer");
        if (hasC4) p.GiveNamedItem("weapon_c4");
        var pawn = p.PlayerPawn.Value!;
        pawn.ArmorValue = 0; Utilities.SetStateChanged(pawn, "CCSPlayerPawn", "m_ArmorValue");
    }

    private HookResult FunRoundEnd(EventRoundEnd e, GameEventInfo info)
    {
        if (_special == null) return HookResult.Continue;
        var team = e.Winner == 3 ? "ct" : e.Winner == 2 ? "t" : null;
        // строка для сайта (он начисляет TasherCoins победителям и пишет в чат)
        if (team != null) Console.WriteLine($"TASHERFUN special_win {_specialKind} {team}");
        _resetNext.Clear();
        if (!_special.Free)
            foreach (var p in Utilities.GetPlayers())
                if (p is { IsValid: true, IsHLTV: false } && IsAlive(p)) _resetNext.Add(p.Slot);
        RestoreSpecial();
        return HookResult.Continue;
    }

    private void RestoreSpecial()
    {
        foreach (var (k, v) in _cvarOrig) { Server.ExecuteCommand($"{k} {v}"); ReplicateAll(k, v); }
        _cvarOrig.Clear();
        foreach (var s in _glows.Keys.ToArray()) RemoveGlow(s);
        StopSpecialExtra();
        _special = null; _specialKind = "";
    }

    private HookResult OnCanAcquire(DynamicHook h)
    {
        var m = _special;
        if (m == null || m.Free) return HookResult.Continue;
        try
        {
            var method = h.GetParam<AcquireMethod>(2);
            var d = h.GetParam<CEconItemView>(1).ItemDefinitionIndex;
            if (method == AcquireMethod.PickUp && AllowedIn(m, d)) return HookResult.Continue;
            h.SetReturn(AcquireResult.NotAllowedByProhibition);
            return HookResult.Stop;
        }
        catch { return HookResult.Continue; }
    }

    // css_special <режим|random|off> — с консоли сервера (RCON, админка сайта) или админом с @css/root
    private void CmdSpecial(CCSPlayerController? p, CommandInfo info)
    {
        if (p != null && !AdminManager.PlayerHasPermissions(p, "@css/root")) { info.ReplyToCommand("[TASHER] Нет доступа"); return; }
        var arg = info.ArgCount > 1 ? info.GetArg(1).Trim().ToLowerInvariant() : "random";
        if (arg == "off") { KingOrderDropped(); _forcedSpecial = null; info.ReplyToCommand("[TASHER] Особый раунд отменён"); return; }
        if (arg == "random")
        {
            // раньше при единственном доступном режиме (он же прошлый) список был пуст и команда падала
            var ready = SpecialModes.Where(x => ModeReady(x.Value)).Select(x => x.Key).ToList();
            var keys = ready.Where(k => k != _lastSpecial).ToList();
            if (keys.Count == 0) keys = ready;
            if (keys.Count == 0) { info.ReplyToCommand("[TASHER] На этом сервере нет доступных особых режимов"); return; }
            arg = keys[Random.Shared.Next(keys.Count)];
        }
        if (!SpecialModes.TryGetValue(arg, out var m)) { info.ReplyToCommand("[TASHER] Режимы: " + string.Join(", ", SpecialModes.Keys) + ", random, off"); return; }
        if (!ModeReady(m)) { info.ReplyToCommand($"[TASHER] Режим {arg} сейчас недоступен ({(m.Winter ? "только в новогодние дни или после css_snow on" : "нет квара " + m.NeedCvar)})"); return; }
        KingOrderDropped();
        _forcedSpecial = arg;
        info.ReplyToCommand($"[TASHER] Следующий раунд — особый: {m.Name} ({arg})");
        Server.PrintToChatAll($"{Prefix}Следующий раунд — {ChatColors.Gold}особый: {m.Name}");
    }

    // ---------- смерть игрока ----------
    // UPD: звуки серий (первая кровь, двойное … эйс) отключены — слышен только купленный звук убийства из Effects.cs.
    private HookResult FunPlayerDeath(EventPlayerDeath e, GameEventInfo info)
    {
        if (e.Userid is { IsValid: true } v) RemoveGlow(v.Slot); // убитый больше не светится
        return HookResult.Continue;
    }
}
