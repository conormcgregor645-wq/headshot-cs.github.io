// Вид от третьего лица для скриншотов (только админ @css/root).
//   !3rd          — включить / выключить (камера сзади)
//   !3rd front    — камера спереди, смотрит на тебя;  !3rd back — снова сзади
//   !3rd 150      — расстояние камеры (40–400, по умолчанию 100); можно вместе: !3rd front 80
// Как работает: камера — сущность point_camera (её движок всегда передаёт игроку), вид игрока переключается на неё
// (CameraServices.ViewEntity), каждый тик камера встаёт за спину / перед лицом по углу взгляда (V_angle).
// Раньше камерой был невидимый prop_dynamic: движок то передавал его, то нет — вид мигал между камерой и глазами.
// Двигаешь мышью — камера ходит вокруг. Выключается сама при смерти, новом раунде и выходе.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    private sealed class Cam { public CPointCamera Ent = null!; public bool Front; public float Dist = 100f; }
    private readonly Dictionary<int, Cam> _cams = new();

    private void LoadThirdPerson()
    {
        AddCommand("css_3rd", "Вид от 3-го лица (админ): css_3rd [front|back] [расстояние]", (p, info) =>
        {
            if (p == null || !p.IsValid) return;
            if (!CounterStrikeSharp.API.Modules.Admin.AdminManager.PlayerHasPermissions(p, "@css/root")) { info.ReplyToCommand("[TASHER] Нет доступа"); return; }
            bool? front = null; float dist = 0;
            for (int i = 1; i < info.ArgCount; i++)
            {
                var a = info.GetArg(i).Trim().ToLowerInvariant();
                if (a is "front" or "f") front = true;
                else if (a is "back" or "b") front = false;
                else if (float.TryParse(a, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d)) dist = Math.Clamp(d, 40f, 400f);
            }
            bool args = front != null || dist > 0;
            if (_cams.TryGetValue(p.Slot, out var cur))
            {
                if (!args) { StopCam(p.Slot); info.ReplyToCommand("[TASHER] Вид от 1-го лица"); return; }
                if (front != null) cur.Front = front.Value;
                if (dist > 0) cur.Dist = dist;
                info.ReplyToCommand($"[TASHER] Камера {(cur.Front ? "спереди" : "сзади")}, {cur.Dist:0}");
                return;
            }
            if (!p.PawnIsAlive || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.CameraServices == null) { info.ReplyToCommand("[TASHER] Сначала возродись"); return; }
            var ent = Utilities.CreateEntityByName<CPointCamera>("point_camera");
            if (ent == null) { info.ReplyToCommand("[TASHER] Камера не создалась"); return; }
            ent.DispatchSpawn();
            var c = new Cam { Ent = ent, Front = front ?? false, Dist = dist > 0 ? dist : 100f };
            _cams[p.Slot] = c;
            MoveCam(p.Slot);
            pawn.CameraServices.ViewEntity.Raw = ent.EntityHandle.Raw;
            Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pCameraServices");
            info.ReplyToCommand("[TASHER] Вид от 3-го лица. Спереди: !3rd front · сзади: !3rd back · дальше/ближе: !3rd 200 · выключить: !3rd");
        });
        RegisterListener<Listeners.OnTick>(() => { if (_cams.Count > 0) foreach (var s in _cams.Keys.ToList()) MoveCam(s); });
        RegisterEventHandler<EventPlayerDeath>((e, _) => { if (e.Userid is { IsValid: true } p) StopCam(p.Slot); return HookResult.Continue; });
        RegisterEventHandler<EventRoundStart>((_, _) => { foreach (var s in _cams.Keys.ToList()) StopCam(s); return HookResult.Continue; });
        RegisterListener<Listeners.OnClientDisconnect>(slot => StopCam(slot));
        RegisterListener<Listeners.OnMapStart>(_ => _cams.Clear());
    }

    private void MoveCam(int slot)
    {
        if (!_cams.TryGetValue(slot, out var c)) return;
        var p = Utilities.GetPlayerFromSlot(slot);
        if (p is not { IsValid: true, PawnIsAlive: true } || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin == null || !c.Ent.IsValid) { StopCam(slot); return; }
        var a = pawn.V_angle; var o = pawn.AbsOrigin;
        float pitch = a.X > 180f ? a.X - 360f : a.X;
        float pr = pitch * MathF.PI / 180f, yr = a.Y * MathF.PI / 180f;
        float fx = MathF.Cos(pr) * MathF.Cos(yr), fy = MathF.Cos(pr) * MathF.Sin(yr), fz = -MathF.Sin(pr);
        float ez = o.Z + pawn.ViewOffset.Z - 6f;
        float k = c.Front ? c.Dist : -c.Dist;
        var pos = new Vector(o.X + fx * k, o.Y + fy * k, ez + fz * k + (c.Front ? 0f : 10f));
        var ang = c.Front ? new QAngle(-pitch, a.Y + 180f, 0) : new QAngle(pitch, a.Y, 0);
        c.Ent.Teleport(pos, ang, new Vector(0, 0, 0));
        // если что-то вернуло вид в глаза — снова на камеру
        if (pawn.CameraServices != null && pawn.CameraServices.ViewEntity.Raw != c.Ent.EntityHandle.Raw)
        {
            pawn.CameraServices.ViewEntity.Raw = c.Ent.EntityHandle.Raw;
            Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pCameraServices");
        }
    }

    private void StopCam(int slot)
    {
        if (!_cams.Remove(slot, out var c)) return;
        try
        {
            var p = Utilities.GetPlayerFromSlot(slot);
            if (p is { IsValid: true } && p.PlayerPawn.Value is { IsValid: true } pawn && pawn.CameraServices != null)
            {
                pawn.CameraServices.ViewEntity.Raw = uint.MaxValue;
                Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pCameraServices");
            }
        }
        catch { }
        try { if (c.Ent.IsValid) c.Ent.Remove(); } catch { }
    }
}
