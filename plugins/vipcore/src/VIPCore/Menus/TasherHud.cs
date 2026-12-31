// TASHER: меню сервера (!menu / !vip) как меню закупки CS2 — настоящий интерфейс игры (Panorama) с курсором мыши.
// Разметка лежит в аддоне Мастерской tasher_menu (tools/menu: tasher_menu.xml + .css, собирается Build-Menu.ps1),
// игроки скачивают его вместе с сервером (MultiAddonManager). Здесь — одна сущность custom_hud_layout на карту:
// плагин пишет каждому игроку свои тексты ({s:...} на панели tm_dialog) и классы кнопок, включает ему курсор,
// а клики приходят событием OnCustomHudClicked с id кнопки (tm_tab0…4, tm_c0…11, tm_close).
// Панель «Мои скины» (вкладка «Игра» → «Скины»): инвентарь с сайта (TasherSite), кнопки tm_k0…7, tm_s0…9(p|t|c), tm_prev/next, tm_back.
// Включается deploy/menu-addon.sh (файл tasher_menu.txt = 2), пока аддона нет — работает панель перед глазами (1).
using System.Text;
using System.Text.RegularExpressions;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Capabilities;
using CounterStrikeSharp.API.Modules.Extensions;
using CounterStrikeSharp.API.Modules.Menu;
using CounterStrikeSharp.API.Modules.Utils;

namespace VIPCore.Menus;

public class TasherHud(string title, BasePlugin plugin) : IMenu
{
    internal BasePlugin Plugin => plugin;
    public const string LayoutPath = "panorama/layout/custom_game/tasher_menu.xml";
    private const string Dialog = "tm_dialog";
    private const int TabSlots = 5, CardSlots = 12, IdleClose = 120, SkinSlots = 10, WheelSlots = 8, WheelIdle = 30;
    // иконки карточек (SVG в аддоне): Meta.Icon — одно из этих имён, на карточку ставится класс ic-<имя>
    private static readonly string[] IconKeys =
        ["cash", "regen", "vamp", "plus", "crown", "cart", "tracer", "gren", "dmg", "model", "boom", "note", "rank", "trophy", "coin", "target", "star", "gun", "fall", "flash", "bhop", "web",
         "shield", "syringe", "speed", "trail", "tag", "respawn", "kit", "heart", "bolt"];
    // категории панели скинов: подпись и категория предмета на сайте (null — все)
    private static readonly (string Label, string? Cat)[] SkinCats =
        [("Все", null), ("Ножи", "knife"), ("Перчатки", "gloves"), ("Винтовки", "rifle"), ("Снайперские", "sniper"), ("Пистолеты", "pistol"), ("ПП", "smg"), ("Тяжёлое", "heavy")];

    /// <summary>Что показать на карточке пункта, кроме названия и состояния.</summary>
    public sealed record Meta(string Desc = "", string Icon = "", string Badge = "", string Action = "", string Foot = "");

    // панель скинов или моделей (Models = true: те же карточки, без категорий, картинок и T / CT)
    private sealed class SkinView
    {
        public bool Models, Special; // Special — режимы особого раунда для KING (те же карточки)
        public long Now;
        public List<TasherSite.Skin>? Items;
        public string Error = "";
        public bool Loading = true, Busy;
        public int Cat, Page, Gen, Sel = -1; // Sel — выбранный режим особого раунда (заказ — кнопкой «Заказать раунд»)
        public List<TasherSite.Skin> Shown => Items == null ? new() : !Models && !Special && SkinCats[Cat].Cat is { } c ? Items.Where(x => x.Cat == c).ToList() : Items;
        public int Pages => Math.Max(1, (Shown.Count + SkinSlots - 1) / SkinSlots);
    }

    // панель «Топ-10» (месяц / всё время) и «Задания дня»
    private sealed class TopView
    {
        public bool All, Loading = true;
        public int Gen;
        public string Error = "";
        public TasherSite.TopReply? Data;
    }

    private sealed class QuestView
    {
        public bool Loading = true;
        public int Gen;
        public string Error = "";
        public TasherSite.QuestReply? Data;
    }

    // какие классы-«семейства» стоят у игрока на панелях (картинка скина w/k, редкость r, прогресс pr).
    // Живут дольше одного открытия меню: игра помнит классы панелей, и старый класс надо снять при следующем показе.
    private sealed class Fam
    {
        public readonly int[] SkW = Enumerable.Repeat(-1, SkinSlots).ToArray(), SkK = Enumerable.Repeat(-1, SkinSlots).ToArray(), SkR = Enumerable.Repeat(-1, SkinSlots).ToArray();
        public readonly int[] PrQ = [-1, -1, -1], PrW = [-1, -1, -1], PrS = [-1], PrCnt = [-1];
        // строковые семейства: иконка карточки / строки памятки (ic-…), портрет модели (mdl-…)
        public readonly string[] CdIc = new string[CardSlots], PkIc = new string[PerkSlots], SkMdl = new string[SkinSlots], StIc = new string[1];
        public readonly string[] WhImg = new string[WheelSlots], SkSp = new string[SkinSlots], TabIc = new string[TabSlots];
    }
    private static readonly Dictionary<int, Fam> Fams = new();

    // баланс TasherCoins или боевой пропуск (Pass = true)
    private sealed class StatView
    {
        public bool Pass, Loading = true;
        public int Gen;
        public string Error = "";
        public TasherSite.WalletReply? Data;
    }

    private sealed class State
    {
        public StatView? Stat;
        public SkinView? Skins;
        public TopView? Top;
        public QuestView? Quests;
        public bool InSub => Skins != null || Top != null || Quests != null || Stat != null;
        public Fam F = new();
        public required TasherHud Menu;
        public int Tab;
        public DateTime Touched = DateTime.UtcNow;
        public PlayerButtons Prev;
        public string Status = "";
        public readonly Dictionary<string, string> Vars = new();   // что уже записано игроку (чтобы не слать повторно)
        public readonly Dictionary<string, bool> Classes = new();
    }

    private static readonly Dictionary<int, State> Opened = new();
    private static BasePlugin? _hookedBy;
    // Своё меню у каждого игрока (видно только ему — CheckTransmit), запись — общая для этой сущности (не ...ForPlayer).
    // Почему: игра привязывает такую панель к тому игроку, за кем следит клиент; мёртвый или наблюдающий игрок видит
    // чужое состояние, и общее меню с записями «для игрока» у него не появлялось (так же сделано в github.com/shmitzas/CustomHUD).
    private static readonly Dictionary<int, CCSCustomHudLayout> Ents = new();
    private static CCSCustomHudLayout? EntOf(int slot) => Ents.TryGetValue(slot, out var e) && e.IsValid ? e : null;

    private readonly List<string> _tabs = new();
    private readonly List<int> _optionTab = new();
    private readonly Dictionary<ChatMenuOption, Meta> _meta = new();

    public string Title { get; set; } = title;
    public List<ChatMenuOption> MenuOptions { get; } = new();
    public PostSelectAction PostSelectAction { get; set; } = PostSelectAction.Close;
    public bool ExitButton { get; set; } = true;
    public int StartTab { get; set; }
    /// <summary>Справа в шапке: подпись и значение (например «ПРИВИЛЕГИЯ» / «KING · 12 дн.»).</summary>
    public string SideKey { get; set; } = "";
    public string SideValue { get; set; } = "";
    public string Kicker { get; set; } = "TASHER / МЕНЮ СЕРВЕРА";
    /// <summary>Кнопка «Особые раунды» в заголовке вкладки «Игра» (у кого есть заказ особого раунда).</summary>
    public bool SpecialButton { get; set; }
    // иконка вкладки по названию (класс ti-<имя> на кнопке вкладки)
    private static string TabIcon(string name) => name switch { "Привилегия" => "crown", "Настройки" => "sliders", "Игра" => "pad", _ => "info" };
    /// <summary>Строка под вкладками для каждой вкладки (по названию).</summary>
    public Dictionary<string, string> Notes { get; } = new();

