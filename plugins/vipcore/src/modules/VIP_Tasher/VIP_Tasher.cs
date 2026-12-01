// TASHER: способности привилегий (модуль VIPCore). Что у какой привилегии — в vip.json (server/deploy/vip-setup.sh):
//   NoFallDamage — без урона от падения (все привилегии)
//   AntiFlash    — флешки союзников не слепят (ELITE и выше)
//   Bhop         — распрыжка: зажми пробел, прыжки сами (KING)
//   Web          — паутинка: после конца раунда зажми E — тянет туда, куда смотрел (LEGEND, TITAN и KING)
//   CustomRounds — особые раунды по заказу (KING): карточка в меню, сам раунд запускает TASHER Style (KingRounds.cs)
//   Speed        — скорость бега, множитель (TITAN и KING: 1.15)
//   Respawn      — возрождение после смерти, раз за раунд (KING: 1): карточка в меню или !respawn
// Способности работают всегда; в меню привилегии они — памятка, карточки только у CustomRounds и Respawn.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using VipCoreApi;
using VipCoreApi.Enums;

namespace VIP_Tasher;

public class VipTasher : BasePlugin
{
    public override string ModuleAuthor => "TASHER";
    public override string ModuleName => "[VIP] TASHER Abilities";
    public override string ModuleVersion => "v1.0.0";

    private IVipCoreApi? _api;
    private readonly List<VipFeature> _features = new();

    public override void OnAllPluginsLoaded(bool hotReload)
    {
        _api = IVipCoreApi.Capability.Get();
        if (_api == null) return;
        _api.OnCoreReady += () =>
        {
            _features.Add(new NoFallDamage(this, _api));
            _features.Add(new AntiFlash(this, _api));
            _features.Add(new Bhop(this, _api));
            _features.Add(new Web(this, _api));
            _features.Add(new CustomRounds(this, _api));
            _features.Add(new Speed(this, _api));
            _features.Add(new Respawn(this, _api));
        };
    }

    public override void Unload(bool hotReload)
    {
        foreach (var f in _features) f.Dispose();
        _features.Clear();
    }

    internal static CCSPlayerPawn? AlivePawn(CCSPlayerController? p) =>
        p is { IsValid: true, PawnIsAlive: true } && p.PlayerPawn.Value is { IsValid: true } pawn ? pawn : null;
}

// ---------- без урона от падения ----------
public class NoFallDamage : VipFeature<bool>
{
    public NoFallDamage(VipTasher plugin, IVipCoreApi api) : base("NoFallDamage", api)
    {
        plugin.RegisterListener<Listeners.OnPlayerTakeDamagePre>(OnDamage);
    }

    private HookResult OnDamage(CCSPlayerPawn pawn, CTakeDamageInfo info)
    {
        try
        {
            if ((info.BitsDamageType & DamageTypes_t.DMG_FALL) == 0) return HookResult.Continue;
            if (pawn.Controller.Value is not { IsValid: true } c) return HookResult.Continue;
            var p = new CCSPlayerController(c.Handle);
            return p.IsValid && !p.IsBot && IsFeatureEnabled(p) ? HookResult.Handled : HookResult.Continue;
        }
        catch { return HookResult.Continue; }
    }
}

// ---------- флешки союзников не слепят ----------
public class AntiFlash : VipFeature<bool>
{
    public AntiFlash(VipTasher plugin, IVipCoreApi api) : base("AntiFlash", api)
    {
        plugin.RegisterEventHandler<EventPlayerBlind>(OnBlind);
    }

    private HookResult OnBlind(EventPlayerBlind e, GameEventInfo info)
    {
        var p = e.Userid; var a = e.Attacker;
        if (p is not { IsValid: true } || p.IsBot || a is not { IsValid: true }) return HookResult.Continue;
        // своя флешка слепит как обычно — защищаем только от союзников
        if (a.Slot == p.Slot || a.Team != p.Team || !IsFeatureEnabled(p)) return HookResult.Continue;
        if (VipTasher.AlivePawn(p) is not { } pawn) return HookResult.Continue;
        pawn.FlashDuration = 0f;
        pawn.BlindUntilTime = 0f;
        pawn.FlashMaxAlpha = 0f;
        Utilities.SetStateChanged(pawn, "CCSPlayerPawnBase", "m_flFlashDuration");
        Utilities.SetStateChanged(pawn, "CCSPlayerPawnBase", "m_flFlashMaxAlpha");
        Server.NextFrame(() =>
        {
            // яркость вспышки возвращаем, чтобы флешки соперников слепили как обычно
            if (pawn.IsValid) { pawn.FlashMaxAlpha = 255f; Utilities.SetStateChanged(pawn, "CCSPlayerPawnBase", "m_flFlashMaxAlpha"); }
        });
        return HookResult.Continue;
    }
}

