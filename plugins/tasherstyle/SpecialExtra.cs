// Особые раунды (15.12.2026): аим, паутинка, радархак, телепорт по метке, смертельные флешки.
// «Все с ВХ» — в Fun.cs (AddGlow). Оружие у всех обычное, режим только добавляет правило на один раунд.
//  • aim   — пока игрок держит выстрел, прицел плавно доводится до головы ближайшего видимого противника в конусе 25°;
//  • web   — зажал E — паутина тянет туда, куда смотрел (не дольше 3 секунд; во время разминирования не работает);
//  • radar — все игроки отмечены на радаре у всех;
//  • tp    — метка (колёсико мыши / клавиша метки) переносит игрока на неё; перезарядка — как у обычных меток в CS2;
//  • flash — у всех по 2 флешки (бросил — через 2 секунды новая), ослеплённый противник сразу погибает.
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
            // «Смертельные флешки»: бросил — через 2 секунды новая
            if (_specialKind == "flash" && e.Userid is { IsValid: true } p && e.Weapon == "flashbang")
            {
                var slot = p.Slot;
                AddTimer(2.0f, () =>
                {
                    var x = Utilities.GetPlayerFromSlot(slot);
                    if (_specialKind != "flash" || x is not { IsValid: true } || !IsAlive(x) || Has(x, DefFlash)) return;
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

    private void GiveFlashes(CCSPlayerController p)
    {
        if (!Has(p, DefFlash)) p.GiveNamedItem("weapon_flashbang");
        p.GiveNamedItem("weapon_flashbang");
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
    // Наводка — на центр головы (на 4 юнита ниже глаз цели), с поправкой на отдачу: пули летят по углу взгляда
    // плюс отдача (×2, weapon_recoil_scale), поэтому отдачу вычитаем — иначе очередь уходит выше головы.
    // Поворот плавный: за тик проходим 55% оставшегося угла — без рывков, но за 3–4 тика прицел уже на голове.
    private const float AimSmooth = 0.55f, AimHeadDrop = 4f;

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

    // отдача (m_aimPunchAngle) — через схему: в этой версии CounterStrikeSharp у пешки нет готового свойства
    private static QAngle? AimPunch(CCSPlayerPawn pawn)
    {
        foreach (var cls in new[] { "CCSPlayerPawn", "CCSPlayerPawnBase" })
        {
            try { var a = Schema.GetDeclaredClass<QAngle>(pawn.Handle, cls, "m_aimPunchAngle"); if (a != null) return a; } catch { }
        }
        return null;
    }

    private static float AngleDiff(float a, float b) { var d = (a - b) % 360f; if (d > 180f) d -= 360f; if (d < -180f) d += 360f; return d; }

    private void AimTick()
    {
        var players = Utilities.GetPlayers();
        double cone = Math.Cos(AimCone * Math.PI / 180);
        float recoil = 2f; try { var rc = ConVar.Find("weapon_recoil_scale"); if (rc != null) recoil = rc.GetPrimitiveValue<float>(); } catch { }
        foreach (var p in players)
        {
            if (p is not { IsValid: true, IsBot: false } || (p.Buttons & PlayerButtons.Attack) == 0) continue;
            var pawn = AlivePawnOf(p); if (pawn == null) continue;
            var w = pawn.WeaponServices?.ActiveWeapon.Value?.DesignerName ?? "";
            if (w.Length == 0 || w.Contains("knife") || w.Contains("bayonet") || w.Contains("grenade") || w.Contains("flashbang") || w.Contains("molotov")
                || w.Contains("decoy") || w.Contains("c4") || w.Contains("taser")) continue;
            var eye = EyeOf(pawn); var f = Fwd(pawn.EyeAngles);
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
            if (punch != null) { pitch -= punch.X * recoil; yaw -= punch.Y * recoil; }
            var cur = pawn.EyeAngles;
            float np = cur.X + AngleDiff(pitch, cur.X) * AimSmooth, ny = cur.Y + AngleDiff(yaw, cur.Y) * AimSmooth;
            np = Math.Clamp(np, -89f, 89f);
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
