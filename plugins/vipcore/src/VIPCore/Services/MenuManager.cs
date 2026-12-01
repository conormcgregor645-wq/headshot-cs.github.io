using System.Collections.Concurrent;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Utils;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Menu;
using Microsoft.Extensions.Logging;
using VIPCore.Configs;
using VIPCore.Player;
using VipCoreApi;
using VipCoreApi.Args;
using VipCoreApi.Enums;

namespace VIPCore.Services;

public class MenuManager
{
    private static readonly string SortMenuPath = Path.Combine(ConfigSystem.CoreConfigDirectory, "sort_menu.txt");

    private readonly Plugin _plugin;
    private readonly VipCoreApi _api;
    private readonly PlayersManager _players;
    private readonly FeatureManager _featureManager;
    private readonly CookieService _cookies;
    private readonly Config<VipConfig> _coreConfig;

    private readonly ConcurrentDictionary<ulong, (CCSPlayerController Target, string Group)> _pendingCustomTime = new();
    private string[] _sortedItems = [];

    public MenuManager(
        Plugin plugin,
        VipCoreApi api,
        PlayersManager players,
        FeatureManager featureManager,
        CookieService cookies,
        Config<VipConfig> coreConfig)
    {
        _plugin = plugin;
        _api = api;
        _players = players;
        _featureManager = featureManager;
        _cookies = cookies;
        _coreConfig = coreConfig;

        LoadSortOrder();

        // TASHER: !vip и !menu открывают одно меню с вкладками (как меню закупки): Привилегия · Настройки · Игра
        plugin.AddCommand("css_vip", "Меню сервера: привилегия, настройки, рейтинг", (player, _) => OpenHub(player, 0));
        plugin.AddCommand("css_menu", "Меню сервера: привилегия, настройки, рейтинг", (player, _) => OpenHub(player, 1));
        plugin.AddCommand("css_settings", "Меню сервера: настройки", (player, _) => OpenHub(player, 1));
        // колесо танцев (интерфейс с мышью); без аддона меню — список танцев в чат (!e из TASHER Style)
        foreach (var cmd in new[] { "css_dw", "css_dances", "css_dance" })
            plugin.AddCommand(cmd, "Колесо танцев", (player, _) =>
            {
                if (player is not { IsValid: true } || player.IsBot) return;
                if (_plugin.MenuMode == 2 && VIPCore.Menus.TasherHud.ToggleDances(_plugin, player)) return;
                player.ExecuteClientCommandFromServer("css_e");
            });
        plugin.AddCommand("css_vip_admin", "opens the VIP admin menu", OnAdminMenuCommand);
        plugin.AddCommand("css_admin_vip", "opens the VIP admin menu", OnAdminMenuCommand);
        plugin.AddCommandListener("say", OnSayCommand);
        plugin.AddCommandListener("say_team", OnSayCommand);
    }

    public void LoadSortOrder()
    {
        if (!File.Exists(SortMenuPath))
            File.WriteAllLines(SortMenuPath, ["Health", "Armor"]);

        _sortedItems = File.ReadAllLines(SortMenuPath);
    }

    private static readonly string[] TasherOrder =
        ["Health", "Armor", "DefuseKit", "Grenades", "Healthshot", "Zeus", "CustomRounds", "Money", "HealthRegen", "Vampirism", "Bhop", "Web", "AntiFlash", "NoFallDamage"];

    // во вкладке «Привилегия» кнопки только у действий; всё остальное — строки памятки
    private static readonly HashSet<string> ActionFeatures = ["CustomRounds", "Respawn"];