// ---------- распрыжка: пока зажат пробел, прыжок сам повторяется при касании земли ----------
public class Bhop : VipFeature<bool>
{
    private const float JumpSpeed = 300f;

    public Bhop(VipTasher plugin, IVipCoreApi api) : base("Bhop", api)
    {
        plugin.RegisterListener<Listeners.OnTick>(OnTick);
    }

    private void OnTick()
    {
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false } || (p.Buttons & PlayerButtons.Jump) == 0) continue;
            if (VipTasher.AlivePawn(p) is not { } pawn || (pawn.Flags & (uint)PlayerFlags.FL_ONGROUND) == 0) continue;
            if (pawn.MoveType is MoveType_t.MOVETYPE_LADDER or MoveType_t.MOVETYPE_NOCLIP) continue;
            if (!IsFeatureEnabled(p)) continue;
            var v = pawn.AbsVelocity;
            pawn.Teleport(null, null, new Vector(v.X, v.Y, JumpSpeed));
        }
    }
}

// ---------- паутинка: только после конца раунда (до начала следующего) ----------
public class Web : VipFeature<bool>
{
    private const float Reach = 1000f, Pull = 750f, MaxSeconds = 3f;
    private bool _postRound;
    private readonly Dictionary<int, (Vector Anchor, DateTime Since, CBeam? Beam)> _hooks = new();
    private readonly HashSet<int> _hinted = new();
    // цвет паутинки меняется каждый раунд — по кругу, без повторов подряд
    private static readonly Color[] WebColors =
    {
        Color.FromArgb(255, 235, 240, 255), Color.FromArgb(255, 181, 232, 83), Color.FromArgb(255, 56, 211, 255),
        Color.FromArgb(255, 255, 107, 139), Color.FromArgb(255, 167, 139, 250), Color.FromArgb(255, 255, 196, 81),
        Color.FromArgb(255, 94, 240, 200), Color.FromArgb(255, 255, 138, 61)
    };
    private static int _webColorIdx;
    private static Color _webColor = WebColors[0];