    public void Tab(string name) => _tabs.Add(name);

    public ChatMenuOption AddMenuOption(string display, Action<CCSPlayerController, ChatMenuOption> onSelect, bool disabled = false)
    {
        var option = new ChatMenuOption(display, disabled, onSelect);
        MenuOptions.Add(option);
        _optionTab.Add(Math.Max(0, _tabs.Count - 1));
        return option;
    }

    public void Describe(ChatMenuOption option, Meta meta) => _meta[option] = meta;

    // памятка вкладки: строки «что входит» без кнопок (вкладка «Привилегия»)
    private readonly Dictionary<int, List<(string Text, string Icon)>> _perks = new();
    public string PerksTitle { get; set; } = "Что входит в привилегию";
    public void Perk(string text, string icon)
    {
        var t = Math.Max(0, _tabs.Count - 1);
        if (!_perks.TryGetValue(t, out var l)) _perks[t] = l = new();
        l.Add((text, icon));
    }
    private const int PerkSlots = 18;

    private int TabCount => Math.Max(1, _tabs.Count);
    private List<int> ItemsOf(int tab)
    {
        var list = new List<int>();
        for (var i = 0; i < MenuOptions.Count; i++) if (_optionTab[i] == tab) list.Add(i);
        return list;
    }
    private string Signature => string.Join(",", _tabs);
    private int FirstTab()
    {
        bool Has(int t) => ItemsOf(t).Count > 0 || _perks.ContainsKey(t);
        if (StartTab > 0 && StartTab < TabCount && Has(StartTab)) return StartTab;
        for (var t = 0; t < TabCount; t++) if (Has(t)) return t;
        return 0;
    }

    public static bool IsOpen(CCSPlayerController p) => Opened.ContainsKey(p.Slot);

    // ---------- сущность ----------
    private static CCSCustomHudLayout? Entity(int slot)
    {
        if (EntOf(slot) is { } have) return have;
        Opened.Remove(slot); Wheels.Remove(slot);
        Fams.Remove(slot); // новая сущность — классов на ней ещё нет
        var e = Utilities.CreateEntityByName<CCSCustomHudLayout>("custom_hud_layout");
        if (e is null) return null;
        e.StrLayout = LayoutPath;
        e.DispatchSpawn();
        e.SetHasClass(Dialog, "TmHidden", true);
        Ents[slot] = e;
        return e;
    }

    // чужие меню не отправляем: каждый получает только свою сущность
    private static void OnCheckTransmit(CCheckTransmitInfoList infoList)
    {
        if (Ents.Count == 0) return;
        foreach (var (info, player) in infoList)
        {
            if (player == null) continue;
            foreach (var (slot, e) in Ents)
                if (slot != player.Slot && e.IsValid) info.TransmitEntities.Remove(e);
        }
    }

    private static void DropEntity(int slot)
    {
        Opened.Remove(slot); Fams.Remove(slot); Wheels.Remove(slot);
        if (Ents.Remove(slot, out var e)) { try { if (e.IsValid) e.Remove(); } catch { } }
    }

    public void Open(CCSPlayerController player)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        Hook(plugin);
        CloseWheel(player);
        var ent = Entity(player.Slot);
        if (ent is null) { player.PrintToChat($" {ChatColors.Gold}[TASHER]{ChatColors.Default} Меню сейчас недоступно."); return; }

        if (Opened.TryGetValue(player.Slot, out var st))
        {
            // то же меню открылось заново (после выбора пункта): вкладка остаётся, тексты обновляются
            if (st.Menu.Signature != Signature) st.Tab = FirstTab();
            st.Menu = this;
            st.Skins = null; st.Top = null; st.Quests = null; st.Stat = null;
            st.Tab = Math.Clamp(st.Tab, 0, TabCount - 1);
            st.Touched = DateTime.UtcNow;
            Render(ent, player, st);
            return;
        }