    // строки памятки «что входит в привилегию»: текст и иконка
    private IEnumerable<(string Text, string Icon)> PerksOf(CCSPlayerController player, VipPlayer vip, IEnumerable<VipFeature> features)
    {
        foreach (var f in features)
        {
            string text, icon;
            try
            {
                switch (f.Name)
                {
                    case "Health": text = $"{_api.GetFeatureValue<int>(player, f.Name)} HP при возрождении"; icon = "heart"; break;
                    case "Armor": text = "Броня и шлем"; icon = "shield"; break;
                    case "DefuseKit": text = "Набор сапёра за CT"; icon = "kit"; break;
                    case "Grenades": text = "Гранаты при возрождении"; icon = "gren"; break;
                    case "Healthshot": { var n = _api.GetFeatureValue<int>(player, f.Name); text = n > 1 ? $"Шприц-аптечка ×{n}" : "Шприц-аптечка"; icon = "syringe"; break; }
                    case "Speed": { var k = _api.GetFeatureValue<float>(player, f.Name); text = $"Скорость ×{k.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)}"; icon = "speed"; break; }
                    case "Money": text = Money(_api.GetFeatureValue<string>(player, f.Name)); icon = "cash"; break;
                    case "Vampirism": text = $"Вампиризм: {_api.GetFeatureValue<int>(player, f.Name)}% урона в HP"; icon = "vamp"; break;
                    case "HealthRegen": text = "Регенерация здоровья"; icon = "regen"; break;
                    case "Bhop": text = "Распрыжка: зажми пробел"; icon = "bhop"; break;
                    case "Web": text = "Паутинка после раунда (E)"; icon = "web"; break;
                    case "AntiFlash": text = "Флешки союзников не слепят"; icon = "flash"; break;
                    case "NoFallDamage": text = "Без урона от падения"; icon = "fall"; break;
                    default: if (f.Type is FeatureType.Hide) continue; text = _plugin.Translate(player, f.Name); icon = "plus"; break;
                }
            }
            catch { text = _plugin.Translate(player, f.Name); icon = "plus"; }
            yield return (text, icon);
        }
        // то, что даёт сайт: трейл за игроком (LEGEND и выше) и скидка на наклейки
        var g = vip.Group?.ToUpperInvariant() ?? "";
        if (g is "LEGEND" or "TITAN" or "KING") yield return ("Трейл за игроком цвета привилегии", "trail");
        var disc = g switch { "VIP" => 5, "PREMIUM" => 8, "ELITE" => 11, "LEGEND" => 14, "TITAN" => 17, "KING" => 20, _ => 0 };
        if (disc > 0) yield return ($"Скидка на наклейки {disc}%", "tag");
    }

    private static string Money(string? v)
    {
        var digits = new string((v ?? "").Where(char.IsDigit).ToArray());
        return digits.Length > 0 ? $"+${int.Parse(digits):N0} в начале раунда".Replace(",", " ") : "Деньги в начале раунда";
    }

    private static readonly HashSet<string> EquipmentFeatures =
        ["Health", "Armor", "DefuseKit", "Grenades", "Healthshot", "Zeus"];

    private int SortKey(string name)
    {
        return RawSortKey(name);
    }

    private int RawSortKey(string name)
    {
        var i = Array.IndexOf(_sortedItems, name);
        if (i >= 0) return i;
        var j = Array.IndexOf(TasherOrder, name);
        return 1000 + (j >= 0 ? j : TasherOrder.Length);
    }

    // ---------- TASHER: общее меню ----------
    // Настройки эффектов живут в плагине TASHER Style; он отдаёт их через возможности плагинов (типы только из .NET и CS#)
    private static readonly PluginCapability<Func<CCSPlayerController, (string Name, int State)[]>> SettingsCap = new("tasher:settings");
    private static readonly PluginCapability<Action<CCSPlayerController, int>> SettingsToggleCap = new("tasher:settings_toggle");
    private const string Site = "tashercs.ru";
    // особые раунды по заказу KING (TASHER Style, KingRounds.cs)
    private static readonly PluginCapability<Func<CCSPlayerController, string>> SpecialStatusCap = new("tasher:special_status");

