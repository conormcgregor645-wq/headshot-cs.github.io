// Особые раунды (15.12.2026): аим, паутинка, радархак, телепорт по метке, смертельные флешки.
// «Все с ВХ» — в Fun.cs (AddGlow). Оружие у всех обычное, режим только добавляет правило на один раунд.
//  • aim   — пока игрок держит выстрел, прицел плавно доводится до головы ближайшего видимого противника в конусе 25°;
//  • web   — зажал E — паутина тянет туда, куда смотрел (не дольше 3 секунд; во время разминирования не работает);
//  • radar — все игроки отмечены на радаре у всех;
//  • tp    — метка (колёсико мыши / клавиша метки) переносит игрока на неё; перезарядка — как у обычных меток в CS2;
//  • flash — у всех только 2 флешки, без ножа (бросил — через 2 секунды новая), ослеплённый противник сразу погибает.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Cvars;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    private const ushort DefFlash = 43;
    private const float AimCone = 25f, AimRange = 3500f;
    private const float WebReach = 1000f, WebPull = 750f, WebSeconds = 3f;
    private readonly Dictionary<int, (Vector Anchor, DateTime Since, CBeam? Beam)> _webs = new();
    private readonly Dictionary<int, DateTime> _tpAt = new();

    private void LoadSpecialExtra()
    {
        RegisterListener<Listeners.OnTick>(SpecialTick);
        RegisterEventHandler<EventPlayerPing>(OnSpecialPing);
        RegisterEventHandler<EventPlayerBlind>(OnSpecialBlind);
        RegisterEventHandler<EventGrenadeThrown>((e, _) =>
        {
            // «Смертельные флешки»: бросил — через 2 секунды новая (больше двух игра сама не даст)
            if (_specialKind == "flash" && e.Userid is { IsValid: true } p && e.Weapon == "flashbang")
            {
                var slot = p.Slot;
                AddTimer(2.0f, () =>
                {
                    var x = Utilities.GetPlayerFromSlot(slot);
                    if (_specialKind != "flash" || x is not { IsValid: true } || !IsAlive(x)) return;
                    x.GiveNamedItem("weapon_flashbang");
                }, TimerFlags.STOP_ON_MAPCHANGE);
            }
            return HookResult.Continue;
        });
        RegisterListener<Listeners.OnMapStart>(_ => { _webs.Clear(); _tpAt.Clear(); });
    }

    private void StopSpecialExtra()
    {
        foreach (var s in _webs.Keys.ToArray()) WebRelease(s);
        _tpAt.Clear();
    }

    private static Vector EyeOf(CCSPlayerPawn pawn)
    {
        var o = pawn.AbsOrigin!;
        return new Vector(o.X, o.Y, o.Z + pawn.ViewOffset.Z);
    }

    private static Vector Fwd(QAngle a)
    {
        double pitch = a.X * Math.PI / 180, yaw = a.Y * Math.PI / 180;
        return new Vector((float)(Math.Cos(pitch) * Math.Cos(yaw)), (float)(Math.Cos(pitch) * Math.Sin(yaw)), (float)-Math.Sin(pitch));
    }

    private static CCSPlayerPawn? AlivePawnOf(CCSPlayerController p)
    {
        if (p is not { IsValid: true } || p.IsHLTV || p.Team is not (CsTeam.Terrorist or CsTeam.CounterTerrorist)) return null;
        var pawn = p.PlayerPawn.Value;
        return pawn is { IsValid: true } && pawn.LifeState == (byte)LifeState_t.LIFE_ALIVE ? pawn : null;
    }

    private void SpecialTick()
    {
        switch (_specialKind)
        {
            case "aim": AimTick(); break;
            case "web": WebTick(); break;
            case "radar": RadarTick(); break;
            default: if (_webs.Count > 0) StopSpecialExtra(); break;
        }
    }

    // ---------- аим ----------
    // Цель — только противник, которого игрок сейчас видит: движок сам отмечает, кого видит каждый игрок
    // (m_bSpottedByMask — то же, по чему рисуется радар), поэтому сквозь стены аим не наводится.
    // На время раунда выключен разброс (weapon_accuracy_nospread 1, Fun.cs), а отдачу аим вычитает сам (AimPunch):
    // пуля летит точно в центр головы цели.
    // Угол наклона движок хранит и как -89…89, и как 271…360 (взгляд вверх) — приводим к -180…180, иначе прицел
    // «падал» вниз. Поворот плавный: 60% оставшегося угла за тик, мелочь меньше 0,3° не трогаем.
    private const float AimSmooth = 0.6f, AimHeadDrop = 3f;

    private static bool SeenBy(CCSPlayerPawn target, int slot)
    {
        try
        {
            var mask = target.EntitySpottedState.SpottedByMask;
            int i = slot / 32; if (i < 0 || i >= mask.Length) return false;
            return (mask[i] & (1u << (slot % 32))) != 0;
        }
        catch { return false; }
    }

    // отдача (m_aimPunchAngle): игра сама поднимает ствол на punch × weapon_recoil_scale — вычитаем её,
    // иначе при зажатой стрельбе прицел «уезжал» вверх
    private static QAngle? AimPunch(CCSPlayerPawn pawn)
    {
        foreach (var cls in new[] { "CCSPlayerPawn", "CCSPlayerPawnBase" })
        {
            try { var a = Schema.GetDeclaredClass<QAngle>(pawn.Handle, cls, "m_aimPunchAngle"); if (a != null) return a; } catch { }
        }
        return null;
    }

    private static float RecoilScale()
    {
        try { var cv = ConVar.Find("weapon_recoil_scale"); if (cv != null) return cv.GetPrimitiveValue<float>(); } catch { }
        return 2f;
    }

    private static float Norm(float a) { a %= 360f; if (a > 180f) a -= 360f; if (a < -180f) a += 360f; return a; }

    private void AimTick()
    {
        var players = Utilities.GetPlayers();
        double cone = Math.Cos(AimCone * Math.PI / 180);
        foreach (var p in players)
        {
            if (p is not { IsValid: true, IsBot: false } || (p.Buttons & PlayerButtons.Attack) == 0) continue;
            var pawn = AlivePawnOf(p); if (pawn == null) continue;
            var w = pawn.WeaponServices?.ActiveWeapon.Value?.DesignerName ?? "";
            if (w.Length == 0 || w.Contains("knife") || w.Contains("bayonet") || w.Contains("grenade") || w.Contains("flashbang") || w.Contains("molotov")
                || w.Contains("decoy") || w.Contains("c4") || w.Contains("taser")) continue;
            var eye = EyeOf(pawn);
            var cur = pawn.EyeAngles;
            float cp = Norm(cur.X), cy = Norm(cur.Y);
            var f = Fwd(new QAngle(cp, cy, 0));
            Vector? best = null; double bestCos = cone;
            foreach (var q in players)
            {
                if (q == null || q.Slot == p.Slot || q.Team == p.Team) continue;
                var qp = AlivePawnOf(q); if (qp == null || !SeenBy(qp, p.Slot)) continue;
                var o = qp.AbsOrigin!;
                var head = new Vector(o.X, o.Y, o.Z + qp.ViewOffset.Z - AimHeadDrop);
                float dx = head.X - eye.X, dy = head.Y - eye.Y, dz = head.Z - eye.Z;
                var len = MathF.Sqrt(dx * dx + dy * dy + dz * dz); if (len < 1f || len > AimRange) continue;
                double c = (dx * f.X + dy * f.Y + dz * f.Z) / len;
                if (c > bestCos) { bestCos = c; best = head; }
            }
            if (best == null) continue;
            float ex = best.X - eye.X, ey = best.Y - eye.Y, ez = best.Z - eye.Z;
            float yaw = MathF.Atan2(ey, ex) * 180f / MathF.PI, pitch = -MathF.Atan2(ez, MathF.Sqrt(ex * ex + ey * ey)) * 180f / MathF.PI;
            var punch = AimPunch(pawn);
            if (punch != null) { var rs = RecoilScale(); pitch -= Norm(punch.X) * rs; yaw -= Norm(punch.Y) * rs; }
            float dp = Norm(pitch - cp), dyaw = Norm(yaw - cy);
            if (MathF.Abs(dp) < 0.3f && MathF.Abs(dyaw) < 0.3f) continue;
            float np = Math.Clamp(cp + dp * AimSmooth, -89f, 89f), ny = Norm(cy + dyaw * AimSmooth);
            try { pawn.Teleport(null, new QAngle(np, ny, 0), null); } catch { }
        }
    }

    // ---------- паутинка ----------
    private void WebTick()
    {
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false }) continue;
            var slot = p.Slot;
            var pawn = AlivePawnOf(p);
            var holding = (p.Buttons & PlayerButtons.Use) != 0;
            if (!holding || pawn == null || pawn.IsDefusing) { WebRelease(slot); continue; }
            var eye = EyeOf(pawn);
            if (!_webs.TryGetValue(slot, out var h))
            {
                var f = Fwd(pawn.EyeAngles);
                var anchor = new Vector(eye.X + f.X * WebReach, eye.Y + f.Y * WebReach, eye.Z + f.Z * WebReach);
                h = (anchor, DateTime.UtcNow, WebBeam(Belly(pawn), anchor, p.Team));
                _webs[slot] = h;
            }
            if ((DateTime.UtcNow - h.Since).TotalSeconds > WebSeconds) continue;
            var d = new Vector(h.Anchor.X - eye.X, h.Anchor.Y - eye.Y, h.Anchor.Z - eye.Z);
            var len = MathF.Sqrt(d.X * d.X + d.Y * d.Y + d.Z * d.Z);
            if (len < 60f) { WebRelease(slot); continue; }
            pawn.Teleport(null, null, new Vector(d.X / len * WebPull, d.Y / len * WebPull, d.Z / len * WebPull));
            if (h.Beam is { IsValid: true } b) b.Teleport(Belly(pawn), null, null);
        }
    }

    private static Vector Belly(CCSPlayerPawn pawn)
    {
        var o = pawn.AbsOrigin!;
        return new Vector(o.X, o.Y, o.Z + pawn.ViewOffset.Z * 0.56f);
    }

    private void WebRelease(int slot)
    {
        if (!_webs.Remove(slot, out var h)) return;
        try { if (h.Beam is { IsValid: true }) h.Beam.Remove(); } catch { }
    }

    private static CBeam? WebBeam(Vector from, Vector to, CsTeam team)
    {
        try
        {
            var b = Utilities.CreateEntityByName<CBeam>("beam");
            if (b == null) return null;
            b.Render = team == CsTeam.Terrorist ? Color.FromArgb(255, 255, 196, 81) : Color.FromArgb(255, 120, 190, 255);
            b.Width = 1.2f; b.EndWidth = 1.2f;
            b.Teleport(from, new QAngle(), new Vector());
            b.EndPos.X = to.X; b.EndPos.Y = to.Y; b.EndPos.Z = to.Z;
            b.DispatchSpawn();
            Utilities.SetStateChanged(b, "CBeam", "m_vecEndPos");
            return b;
        }
        catch { return null; }
    }

    // ---------- радархак ----------
    private void RadarTick()
    {
        foreach (var p in Utilities.GetPlayers())
        {
            var pawn = AlivePawnOf(p); if (pawn == null) continue;
            try
            {
                var st = pawn.EntitySpottedState;
                st.Spotted = true;
                var mask = st.SpottedByMask;
                for (int i = 0; i < mask.Length; i++) mask[i] = uint.MaxValue;
                Utilities.SetStateChanged(pawn, "CCSPlayerPawn", "m_entitySpottedState");
            }
            catch { }
        }
    }

    // ---------- телепорт по метке ----------
    private HookResult OnSpecialPing(EventPlayerPing e, GameEventInfo info)
    {
        if (_specialKind != "tp" || e.Userid is not { IsValid: true } p) return HookResult.Continue;
        var pawn = AlivePawnOf(p); if (pawn == null) return HookResult.Continue;
        // своей перезарядки нет: событие приходит только на поставленную метку, а частоту меток ограничивает сама игра
        // (несколько меток подряд, потом её обычная перезарядка)
        // чуть ближе к игроку и чуть выше точки метки — чтобы не застрять в стене или полу
        var o = pawn.AbsOrigin!;
        float dx = o.X - e.X, dy = o.Y - e.Y, d = MathF.Sqrt(dx * dx + dy * dy);
        float k = d > 1f ? MathF.Min(24f, d) / d : 0f;
        var to = new Vector(e.X + dx * k, e.Y + dy * k, e.Z + 8f);
        Server.NextFrame(() => { if (_specialKind == "tp" && pawn.IsValid && pawn.LifeState == (byte)LifeState_t.LIFE_ALIVE) pawn.Teleport(to, null, new Vector(0, 0, 0)); });
        return HookResult.Continue;
    }

    // ---------- смертельные флешки ----------
    private HookResult OnSpecialBlind(EventPlayerBlind e, GameEventInfo info)
    {
        if (_specialKind != "flash" || e.Userid is not { IsValid: true } v || e.Attacker is not { IsValid: true } a) return HookResult.Continue;
        if (v.Slot == a.Slot || v.Team == a.Team || e.BlindDuration < 0.5f) return HookResult.Continue;
        var slot = v.Slot; var who = a.PlayerName;
        Server.NextFrame(() =>
        {
            var x = Utilities.GetPlayerFromSlot(slot);
            var pawn = x != null ? AlivePawnOf(x) : null;
            if (_specialKind != "flash" || pawn == null) return;
            pawn.CommitSuicide(false, true);
            x!.PrintToChat($"{Prefix}Тебя ослепил {ChatColors.Gold}{who}{ChatColors.Default} — смертельная флешка");
        });
        return HookResult.Continue;
    }
}