        if (!Fams.TryGetValue(player.Slot, out var fam)) Fams[player.Slot] = fam = new Fam();
        st = new State { Menu = this, Tab = FirstTab(), Prev = player.Buttons, F = fam };
        Opened[player.Slot] = st;
        Render(ent, player, st);
        SetClass(ent, player, st, Dialog, "TmHidden", false);
        ent.SetInputCaptureEnabled(player, true);
    }

    private static void Hook(BasePlugin plugin)
    {
        if (ReferenceEquals(_hookedBy, plugin)) return;
        plugin.RegisterListener<Listeners.OnCustomHudClicked>(OnClicked);
        plugin.RegisterListener<Listeners.OnTick>(Tick);
        plugin.RegisterListener<Listeners.OnMapStart>(_ => { Ents.Clear(); Opened.Clear(); Fams.Clear(); Wheels.Clear(); });
        plugin.RegisterListener<Listeners.CheckTransmit>(OnCheckTransmit);
        plugin.RegisterListener<Listeners.OnClientDisconnect>(DropEntity);
        _hookedBy = plugin; Opened.Clear(); Wheels.Clear();
    }

    public void OpenToAll()
    {
        foreach (var p in Utilities.GetPlayers())
            if (p is { IsValid: true, IsBot: false }) Open(p);
    }

    public static void Close(CCSPlayerController? p)
    {
        if (p is not { IsValid: true } || !Opened.Remove(p.Slot, out var st)) return;
        if (EntOf(p.Slot) is not { } ent) return;
        try
        {
            ent.SetInputCaptureEnabled(p, false);
            ent.SetHasClass(Dialog, "TmHidden", true);
        }
        catch { }
    }

    // ---------- отрисовка: пишем только то, что изменилось ----------
    private static void SetVar(CCSCustomHudLayout ent, CCSPlayerController p, State st, string name, string value)
    {
        if (st.Vars.TryGetValue(name, out var old) && old == value) return;
        st.Vars[name] = value;
        ent.SetDialogVariableString(Dialog, name, value);
    }

    private static void SetClass(CCSCustomHudLayout ent, CCSPlayerController p, State st, string panel, string cls, bool on)
    {
        var key = panel + "." + cls;
        if (st.Classes.TryGetValue(key, out var old) && old == on) return;
        st.Classes[key] = on;
        ent.SetHasClass(panel, cls, on);
    }

    private static void Render(CCSCustomHudLayout ent, CCSPlayerController p, State st)
    {
        SetClass(ent, p, st, Dialog, "TmSub", st.InSub);
        SetClass(ent, p, st, Dialog, "TmSkins", st.Skins != null);
        SetClass(ent, p, st, Dialog, "TmModels", st.Skins is { Models: true });
        SetClass(ent, p, st, Dialog, "TmSpecial", st.Skins is { Special: true });
        SetClass(ent, p, st, Dialog, "TmTop", st.Top != null);
        SetClass(ent, p, st, Dialog, "TmQuests", st.Quests != null);
        SetClass(ent, p, st, Dialog, "TmStat", st.Stat != null);
        if (st.Skins != null) { RenderSkins(ent, p, st, st.Skins); return; }
        if (st.Top != null) { RenderTop(ent, p, st, st.Top); return; }
        if (st.Quests != null) { RenderQuests(ent, p, st, st.Quests); return; }
        if (st.Stat != null) { RenderStat(ent, p, st, st.Stat); return; }
        SetClass(ent, p, st, Dialog, "TmEmpty", false);
        var m = st.Menu;
        SetVar(ent, p, st, "kicker", m.Kicker);
        SetVar(ent, p, st, "title", m._tabs.Count > 0 ? m._tabs[Math.Clamp(st.Tab, 0, m._tabs.Count - 1)] : Clean(m.Title));
        SetVar(ent, p, st, "sidek", m.SideKey);
        SetVar(ent, p, st, "sidev", m.SideValue);
        SetVar(ent, p, st, "section", m._tabs.Count > 0 ? m.Notes.GetValueOrDefault(m._tabs[Math.Clamp(st.Tab, 0, m._tabs.Count - 1)], "") : "");
        var tabName = m._tabs.Count > 0 ? m._tabs[Math.Clamp(st.Tab, 0, m._tabs.Count - 1)] : "";
        SetVar(ent, p, st, "status", st.Status.Length > 0 ? st.Status : tabName switch
        {
            "Игра" => "Нажми на карточку, чтобы открыть раздел",
            "Настройки" => "Другие эффекты доступны на сайте tashercs.ru",
            _ => "",
        });
        SetClass(ent, p, st, Dialog, "TmSpSel", false);
        SetClass(ent, p, st, "tm_spec", "TmHidden", !(tabName == "Игра" && m.SpecialButton));

        for (var t = 0; t < TabSlots; t++)
        {
            var shown = t < m._tabs.Count && m._tabs.Count > 1;
            SetClass(ent, p, st, $"tm_tab{t}", "TmHidden", !shown);
            if (!shown) continue;
            SetVar(ent, p, st, $"tab{t}", m._tabs[t]);
            SwapS(ent, p, st, $"tm_tab{t}", "ti-", st.F.TabIc, t, TabIcon(m._tabs[t]));
            SetClass(ent, p, st, $"tm_tab{t}", "TmActive", t == st.Tab);
        }

        var perks = m._perks.GetValueOrDefault(st.Tab) ?? new();
        SetVar(ent, p, st, "pktitle", m.PerksTitle);
        for (var i = 0; i < PerkSlots; i++)
        {
            var id = $"tm_pk{i}";
            if (i >= perks.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            SetVar(ent, p, st, $"pk{i}", perks[i].Text);
            SwapS(ent, p, st, id, "ic-", st.F.PkIc, i, perks[i].Icon);
            SetClass(ent, p, st, id, "TmHidden", false);
        }
        SetClass(ent, p, st, Dialog, "TmNoPerks", perks.Count == 0);
        var items = m.ItemsOf(st.Tab);
        // сетка по центру: ширина — по числу колонок (до трёх)
        SetClass(ent, p, st, "tm_grid", "TmCols1", items.Count == 1);
        SetClass(ent, p, st, "tm_grid", "TmCols2", items.Count == 2);
        // счётчик «Включено N из M» справа от заголовка — если на вкладке есть переключатели (настройки)
        int nOn = 0, nTog = 0;
        foreach (var ix in items)
        {
            var (_, s0) = Split(m.MenuOptions[ix].Text);
            if (m.MenuOptions[ix].Disabled) continue;
            if (s0 is "ВКЛ" or "ON") { nOn++; nTog++; } else if (s0 is "ВЫКЛ" or "OFF") nTog++;
        }
        SetClass(ent, p, st, "tm_cnt", "TmHidden", nTog == 0);
        if (nTog > 0)
        {
            SetVar(ent, p, st, "secr", $"Включено {nOn} из {nTog}");
            Swap(ent, p, st, "tm_cnt", "pr", st.F.PrCnt, 0, (int)Math.Round(nOn * 20.0 / nTog) * 5);
        }
        for (var i = 0; i < CardSlots; i++)
        {
            var id = $"tm_c{i}";
            if (i >= items.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            var o = m.MenuOptions[items[i]];
            var meta = m._meta.GetValueOrDefault(o) ?? new Meta();
            var (name, state) = Split(o.Text);
            var locked = o.Disabled || state is "НЕТ ДОСТУПА" or "NO ACCESS";
            var on = !locked && state is "ВКЛ" or "ON";
            var off = !locked && state is "ВЫКЛ" or "OFF";
            var buy = !locked && state is "КУПИТЬ";
            SetVar(ent, p, st, $"c{i}n", name);
            SetVar(ent, p, st, $"c{i}d", meta.Desc);
            SetVar(ent, p, st, $"c{i}a", locked ? (meta.Foot.Length > 0 ? meta.Foot : "Недоступно") : on ? "Включено" : off ? "Выключено" : buy ? "Купить на сайте" : meta.Action.Length > 0 ? meta.Action : "Открыть");
            SwapS(ent, p, st, id, "ic-", st.F.CdIc, i, meta.Icon);
            SetClass(ent, p, st, id, "TmHidden", false);
            SetClass(ent, p, st, id, "TmOn", on);
            SetClass(ent, p, st, id, "TmOff", off);
            SetClass(ent, p, st, id, "TmBuy", buy);
            SetClass(ent, p, st, id, "TmLocked", locked);
        }
    }

    // ---------- панель «Мои скины» ----------
    /// <summary>Открыть панель скинов в уже открытом меню (вкладка «Игра» → «Скины»).</summary>
    public static bool OpenSkins(CCSPlayerController p) => OpenPanel(p, "skins");

    /// <summary>Открыть панель внутри меню: skins, models, top, quests. false — меню не открыто или нет связи с сайтом.</summary>
    public static bool OpenPanel(CCSPlayerController p, string kind)
    {
        if (p is not { IsValid: true } || !Opened.TryGetValue(p.Slot, out var st) || EntOf(p.Slot) is not { } ent) return false;
        if (!TasherSite.Enabled) return false;
        st.Skins = null; st.Top = null; st.Quests = null; st.Stat = null;
        st.Status = "";
        st.Touched = DateTime.UtcNow;
        switch (kind)
        {
            case "skins": case "models": st.Skins = new SkinView { Models = kind == "models" }; break;
            case "special": st.Skins = new SkinView { Special = true }; break;
            case "top": st.Top = new TopView(); break;
            case "quests": st.Quests = new QuestView(); break;
            case "wallet": case "pass": st.Stat = new StatView { Pass = kind == "pass" }; break;
            default: return false;
        }
        Render(ent, p, st);
        if (st.Skins is { Special: true } sp) LoadSpecial(p, st, sp);
        else if (st.Skins != null) LoadSkins(p, st.Skins, "");
        else if (st.Top != null) LoadTop(p, st.Top);
        else if (st.Quests != null) LoadQuests(p, st.Quests);
        else if (st.Stat != null) LoadStat(p, st.Stat);
        return true;
    }

    // ---------- особый раунд (KING): режимы и правила — в TASHER Style (KingRounds.cs) ----------
    private static readonly PluginCapability<Func<(string Key, string Name, string Hint)[]>> SpecialModesCap = new("tasher:special_modes");
    private static readonly PluginCapability<Func<CCSPlayerController, string>> SpecialStatusCap = new("tasher:special_status");
    private static readonly PluginCapability<Func<CCSPlayerController, string, string>> SpecialRequestCap = new("tasher:special_request");
    private static T? Cap<T>(PluginCapability<T> c) where T : class { try { return c.Get(); } catch { return null; } }

    private static void LoadSpecial(CCSPlayerController p, State st, SkinView v)
    {
        var modes = Cap(SpecialModesCap)?.Invoke();
        v.Loading = false;
        v.Error = modes == null ? "Особые раунды сейчас недоступны" : "";
        v.Items = modes?.Select(m => new TasherSite.Skin { Id = m.Key, Name = m.Name, Weapon = m.Hint, Cat = "special", T = true, Rarity = 5 }).ToList();
        var why = Cap(SpecialStatusCap)?.Invoke(p) ?? "";
        st.Status = why.Length > 0 ? why : "Выбери режим — он начнётся со следующего раунда";
        if (EntOf(p.Slot) is { } ent) Render(ent, p, st);
    }

    // ответ сайта применяем на следующем кадре и только если игрок всё ещё смотрит эту же панель
    private static void Apply(int slot, Func<State, bool> same, Action<State> apply)
    {
        Server.NextFrame(() =>
        {
            if (!Opened.TryGetValue(slot, out var st) || !same(st)) return;
            apply(st);
            var pl = Utilities.GetPlayerFromSlot(slot);
            if (pl is { IsValid: true } && EntOf(slot) is { } ent) Render(ent, pl, st);
        });
    }

    private static void LoadTop(CCSPlayerController p, TopView v)
    {
        var slot = p.Slot; var sid = p.SteamID; var gen = ++v.Gen; var all = v.All;
        v.Loading = true;
        _ = Task.Run(async () =>
        {
            var (r, err) = await TasherSite.Top(sid, all);
            Apply(slot, st => ReferenceEquals(st.Top, v) && v.Gen == gen, _ => { v.Loading = false; v.Error = err; if (r != null) v.Data = r; });
        });
    }

    private static void LoadQuests(CCSPlayerController p, QuestView v)
    {
        var slot = p.Slot; var sid = p.SteamID; var gen = ++v.Gen;
        _ = Task.Run(async () =>
        {
            var (r, err) = await TasherSite.Quests(sid);
            Apply(slot, st => ReferenceEquals(st.Quests, v) && v.Gen == gen, _ => { v.Loading = false; v.Error = err; if (r != null) v.Data = r; });
        });
    }

    private static void LoadStat(CCSPlayerController p, StatView v)
    {
        var slot = p.Slot; var sid = p.SteamID; var gen = ++v.Gen;
        _ = Task.Run(async () =>
        {
            var (r, err) = await TasherSite.Wallet(sid);
            Apply(slot, st => ReferenceEquals(st.Stat, v) && v.Gen == gen, _ => { v.Loading = false; v.Error = err; if (r != null) v.Data = r; });
        });
    }

    private static void StatRow(CCSCustomHudLayout ent, CCSPlayerController p, State st, int i, string k, string val)
    {
        SetVar(ent, p, st, $"sr{i}k", k); SetVar(ent, p, st, $"sr{i}v", val);
        SetClass(ent, p, st, $"tm_sr{i}", "TmHidden", k.Length == 0);
    }

    private static void RenderStat(CCSCustomHudLayout ent, CCSPlayerController p, State st, StatView v)
    {
        var d = v.Data;
        SetVar(ent, p, st, "kicker", "TASHER · Меню · Игра");
        SetVar(ent, p, st, "title", v.Pass ? "Боевой пропуск" : "Мой баланс");
        SetVar(ent, p, st, "sidek", v.Pass ? "уровень" : "привилегия");
        var ps = d?.Pass;
        SetVar(ent, p, st, "sidev", d == null ? "…" : v.Pass ? (ps != null ? $"{ps.Level} / {ps.Max}" : "—") : (d.Tier.Length > 0 ? d.Tier : "нет"));
        var empty = d == null ? (v.Loading ? "Загружаю…" : v.Error) : v.Pass && ps == null ? "Сейчас сезон боевого пропуска не идёт" : "";
        SetVar(ent, p, st, "skempty", empty);
        SetClass(ent, p, st, Dialog, "TmEmpty", empty.Length > 0);
        SetClass(ent, p, st, "tm_stic", "TmHidden", false);
        SwapS(ent, p, st, "tm_stic", "ic-", st.F.StIc, 0, v.Pass ? "star" : "coin");
        var rows = new List<(string K, string V)>();
        if (d != null && empty.Length == 0)
        {
            if (!v.Pass)
            {
                var all = d.Tk + d.Pending;
                SetVar(ent, p, st, "stk", "TasherCoins");
                SetVar(ent, p, st, "stbig", $"{Num(all)} ТК");
                SetVar(ent, p, st, "stsub", d.Account ? "Тратить можно на tashercs.ru: кейсы, наклейки, апгрейд" : "Войди на tashercs.ru через Steam — TasherCoins за игру ждут тебя там");
                var pr = d.Cap > 0 ? Pr((int)Math.Min(d.Today, d.Cap), (int)d.Cap) : 0;
                Swap(ent, p, st, "tm_stbar", "pr", st.F.PrS, 0, pr);
                SetClass(ent, p, st, "tm_stbar", "TmHidden", d.Cap <= 0);
                SetVar(ent, p, st, "stbarl", $"За игру сегодня: {Num(d.Today)} из {Num(d.Cap)} ТК");
                rows.Add(("На сайте", d.Account ? $"{Num(d.Tk)} ТК" : "нет аккаунта"));
                if (d.Pending > 0) rows.Add(("Ждут зачисления", $"{Num(d.Pending)} ТК"));
                rows.Add(("Хэши (ферма)", d.HashRate > 0 ? $"{Num((long)Math.Floor(d.Hash))} · +{d.HashRate.ToString("0.#", System.Globalization.CultureInfo.InvariantCulture)} в час" : $"{Num((long)Math.Floor(d.Hash))}"));
                rows.Add(("Множитель за игру", d.Mult == 1 ? "×1" : $"×{d.Mult.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)}"));
                if (d.Account) rows.Add(("Баланс в рублях", $"{Num(d.Rub)} ₽"));
                if (d.StkDisc > 0) rows.Add(("Скидка на наклейки", $"{d.StkDisc}%"));
            }
            else if (ps != null)
            {
                SetVar(ent, p, st, "stk", ps.Name);
                SetVar(ent, p, st, "stbig", ps.Level >= ps.Max ? "Максимум!" : $"Уровень {ps.Level}");
                SetVar(ent, p, st, "stsub", ps.Premium ? "Премиум-пропуск: открыты обе линии наград" : "Бесплатный пропуск · премиум — на tashercs.ru");
                var full = ps.Level >= ps.Max;
                Swap(ent, p, st, "tm_stbar", "pr", st.F.PrS, 0, full ? 100 : Pr(ps.Into, ps.Need));
                SetClass(ent, p, st, "tm_stbar", "TmHidden", false);
                SetVar(ent, p, st, "stbarl", full ? "Все уровни пройдены" : $"До уровня {ps.Level + 1}: {Num(ps.Into)} из {Num(ps.Need)} опыта");
                rows.Add(("Опыт сегодня", $"{Num(ps.Today)} из {Num(ps.Cap)}"));
                rows.Add(("Наград ждут на сайте", ps.Unclaimed > 0 ? $"{ps.Unclaimed} — забери на tashercs.ru" : "нет"));
                rows.Add(("До конца сезона", Left(ps.To - d.Now)));
                rows.Add(("Опыт даётся за", "убийства, победы и задания"));
            }
        }
        for (var i = 0; i < 6; i++) StatRow(ent, p, st, i, i < rows.Count ? rows[i].K : "", i < rows.Count ? rows[i].V : "");
        SetVar(ent, p, st, "status", st.Status);
    }

    private static readonly System.Globalization.CultureInfo Ru = new("ru-RU");
    private static string Num(long n) => n.ToString("N0", Ru);
    private static string Kd(int k, int d) => (d == 0 ? k : (double)k / d).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);

    private static void RenderTop(CCSCustomHudLayout ent, CCSPlayerController p, State st, TopView v)
    {
        var d = v.Data;
        SetVar(ent, p, st, "kicker", "TASHER · Меню · Игра");
        SetVar(ent, p, st, "title", "Топ-10 игроков");
        SetVar(ent, p, st, "sidek", "твоё место");
        SetVar(ent, p, st, "sidev", d?.Me is { } me0 ? $"#{me0.Place}" : "—");
        SetClass(ent, p, st, "tm_tp0", "TmActive", !v.All);
        SetClass(ent, p, st, "tm_tp1", "TmActive", v.All);
        var empty = d == null ? (v.Loading ? "Загружаю рейтинг…" : v.Error)
            : d.List.Count == 0 ? (v.All ? "Рейтинг пока пуст" : "В этом месяце рейтинг пока пуст — сыграй пару раундов") : "";
        SetVar(ent, p, st, "skempty", empty);
        SetClass(ent, p, st, Dialog, "TmEmpty", empty.Length > 0);
        SetVar(ent, p, st, "status", st.Status.Length > 0 ? st.Status
            : d == null ? "" : d.Me == null ? "Тебя пока нет в рейтинге: сыграй раунд, и очки появятся" : v.All ? "Очки за всё время на сервере" : "Рейтинг месяца, обнуляется 1-го числа");
        var meIn = false;
        for (var i = 0; i < 10; i++)
        {
            var id = $"tm_r{i}";
            if (empty.Length > 0 || d == null || i >= d.List.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            var r = d.List[i];
            var mine = d.Me != null && d.Me.Place == r.Place; meIn |= mine;
            SetTopRow(ent, p, st, id, $"r{i}", r, mine);
        }
        if (empty.Length == 0 && d?.Me is { } me && !meIn) SetTopRow(ent, p, st, "tm_rme", "rm", me, true);
        else SetClass(ent, p, st, "tm_rme", "TmHidden", true);
    }

    private static void SetTopRow(CCSCustomHudLayout ent, CCSPlayerController p, State st, string id, string v, TasherSite.TopRow r, bool mine)
    {
        SetVar(ent, p, st, v + "p", r.Place.ToString());
        SetVar(ent, p, st, v + "n", mine ? $"{r.Name} (ты)" : r.Name);
        SetVar(ent, p, st, v + "k", Num(r.Kills));
        SetVar(ent, p, st, v + "kd", Kd(r.Kills, r.Deaths));
        SetVar(ent, p, st, v + "s", Num(r.Pts));
        SetClass(ent, p, st, id, "TmHidden", false);
        SetClass(ent, p, st, id, "TmMe", mine);
        SetClass(ent, p, st, id, "TmP1", r.Place == 1);
        SetClass(ent, p, st, id, "TmP2", r.Place == 2);
        SetClass(ent, p, st, id, "TmP3", r.Place == 3);
    }

    private static string Left(long ms)
    {
        if (ms <= 0) return "меньше минуты";
        var t = TimeSpan.FromMilliseconds(ms);
        return t.TotalDays >= 1 ? $"{(int)t.TotalDays} дн. {t.Hours} ч" : t.TotalHours >= 1 ? $"{(int)t.TotalHours} ч {t.Minutes} мин" : $"{Math.Max(1, t.Minutes)} мин";
    }

    private static int Pr(int have, int goal) => goal <= 0 ? 0 : Math.Clamp((int)Math.Round(have * 20.0 / goal) * 5, 0, 100);

    private static void RenderQuests(CCSCustomHudLayout ent, CCSPlayerController p, State st, QuestView v)
    {
        var d = v.Data;
        SetVar(ent, p, st, "kicker", "TASHER · Меню · Игра");
        SetVar(ent, p, st, "title", "Задания дня");
        SetVar(ent, p, st, "sidek", "выполнено");
        SetVar(ent, p, st, "sidev", d == null ? "…" : $"{d.List.Count(q => q.Done)} / {d.List.Count}");
        var empty = d == null ? (v.Loading ? "Загружаю задания…" : v.Error) : d.List.Count == 0 ? "Задания появятся через минуту" : "";
        SetVar(ent, p, st, "skempty", empty);
        SetClass(ent, p, st, Dialog, "TmEmpty", empty.Length > 0);
        SetVar(ent, p, st, "status", st.Status.Length > 0 ? st.Status : d == null ? "" : $"Новые задания через {Left(d.Ends - d.Now)} · награда сразу на баланс");
        for (var i = 0; i < 3; i++)
        {
            var id = $"tm_q{i}";
            if (empty.Length > 0 || d == null || i >= d.List.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            var q = d.List[i];
            SetVar(ent, p, st, $"q{i}l", q.Level);
            SetVar(ent, p, st, $"q{i}n", q.Name);
            SetVar(ent, p, st, $"q{i}h", q.Done ? "Выполнено" : $"{Num(q.Have)} / {Num(q.Goal)}");
            SetVar(ent, p, st, $"q{i}r", $"+{Num(q.Reward)} ТК");
            SetClass(ent, p, st, id, "TmHidden", false);
            SetClass(ent, p, st, id, "TmDone", q.Done);
            Swap(ent, p, st, id, "pr", st.F.PrQ, i, q.Done ? 100 : Pr(q.Have, q.Goal));
        }
        SetVar(ent, p, st, "qbonus", d == null || empty.Length > 0 ? ""
            : d.Bonus ? $"Бонус за все три задания получен: +{Num(d.BonusTk)} ТК" : $"Выполни все три — и получишь ещё +{Num(d.BonusTk)} ТК");
        var wk = d?.Week.List ?? new();
        SetVar(ent, p, st, "qweek", d == null || wk.Count == 0 || empty.Length > 0 ? "" : $"Задания недели · ещё {Left(d.Week.Ends - d.Now)}");
        for (var i = 0; i < 3; i++)
        {
            var id = $"tm_w{i}";
            if (empty.Length > 0 || i >= wk.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            var q = wk[i];
            SetVar(ent, p, st, $"w{i}l", q.Level);
            SetVar(ent, p, st, $"w{i}n", q.Name);
            SetVar(ent, p, st, $"w{i}h", q.Done ? "Готово" : $"{Num(q.Have)} / {Num(q.Goal)}");
            SetVar(ent, p, st, $"w{i}r", $"+{Num(q.Reward)} ТК");
            SetClass(ent, p, st, id, "TmHidden", false);
            SetClass(ent, p, st, id, "TmDone", q.Done);
            Swap(ent, p, st, id, "pr", st.F.PrW, i, q.Done ? 100 : Pr(q.Have, q.Goal));
        }
    }

    private static void LoadSkins(CCSPlayerController p, SkinView v, string doneStatus)
    {
        var slot = p.Slot; var sid = p.SteamID; var gen = ++v.Gen;
        _ = Task.Run(async () =>
        {
            List<TasherSite.Skin>? items; string err;
            if (v.Models)
            {
                var (ms, now, e) = await TasherSite.Models(sid);
                err = e;
                items = ms?.Select(m => new TasherSite.Skin
                {
                    Id = m.Id, Name = m.Name, Key = m.Key, Cat = "model", T = true, OnT = m.On, Rarity = m.Vip.Length > 0 ? 6 : 4,
                    Weapon = m.Until > 0 ? $"Ещё {Math.Max(1, (int)Math.Ceiling((m.Until - now) / 86400000.0))} дн." : m.Vip.Length > 0 ? $"Привилегия {m.Vip}" : "Навсегда"
                }).ToList();
            }
            else (items, err) = await TasherSite.Inventory(sid);
            Server.NextFrame(() =>
            {
                if (!Opened.TryGetValue(slot, out var st) || !ReferenceEquals(st.Skins, v) || v.Gen != gen) return;
                v.Loading = false; v.Busy = false; v.Error = err;
                if (items != null) v.Items = items;
                v.Page = Math.Clamp(v.Page, 0, v.Pages - 1);
                st.Status = err.Length > 0 && v.Items != null ? err : doneStatus;
                var pl = Utilities.GetPlayerFromSlot(slot);
                if (pl is { IsValid: true } && EntOf(slot) is { } ent) Render(ent, pl, st);
            });
        });
    }

    // то же для строковых классов (ic-trophy, mdl-zerorem); пустая строка — без класса
    private static void SwapS(CCSCustomHudLayout ent, CCSPlayerController p, State st, string panel, string prefix, string?[] cur, int i, string val)
    {
        if ((cur[i] ?? "") == val) return;
        if (!string.IsNullOrEmpty(cur[i])) SetClass(ent, p, st, panel, prefix + cur[i], false);
        if (val.Length > 0) SetClass(ent, p, st, panel, prefix + val, true);
        cur[i] = val;
    }

    // включить ровно один класс из семейства (w12, k3, r5…): старый выключаем
    private static void Swap(CCSCustomHudLayout ent, CCSPlayerController p, State st, string panel, string prefix, int[] cur, int i, int val)
    {
        if (cur[i] == val) return;
        if (cur[i] >= 0) SetClass(ent, p, st, panel, prefix + cur[i], false);
        if (val >= 0) SetClass(ent, p, st, panel, prefix + val, true);
        cur[i] = val;
    }

    private static void RenderSkins(CCSCustomHudLayout ent, CCSPlayerController p, State st, SkinView v)
    {
        SetVar(ent, p, st, "kicker", "TASHER / ИГРА");
        SetVar(ent, p, st, "title", v.Special ? "Особые раунды" : v.Models ? "Мои модели" : "Мои скины");
        SetClass(ent, p, st, Dialog, "TmSpSel", v.Special && v.Sel >= 0);
        SetVar(ent, p, st, "sidek", v.Special ? "режимов" : v.Models ? "доступно" : "в инвентаре");
        SetVar(ent, p, st, "sidev", v.Items == null ? "…" : v.Items.Count.ToString());
        for (var k = 0; k < SkinCats.Length; k++)
        {
            SetVar(ent, p, st, $"k{k}", SkinCats[k].Label);
            SetClass(ent, p, st, $"tm_k{k}", "TmActive", k == v.Cat);
        }

        var shown = v.Shown;
        var empty = v.Loading ? "Загружаю инвентарь…"
            : v.Items == null ? v.Error
            : v.Items.Count == 0 ? v.Special ? "Особые раунды сейчас недоступны" : (v.Models ? "Моделей пока нет. Купи модель на tashercs.ru в магазине" : "Инвентарь пуст. Скины выпадают из кейсов на tashercs.ru")
            : shown.Count == 0 ? "В этой категории пока ничего нет" : "";
        SetVar(ent, p, st, "skempty", empty);
        SetClass(ent, p, st, Dialog, "TmEmpty", empty.Length > 0);
        SetVar(ent, p, st, "status", st.Status.Length > 0 ? st.Status : v.Items is { Count: > 0 } ? (v.Models ? "Нажми на модель, чтобы надеть или снять · сменится со следующего раунда" : "Нажми на скин, чтобы надеть или снять") : "");
        SetVar(ent, p, st, "page", $"{v.Page + 1} / {v.Pages}");
        SetClass(ent, p, st, "tm_prev", "TmOff", v.Page <= 0);
        SetClass(ent, p, st, "tm_next", "TmOff", v.Page >= v.Pages - 1);

        for (var i = 0; i < SkinSlots; i++)
        {
            var id = $"tm_s{i}";
            var n = v.Page * SkinSlots + i;
            if (empty.Length > 0 || n >= shown.Count) { SetClass(ent, p, st, id, "TmHidden", true); continue; }
            var sk = shown[n];
            SetVar(ent, p, st, $"s{i}w", sk.Weapon);
            SetVar(ent, p, st, $"s{i}n", (sk.StatTrak ? "ST™ " : "") + sk.Name);
            SetClass(ent, p, st, id, "TmHidden", false);
            SetClass(ent, p, st, id, "TmOn", sk.OnT || sk.OnCt);
            Swap(ent, p, st, id, "r", st.F.SkR, i, Math.Clamp(sk.Rarity, 0, 6));
            SwapS(ent, p, st, id, "mdl-", st.F.SkMdl, i, v.Models && System.Text.RegularExpressions.Regex.IsMatch(sk.Key, "^[a-z0-9_]{1,16}$") ? sk.Key : "");
            SwapS(ent, p, st, id, "spm-", st.F.SkSp, i, v.Special && System.Text.RegularExpressions.Regex.IsMatch(sk.Id ?? "", "^[a-z0-9_]{1,16}$") ? sk.Id! : "");
            if (v.Special) { SetVar(ent, p, st, $"s{i}no", (n + 1).ToString("00")); SetClass(ent, p, st, id, "TmOn", n == v.Sel || (v.Sel < 0 && sk.OnT)); }
            Swap(ent, p, st, id, "w", st.F.SkW, i, sk.Img is { Length: 2 } ? sk.Img[0] : -1);
            Swap(ent, p, st, id, "k", st.F.SkK, i, sk.Img is { Length: 2 } ? sk.Img[1] : -1);
            SetClass(ent, p, st, $"tm_s{i}t", "TmOn", sk.OnT);
            SetClass(ent, p, st, $"tm_s{i}t", "TmNo", !sk.T);
            SetClass(ent, p, st, $"tm_s{i}c", "TmOn", sk.OnCt);
            SetClass(ent, p, st, $"tm_s{i}c", "TmNo", !sk.Ct);
        }
    }

    // клик по скину: надет — снять со всех сторон, не надет — надеть за все стороны, где оружие есть; T / CT — только эта сторона
    private static void SkinClick(CCSCustomHudLayout ent, CCSPlayerController p, State st, SkinView v, int slot, string what)
    {
        if (v.Loading || v.Busy || v.Items == null) return;
        var n = v.Page * SkinSlots + slot; var shown = v.Shown;
        if (n < 0 || n >= shown.Count) return;
        var sk = shown[n];
        if (v.Special)
        {
            // клик по карточке только выбирает режим; заказ — кнопкой «Заказать раунд», объявление — «Посмотреть объявление»
            v.Sel = n;
            st.Status = $"Выбрано: «{sk.Name}» — нажми «Заказать раунд»";
            Render(ent, p, st);
            return;
        }
        if (v.Models)
        {
            var wear = !sk.OnT;
            v.Busy = true;
            st.Status = wear ? "Надеваю…" : "Снимаю…";
            Render(ent, p, st);
            var msid = p.SteamID; var mslot = p.Slot; var mid = sk.Id; var mname = sk.Name;
            _ = Task.Run(async () =>
            {
                var err = await TasherSite.SetModel(msid, wear ? mid : null);
                Server.NextFrame(() =>
                {
                    if (!Opened.TryGetValue(mslot, out var s2) || !ReferenceEquals(s2.Skins, v)) return;
                    var pl = Utilities.GetPlayerFromSlot(mslot);
                    if (pl is not { IsValid: true }) return;
                    LoadSkins(pl, v, err.Length > 0 ? err : wear ? $"«{mname}» наденется со следующего раунда" : "Модель снята, со следующего раунда — обычный агент");
                });
            });
            return;
        }
        var ops = new List<(string Team, bool On)>();
        if (what == "t") { if (!sk.T) { st.Status = "Это оружие есть только у спецназа"; Render(ent, p, st); return; } ops.Add(("t", !sk.OnT)); }
        else if (what == "c") { if (!sk.Ct) { st.Status = "Это оружие есть только у террористов"; Render(ent, p, st); return; } ops.Add(("ct", !sk.OnCt)); }
        else
        {
            var on = !(sk.OnT || sk.OnCt);
            if (sk.T && sk.OnT != on) ops.Add(("t", on));
            if (sk.Ct && sk.OnCt != on) ops.Add(("ct", on));
        }
        if (ops.Count == 0) return;
        var putOn = ops.Any(o => o.On);
        v.Busy = true;
        st.Status = putOn ? "Надеваю…" : "Снимаю…";
        Render(ent, p, st);
        var sid = p.SteamID; var pslot = p.Slot; var itemId = sk.Id; var title = $"{sk.Weapon} | {sk.Name}";
        _ = Task.Run(async () =>
        {
            var err = "";
            foreach (var (team, on) in ops) { err = await TasherSite.Equip(sid, itemId, team, on); if (err.Length > 0) break; }
            Server.NextFrame(() =>
            {
                if (!Opened.TryGetValue(pslot, out var s2) || !ReferenceEquals(s2.Skins, v)) return;
                var pl = Utilities.GetPlayerFromSlot(pslot);
                if (pl is not { IsValid: true }) return;
                LoadSkins(pl, v, err.Length > 0 ? err : putOn ? $"Надето: {title}" : $"Снято: {title}");
            });
        });
    }

    // ---------- клики ----------
    private static void OnClicked(CCSPlayerController player, CCSCustomHudLayout layout, string buttonId)
    {
        if (player is { IsValid: true } && Wheels.TryGetValue(player.Slot, out var wh)) { WheelClicked(player, layout, wh, buttonId); return; }
        if (player is not { IsValid: true } || !Opened.TryGetValue(player.Slot, out var st)) return;
        if (EntOf(player.Slot) is not { } ent || layout.Handle != ent.Handle) return;
        st.Touched = DateTime.UtcNow;
        var m = st.Menu;

        if (buttonId == "tm_close") { Close(player); return; }
        if (st.InSub && buttonId == "tm_back") { st.Skins = null; st.Top = null; st.Quests = null; st.Stat = null; st.Status = ""; Render(ent, player, st); return; }
        if (st.Top is { } tv)
        {
            if (buttonId is "tm_tp0" or "tm_tp1" && (buttonId == "tm_tp1") != tv.All)
            {
                tv.All = buttonId == "tm_tp1"; tv.Data = null; st.Status = "";
                Render(ent, player, st); LoadTop(player, tv);
            }
            return;
        }
        if (st.Quests != null || st.Stat != null) return;
        if (st.Skins is { } v)
        {
            if (buttonId.StartsWith("tm_k") && int.TryParse(buttonId[4..], out var k) && k >= 0 && k < SkinCats.Length)
            {
                if (k != v.Cat) { v.Cat = k; v.Page = 0; st.Status = ""; Render(ent, player, st); }
                return;
            }
            if (buttonId == "tm_prev" && v.Page > 0) { v.Page--; Render(ent, player, st); return; }
            if (buttonId == "tm_next" && v.Page < v.Pages - 1) { v.Page++; Render(ent, player, st); return; }
            if (v.Special && buttonId is "tm_sp_go" or "tm_sp_ann")
            {
                var shownSp = v.Shown;
                if (v.Sel < 0 || v.Sel >= shownSp.Count) { st.Status = "Сначала выбери режим"; Render(ent, player, st); return; }
                var sk = shownSp[v.Sel];
                if (buttonId == "tm_sp_ann")
                {
                    // показать объявление себе: меню закрываем, карточка — как в начале особого раунда
                    var (kind, nm, hint) = (sk.Id ?? "", sk.Name, sk.Weapon);
                    Close(player);
                    ShowSpecial(m.Plugin, player, kind, nm, hint, LastSpecialTk);
                    return;
                }
                var req = Cap(SpecialRequestCap);
                var err = req == null ? "Особые раунды сейчас недоступны" : req(player, sk.Id);
                foreach (var x in v.Items!) x.OnT = false;
                if (err.Length == 0) { sk.OnT = true; v.Sel = -1; }
                st.Status = err.Length > 0 ? err : $"Заказано: «{sk.Name}» — начнётся со следующего раунда";
                Render(ent, player, st);
                return;
            }
            if (buttonId.StartsWith("tm_s") && buttonId.Length >= 6 && int.TryParse(buttonId[4..^1], out var si))
                SkinClick(ent, player, st, v, si, buttonId[^1..]);
            return;
        }
        if (buttonId == "tm_spec") { if (m.SpecialButton) OpenPanel(player, "special"); return; }
        if (buttonId.StartsWith("tm_tab") && int.TryParse(buttonId[6..], out var t))
        {
            if (t < m._tabs.Count && t != st.Tab) { st.Tab = t; st.Status = ""; Render(ent, player, st); }
            return;
        }
        if (buttonId.StartsWith("tm_c") && int.TryParse(buttonId[4..], out var c))
        {
            var items = m.ItemsOf(st.Tab);
            if (c < 0 || c >= items.Count) return;
            var o = m.MenuOptions[items[c]];
            if (o.Disabled) return;
            st.Status = Split(o.Text).Name;
            // действие пункта — на следующем кадре: оно может открыть это меню заново с новыми состояниями
            Server.NextFrame(() => { if (player.IsValid) o.OnSelect(player, o); });
        }
    }

    // R закрывает меню; без нажатий долго — закрываем сами (на случай, если у игрока нет аддона и он видит только курсор)
    private static void Tick()
    {
        WheelTick();
        if (Opened.Count == 0) return;
        foreach (var slot in Opened.Keys.ToArray())
        {
            if (!Opened.TryGetValue(slot, out var st)) continue;
            var p = Utilities.GetPlayerFromSlot(slot);
            if (p is not { IsValid: true }) { Opened.Remove(slot); continue; }
            var b = p.Buttons; var pressed = b & ~st.Prev; st.Prev = b;
            if ((pressed & PlayerButtons.Reload) != 0 || (DateTime.UtcNow - st.Touched).TotalSeconds > IdleClose) Close(p);
        }
    }

    // ---------- колесо танцев (как в GTA V): до 8 своих танцев по кругу, клик — танцевать ----------
    // Танцы, покупка и запуск — в TASHER Style (Emotes.cs, возможности tasher:dances / dance_play / dance_stop).
    // Разметка — панель tm_wheel в том же аддоне: кнопки tw_s0…7 (картинка — класс dn-<ключ>, tasher_models.css), tw_prev/next, tw_stop, tw_close.
    private const string WheelPanel = "tm_wheel";
    // ---------- карточка особого раунда ----------
    // Панель tm_special в том же аддоне: {s:ts_name}, {s:ts_hint}, {s:ts_tk}; иконка режима — класс si-<режим>.
    // Плагин TasherStyle зовёт её через возможность tasher:special_card; без аддона (вид меню не 2) — false,
    // и TasherStyle показывает обычную надпись по центру экрана.
    private const string SpecialPanel = "tm_special";
    private static readonly string[] SpecialIcons = ["wh", "aim", "web", "radar", "tp", "flash", "snow"];
    private static readonly Dictionary<int, int> SpecialVer = new();
    // награда за победу в особом раунде — из последнего настоящего объявления (TasherStyle, SpecialWinTk); до первого — 50, как в конфиге
    private static int LastSpecialTk = 50;
    public static readonly PluginCapability<Func<CCSPlayerController, string, string, string, int, bool>> SpecialCardCap = new("tasher:special_card");

    public static bool ShowSpecial(BasePlugin plugin, CCSPlayerController p, string kind, string name, string hint, int tk, float seconds = 6f)
    {
        if (p is not { IsValid: true } || p.IsBot || p.IsHLTV) return false;
        Hook(plugin);
        var ent = Entity(p.Slot);
        if (ent is null) return false;
        try
        {
            ent.SetDialogVariableString(SpecialPanel, "ts_name", name);
            ent.SetDialogVariableString(SpecialPanel, "ts_hint", hint);
            ent.SetDialogVariableString(SpecialPanel, "ts_tk", "+" + tk); // без «ТК»: рядом картинка монеты
            if (tk > 0) LastSpecialTk = tk;
            foreach (var k in SpecialIcons) ent.SetHasClass(SpecialPanel, "si-" + k, k == kind);
            ent.SetHasClass(SpecialPanel, "TmHidden", false);
        }
        catch { return false; }
        var slot = p.Slot;
        var ver = SpecialVer[slot] = (SpecialVer.TryGetValue(slot, out var v) ? v : 0) + 1;
        plugin.AddTimer(seconds, () =>
        {
            if (!SpecialVer.TryGetValue(slot, out var now) || now != ver) return;
            if (EntOf(slot) is { } e) { try { e.SetHasClass(SpecialPanel, "TmHidden", true); } catch { } }
        }, CounterStrikeSharp.API.Modules.Timers.TimerFlags.STOP_ON_MAPCHANGE);
        return true;
    }

    private static readonly PluginCapability<Func<CCSPlayerController, (string Key, string Name)[]>> DancesCap = new("tasher:dances");
    private static readonly PluginCapability<Func<CCSPlayerController, string, string>> DancePlayCap = new("tasher:dance_play");
    private static readonly PluginCapability<Action<CCSPlayerController>> DanceStopCap = new("tasher:dance_stop");

    private sealed class Wheel
    {
        public (string Key, string Name)[] Items = [];
        public int Page;
        public int Pages => Math.Max(1, (Items.Length + WheelSlots - 1) / WheelSlots);
        public string Status = "";
        public DateTime Touched = DateTime.UtcNow;
        public PlayerButtons Prev;
        public Fam F = new();
        public readonly Dictionary<string, string> Vars = new();
        public readonly Dictionary<string, bool> Classes = new();
    }
    private static readonly Dictionary<int, Wheel> Wheels = new();
    public static bool IsWheelOpen(CCSPlayerController p) => Wheels.ContainsKey(p.Slot);

    // ключ плагина → короткое имя картинки: Emote_Dance_Breakdance → breakdance (как id на сайте без em_)
    private static readonly Regex DancePrefix = new("^(emote_)?(dance_)?", RegexOptions.Compiled);
    private static string DanceImg(string key) { var k = DancePrefix.Replace(key.ToLowerInvariant(), ""); return Regex.IsMatch(k, "^[a-z0-9_]{1,24}$") ? k : ""; }

    /// <summary>Открыть колесо танцев (повторный вызов — закрыть). false — нет аддона меню или плагина танцев.</summary>
    public static bool ToggleDances(BasePlugin plugin, CCSPlayerController p)
    {
        if (p is not { IsValid: true } || p.IsBot) return false;
        if (Wheels.ContainsKey(p.Slot)) { CloseWheel(p); return true; }
        var list = Cap(DancesCap);
        if (list == null) return false;
        Hook(plugin);
        Close(p);
        var ent = Entity(p.Slot);
        if (ent is null) return false;
        if (!Fams.TryGetValue(p.Slot, out var fam)) Fams[p.Slot] = fam = new Fam();
        var w = new Wheel { Prev = p.Buttons, F = fam };
        try { w.Items = list(p); } catch { w.Items = []; }
        Wheels[p.Slot] = w;
        RenderWheel(ent, w);
        ent.SetHasClass(WheelPanel, "TmHidden", false);
        ent.SetInputCaptureEnabled(p, true);
        return true;
    }

    public static void CloseWheel(CCSPlayerController? p)
    {
        if (p is not { IsValid: true } || !Wheels.Remove(p.Slot)) return;
        if (EntOf(p.Slot) is not { } ent) return;
        try { ent.SetInputCaptureEnabled(p, false); ent.SetHasClass(WheelPanel, "TmHidden", true); } catch { }
    }

    private static void WVar(CCSCustomHudLayout ent, Wheel w, string name, string value)
    {
        if (w.Vars.TryGetValue(name, out var old) && old == value) return;
        w.Vars[name] = value; ent.SetDialogVariableString(WheelPanel, name, value);
    }
    private static void WClass(CCSCustomHudLayout ent, Wheel w, string panel, string cls, bool on)
    {
        var key = panel + "." + cls;
        if (w.Classes.TryGetValue(key, out var old) && old == on) return;
        w.Classes[key] = on; ent.SetHasClass(panel, cls, on);
    }

    private static void RenderWheel(CCSCustomHudLayout ent, Wheel w)
    {
        w.Page = Math.Clamp(w.Page, 0, w.Pages - 1);
        var empty = w.Items.Length == 0;
        WVar(ent, w, "wtitle", "Танцы");
        WVar(ent, w, "wpage", w.Pages > 1 ? $"{w.Page + 1} / {w.Pages}" : "");
        WVar(ent, w, "wstatus", w.Status.Length > 0 ? w.Status : empty ? "Танцев пока нет" : "Выбери танец");
        WVar(ent, w, "wsub", empty ? "Купи на tashercs.ru → Магазин → Танцы" : "Клик — танцевать · R — закрыть");
        WClass(ent, w, WheelPanel, "TmEmpty", empty);
        WClass(ent, w, "tw_prev", "TmHidden", w.Pages <= 1);
        WClass(ent, w, "tw_next", "TmHidden", w.Pages <= 1);
        WClass(ent, w, "tw_stop", "TmHidden", empty);
        for (var i = 0; i < WheelSlots; i++)
        {
            var id = $"tw_s{i}"; var n = w.Page * WheelSlots + i;
            if (n >= w.Items.Length) { WClass(ent, w, id, "TmHidden", true); continue; }
            var (key, name) = w.Items[n];
            WVar(ent, w, $"w{i}n", name);
            WVar(ent, w, $"w{i}k", $"!e {n + 1}");
            var img = DanceImg(key);
            if ((w.F.WhImg[i] ?? "") != img)
            {
                if (!string.IsNullOrEmpty(w.F.WhImg[i])) ent.SetHasClass(id, "dn-" + w.F.WhImg[i], false);
                if (img.Length > 0) ent.SetHasClass(id, "dn-" + img, true);
                w.F.WhImg[i] = img;
            }
            WClass(ent, w, id, "TmHidden", false);
        }
    }

    private static void WheelClicked(CCSPlayerController p, CCSCustomHudLayout layout, Wheel w, string id)
    {
        if (EntOf(p.Slot) is not { } ent || layout.Handle != ent.Handle) return;
        w.Touched = DateTime.UtcNow;
        if (id == "tw_close") { CloseWheel(p); return; }
        if (id == "tw_prev" && w.Pages > 1) { w.Page = (w.Page + w.Pages - 1) % w.Pages; w.Status = ""; RenderWheel(ent, w); return; }
        if (id == "tw_next" && w.Pages > 1) { w.Page = (w.Page + 1) % w.Pages; w.Status = ""; RenderWheel(ent, w); return; }
        if (id == "tw_stop") { Cap(DanceStopCap)?.Invoke(p); CloseWheel(p); return; }
        if (!id.StartsWith("tw_s") || !int.TryParse(id[4..], out var i)) return;
        var n = w.Page * WheelSlots + i;
        if (i < 0 || i >= WheelSlots || n >= w.Items.Length) return;
        var play = Cap(DancePlayCap);
        var err = play == null ? "Танцы на сервере пока выключены" : play(p, w.Items[n].Key);
        if (err.Length == 0) { CloseWheel(p); return; }
        w.Status = WheelMsg(err); RenderWheel(ent, w);
    }

    // текст в центре колеса — короткий: длинные ответы плагина эмоций («[CR-Emotes] Вы должны быть живы…») не влезают в круг
    private static string WheelMsg(string err)
    {
        var s = System.Text.RegularExpressions.Regex.Replace(err, @"\[[^\]]*\]|\{[^}]*\}|[\x01-\x1F]", "").Trim();
        var l = s.ToLowerInvariant();
        if (l.Contains("жив")) return "Только живым";
        if (l.Contains("подожд") || l.Contains("секунд") || l.Contains("кд") || l.Contains("cooldown")) return "Подожди немного";
        if (l.Contains("не куплен") || l.Contains("купи")) return "Танец не куплен";
        if (l.Contains("выключ") || l.Contains("отключ")) return "Танцы выключены";
        if (l.Contains("раунд") || l.Contains("разминк")) return "Сейчас нельзя";
        if (s.Length == 0) return "Не получилось";
        return s.Length <= 22 ? s : s[..21].TrimEnd() + "…";
    }

    // R закрывает колесо; без нажатий 30 секунд — тоже
    private static void WheelTick()
    {
        if (Wheels.Count == 0) return;
        foreach (var slot in Wheels.Keys.ToArray())
        {
            var w = Wheels[slot];
            var p = Utilities.GetPlayerFromSlot(slot);
            if (p is not { IsValid: true }) { Wheels.Remove(slot); continue; }
            var b = p.Buttons; var pressed = b & ~w.Prev; w.Prev = b;
            if ((pressed & PlayerButtons.Reload) != 0 || (DateTime.UtcNow - w.Touched).TotalSeconds > WheelIdle) CloseWheel(p);
        }
    }

    // ---------- текст пунктов: «Здоровье [ВКЛ]» -> («Здоровье», «ВКЛ») ----------
    private static readonly Regex Tags = new("<[^>]+>", RegexOptions.Compiled);
    private static string Clean(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var ch in Tags.Replace(s, "")) if (!char.IsControl(ch) && ch != '[' && ch != ']') sb.Append(ch);
        return sb.ToString().Trim();
    }
    private static (string Name, string State) Split(string text)
    {
        var plain = Clean(text);
        foreach (var v in new[] { "НЕТ ДОСТУПА", "КУПИТЬ", "ВЫКЛ", "ВКЛ", "NO ACCESS", "OFF", "ON" })
            if (plain.EndsWith(" " + v, StringComparison.OrdinalIgnoreCase))
                return (plain[..^(v.Length + 1)].Trim(), v.ToUpperInvariant());
        return (plain, "");
    }
}
