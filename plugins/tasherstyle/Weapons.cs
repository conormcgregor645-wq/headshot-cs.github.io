// Свои модели оружия (ножи, пистолеты, автоматы). Как это работает в CS2 после обновления анимаций (AnimGraph2):
//  • в аддоне Мастерской лежат модели и СВОЙ scripts/weapons.vdata — копия игрового файла с добавленными записями
//    (например weapon_tasher_rose), где указаны наши модели. Игроки скачивают аддон — игра знает эти записи,
//    поэтому модель видно и от первого лица, и со стороны;
//  • плагин переключает оружие игрока на нашу запись у того же оружия: AcceptInput("ChangeSubclass", Vdata),
//    без удаления и повторной выдачи (это роняло игру и сервер). Если оружие в руках — переключаем на прошлое
//    и обратно, чтобы обновилась модель от первого лица. Нож — через 1,5 с после возрождения (после WeaponPaints),
//    пистолет/автомат — когда у игрока появляется оружие класса Base; первые 1,5 с раунда ничего не трогаем.
//    Поднятое оружие сохраняет модель того, чьё оно было (как скин в CS): своё оружие других игроков не трогаем.
//  • запись в vdata — копия записи того оружия, под чей скелет сделана модель (кукри — "526", Desert Eagle — "1"…),
//    иначе анимации не совпадут и игра может упасть. Это делает tools/weapons/Build-Weapons.ps1, он же печатает
//    готовые команды weapon-model-add.sh с правильными Base и Def.
// Настройки — WeaponModels в конфиге (скрипт weapon-model-add.sh). Игрок надевает модели на сайте (до трёх: нож,
// пистолет, основное), выключает в !menu («Своё оружие»).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Memory.DynamicFunctions;
using CounterStrikeSharp.API.Modules.Timers;
using Microsoft.Extensions.Logging;

namespace TasherStyle;

public partial class TasherStyle
{
    private readonly Dictionary<uint, WeaponModelCfg> _customWeapons = new(); // индекс оружия → наша модель
    private readonly Dictionary<uint, uint> _customOwner = new(); // индекс оружия → индекс владельца, при котором ставили запись
    // начало раунда: игра в это время удаляет и пересоздаёт оружие. Выдача заново в этом окне роняет сервер
    // («WriteEnterPVS: GetEntServerClass failed for ent N»), поэтому замены ждут, пока раунд устоится
    private float _wRoundT = -100f;
    private bool _giveHooked;
    private ulong _wItemId = 0x7F000000_00000000; // свой номер экземпляра: без него игра не показывает название
    private const float RoundSettle = 1.5f;