    // пункты вкладки «Игра»: название, команда (ответ приходит в чат), описание и иконка карточки (имя SVG в аддоне меню)
    private static readonly (string Name, string Cmd, string Desc, string Icon)[] GameItems =
    [
        ("Моё место", "css_rank", "Твои очки и место в рейтинге месяца", "rank"), ("Топ-10 игроков", "css_top", "Десять лучших игроков месяца", "trophy"),
        ("Мой баланс", "css_tk", "Сколько у тебя TasherCoins", "coin"), ("Задания дня", "css_quests", "Что сделать сегодня за награду", "target"),
        ("Боевой пропуск", "css_pass", "Твой уровень и награды пропуска", "star"), ("Скины", "css_ws", "Надень скины из своего инвентаря", "gun")
    ];
    // вкладка «Игра» в интерфейсе с мышью: шесть карточек (ровно две строки по три), у четырёх — своя панель в меню
    private static readonly (string Name, string Cmd, string Desc, string Icon)[] HudGameItems =
    [
        ("Топ-10 игроков", "css_top", "Лучшие игроки и твоё место", "trophy"), ("Задания дня", "css_quests", "Прогресс и награды за сегодня и неделю", "target"),
        ("Скины", "css_ws", "Надень скины из своего инвентаря", "gun"), ("Модели", "", "Смени модель персонажа", "model"),
        ("Мой баланс", "css_tk", "TasherCoins, заработок за сегодня и скидки", "coin"), ("Боевой пропуск", "css_pass", "Твой уровень, опыт и награды пропуска", "star")
    ];
    private static string? PanelOf(string cmd) => cmd switch { "css_top" => "top", "css_quests" => "quests", "css_ws" => "skins", "" => "models", "css_tk" => "wallet", "css_pass" => "pass", _ => null };

    // описания и иконки для карточек интерфейса с мышью: бонусы привилегии и настройки эффектов
    private static readonly Dictionary<string, (string, string)> FeatureInfo = new()
    {
        ["Money"] = ("Доплата к деньгам в начале раунда", "cash"), ["HealthRegen"] = ("Здоровье восстанавливается вне боя", "regen"),
        ["Vampirism"] = ("Часть урона возвращается здоровьем", "vamp"),
        ["NoFallDamage"] = ("Прыгай с любой высоты без урона", "fall"), ["AntiFlash"] = ("Флешки союзников тебя не слепят", "flash"),
        ["Bhop"] = ("Зажми пробел — прыжки идут сами", "bhop"), ["Web"] = ("После раунда зажми E и лети, куда смотришь", "web"),
        ["CustomRounds"] = ("Выбери режим следующего раунда · раз в 3 раунда", "star"),
    };
    private static readonly Dictionary<string, (string, string)> SettingInfo = new()
    {
        ["Трассеры пуль"] = ("Линия от каждого выстрела", "tracer"), ["След гранат"] = ("Цветной след броска", "gren"),
        ["Урон у прицела"] = ("Цифры урона при попадании", "dmg"), ["Своя модель"] = ("Модель персонажа из магазина", "model"),
        ["Эффект убийства"] = ("Вспышка на месте убийства", "boom"), ["Звук убийства"] = ("Звук при каждом убийстве", "note"),
        ["Трейл за игроком"] = ("Цветной след за спиной", "trail"),
        ["Танцы на F"] = ("Зажми F — откроется колесо танцев", "star"), ["Меню на F дважды"] = ("Нажми F два раза — откроется это меню", "plus"),
    };

    private static T? TryCap<T>(PluginCapability<T> cap) where T : class
    {
        try { return cap.Get(); } catch { return null; }
    }

    private void OpenHub(CCSPlayerController? player, int startTab)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        var vip = _api.IsPlayerVip(player) && _players.TryGetPlayer(player, out var vp) && vp.IsVip ? vp : null;

