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
using CounterStrikeSharp.API.Modules.Extensions;
using CounterStrikeSharp.API.Modules.Menu;
using CounterStrikeSharp.API.Modules.Utils;

namespace VIPCore.Menus;

public class TasherHud(string title, BasePlugin plugin) : IMenu
{
    public const string LayoutPath = "panorama/layout/custom_game/tasher_menu.xml";
    private const string Dialog = "tm_dialog";
    private const int TabSlots = 5, CardSlots = 12, IdleClose = 120, SkinSlots = 10;
    // иконки карточек (SVG в аддоне): Meta.Icon — одно из этих имён, на карточку ставится класс ic-<имя>
    private static readonly string[] IconKeys =
        ["cash", "regen", "vamp", "plus", "crown", "cart", "tracer", "gren", "dmg", "model", "boom", "note", "rank", "trophy", "coin", "target", "star", "gun"];
    // категории панели скинов: подпись и категория предмета на сайте (null — все)
    private static readonly (string Label, string? Cat)[] SkinCats =
        [("Все", null), ("Ножи", "knife"), ("Перчатки", "gloves"), ("Винтовки", "rifle"), ("Снайперские", "sniper"), ("Пистолеты", "pistol"), ("ПП", "smg"), ("Тяжёлое", "heavy")];

    /// <summary>Что показать на карточке пункта, кроме названия и состояния.</summary>
    public sealed record Meta(string Desc = "", string Icon = "", string Badge = "", string Action = "", string Foot = "");

    private sealed class SkinView
    {
        public List<TasherSite.Skin>? Items;
        public string Error = "";
        public bool Loading = true, Busy;
        public int Cat, Page, Gen;
        public readonly int[] W = Enumerable.Repeat(-1, SkinSlots).ToArray(), K = Enumerable.Repeat(-1, SkinSlots).ToArray(), R = Enumerable.Repeat(-1, SkinSlots).ToArray();
        public List<TasherSite.Skin> Shown => Items == null ? new() : SkinCats[Cat].Cat is { } c ? Items.Where(x => x.Cat == c).ToList() : Items;
        public int Pages => Math.Max(1, (Shown.Count + SkinSlots - 1) / SkinSlots);
    }

    private sealed class State
    {
        public SkinView? Skins;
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
    private static CCSCustomHudLayout? _ent;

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
        if (StartTab > 0 && StartTab < TabCount && ItemsOf(StartTab).Count > 0) return StartTab;
        for (var t = 0; t < TabCount; t++) if (ItemsOf(t).Count > 0) return t;
        return 0;
    }

    public static bool IsOpen(CCSPlayerController p) => Opened.ContainsKey(p.Slot);

    // ---------- сущность ----------
    private static CCSCustomHudLayout? Entity()
    {
        if (_ent is { IsValid: true }) return _ent;
        Opened.Clear();
        var e = Utilities.CreateEntityByName<CCSCustomHudLayout>("custom_hud_layout");
        if (e is null) return null;
        e.StrLayout = LayoutPath;
        e.DispatchSpawn();
        // у кого нет своей записи, видит общее состояние — оно должно быть «спрятано»
        e.SetHasClass(Dialog, "TmHidden", true);
        _ent = e;
        return e;
    }

