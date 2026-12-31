// Особые раунды по заказу KING: в меню (!menu → Привилегия → «Особый раунд») KING выбирает режим, и следующий раунд
// становится особым. Сам режим запускает движок особых раундов (Fun.cs) — так же, как css_special у админа.
// Правила: раз в 3 раунда на каждого KING, не в разминку, и только если следующий раунд ещё никто не заказал.
// Кто первый — тот и заказал: проверка и запись идут подряд в главном потоке игры, второй KING получает «уже заказан»
// и его очередь не тратится. Если админ меняет или отменяет заказ KING (css_special), очередь KING возвращается.
// VIPCore спрашивает отсюда через capability (типы только из .NET и CounterStrikeSharp):
//   tasher:special_modes   — список режимов (ключ, название, описание)
//   tasher:special_status  — можно ли сейчас заказать ("" — можно, иначе причина)
//   tasher:special_request — заказать режим ("" — заказан, иначе причина)
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    public static readonly PluginCapability<Func<(string Key, string Name, string Hint)[]>> SpecialModesCap = new("tasher:special_modes");
    public static readonly PluginCapability<Func<CCSPlayerController, string>> SpecialStatusCap = new("tasher:special_status");
    public static readonly PluginCapability<Func<CCSPlayerController, string, string>> SpecialRequestCap = new("tasher:special_request");

    // режимы, которые может заказать KING (порядок — как в меню)
    private static readonly string[] KingModes = { "wh", "aim", "web", "radar", "tp", "flash", "snow" };

    private void RegisterSpecialCaps()
    {
        // в меню место на 6 карточек: в новогодние дни на месте флешек — снежный бой (флешки можно заказать командой !kinground flash)
        Func<(string Key, string Name, string Hint)[]> modes = () => KingModes
            .Where(k => !(k == "flash" && SnowOn()) && SpecialModes.TryGetValue(k, out var m) && ModeReady(m))
            .Select(k => (k, SpecialModes[k].Name, SpecialModes[k].Hint)).ToArray();
        Func<CCSPlayerController, string> status = KingStatus;
        Func<CCSPlayerController, string, string> request = KingRequest;
        Capabilities.RegisterPluginCapability(SpecialModesCap, () => modes);
        Capabilities.RegisterPluginCapability(SpecialStatusCap, () => status);
        Capabilities.RegisterPluginCapability(SpecialRequestCap, () => request);
    }

    private string KingStatus(CCSPlayerController p)
    {
        if (p is not { IsValid: true }) return "Игрок не найден";
        if (Rules() is { WarmupPeriod: true }) return "Во время разминки особые раунды не заказываются";
        if (_forcedSpecial != null && SpecialModes.TryGetValue(_forcedSpecial, out var q))
            return _forcedBy.Length > 0 ? $"Следующий раунд уже заказан: {q.Name} ({_forcedBy})" : $"Следующий раунд уже особый: {q.Name}";
        // после любого особого раунда (чей угодно заказ или случайный) — минимум 2 обычных
        if (Rules() is { } rr)
        {
            int nextRound = rr.TotalRoundsPlayed + 2, wait = _specialRound + 3 - nextRound;
            if (wait > 0) return wait == 1 ? "Особый раунд можно заказать через 1 раунд" : $"Особый раунд можно заказать через {wait} раунда";
        }
        // заказал в раунде N → особый раунд N+1, следующий заказ можно с раунда N+3 (особый — N+4): раз в 3 раунда
        if (_kingRoundAt.TryGetValue(p.SteamID, out var next) && _roundNo < next)
        {
            var left = next - _roundNo;
            return left == 1 ? "Следующий заказ — через 1 раунд" : $"Следующий заказ — через {left} раунда";
        }
        return "";
    }

    // админ заменил или отменил заказ KING — вернуть KING очередь и сказать ему
    private void KingOrderDropped()
    {
        if (_forcedSpecial == null || _forcedBySid == 0) return;
        _kingRoundAt.Remove(_forcedBySid);
        var k = Utilities.GetPlayers().FirstOrDefault(x => x is { IsValid: true } && x.SteamID == _forcedBySid);
        k?.PrintToChat($"{Prefix}Админ изменил особый раунд — твой заказ отменён, можно заказать снова");
        _forcedBy = ""; _forcedBySid = 0;
    }

    private string KingRequest(CCSPlayerController p, string key)
    {
        var why = KingStatus(p);
        if (why.Length > 0) return why;
        if (Array.IndexOf(KingModes, key) < 0 || !SpecialModes.TryGetValue(key, out var m) || !ModeReady(m)) return "Такого режима нет";
        _forcedSpecial = key;
        _forcedBy = p.PlayerName;
        _forcedBySid = p.SteamID;
        _kingRoundAt[p.SteamID] = _roundNo + 3;
        Server.PrintToChatAll($"{Prefix}{ChatColors.Gold}KING {p.PlayerName}{ChatColors.Default} заказал особый раунд: {ChatColors.Gold}{m.Name}{ChatColors.Default} — начнётся со следующего раунда");
        return "";
    }
}