        var title = "Меню";
        if (vip != null)
        {
            var exp = vip.Data!.Expires;
            var left = exp == 0 ? "навсегда" : $"ещё {Math.Max(1, (int)Math.Ceiling((exp - DateTimeOffset.UtcNow.ToUnixTimeSeconds()) / 86400.0))} дн.";
            title = $"{vip.Group} · {left}";
        }
        // вид меню — файл tasher_menu.txt (Plugin.MenuMode): 2 — интерфейс игры с мышью (аддон tasher_menu), 1 — панель перед глазами, 0 — список в центре
        IMenu menu; Action<string> tab; VIPCore.Menus.TasherHud? hud = null;
        switch (_plugin.MenuMode)
        {
            case 2:
                hud = new VIPCore.Menus.TasherHud(title, _plugin) { StartTab = startTab, SideKey = "Привилегия", SideValue = vip != null ? title : "нет" };
                hud.Notes["Привилегия"] = vip != null ? "Бонусы привилегии · включаются и выключаются здесь" : "Привилегия даёт бонусы в каждом раунде";
                hud.Notes["Настройки"] = "Эффекты, которые видишь только ты · некупленные — на сайте";
                hud.Notes["Игра"] = "Топ, задания, скины и модели открываются прямо здесь";
                menu = hud; tab = hud.Tab; break;
            case 1: { var pm = new VIPCore.Menus.TasherPanel(title, _plugin) { StartTab = startTab }; menu = pm; tab = pm.Tab; break; }
            default: { var tm = new VIPCore.Menus.TasherMenu(title, _plugin) { StartTab = startTab }; menu = tm; tab = tm.Tab; break; }
        }
        // описание карточки (видно только в интерфейсе с мышью)
        void Meta(ChatMenuOption o, string desc, string icon = "", string action = "", string foot = "")
        {
            hud?.Describe(o, new VIPCore.Menus.TasherHud.Meta(desc, icon, "", action, foot));
        }

        // 1. Привилегия: бонусы, которые можно включать и выключать (снаряжение выдаётся само и здесь не показывается)
        tab("Привилегия");
        if (vip != null)
        {
            // Вкладка — памятка: всё, что входит в привилегию, работает всегда и не переключается.
            // Кнопки только у действий: «Особый раунд» и «Возрождение» (KING).
            var all = _featureManager.GetFeatures()
                .Where(f => vip.HasFeature(f.Name))
                .OrderBy(f => SortKey(f.Name)).ThenBy(f => f.Name).ToList();
            var vipNow = vip;
            foreach (var feature in all.Where(f => ActionFeatures.Contains(f.Name)))
            {
                var state = vip.FeatureStates.GetValueOrDefault(feature.Name, FeatureState.NoAccess);
                var name = _plugin.Translate(player, feature.Name);
                if (feature.Name == "CustomRounds")
                {
                    var why = TryCap(SpecialStatusCap)?.Invoke(player) ?? "Особые раунды сейчас недоступны";
                    var o = menu.AddMenuOption(name, (c, _) => { if (c.IsValid && (hud == null || !VIPCore.Menus.TasherHud.OpenPanel(c, "special"))) OnFeatureSelected(c, vipNow, feature); },
                        state is FeatureState.NoAccess);
                    Meta(o, why.Length > 0 ? why : "Выбери режим следующего раунда · раз в 3 раунда", "star", why.Length > 0 ? "Посмотреть" : "Выбрать режим");
                }
                else if (feature.Name == "Respawn")
                {
                    var dead = !player.PawnIsAlive && player.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist;
                    var o = menu.AddMenuOption("Возрождение", (c, _) => { if (!c.IsValid) return; VIPCore.Menus.TasherHud.Close(c); OnFeatureSelected(c, vipNow, feature); },
                        state is FeatureState.NoAccess);
                    Meta(o, dead ? "Ты погиб — вернись в бой прямо сейчас" : "Раз за раунд: погиб — открой меню и возродись", "respawn", dead ? "Возродиться" : "Доступно после смерти");
                }
            }
            foreach (var (text, icon) in PerksOf(player, vip, all.Where(f => !ActionFeatures.Contains(f.Name))))
            {
                if (hud != null) hud.Perk(text, icon);
                else menu.AddMenuOption("✓ " + text, (_, _) => { }, true);
            }
        }
        else
        {
            Meta(menu.AddMenuOption("Привилегии нет", (_, _) => { }, true), "HP, броня, гранаты, деньги и своя модель", "crown", foot: "Не куплена");
            Meta(menu.AddMenuOption("Купить", (c, _) => { VIPCore.Menus.TasherHud.Close(c); SiteHint(c, "Привилегии VIP…KING", "Магазин → Привилегии"); }),
                $"VIP…KING на {Site}", "cart", "На сайте");
        }

