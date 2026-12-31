// Новогодние гранаты (31.12.2026): снежки. Работают сами с SnowFrom по SnowTo (по Москве), потом выключаются.
//  • декой становится снежком: летит белый комок со снежным следом, при ударе рассыпается; декоем больше не гремит.
//    Попал во врага — до SnowDamage урона, короткое замедление и снег на экране. Своих не задевает.
//  • один снежок в подарок каждую жизнь (SnowFree); чтобы он влезал к четырём гранатам, лимит гранат в эти дни — 5;
//  • HE взрывается снегом и конфетти (только картинка: урон обычный);
//  • особый раунд «Снежный бой» (snow, правила — Fun.cs): у всех только снежки, они не кончаются, два попадания — убийство.
// Модель, частицы и звуки снежка уже лежат в самой CS2 — игрокам ничего скачивать не нужно.
// Проверка (админ @css/root или консоль): css_snow on | off | auto — включить, выключить, по датам; css_snow give — снежок себе.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;

namespace TasherStyle;

public partial class TasherStyle
{
    private const ushort DefDecoy = 47;
    private const string SnowBallModel = "models/props/cs_office/snowman_head.vmdl";
    private const float SnowBallScale = 0.15f, SnowMaxFlight = 5f, SnowFightDamage = 55f, SnowSlow = 0.5f;
    private const string FxSnow = "particles/weapons/cs_weapon_fx/";
    private const string FxSnowTrail = FxSnow + "weapon_snowball_trail.vpcf", FxSnowHit = FxSnow + "weapon_snowball_impact.vpcf",
        FxSnowScreen = FxSnow + "snow_hit_player_screeneffect.vpcf", FxConfetti = FxSnow + "weapon_confetti_omni.vpcf";
    private static readonly string[] SndSnowThrow = { "02", "03", "04" }, SndSnowHit = { "01", "02", "03", "04" };

    private sealed class Snowball
    {
        public required CBaseCSGrenadeProjectile G;
        public CParticleSystem? Trail;
        public CDynamicProp? Ball;
        public int Slot = -1, Bounces;
        public CsTeam Team;
        public float Born;
        public bool Hit;
    }
    private readonly Dictionary<uint, Snowball> _snow = new();           // номер снаряда в игре → снежок
    private readonly Dictionary<uint, int> _snowScreens = new();         // снег на экране (номер сущности) → слот того, кто его видит
    private readonly HashSet<ulong> _snowTold = new();                   // кому на этой карте уже рассказали про снежки
    private bool? _snowForce;

    private static int MonthDay(string s)
    {
        var p = (s ?? "").Split('-', '.');
        return p.Length == 2 && int.TryParse(p[0], out var m) && int.TryParse(p[1], out var d) ? m * 100 + d : 0;
    }

    // идут ли новогодние дни; период может переходить через Новый год (12-15 … 01-14)
    private bool SnowOn()
    {
        if (_snowForce is { } f) return f;
        int from = MonthDay(Config.SnowFrom), to = MonthDay(Config.SnowTo);
        if (from == 0 || to == 0) return false;
        var now = DateTime.UtcNow.AddHours(3);
        var d = now.Month * 100 + now.Day;
        return from <= to ? d >= from && d <= to : d >= from || d <= to;
    }

