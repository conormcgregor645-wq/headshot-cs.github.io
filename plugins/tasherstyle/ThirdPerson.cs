// Вид от третьего лица для скриншотов (только админ @css/root).
//   !3rd          — включить/выключить: камера сзади
//   !3rd front    — камера спереди, смотрит на тебя (для скринов модели)
//   !3rd <число>  — расстояние камеры (40–400, по умолчанию 90), можно вместе: !3rd front 80
// Камера — невидимый prop_dynamic, на него переключается вид игрока (CameraServices.ViewEntity).
// Двигаешь мышью — камера ходит вокруг. Выключается сама при смерти, новом раунде и выходе.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    private readonly Dictionary<int, (CDynamicProp Cam, bool Front, float Dist)> _cams = new();

    private void LoadThirdPerson()
    {
        AddCommand("css_3rd", "Вид от 3-го лица (админ): css_3rd [front] [расстояние]", (p, info) =>
        {
            if (p == null || !p.IsValid) return;
            if (!CounterStrikeSharp.API.Modules.Admin.AdminManager.PlayerHasPermissions(p, "@css/root")) { info.ReplyToCommand("[TASHER] Нет доступа"); return; }
            bool front = false; float dist = 90f; bool args = false;
            for (int i = 1; i < info.ArgCount; i++)
            {
                var a = info.GetArg(i).Trim().ToLowerInvariant();
                if (a is "front" or "f" or "перед") { front = true; args = true; }
                else if (a is "back" or "b") { args = true; }
                else if (float.TryParse(a, out var d)) { dist = Math.Clamp(d, 40f, 400f); args = true; }
            }
            if (_cams.ContainsKey(p.Slot) && !args) { StopCam(p.Slot); info.ReplyToCommand("[TASHER] Вид от 1-го лица"); return; }
            if (!p.PawnIsAlive || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.CameraServices == null) { info.ReplyToCommand("[TASHER] Сначала возродись"); return; }
            if (_cams.TryGetValue(p.Slot, out var cur)) { _cams[p.Slot] = (cur.Cam, front, dist); info.ReplyToCommand($"[TASHER] Камера: {(front ? "спереди" : "сзади")}, {dist:0}"); return; }
            var cam = Utilities.CreateEntityByName<CDynamicProp>("prop_dynamic");
            if (cam == null) { info.ReplyToCommand("[TASHER] Камера не создалась"); return; }
            cam.Spawnflags = 256u;
            cam.RenderMode = RenderMode_t.kRenderTransAlpha;
            cam.Render = Color.FromArgb(0, 255, 255, 255);
            cam.DispatchSpawn();
            _cams[p.Slot] = (cam, front, dist);
            MoveCam(p.Slot);
            pawn.CameraServices.ViewEntity.Raw = cam.EntityHandle.Raw;
            Utilities.SetStateChanged(pawn, "CBasePlayerPawn", "m_pCameraServices");
            info.ReplyToCommand($"[TASHER] Вид от 3-го лица ({(front ? "спереди" : "сзади")}). Выключить: !3rd. Камера спереди: !3rd front. Дальше/ближе: !3rd 200");
        });
        RegisterListener<Listeners.OnTick>(() => { foreach (var s in _cams.Keys.ToList()) MoveCam(s); });
        RegisterEventHandler<EventPlayerDeath>((e, _) => { if (e.Userid is { IsValid: true } p) StopCam(p.Slot); return HookResult.Continue; });
        RegisterEventHandler<EventRoundStart>((_, _) => { foreach (var s in _cams.Keys.ToList()) StopCam(s); return HookResult.Continue; });
        RegisterListener<Listeners.OnClientDisconnect>(slot => StopCam(slot));
        RegisterListener<Listeners.OnMapStart>(_ => _cams.Clear());
    }

    private void MoveCam(int slot)
    {
        if (!_cams.TryGetValue(slot, out var c)) return;
        var p = Utilities.GetPlayerFromSlot(slot);
        if (p is not { IsValid: true, PawnIsAlive: true } || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.AbsOrigin == null || !c.Cam.IsValid) { StopCam(slot); return; }
        var a = pawn.EyeAngles; var o = pawn.AbsOrigin;
        float pr = a.X * MathF.PI / 180f, yr = a.Y * MathF.PI / 180f;
        float fx = MathF.Cos(pr) * MathF.Cos(yr), fy = MathF.Cos(pr) * MathF.Sin(yr), fz = -MathF.Sin(pr);
        float ex = o.X, ey = o.Y, ez = o.Z + (pawn.ViewOffset?.Z ?? 64f) - 8f;
        float k = c.Front ? c.Dist : -c.Dist;
        var pos = new Vector(ex + fx * k, ey + fy * k, ez + fz * k + (c.Front ? 0f : 12f));
        var ang = c.Front ? new QAngle(-a.X, a.Y + 180f, 0) : new QAngle(a.X, a.Y, 0);
        c.Cam.Teleport(pos, ang, new Vector(0, 0, 0));
        // вид каждый тик заново: иначе клиент через кадр возвращается в глаза (мигает между двумя видами)
        if (pawn.CameraServices != null)
        {
            pawn.CameraServices.ViewEntity.Raw = c.Cam.EntityHandle.Raw;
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
        try { if (c.Cam.IsValid) c.Cam.Remove(); } catch { }
    }
}