    private void LoadWeaponModels()
    {
        // главное место: модель ставим в момент выдачи оружия, до того как его увидит игрок (как WeaponPaints ставит ножи).
        // Тогда анимации от первого лица берутся из нашей записи — нож и оружие держатся как оригинальные.
        // Смена у уже выданного оружия (ниже, при возрождении и подборе) меняет модель, но анимации остаются старыми
        if (Config.WeaponModels.Count > 0)
        {
            try { VirtualFunctions.GiveNamedItemFunc.Hook(OnGiveNamedItemW, HookMode.Post); _giveHooked = true; }
            catch (Exception ex) { Logger.LogWarning("[TASHER Style] модели оружия: перехват выдачи недоступен ({Error})", ex.Message); }
        }
        RegisterListener<Listeners.OnServerPrecacheResources>(manifest =>
        {
            foreach (var w in Config.WeaponModels.Values)
                if (IsSafeModel(w.Model)) manifest.AddResource(w.Model);
        });
        RegisterListener<Listeners.OnMapStart>(_ => { _customWeapons.Clear(); _customOwner.Clear(); _wRoundT = -100f; });
        RegisterEventHandler<EventRoundPrestart>((_, _) => { _wRoundT = Server.CurrentTime; return HookResult.Continue; });
        RegisterEventHandler<EventRoundStart>((_, _) => { _wRoundT = Server.CurrentTime; return HookResult.Continue; });
        // удалённое оружие забываем сразу: его номер игра отдаёт следующему предмету (например, автомату бота),
        // и без этого плагин считал бы чужой предмет своим ножом
        RegisterListener<Listeners.OnEntityDeleted>(ent =>
        {
            if (ent is not null) _customOwner.Remove(ent.Index);
            if (ent is not null && _customWeapons.Count > 0 && _customWeapons.Remove(ent.Index))
                Logger.LogInformation("[TASHER Style] оружие: ent {Index} удалён игрой", ent.Index);
        });
        // диагностика падений «GetEntServerClass failed for ent N»: при заходе и выходе игрока печатаем,
        // какие предметы сейчас переключены на наши записи vdata (номер ent из ошибки сверяется с этим списком)
        RegisterEventHandler<EventPlayerConnectFull>((e, _) => { LogCustomWeapons("заход " + (e.Userid?.PlayerName ?? "?")); return HookResult.Continue; });
        RegisterEventHandler<EventPlayerDisconnect>((e, _) => { LogCustomWeapons("выход " + (e.Userid?.PlayerName ?? "?")); return HookResult.Continue; });
        RegisterEventHandler<EventPlayerSpawn>((e, _) =>
        {
            var p = e.Userid;
            if (p is { IsValid: true, IsBot: false } && Config.WeaponModels.Count > 0)
                AddTimer(1.5f, () => ApplyWeaponModels(p, true), TimerFlags.STOP_ON_MAPCHANGE);
            return HookResult.Continue;
        });
        RegisterEventHandler<EventItemPickup>((e, _) =>
        {
            var p = e.Userid;
            if (p is { IsValid: true } && Config.WeaponModels.Count > 0)
                Server.NextFrame(() => ApplyWeaponModels(p, false));
            return HookResult.Continue;
        });
    }

    // перехват живёт дольше плагина: без снятия при перезагрузке плагина следующая выдача оружия роняет сервер
    private void UnhookWeaponGive()
    {
        if (!_giveHooked) return;
        try { VirtualFunctions.GiveNamedItemFunc.Unhook(OnGiveNamedItemW, HookMode.Post); } catch { }
        _giveHooked = false;
    }

    private HookResult OnGiveNamedItemW(DynamicHook h)
    {
        try
        {
            var its = h.GetParam<CCSPlayer_ItemServices>(0);
            var w = h.GetReturn<CBasePlayerWeapon>();
            if (its == null || w == null || !w.IsValid || w.DesignerName?.StartsWith("weapon_") != true) return HookResult.Continue;
            var pawn = its.Pawn.Value;
            if (pawn is not { IsValid: true } || !pawn.Controller.IsValid || pawn.Controller.Value == null) return HookResult.Continue;
            var p = new CCSPlayerController(pawn.Controller.Value.Handle);
            if (!p.IsValid || p.IsBot) return HookResult.Continue;
            string? given = null;
            try { given = h.GetParam<string>(1); } catch { }
            var cfg = CfgFor(p, w, given);
            if (cfg == null || (_customWeapons.TryGetValue(w.Index, out var cur) && cur.Vdata == cfg.Vdata)) return HookResult.Continue;
            Fresh(w, cfg);
        }
        catch (Exception ex) { Logger.LogWarning("[TASHER Style] модели оружия при выдаче: {Error}", ex.Message); }
        return HookResult.Continue;
    }

    private WeaponModelCfg? CfgFor(CCSPlayerController p, CBasePlayerWeapon w, string? given)
    {
        var mine = MyWeaponModels(p);
        if (mine.Count == 0) return null;
        if (IsKnife(w.DesignerName)) return mine.FirstOrDefault(c => c.Slot == 2);
        var name = given is { Length: > 7 } g && g.StartsWith("weapon_") && !IsKnife(g) ? g : WeaponName(w);
        return mine.FirstOrDefault(c => c.Slot != 2 && c.Base == name);
    }