        // 2. Настройки эффектов (из TASHER Style; если он не загружен — вкладки нет)
        var list = TryCap(SettingsCap);
        var toggle = TryCap(SettingsToggleCap);
        if (list != null && toggle != null)
        {
            tab("Настройки");
            (string Name, int State)[] items;
            try { items = list(player); } catch { items = []; }
            for (var i = 0; i < items.Length; i++)
            {
                var idx = i; var it = items[i];
                var st = it.State switch { 1 => "ВКЛ", 0 => "ВЫКЛ", _ => "КУПИТЬ" };
                var so = menu.AddMenuOption($"{it.Name} [{st}]", (c, _) =>
                {
                    try { toggle(c, idx); } catch (Exception e) { _plugin.Logger.LogError("[TASHER] настройка: {e}", e.Message); }
                    OpenHub(c, 1);
                });
                var (sd, si) = SettingInfo.GetValueOrDefault(it.Name, ("Личная настройка", "plus"));
                Meta(so, sd, si);
            }
            // своя клавиша: сервер не может назначить кнопку сам (CS2 не даёт), поэтому — готовые команды в чат и консоль
            Meta(menu.AddMenuOption("Своя клавиша", (c, _) =>
            {
                if (!c.IsValid) return;
                VIPCore.Menus.TasherHud.Close(c);
                c.PrintToChat($" {ChatColors.Gold}[TASHER]{ChatColors.Default} Открой консоль (~) и вставь, вместо {ChatColors.Lime}g{ChatColors.Default} и {ChatColors.Lime}m{ChatColors.Default} — любые клавиши:");
                c.PrintToChat($" {ChatColors.Lime}bind g css_dw{ChatColors.Default} — колесо танцев");
                c.PrintToChat($" {ChatColors.Lime}bind m css_menu{ChatColors.Default} — меню сервера");
                c.PrintToConsole("[TASHER] bind g css_dw    // колесо танцев");
                c.PrintToConsole("[TASHER] bind m css_menu  // меню сервера");
            }), "Команды bind для колеса танцев и меню", "kit", "Показать");
        }

        // 3. Игра: рейтинг, TasherCoins, задания, пропуск — ответ приходит в чат
        tab("Игра");
        // В интерфейсе с мышью топ, задания, скины и модели открываются панелями прямо в меню («Моё место» — внутри топа);
        // в остальных видах меню — команда, ответ приходит в чат.
        var gameItems = hud != null && VIPCore.Menus.TasherSite.Enabled ? HudGameItems : GameItems;
        foreach (var (name, cmd, desc, icon) in gameItems)
        {
            var panel = hud != null ? PanelOf(cmd) : null;
            Meta(menu.AddMenuOption(name, (c, _) =>
            {
                if (!c.IsValid) return;
                if (panel != null && VIPCore.Menus.TasherHud.OpenPanel(c, panel)) return;
                VIPCore.Menus.TasherHud.Close(c);
                if (cmd.Length > 0) c.ExecuteClientCommandFromServer(cmd);
            }), desc, icon, panel != null ? "Открыть" : "Показать");
        }