    public Web(VipTasher plugin, IVipCoreApi api) : base("Web", api)
    {
        plugin.RegisterEventHandler<EventRoundEnd>((_, _) =>
        {
            _postRound = true; _hinted.Clear();
            _webColorIdx = (_webColorIdx + 1) % WebColors.Length; _webColor = WebColors[_webColorIdx];
            foreach (var p in Utilities.GetPlayers())
                if (p is { IsValid: true, IsBot: false } && PlayerHasFeature(p) && IsFeatureEnabled(p))
                    p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} Раунд окончен — {ChatColors.Lime}паутинка{ChatColors.Default} работает: зажми {ChatColors.Gold}E{ChatColors.Default} и смотри, куда лететь");
            return HookResult.Continue;
        });
        plugin.RegisterEventHandler<EventRoundPrestart>((_, _) => { Stop(); return HookResult.Continue; });
        plugin.RegisterEventHandler<EventRoundStart>((_, _) => { Stop(); return HookResult.Continue; });
        plugin.RegisterListener<Listeners.OnMapStart>(_ => { _hooks.Clear(); _postRound = false; });
        plugin.RegisterListener<Listeners.OnTick>(OnTick);
    }

    private void Stop()
    {
        _postRound = false;
        foreach (var slot in _hooks.Keys.ToArray()) Release(slot);
    }

    private void Release(int slot)
    {
        if (!_hooks.Remove(slot, out var h)) return;
        try { if (h.Beam is { IsValid: true }) h.Beam.Remove(); } catch { }
    }

    private static Vector Eye(CCSPlayerPawn pawn)
    {
        var o = pawn.AbsOrigin!;
        return new Vector(o.X, o.Y, o.Z + pawn.ViewOffset.Z);
    }

    // паутина выходит из живота (а не из глаз): ~36 юнитов над ногами, присев — ниже
    private static Vector Belly(CCSPlayerPawn pawn)
    {
        var o = pawn.AbsOrigin!;
        return new Vector(o.X, o.Y, o.Z + pawn.ViewOffset.Z * 0.56f);
    }

    private static Vector Forward(QAngle a)
    {
        double pitch = a.X * Math.PI / 180, yaw = a.Y * Math.PI / 180;
        return new Vector((float)(Math.Cos(pitch) * Math.Cos(yaw)), (float)(Math.Cos(pitch) * Math.Sin(yaw)), (float)-Math.Sin(pitch));
    }

    private void OnTick()
    {
        if (!_postRound && _hooks.Count == 0) return;
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false }) continue;
            var slot = p.Slot;
            var holding = _postRound && (p.Buttons & PlayerButtons.Use) != 0;
            var pawn = VipTasher.AlivePawn(p);
            if (!holding || pawn == null || !IsFeatureEnabled(p)) { Release(slot); continue; }
            var eye = Eye(pawn);
            if (!_hooks.TryGetValue(slot, out var h))
            {
                var f = Forward(pawn.EyeAngles);
                var anchor = new Vector(eye.X + f.X * Reach, eye.Y + f.Y * Reach, eye.Z + f.Z * Reach);
                h = (anchor, DateTime.UtcNow, MakeBeam(Belly(pawn), anchor));
                _hooks[slot] = h;
            }
            if ((DateTime.UtcNow - h.Since).TotalSeconds > MaxSeconds) continue; // паутина держит не дольше 3 секунд
            var d = new Vector(h.Anchor.X - eye.X, h.Anchor.Y - eye.Y, h.Anchor.Z - eye.Z);
            var len = MathF.Sqrt(d.X * d.X + d.Y * d.Y + d.Z * d.Z);
            if (len < 60f) { Release(slot); continue; }
            pawn.Teleport(null, null, new Vector(d.X / len * Pull, d.Y / len * Pull, d.Z / len * Pull));
            if (h.Beam is { IsValid: true } b)
            {
                b.Teleport(Belly(pawn), null, null);
            }
        }
    }

    private static CBeam? MakeBeam(Vector from, Vector to)
    {
        try
        {
            var b = Utilities.CreateEntityByName<CBeam>("beam");
            if (b == null) return null;
            b.Render = _webColor;
            b.Width = 1.2f; b.EndWidth = 1.2f;
            b.Teleport(from, new QAngle(), new Vector());
            b.EndPos.X = to.X; b.EndPos.Y = to.Y; b.EndPos.Z = to.Z;
            b.DispatchSpawn();
            Utilities.SetStateChanged(b, "CBeam", "m_vecEndPos");
            return b;
        }
        catch { return null; }
    }
}

// ---------- особые раунды по заказу KING ----------
// В меню с мышью карточка открывает панель режимов (VIPCore, Menus/TasherHud.cs). Здесь — запасной путь для других
// видов меню и для чата: !kinground — список, !kinground <режим> — заказать.
public class CustomRounds : VipFeature<bool>
{
    private static readonly PluginCapability<Func<(string Key, string Name, string Hint)[]>> ModesCap = new("tasher:special_modes");
    private static readonly PluginCapability<Func<CCSPlayerController, string>> StatusCap = new("tasher:special_status");
    private static readonly PluginCapability<Func<CCSPlayerController, string, string>> RequestCap = new("tasher:special_request");

    public CustomRounds(VipTasher plugin, IVipCoreApi api) : base("CustomRounds", api, FeatureType.Selectable)
    {
        plugin.AddCommand("css_kinground", "Особый раунд по заказу KING: !kinground <режим>", (p, info) =>
        {
            if (p is not { IsValid: true }) return;
            if (!PlayerHasFeature(p)) { p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} Особые раунды заказывает только {ChatColors.Gold}KING"); return; }
            if (info.ArgCount < 2) { ShowList(p); return; }
            Request(p, info.GetArg(1).Trim().ToLowerInvariant());
        });
    }

    private static T? Cap<T>(PluginCapability<T> c) where T : class { try { return c.Get(); } catch { return null; } }

    public override void OnSelectItem(CCSPlayerController player, VipFeature feature) => ShowList(player);

    private void ShowList(CCSPlayerController p)
    {
        var modes = Cap(ModesCap)?.Invoke();
        if (modes == null || modes.Length == 0) { p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} Особые раунды сейчас недоступны"); return; }
        var why = Cap(StatusCap)?.Invoke(p) ?? "";
        p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} {ChatColors.Gold}Особый раунд{ChatColors.Default}: напиши {ChatColors.Lime}!kinground <режим>{ChatColors.Default}" + (why.Length > 0 ? $" · {why}" : ""));
        foreach (var m in modes) p.PrintToChat($"  {ChatColors.Lime}{m.Key}{ChatColors.Default} — {m.Name}");
    }

    private void Request(CCSPlayerController p, string key)
    {
        var req = Cap(RequestCap);
        if (req == null) { p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} Особые раунды сейчас недоступны"); return; }
        var err = req(p, key);
        if (err.Length > 0) p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} {err}");
    }
}

