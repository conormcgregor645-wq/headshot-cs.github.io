// Вид от третьего лица для скриншотов (только админ @css/root).
// Камера — родная камера игры (команда thirdperson): плавная, без мигания. Чтобы игра её разрешила,
// сервер «показывает» только этому игроку sv_cheats 1 (ReplicateConVar). На сервере sv_cheats остаётся 0,
// поэтому серверные читы (noclip, god и т. п.) не работают ни у кого.
//   !3rd        — включить / выключить
//   !3rd front  — камера спереди (cam_idealyaw 180), !3rd back — снова сзади
//   !3rd 150    — расстояние камеры (40–400)
// Если игра не дала серверу переключить камеру сама, в чат придёт подсказка, что ввести в консоль (~).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;

namespace TasherStyle;

public partial class TasherStyle
{
    private readonly HashSet<int> _third = new();

    private void LoadThirdPerson()
    {
        AddCommand("css_3rd", "Вид от 3-го лица (админ): css_3rd [front|back] [расстояние]", (p, info) =>
        {
            if (p == null || !p.IsValid) return;
            if (!CounterStrikeSharp.API.Modules.Admin.AdminManager.PlayerHasPermissions(p, "@css/root")) { info.ReplyToCommand("[TASHER] Нет доступа"); return; }
            string? yaw = null; float dist = 0; bool args = false;
            for (int i = 1; i < info.ArgCount; i++)
            {
                var a = info.GetArg(i).Trim().ToLowerInvariant();
                if (a is "front" or "f") { yaw = "180"; args = true; }
                else if (a is "back" or "b") { yaw = "0"; args = true; }
                else if (float.TryParse(a, out var d)) { dist = Math.Clamp(d, 40f, 400f); args = true; }
            }
            var cmds = new List<string>();
            if (_third.Contains(p.Slot) && !args)
            {
                _third.Remove(p.Slot);
                Client(p, "firstperson");
                AddTimer(0.3f, () => { if (p.IsValid) p.ReplicateConVar("sv_cheats", "0"); });
                info.ReplyToCommand("[TASHER] Вид от 1-го лица");
                return;
            }
            p.ReplicateConVar("sv_cheats", "1");
            _third.Add(p.Slot);
            if (yaw != null) cmds.Add("cam_idealyaw " + yaw);
            if (dist > 0) cmds.Add("cam_idealdist " + dist.ToString("0", System.Globalization.CultureInfo.InvariantCulture));
            cmds.Add("thirdperson");
            AddTimer(0.2f, () => { if (p.IsValid) foreach (var c in cmds) Client(p, c); });
            info.ReplyToCommand("[TASHER] Вид от 3-го лица. Спереди: !3rd front, сзади: !3rd back, дальше: !3rd 200, выключить: !3rd");
            info.ReplyToCommand("[TASHER] Если камера не переключилась — открой консоль (~) и введи: " + string.Join("; ", cmds));
        });
        RegisterListener<Listeners.OnClientDisconnect>(slot => _third.Remove(slot));
        RegisterListener<Listeners.OnMapStart>(_ => _third.Clear());
    }

    private static void Client(CCSPlayerController p, string cmd)
    {
        try { p.ExecuteClientCommand(cmd); } catch { }
    }
}