        menu.Open(player);
    }

    private void SiteHint(CCSPlayerController p, string what, string where)
    {
        if (!p.IsValid) return;
        p.PrintToChat($" {ChatColors.Gold}[TASHER]{ChatColors.Default} {what}: {ChatColors.Lime}{Site}{ChatColors.Default} — {where}");
    }

    private void OnFeatureSelected(CCSPlayerController player, VipPlayer vipPlayer, VipFeature feature)
    {
        if (vipPlayer.Disconnected || !_api.IsPlayerVip(player)) return;

        var state = vipPlayer.FeatureStates.GetValueOrDefault(feature.Name, FeatureState.NoAccess);
        if (state is FeatureState.NoAccess) return;

        var args = new PlayerUseFeatureEventArgs
        {
            Controller = player,
            Feature = feature,
            State = state
        };

        _api.InvokeOnPlayerUseFeature(args);

        if (!args.Allow)
        {
            OpenHub(player, 0);
            return;
        }

        if (feature.Type is not FeatureType.Selectable)
        {
            var newState = state is FeatureState.Enabled ? FeatureState.Disabled : FeatureState.Enabled;
            vipPlayer.FeatureStates[feature.Name] = newState;

            if (feature.Type is FeatureType.Toggle)
                _cookies.Set(player.SteamID, feature.Name, (int)newState);

            _plugin.PrintToChat(player,
                $"{_plugin.Translate(player, feature.Name)}: {StateText(player, newState)}");
        }

        try
        {
            feature.OnSelectItem(player, feature);
        }
        catch (Exception e)
        {
            _plugin.Logger.LogError("Exception in OnSelectItem of '{feature}': {e}", feature.Name, e);
        }

        if (_coreConfig.Value.ReOpenMenuAfterItemClick && feature.Type is not FeatureType.Selectable)
            OpenHub(player, 0);
    }

    private string StateText(CCSPlayerController player, FeatureState state) => state switch
    {
        FeatureState.Enabled => _plugin.Translate(player, "chat.Enabled"),
        FeatureState.Disabled => _plugin.Translate(player, "chat.Disabled"),
        _ => _plugin.Translate(player, "chat.NoAccess")
    };

    private string MenuStateText(CCSPlayerController player, FeatureState state, bool html)
    {
        var text = state switch
        {
            FeatureState.Enabled => _plugin.Translate(player, "menu.Enabled"),
            FeatureState.Disabled => _plugin.Translate(player, "menu.Disabled"),
            _ => _plugin.Translate(player, "menu.NoAccess")
        };

        if (!html) return text;

        var color = state switch
        {
            FeatureState.Enabled => "#3cdc3c",
            FeatureState.Disabled => "#ff4d4d",
            _ => "#a0a0a0"
        };

        return $"<font color='{color}'>{text}</font>";
    }

    private bool HasAdminAccess(CCSPlayerController? player) =>
        player is not null && AdminManager.PlayerHasPermissions(player, _coreConfig.Value.AdminMenuPermission);

    private void OnAdminMenuCommand(CCSPlayerController? player, CommandInfo command)
    {
        if (player is null) return;

        if (!HasAdminAccess(player))
        {
            _plugin.PrintToChat(player, _plugin.Translate(player, "vip.NoAccess"));
            return;
        }

        var menu = _api.CreateMenu(_plugin.Translate(player, "admin.menu.title"));

        menu.AddMenuOption(_plugin.Translate(player, "admin.menu.players_manage.add"),
            (admin, _) => OpenPlayersMenu(admin, false, target => OpenGroupsMenu(admin, target)));
        menu.AddMenuOption(_plugin.Translate(player, "admin.menu.players_manage.remove"),
            (admin, _) => OpenPlayersMenu(admin, true, target => RemoveVip(admin, target)));
        menu.AddMenuOption(_plugin.Translate(player, "admin.menu.reload_configs"), (admin, _) =>
        {
            _plugin.ReloadConfigs();
            _plugin.PrintToChat(admin, _plugin.Translate(admin, "admin.configs_reloaded_successfully"));
        });
        menu.AddMenuOption(_plugin.Translate(player, "admin.menu.reload_players"), (admin, _) =>
        {
            _players.ReloadAll();
            _plugin.PrintToChat(admin, _plugin.Translate(admin, "admin.players_reloaded_successfully"));
        });

        menu.Open(player);
    }

    private void OpenPlayersMenu(CCSPlayerController admin, bool vips, Action<CCSPlayerController> onSelect)
    {
        var menu = _api.CreateMenu(_plugin.Translate(admin, "admin.menu.select_player"));

        foreach (var target in Utilities.GetPlayers().Where(p => p is { IsBot: false, IsValid: true }))
        {
            if (!_players.TryGetPlayer(target, out var vipPlayer) || (vipPlayer.Data != null) != vips) continue;

            menu.AddMenuOption(target.PlayerName, (_, _) =>
            {
                if (target.IsValid) onSelect(target);
            });
        }

        menu.Open(admin);
    }

    private void OpenGroupsMenu(CCSPlayerController admin, CCSPlayerController target)
    {
        var menu = _api.CreateMenu(_plugin.Translate(admin, "admin.menu.select_group"));

        foreach (var group in _api.GetVipGroups())
            menu.AddMenuOption(group, (_, _) => OpenTimeMenu(admin, target, group));

        menu.Open(admin);
    }

    private void OpenTimeMenu(CCSPlayerController admin, CCSPlayerController target, string group)
    {
        var menu = _api.CreateMenu(_plugin.Translate(admin, "admin.menu.select_time"));

        var times = new (string Label, int Seconds)[]
        {
            (_plugin.Translate(admin, "admin.menu.time.own"), -1),
            (_plugin.Translate(admin, "admin.menu.time.forever"), 0),
            (_plugin.Translate(admin, "admin.menu.time.1d"), 86400),
            (_plugin.Translate(admin, "admin.menu.time.7d"), 604800),
            (_plugin.Translate(admin, "admin.menu.time.30d"), 2592000),
            (_plugin.Translate(admin, "admin.menu.time.1y"), 31536000)
        };

        foreach (var (label, seconds) in times)
        {
            menu.AddMenuOption(label, (_, _) =>
            {
                if (seconds == -1)
                {
                    _pendingCustomTime[admin.SteamID] = (target, group);
                    _plugin.PrintToChat(admin, _plugin.Translate(admin, "admin.menu.enter_time_chat"));
                    return;
                }

                if (GiveVip(target, group, seconds))
                    _plugin.PrintToChat(admin,
                        _plugin.Translate(admin, "admin.menu.vip_given", target.PlayerName, group, label));
            });
        }

        menu.Open(admin);
    }

    private bool GiveVip(CCSPlayerController target, string group, int seconds)
    {
        if (!target.IsValid || target.AuthorizedSteamID is not { } steamId) return false;

        var expires = seconds == 0 ? 0 : DateTimeOffset.UtcNow.ToUnixTimeSeconds() + seconds;
        _players.GiveVip(target, _players.CreateVipData(steamId.AccountId, target.PlayerName, group, expires),
            notify: true);

        return true;
    }

    private void RemoveVip(CCSPlayerController admin, CCSPlayerController target)
    {
        if (target.AuthorizedSteamID is not { } steamId) return;

        _players.RemoveVip(steamId.AccountId, target, notify: true);
        _plugin.PrintToChat(admin, _plugin.Translate(admin, "admin.menu.vip_removed", target.PlayerName));
    }

    private HookResult OnSayCommand(CCSPlayerController? player, CommandInfo command)
    {
        if (_pendingCustomTime.IsEmpty || player is not { IsValid: true, IsBot: false } ||
            !_pendingCustomTime.TryRemove(player.SteamID, out var pending) || !HasAdminAccess(player))
            return HookResult.Continue;

        if (!int.TryParse(command.GetArg(1), out var seconds) || seconds < 0)
        {
            _plugin.PrintToChat(player, _plugin.Translate(player, "admin.menu.invalid_time"));
            return HookResult.Handled;
        }

        if (GiveVip(pending.Target, pending.Group, seconds))
            _plugin.PrintToChat(player, _plugin.Translate(player, "admin.menu.vip_given_seconds",
                pending.Target.PlayerName, pending.Group, seconds));

        return HookResult.Handled;
    }
}
