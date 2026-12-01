// Трейл за игроком: цветной след из спины живого игрока, виден всем. Цвет — tasher_style.ptrail (как у следа гранат:
// "r g b" или "anim:<палитра>"). Сайт пишет туда купленный трейл, а LEGEND, TITAN и KING без покупки получают трейл
// цвета своей привилегии. Выключается в !menu → Настройки → «Трейл за игроком».
// Отрезки луча: раз в ~0.125 с от прошлой точки до текущей, живут полсекунды; общий лимит — чтобы не нагружать сервер.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    private const int PTrailEvery = 8, PTrailMaxBeams = 160;
    private const float PTrailLife = 0.5f, PTrailWidth = 2.4f;
    private int _ptrailTick, _ptrailBeams;
    private readonly Dictionary<int, Vector> _ptrailLast = new();

    private void LoadPlayerTrails()
    {
        RegisterListener<Listeners.OnTick>(PlayerTrailTick);
        RegisterListener<Listeners.OnMapStart>(_ => { _ptrailBeams = 0; _ptrailLast.Clear(); });
        RegisterEventHandler<EventPlayerSpawn>((e, _) => { if (e.Userid is { IsValid: true } p) _ptrailLast.Remove(p.Slot); return HookResult.Continue; });
    }

    private void PlayerTrailTick()
    {
        if (++_ptrailTick % PTrailEvery != 0) return;
        foreach (var p in Utilities.GetPlayers())
        {
            if (p is not { IsValid: true, IsBot: false, PawnIsAlive: true } || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin is not { } o)
            { if (p != null) _ptrailLast.Remove(p.Slot); continue; }
            var s = StyleOf(p);
            if (s is not { PTrail.Length: > 0 } || !PrefOn(p.SteamID, OffPTrail) || !TryColor(s.PTrail, out var col))
            { _ptrailLast.Remove(p.Slot); continue; }
            // невидимки в особом раунде — без следа, иначе он выдаёт игрока
            if (_specialKind == "invisall") continue;
            // след выходит из спины: на высоте поясницы и чуть позади игрока (по направлению взгляда)
            var yaw = pawn.EyeAngles.Y * MathF.PI / 180f;
            var cur = new Vector(o.X - MathF.Cos(yaw) * 10f, o.Y - MathF.Sin(yaw) * 10f, o.Z + pawn.ViewOffset.Z * 0.62f);
            if (_ptrailLast.TryGetValue(p.Slot, out var last))
            {
                float dx = cur.X - last.X, dy = cur.Y - last.Y, dz = cur.Z - last.Z, d2 = dx * dx + dy * dy + dz * dz;
                if (d2 < 9f) continue;                 // стоит на месте — след не рисуем
                if (d2 < 250000f) PTrailBeam(last, cur, col); // телепорт / возрождение — не тянем луч через всю карту
            }
            _ptrailLast[p.Slot] = cur;
        }
    }

    private void PTrailBeam(Vector a, Vector b, Color color)
    {
        if (_ptrailBeams >= PTrailMaxBeams) return;
        var beam = Utilities.CreateEntityByName<CBeam>("beam");
        if (beam == null || !beam.IsValid) return;
        beam.Render = color;
        beam.Width = PTrailWidth;
        beam.EndWidth = PTrailWidth * 0.4f;
        beam.Teleport(a, new QAngle(0, 0, 0), new Vector(0, 0, 0));
        beam.EndPos.X = b.X; beam.EndPos.Y = b.Y; beam.EndPos.Z = b.Z;
        beam.DispatchSpawn();
        _ptrailBeams++;
        AddTimer(PTrailLife, () =>
        {
            _ptrailBeams = Math.Max(0, _ptrailBeams - 1);
            if (beam.IsValid) beam.Remove();
        }, TimerFlags.STOP_ON_MAPCHANGE);
    }
}