    private void LoadSnow()
    {
        // частицы снежка не использует ни одна карта — без предзагрузки игроки их не увидят
        RegisterListener<Listeners.OnServerPrecacheResources>(m =>
        {
            foreach (var r in new[] { SnowBallModel, FxSnowTrail, FxSnowHit, FxSnowScreen, FxConfetti }) m.AddResource(r);
        });
        RegisterListener<Listeners.OnMapStart>(_ => { _snow.Clear(); _snowScreens.Clear(); _snowTold.Clear(); });
        RegisterListener<Listeners.OnEntitySpawned>(e =>
        {
            if (e.DesignerName != "decoy_projectile" || !SnowOn()) return;
            var g = new CBaseCSGrenadeProjectile(e.Handle);
            Server.NextFrame(() => SnowStart(g)); // кто бросил и откуда, игра заполняет сразу после появления
        });
        RegisterListener<Listeners.OnPlayerTakeDamagePre>(OnSnowDamage);
        RegisterListener<Listeners.OnTick>(SnowTick);
        RegisterListener<Listeners.CheckTransmit>(list =>
        {
            if (_snowScreens.Count == 0) return;
            foreach (var (info, viewer) in list)
                foreach (var (fx, slot) in _snowScreens)
                    if (viewer is { IsValid: true } && viewer.Slot != slot) info.TransmitEntities.Remove(fx);
        });
        RegisterEventHandler<EventRoundStart>((_, _) =>
        {
            _snowScreens.Clear(); // частицы прошлого раунда игра уже удалила
            if (Config.SnowFree && SnowOn()) Server.ExecuteCommand("ammo_grenade_limit_total 5");
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerSpawn>((e, _) =>
        {
            if (e.Userid is not { IsValid: true, IsBot: false } p || !SnowOn()) return HookResult.Continue;
            var slot = p.Slot; // позже гранат привилегии (VIPCore), чтобы подарок не занял их место
            AddTimer(1.5f, () => { if (Utilities.GetPlayerFromSlot(slot) is { IsValid: true } x) SnowGift(x); }, TimerFlags.STOP_ON_MAPCHANGE);
            return HookResult.Continue;
        });
        RegisterEventHandler<EventGrenadeThrown>((e, _) =>
        {
            // «Снежный бой»: бросил — сразу следующий
            if (_specialKind != "snow" || e.Userid is not { IsValid: true } p || e.Weapon != "decoy") return HookResult.Continue;
            var slot = p.Slot;
            AddTimer(0.6f, () =>
            {
                if (_specialKind == "snow" && Utilities.GetPlayerFromSlot(slot) is { IsValid: true } x && IsAlive(x) && !Has(x, DefDecoy)) x.GiveNamedItem("weapon_decoy");
            }, TimerFlags.STOP_ON_MAPCHANGE);
            return HookResult.Continue;
        });
        RegisterEventHandler<EventHegrenadeDetonate>((e, _) =>
        {
            if (!SnowOn()) return HookResult.Continue;
            SnowFx(FxConfetti, e.X, e.Y, e.Z + 24f, 4f);
            for (var i = 0; i < 5; i++)
            {
                var a = MathF.Tau * i / 5f;
                SnowFx(FxSnowHit, e.X + MathF.Cos(a) * 60f, e.Y + MathF.Sin(a) * 60f, e.Z + 14f, 3f);
            }
            return HookResult.Continue;
        });
        AddCommand("css_snow", "Новогодние снежки: css_snow on | off | auto | give", CmdSnow);
    }

    private void SnowGift(CCSPlayerController p)
    {
        if (!SnowOn() || AlivePawnOf(p) == null) return;
        // в раундах со своим набором оружия подарок не выдаём
        if (Config.SnowFree && _special is null or { Free: true } && !Has(p, DefDecoy)) p.GiveNamedItem("weapon_decoy");
        if (_snowTold.Add(p.SteamID))
            p.PrintToChat($"{Prefix}{ChatColors.LightBlue}Новогодние гранаты:{ChatColors.Default} декой теперь {ChatColors.Lime}снежок{ChatColors.Default} — попади во врага, и он замедлится." + (Config.SnowFree ? " Один дарим каждый раунд." : ""));
    }

    private void SnowStart(CBaseCSGrenadeProjectile g)
    {
        if (!g.IsValid || g.AbsOrigin is not { } o || _snow.Count >= 40) return;
        try
        {
            var s = new Snowball { G = g, Bounces = g.Bounces, Born = Server.CurrentTime };
            if (g.Thrower.Value is { IsValid: true } pawn)
            {
                s.Team = (CsTeam)pawn.TeamNum;
                if (pawn.Controller.Value is { IsValid: true } c)
                {
                    var p = new CCSPlayerController(c.Handle);
                    s.Slot = p.Slot;
                    SnowSound(p, "throw", SndSnowThrow);
                }
            }
            // саму гранату прячем (летит и бьёт по-прежнему она), на неё сажаем снежный ком
            g.RenderMode = RenderMode_t.kRenderTransAlpha;
            g.Render = Color.FromArgb(0, 255, 255, 255);
            Utilities.SetStateChanged(g, "CBaseModelEntity", "m_nRenderMode");
            Utilities.SetStateChanged(g, "CBaseModelEntity", "m_clrRender");
            s.Trail = SnowFx(FxSnowTrail, o.X, o.Y, o.Z, 0f);
            s.Ball = SnowProp(g, o);
            _snow[g.EntityHandle.Raw] = s;
        }
        catch (Exception ex) { Logger.LogWarning("[TASHER Style] снежок: {Error}", ex.Message); }
    }

    private static CDynamicProp? SnowProp(CBaseCSGrenadeProjectile g, Vector o)
    {
        var b = Utilities.CreateEntityByName<CDynamicProp>("prop_dynamic");
        if (b is not { IsValid: true }) return null;
        b.Collision.SolidType = SolidType_t.SOLID_NONE; // только картинка: на полёт не влияет
        b.Teleport(new Vector(o.X, o.Y, o.Z), new QAngle(0, 0, 0), new Vector(0, 0, 0));
        b.DispatchSpawn();
        b.SetModel(SnowBallModel);
        if (b.CBodyComponent?.SceneNode?.GetSkeletonInstance() is { } sk)
        {
            sk.Scale = SnowBallScale;
            Utilities.SetStateChanged(b, "CBaseEntity", "m_CBodyComponent");
        }
        b.AcceptInput("SetParent", g, b, "!activator");
        return b;
    }

    private void SnowTick()
    {
        if (_snow.Count == 0) return;
        foreach (var (raw, s) in _snow.ToArray())
        {
            if (!s.G.IsValid || s.G.AbsOrigin is not { } o) { SnowEnd(raw, false); continue; }
            // ударился о стену, пол или игрока — рассыпался
            if (s.G.Bounces != s.Bounces || Server.CurrentTime - s.Born > SnowMaxFlight) { SnowEnd(raw, true); continue; }
            if (s.Trail is { IsValid: true } t) t.Teleport(new Vector(o.X, o.Y, o.Z), null, null);
        }
    }

    private void SnowEnd(uint raw, bool burst)
    {
        if (!_snow.Remove(raw, out var s)) return;
        if (s.Trail is { IsValid: true } t) t.Remove();
        if (s.Ball is { IsValid: true } b) b.Remove();
        if (!s.G.IsValid) return;
        if (burst && s.G.AbsOrigin is { } o) SnowFx(FxSnowHit, o.X, o.Y, o.Z, 3f);
        s.G.Remove();
    }

    // Граната при ударе об игрока и так наносит 1–2 урона от имени бросившего — меняем только число,
    // поэтому убийство снежком засчитывается как обычное.
    private HookResult OnSnowDamage(CCSPlayerPawn victim, CTakeDamageInfo info)
    {
        if (_snow.Count == 0) return HookResult.Continue;
        var raw = info.Inflictor.Raw;
        if (!_snow.TryGetValue(raw, out var s)) return HookResult.Continue;
        if (s.Hit || !victim.IsValid || victim.TeamNum == (byte)s.Team) return HookResult.Handled; // своих и второй раз не бьём
        s.Hit = true;
        var fight = _specialKind == "snow";
        if (fight) victim.ArmorValue = 0; // броня делила бы урон пополам
        info.Damage = fight ? SnowFightDamage : Math.Clamp(Config.SnowDamage, 0, 100);
        Server.NextFrame(() =>
        {
            SnowEnd(raw, true);
            if (Utilities.GetPlayerFromSlot(s.Slot) is { IsValid: true } a) SnowSound(a, "hit", SndSnowHit);
            if (!victim.IsValid || victim.LifeState != (byte)LifeState_t.LIFE_ALIVE) return;
            // замедление проходит само, как после попадания пули
            victim.VelocityModifier = Math.Min(victim.VelocityModifier, SnowSlow);
            Utilities.SetStateChanged(victim, "CCSPlayerPawn", "m_flVelocityModifier");
            if (victim.Controller.Value is not { IsValid: true } c || victim.AbsOrigin is not { } o) return;
            var v = new CCSPlayerController(c.Handle);
            SnowSound(v, "hit", SndSnowHit);
            if (!v.IsBot) SnowFx(FxSnowScreen, o.X, o.Y, o.Z + victim.ViewOffset.Z, 2f, v.Slot);
        });
        return HookResult.Continue;
    }

    // частица в точке; life = 0 — убираем сами; slot — видит только этот игрок
    private CParticleSystem? SnowFx(string effect, float x, float y, float z, float life, int slot = -1)
    {
        var p = Utilities.CreateEntityByName<CParticleSystem>("info_particle_system");
        if (p is not { IsValid: true }) return null;
        p.EffectName = effect;
        p.StartActive = true;
        p.Teleport(new Vector(x, y, z), new QAngle(0, 0, 0), new Vector(0, 0, 0));
        var index = p.Index;
        if (slot >= 0) _snowScreens[index] = slot;
        p.DispatchSpawn();
        p.AcceptInput("Start");
        if (life > 0) AddTimer(life, () => { if (slot >= 0) _snowScreens.Remove(index); if (p.IsValid) p.Remove(); }, TimerFlags.STOP_ON_MAPCHANGE);
        return p;
    }

    private static void SnowSound(CCSPlayerController p, string kind, string[] variants)
    {
        if (p is { IsValid: true, IsBot: false }) p.ExecuteClientCommand($"play sounds/player/winter/snowball_{kind}_{variants[Random.Shared.Next(variants.Length)]}.vsnd");
    }

    private void CmdSnow(CCSPlayerController? p, CommandInfo info)
    {
        if (p != null && !AdminManager.PlayerHasPermissions(p, "@css/root")) { info.ReplyToCommand("[TASHER] Нет доступа"); return; }
        var arg = info.ArgCount > 1 ? info.GetArg(1).Trim().ToLowerInvariant() : "";
        switch (arg)
        {
            case "on": _snowForce = true; break;
            case "off": _snowForce = false; break;
            case "auto": _snowForce = null; break;
            case "give" when p != null && AlivePawnOf(p) != null: if (!Has(p, DefDecoy)) p.GiveNamedItem("weapon_decoy"); break;
        }
        info.ReplyToCommand($"[TASHER] Снежки {(SnowOn() ? "включены" : "выключены")} ({(_snowForce == null ? $"по датам {Config.SnowFrom} … {Config.SnowTo}" : "вручную, до перезапуска")}). Команды: css_snow on | off | auto | give; снежный бой: css_special snow");
    }
}