    public void Open(CCSPlayerController player)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!ReferenceEquals(_hookedBy, plugin))
        {
            plugin.RegisterListener<Listeners.OnCustomHudClicked>(OnClicked);
            plugin.RegisterListener<Listeners.OnTick>(Tick);
            plugin.RegisterListener<Listeners.OnMapStart>(_ => { _ent = null; Opened.Clear(); });
            _hookedBy = plugin; Opened.Clear();
        }
        var ent = Entity();
        if (ent is null) { player.PrintToChat($" {ChatColors.Gold}[TASHER]{ChatColors.Default} Меню сейчас недоступно."); return; }

        if (Opened.TryGetValue(player.Slot, out var st))
        {
            // то же меню открылось заново (после выбора пункта): вкладка остаётся, тексты обновляются
            if (st.Menu.Signature != Signature) st.Tab = FirstTab();
            st.Menu = this;
            st.Skins = null;
            st.Tab = Math.Clamp(st.Tab, 0, TabCount - 1);
            st.Touched = DateTime.UtcNow;
            Render(ent, player, st);
            return;
        }

        st = new State { Menu = this, Tab = FirstTab(), Prev = player.Buttons };
        Opened[player.Slot] = st;
        Render(ent, player, st);
        SetClass(ent, player, st, Dialog, "TmHidden", false);
        ent.SetInputCaptureEnabled(player, true);
    }

    public void OpenToAll()
    {
        foreach (var p in Utilities.GetPlayers())
            if (p is { IsValid: true, IsBot: false }) Open(p);
    }

    public static void Close(CCSPlayerController? p)
    {
        if (p is not { IsValid: true } || !Opened.Remove(p.Slot, out var st)) return;
        if (_ent is not { IsValid: true } ent) return;
        try
        {
            ent.SetInputCaptureEnabled(p, false);
            ent.SetHasClassForPlayer(p, Dialog, "TmHidden", true);
        }
        catch { }
    }

    // ---------- отрисовка: пишем только то, что изменилось ----------
    private static void SetVar(CCSCustomHudLayout ent, CCSPlayerController p, State st, string name, string value)
    {
        if (st.Vars.TryGetValue(name, out var old) && old == value) return;
        st.Vars[name] = value;
        ent.SetDialogVariableStringForPlayer(p, Dialog, name, value);
    }

    private static void SetClass(CCSCustomHudLayout ent, CCSPlayerController p, State st, string panel, string cls, bool on)
    {
        var key = panel + "." + cls;
        if (st.Classes.TryGetValue(key, out var old) && old == on) return;
        st.Classes[key] = on;
        ent.SetHasClassForPlayer(p, panel, cls, on);
    }

    private static void Render(CCSCustomHudLayout ent, CCSPlayerController p, State st)
    {
        SetClass(ent, p, st, Dialog, "TmSkins", st.Skins != null);
        if (st.Skins != null) { RenderSkins(ent, p, st, st.Skins); return; }
        var m = st.Menu;
        SetVar(ent, p, st, "kicker", m.Kicker);
        SetVar(ent, p, st, "title", m._tabs.Count > 0 ? m._tabs[Math.Clamp(st.Tab, 0, m._tabs.Count - 1)] : Clean(m.Title));
        SetVar(ent, p, st, "sidek", m.SideKey);
        SetVar(ent, p, st, "sidev", m.SideValue);
        SetVar(ent, p, st, "section", m._tabs.Count > 0 ? m.Notes.GetValueOrDefault(m._tabs[Math.Clamp(st.Tab, 0, m._tabs.Count - 1)], "") : "");
        SetVar(ent, p, st, "status", st.Status);
        SetVar(ent, p, st, "hint", "Мышь — выбор · X или R — закрыть");

        for (var t = 0; t < TabSlots; t++)
        {
            var shown = t < m._tabs.Count && m._tabs.Count > 1;
            SetClass(ent, p, st, $"tm_tab{t}", "TmHidden", !shown);
            if (!shown) continue;
            SetVar(ent, p, st, $"tab{t}", m._tabs[t]);
            SetClass(ent, p, st, $"tm_tab{t}", "TmActive", t == st.Tab);
        }

        var items = m.ItemsOf(st.Tab);
        // сетка по центру: ширина — по числу колонок (до трёх)
        SetClass(ent, p, st, "tm_grid", "TmCols1", items.Count == 1);
        SetClass(ent, p, st, "tm_grid", "TmCols2", items.Count == 2);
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
            SetVar(ent, p, st, $"c{i}a", locked ? (meta.Foot.Length > 0 ? meta.Foot : "Недоступно") : on ? "Выключить" : off ? "Включить" : buy ? "Купить на сайте" : meta.Action.Length > 0 ? meta.Action : "Открыть");
            foreach (var k in IconKeys) SetClass(ent, p, st, id, "ic-" + k, k == meta.Icon);
            SetClass(ent, p, st, id, "TmHidden", false);
            SetClass(ent, p, st, id, "TmOn", on);
            SetClass(ent, p, st, id, "TmOff", off);
            SetClass(ent, p, st, id, "TmBuy", buy);
            SetClass(ent, p, st, id, "TmLocked", locked);
        }
    }

    // ---------- панель «Мои скины» ----------
    /// <summary>Открыть панель скинов в уже открытом меню (вкладка «Игра» → «Скины»).</summary>
    public static bool OpenSkins(CCSPlayerController p)
    {
        if (p is not { IsValid: true } || !Opened.TryGetValue(p.Slot, out var st) || _ent is not { IsValid: true } ent) return false;
        if (!TasherSite.Enabled) return false;
        st.Skins = new SkinView();
        st.Status = "";
        st.Touched = DateTime.UtcNow;
        Render(ent, p, st);
        LoadSkins(p, st.Skins, "");
        return true;
    }

    private static void LoadSkins(CCSPlayerController p, SkinView v, string doneStatus)
    {
        var slot = p.Slot; var sid = p.SteamID; var gen = ++v.Gen;
        _ = Task.Run(async () =>
        {
            var (items, err) = await TasherSite.Inventory(sid);
            Server.NextFrame(() =>
            {
                if (!Opened.TryGetValue(slot, out var st) || !ReferenceEquals(st.Skins, v) || v.Gen != gen) return;
                v.Loading = false; v.Busy = false; v.Error = err;
                if (items != null) v.Items = items;
                v.Page = Math.Clamp(v.Page, 0, v.Pages - 1);
                st.Status = err.Length > 0 && v.Items != null ? err : doneStatus;
                var pl = Utilities.GetPlayerFromSlot(slot);
                if (pl is { IsValid: true } && _ent is { IsValid: true } ent) Render(ent, pl, st);
            });
        });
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
        SetVar(ent, p, st, "kicker", "TASHER · Меню · Игра");
        SetVar(ent, p, st, "title", "Мои скины");
        SetVar(ent, p, st, "sidek", "В инвентаре");
        SetVar(ent, p, st, "sidev", v.Items == null ? "…" : v.Items.Count.ToString());
        for (var k = 0; k < SkinCats.Length; k++)
        {
            SetVar(ent, p, st, $"k{k}", SkinCats[k].Label);
            SetClass(ent, p, st, $"tm_k{k}", "TmActive", k == v.Cat);
        }

        var shown = v.Shown;
        var empty = v.Loading ? "Загружаю инвентарь…"
            : v.Items == null ? v.Error
            : v.Items.Count == 0 ? "Инвентарь пуст. Скины выпадают из кейсов на tashercs.ru"
            : shown.Count == 0 ? "В этой категории пока ничего нет" : "";
        SetVar(ent, p, st, "skempty", empty);
        SetClass(ent, p, st, Dialog, "TmEmpty", empty.Length > 0);
        SetVar(ent, p, st, "status", st.Status.Length > 0 ? st.Status : v.Items is { Count: > 0 } ? "Нажми на скин, чтобы надеть или снять" : "");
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
            Swap(ent, p, st, id, "r", v.R, i, Math.Clamp(sk.Rarity, 0, 6));
            Swap(ent, p, st, id, "w", v.W, i, sk.Img is { Length: 2 } ? sk.Img[0] : -1);
            Swap(ent, p, st, id, "k", v.K, i, sk.Img is { Length: 2 } ? sk.Img[1] : -1);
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
        if (player is not { IsValid: true } || !Opened.TryGetValue(player.Slot, out var st)) return;
        if (_ent is not { IsValid: true } ent || layout.Handle != ent.Handle) return;
        st.Touched = DateTime.UtcNow;
        var m = st.Menu;

        if (buttonId == "tm_close") { Close(player); return; }
        if (st.Skins is { } v)
        {
            if (buttonId == "tm_back") { st.Skins = null; st.Status = ""; Render(ent, player, st); return; }
            if (buttonId.StartsWith("tm_k") && int.TryParse(buttonId[4..], out var k) && k >= 0 && k < SkinCats.Length)
            {
                if (k != v.Cat) { v.Cat = k; v.Page = 0; st.Status = ""; Render(ent, player, st); }
                return;
            }
            if (buttonId == "tm_prev" && v.Page > 0) { v.Page--; Render(ent, player, st); return; }
            if (buttonId == "tm_next" && v.Page < v.Pages - 1) { v.Page++; Render(ent, player, st); return; }
            if (buttonId.StartsWith("tm_s") && buttonId.Length >= 6 && int.TryParse(buttonId[4..^1], out var si))
                SkinClick(ent, player, st, v, si, buttonId[^1..]);
            return;
        }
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