    private void LogCustomWeapons(string why)
    {
        if (Config.WeaponModels.Count == 0) return;
        try
        {
            var list = _customWeapons.Select(kv =>
            {
                var e = Utilities.GetEntityFromIndex<CBasePlayerWeapon>((int)kv.Key);
                var state = e is { IsValid: true } ? $"{e.DesignerName}, владелец {e.OwnerEntity.Index}" : "нет сущности";
                return $"ent {kv.Key} → {kv.Value.Vdata} ({state})";
            }).ToList();
            Logger.LogInformation("[TASHER Style] оружие ({Why}): {Count} шт. {List}", why, list.Count, string.Join("; ", list));
        }
        catch (Exception ex) { Logger.LogWarning("[TASHER Style] оружие ({Why}): {Error}", why, ex.Message); }
    }

    private static bool IsSafeName(string s) => s.Length is > 3 and < 64 && s.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '_');
    private static bool IsKnife(string designer) => designer.Contains("knife") || designer.Contains("bayonet");
    // у части оружия внутреннее имя общее с другим: USP-S — weapon_hkp2000, M4A1-S — weapon_m4a1, MP5-SD — weapon_mp7,
    // CZ75-Auto — weapon_p250, R8 — weapon_deagle. Различаются только номером предмета
    private static string WeaponName(CBasePlayerWeapon w)
    {
        ushort def = 0;
        try { def = w.AttributeManager.Item.ItemDefinitionIndex; } catch { }
        return def switch { 61 => "weapon_usp_silencer", 60 => "weapon_m4a1_silencer", 23 => "weapon_mp5sd", 63 => "weapon_cz75a", 64 => "weapon_revolver", _ => w.DesignerName };
    }

    private List<WeaponModelCfg> MyWeaponModels(CCSPlayerController p)
    {
        var list = new List<WeaponModelCfg>();
        if (p.IsBot || !PrefOn(p.SteamID, OffWModel)) return list;
        var s = StyleOf(p);
        if (s is not { WModel.Length: > 0 }) return list;
        // нож бывает свой за КТ и за Т: «ct:ключ» / «t:ключ» — берём только за текущую сторону игрока
        foreach (var e in s.WModel.Split(',', StringSplitOptions.RemoveEmptyEntries))
        {
            var k = e;
            if (k.StartsWith("ct:")) { if (p.TeamNum != 3) continue; k = k[3..]; }
            else if (k.StartsWith("t:")) { if (p.TeamNum != 2) continue; k = k[2..]; }
            if (Config.WeaponModels.TryGetValue(k, out var w) && IsSafeName(w.Base) && IsSafeName(w.Vdata)) list.Add(w);
        }
        return list;
    }

    // Модель меняем у того же оружия: AcceptInput("ChangeSubclass") — без удаления и повторной выдачи.
    // Удаление с выдачей заново роняло и игру игрока («OnPreserveEntity: missing client entity»),
    // и сервер («WriteEnterPVS: GetEntServerClass failed»). Так же работает CS2-WeaponModelChanger.
    private void ApplyWeaponModels(CCSPlayerController p, bool spawn)
    {
        if (!p.IsValid || !p.PawnIsAlive || p.PlayerPawn.Value is not { IsValid: true } pawn || pawn.WeaponServices is not { } ws) return;
        var since = Server.CurrentTime - _wRoundT;
        if (since >= 0 && since < RoundSettle)
        {
            AddTimer(RoundSettle - since + 0.1f, () => { if (p.IsValid) ApplyWeaponModels(p, spawn); }, TimerFlags.STOP_ON_MAPCHANGE);
            return;
        }
        try
        {
            var mine = MyWeaponModels(p);
            var weapons = ws.MyWeapons.Select(h => h.Value).Where(w => w is { IsValid: true }).Cast<CBasePlayerWeapon>().ToList();
            var active = ws.ActiveWeapon.Value;
            var knifeCfg = mine.FirstOrDefault(w => w.Slot == 2);
            var activeChanged = false;
            foreach (var w in weapons)
            {
                var isCustom = _customWeapons.TryGetValue(w.Index, out var cur);
                WeaponModelCfg? cfg;
                if ((isCustom && cur!.Slot == 2) || (!isCustom && IsKnife(w.DesignerName)))
                {
                    // нож: снятая модель вернётся обычным ножом со следующего возрождения (нож выдаёт WeaponPaints)
                    cfg = knifeCfg;
                    if (cfg == null || (isCustom && cur!.Vdata == cfg.Vdata)) continue;
                }
                else
                {
                    // оружие уже со своей моделью (своё или поднятое у другого) остаётся с ней — как скин в CS:
                    // поднял чужой ствол — у тебя и у всех он с моделью того, кто его купил.
                    // Но новому владельцу запись надо поставить заново, иначе у него в руках обычная модель
                    if (isCustom)
                    {
                        _customOwner.TryGetValue(w.Index, out var o);
                        if (o == 0) _customOwner[w.Index] = pawn.Index; // владелец при выдаче ещё не был известен
                        else if (o != pawn.Index)
                        {
                            Fresh(w, cur!);
                            if (active != null && active.Index == w.Index) activeChanged = true;
                        }
                        continue;
                    }
                    cfg = mine.FirstOrDefault(c => c.Slot != 2 && c.Base == WeaponName(w));
                    if (cfg == null) continue;
                }
                Fresh(w, cfg);
                if (active != null && active.Index == w.Index) activeChanged = true;
            }
            if (activeChanged) Redeploy(p);
        }
        catch (Exception ex) { Logger.LogWarning("[TASHER Style] модели оружия: {Error}", ex.Message); }
    }

    // модель в руках обновляется, когда оружие заново берут в руки: переключаем на прошлое оружие и обратно
    // (оружие при этом не удаляется)
    private void Redeploy(CCSPlayerController p)
    {
        p.ExecuteClientCommandFromServer("lastinv");
        AddTimer(0.2f, () => { if (p.IsValid && p.PawnIsAlive) p.ExecuteClientCommandFromServer("lastinv"); }, TimerFlags.STOP_ON_MAPCHANGE);
    }

    // Новое оружие: запись ставим сразу (до отправки игроку) и ещё раз в следующем обновлении мира —
    // после WeaponPaints, который в это же время ставит свой нож и раскраску.
    private void Fresh(CBasePlayerWeapon w, WeaponModelCfg cfg)
    {
        _customWeapons[w.Index] = cfg;
        try { _customOwner[w.Index] = w.OwnerEntity.Value?.Index ?? 0; } catch { _customOwner[w.Index] = 0; }
        Logger.LogInformation("[TASHER Style] оружие: ent {Index} ({Name}) → {Vdata}, владелец {Owner}", w.Index, w.DesignerName, cfg.Vdata, w.OwnerEntity.Index);
        Apply();
        Server.NextWorldUpdate(() => { if (w.IsValid && _customWeapons.TryGetValue(w.Index, out var c) && c == cfg) Apply(); });

        void Apply()
        {
            try
            {
                w.AcceptInput("ChangeSubclass", value: cfg.Vdata);
                var it = w.AttributeManager.Item;
                if (cfg.Def > 0) it.ItemDefinitionIndex = (ushort)cfg.Def;
                // название с сайта (вписывает vip-setup.sh из каталога) — в игре видно вместо обычного имени оружия
                if (cfg.Name.Length > 0)
                {
                    var id = _wItemId++;
                    it.ItemID = id; it.ItemIDLow = (uint)(id & 0xFFFFFFFF); it.ItemIDHigh = (uint)(id >> 32);
                    // «AK-47 | Аметистовая Хина»: подмена названия предмета — без кавычек, как у обычного скина
                    it.CustomNameOverride = cfg.Name;
                }
                // раскраска из инвентаря рассчитана на обычную модель — на своей модели она не нужна
                it.NetworkedDynamicAttributes.Attributes.RemoveAll();
                it.AttributeList.Attributes.RemoveAll();
                w.FallbackPaintKit = 0; w.FallbackSeed = 0; w.FallbackWear = 0;
                // без этого игрок не получает новый номер предмета: руки держат керамбит/штык как обычный нож
                // (анимации рук в CS2 выбираются по номеру предмета, а не по модели)
                Utilities.SetStateChanged(w, "CEconEntity", "m_AttributeManager");
            }
            catch (Exception ex) { Logger.LogWarning("[TASHER Style] модель оружия {Vdata}: {Error}", cfg.Vdata, ex.Message); }
        }
    }
}