// ---------- скорость бега ----------
// Множитель держим в m_flVelocityModifier. После попадания игра сама снижает его (замедление от урона) и возвращает к 1 —
// мы поднимаем до своего значения только когда замедление прошло, чтобы не отменять его.
public class Speed : VipFeature<float>
{
    private readonly Dictionary<int, float> _k = new();
    private int _tick;

    public Speed(VipTasher plugin, IVipCoreApi api) : base("Speed", api)
    {
        plugin.RegisterListener<Listeners.OnTick>(OnTick);
        plugin.RegisterListener<Listeners.OnMapStart>(_ => _k.Clear());
    }

    public override void OnPlayerSpawn(CCSPlayerController player, bool vip)
    {
        if (!player.IsValid) return;
        float k = 0;
        try { if (vip && !player.IsBot && PlayerHasFeature(player)) k = GetValue(player); } catch { }
        if (k > 1.001f && k <= 2f) _k[player.Slot] = k; else _k.Remove(player.Slot);
    }

    public override void OnPlayerRemoved(CCSPlayerController player, string group) => _k.Remove(player.Slot);
    public override void OnPlayerDisconnect(CCSPlayerController player, bool vip) => _k.Remove(player.Slot);

    private void OnTick()
    {
        if (_k.Count == 0 || ++_tick % 2 != 0) return;
        foreach (var (slot, k) in _k)
        {
            var p = Utilities.GetPlayerFromSlot(slot);
            if (VipTasher.AlivePawn(p) is not { } pawn) continue;
            var m = pawn.VelocityModifier;
            if (m < 0.999f || m >= k - 0.001f) continue;
            pawn.VelocityModifier = k;
            Utilities.SetStateChanged(pawn, "CCSPlayerPawn", "m_flVelocityModifier");
        }
    }
}

// ---------- возрождение: раз за раунд (значение — сколько раз) ----------
public class Respawn : VipFeature<int>
{
    private readonly Dictionary<ulong, int> _used = new();
    private bool _live;

    public Respawn(VipTasher plugin, IVipCoreApi api) : base("Respawn", api, FeatureType.Selectable)
    {
        plugin.RegisterEventHandler<EventRoundStart>((_, _) => { _used.Clear(); _live = true; return HookResult.Continue; });
        plugin.RegisterEventHandler<EventRoundEnd>((_, _) => { _live = false; return HookResult.Continue; });
        plugin.RegisterListener<Listeners.OnMapStart>(_ => { _used.Clear(); _live = false; });
        plugin.AddCommand("css_respawn", "Возрождение KING: раз за раунд после смерти", (p, _) =>
        {
            if (p is not { IsValid: true }) return;
            if (!PlayerHasFeature(p)) { Say(p, $"Возрождение есть только у {ChatColors.Gold}KING"); return; }
            Try(p);
        });
    }

    public override void OnSelectItem(CCSPlayerController player, VipFeature feature) => Try(player);

    private static void Say(CCSPlayerController p, string text) =>
        p.PrintToChat($" {ChatColors.Green}[TASHER]{ChatColors.Default} {text}");

    private void Try(CCSPlayerController p)
    {
        if (p.PawnIsAlive) { Say(p, "Возрождение — после смерти: погибнешь, открой меню"); return; }
        if (p.Team is not (CsTeam.Terrorist or CsTeam.CounterTerrorist)) { Say(p, "Сначала зайди за команду"); return; }
        if (!_live) { Say(p, "Раунд уже закончился — возродишься в следующем"); return; }
        var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
        if (rules is { WarmupPeriod: true }) { Say(p, "В разминке и так возрождаешься сам"); return; }
        int max;
        try { max = GetValue(p); } catch { max = 0; }
        if (max <= 0) return;
        _used.TryGetValue(p.SteamID, out var n);
        if (n >= max) { Say(p, "В этом раунде возрождение уже использовано"); return; }
        _used[p.SteamID] = n + 1;
        p.Respawn();
        Server.PrintToChatAll($" {ChatColors.Green}[TASHER]{ChatColors.Default} {ChatColors.Gold}KING{ChatColors.Default} {p.PlayerName} вернулся в бой");
    }
}
