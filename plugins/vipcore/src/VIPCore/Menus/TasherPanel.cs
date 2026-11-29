// TASHER: общее меню !menu / !vip панелью перед глазами — как меню закупки, только курсор — это прицел.
// При открытии перед игроком появляется неподвижная панель (текст в мире игры, его видит только сам игрок):
// сверху вкладки, ниже карточки. Игрок стоит на месте, мышь поворачивает взгляд — карточка под прицелом
// подсвечивается, ЛКМ (или E) выбирает. A / D — тоже вкладки, R или Tab — закрыть. Пока меню открыто, оружие не стреляет.
// Расстояние и размеры — как у надписей TASHER Style (дамагер, серии), проверенных в игре: 9 юнитов от глаз.
// Вид меню — файл tasher_menu.txt в настройках VIPCore: 1 — эта панель, 0 — список в центре (TasherMenu), 2 — TasherHud.
using System.Drawing;
using System.Text;
using System.Text.RegularExpressions;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Menu;
using CounterStrikeSharp.API.Modules.Utils;

namespace VIPCore.Menus;

public class TasherPanel(string title, BasePlugin plugin) : IMenu
{
    // ---------- размеры (юниты мира на расстоянии Dist от глаз; 1° взгляда ≈ 0,157 юнита) ----------
    private const float Dist = 9f, Units = 0.0075f;
    private const int FontTitle = 46, FontTab = 38, FontCard = 34, FontHint = 26;
    private const float ColX = 1.25f, CardW = 2.3f, CardH = 0.62f, RowStep = 0.72f;
    private const float TitleY = 2.35f, TabsY = 1.85f, CardsY = 1.25f, HintY = -1.85f;
    private const int Cols = 2, MaxCards = 8, IdleClose = 30;

    private const string Gold = "#ffcf40", Txt = "#e8ebf0", Dim = "#8b93a1", On = "#3ddc97", Off = "#ff6b6b", Na = "#5b6270", Lime = "#b5e853";

    private enum Kind { Tab, Card, Close }
    private sealed class Elem
    {
        public required CPointWorldText Ent;
        public Kind Kind; public int Index;          // вкладка или номер пункта (в MenuOptions)
        public float X, Y, W, H;                      // прямоугольник попадания (центр X, верх Y)
        public string Text = "", Color = Txt, HoverText = "";
        public bool Disabled;
    }
    private sealed class State
    {
        public required TasherPanel Menu;
        public int Tab;
        public PlayerButtons Prev;
        public DateTime Touched = DateTime.UtcNow;
        public MoveType_t Move = MoveType_t.MOVETYPE_WALK;
        public Vector Eye = new(0, 0, 0), Fwd = new(0, 0, 0), Right = new(0, 0, 0), Up = new(0, 0, 0);
        public float Yaw, Pitch;
        public readonly List<Elem> Elems = new();
        public CPointWorldText? Back;
        public Elem? Hover;
    }

    private static readonly Dictionary<int, State> Opened = new();
    private static BasePlugin? _hookedBy;

    private readonly List<string> _tabs = new();
    private readonly List<int> _optionTab = new();

    public string Title { get; set; } = title;
    public List<ChatMenuOption> MenuOptions { get; } = new();
    public PostSelectAction PostSelectAction { get; set; } = PostSelectAction.Close;
    public bool ExitButton { get; set; } = true;
    public int StartTab { get; set; }

    public void Tab(string name) => _tabs.Add(name);

    public ChatMenuOption AddMenuOption(string display, Action<CCSPlayerController, ChatMenuOption> onSelect, bool disabled = false)
    {
        var option = new ChatMenuOption(display, disabled, onSelect);
        MenuOptions.Add(option);
        _optionTab.Add(Math.Max(0, _tabs.Count - 1));
        return option;
    }

    private int TabCount => Math.Max(1, _tabs.Count);
    private List<int> ItemsOf(int tab)
    {
        var list = new List<int>();
        for (var i = 0; i < MenuOptions.Count; i++) if (_optionTab[i] == tab) list.Add(i);
        return list;
    }
    private string Signature => $"{string.Join(",", _tabs)}";

    private int FirstTab()
    {
        if (StartTab > 0 && StartTab < TabCount && ItemsOf(StartTab).Count > 0) return StartTab;
        for (var t = 0; t < TabCount; t++) if (ItemsOf(t).Count > 0) return t;
        return 0;
    }

    public static bool IsOpen(CCSPlayerController p) => Opened.ContainsKey(p.Slot);

    public void Open(CCSPlayerController player)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        if (!ReferenceEquals(_hookedBy, plugin))
        {
            plugin.RegisterListener<Listeners.OnTick>(Tick);
            plugin.RegisterListener<Listeners.CheckTransmit>(Transmit);
            _hookedBy = plugin; Opened.Clear();
        }

        var pawn = player.PlayerPawn.Value;
        if (pawn is not { IsValid: true } || pawn.LifeState != (byte)LifeState_t.LIFE_ALIVE || pawn.AbsOrigin is null)
        {
            player.PrintToChat($" {ChatColors.Gold}[TASHER]{ChatColors.Default} Меню открывается, пока ты жив. Настройки действуют со следующего возрождения.");
            return;
        }

        if (Opened.TryGetValue(player.Slot, out var old))
        {
            // то же меню открылось заново (после выбора пункта): вкладка остаётся, тексты обновляются
            var same = old.Menu.Signature == Signature;
            old.Menu = this;
            if (!same) old.Tab = FirstTab();
            old.Tab = Math.Clamp(old.Tab, 0, TabCount - 1);
            Build(old);
            old.Touched = DateTime.UtcNow;
            return;
        }

        var st = new State { Menu = this, Prev = player.Buttons, Tab = FirstTab() };
        st.Move = pawn.MoveType == MoveType_t.MOVETYPE_NONE ? MoveType_t.MOVETYPE_WALK : pawn.MoveType;
        SetMove(pawn, MoveType_t.MOVETYPE_NONE);
        Anchor(st, pawn);
        Opened[player.Slot] = st;
        Build(st);
    }

    public void OpenToAll()
    {
        foreach (var p in Utilities.GetPlayers())
            if (p is { IsValid: true, IsBot: false }) Open(p);
    }

    // ---------- геометрия ----------
    // базис взгляда в момент открытия: вперёд, вправо, вверх (как PlaceAt в TASHER Style)
    private static void Anchor(State st, CCSPlayerPawn pawn)
    {
        var o = pawn.AbsOrigin!; var ang = pawn.EyeAngles;
        st.Pitch = Math.Clamp(ang.X, -30f, 30f); st.Yaw = ang.Y;
        double pr = st.Pitch * Math.PI / 180, yr = st.Yaw * Math.PI / 180;
        float cp = (float)Math.Cos(pr), sp = (float)Math.Sin(pr), cy = (float)Math.Cos(yr), sy = (float)Math.Sin(yr);
        st.Eye = new Vector(o.X, o.Y, o.Z + pawn.ViewOffset.Z);
        st.Fwd = new Vector(cp * cy, cp * sy, -sp);
        st.Up = new Vector(sp * cy, sp * sy, cp);
        st.Right = new Vector(sy, -cy, 0);
    }

    private static Vector At(State st, float x, float y, float depth = 0f)
    {
        var d = Dist + depth;
        return new Vector(
            st.Eye.X + st.Fwd.X * d + st.Right.X * x + st.Up.X * y,
            st.Eye.Y + st.Fwd.Y * d + st.Right.Y * x + st.Up.Y * y,
            st.Eye.Z + st.Fwd.Z * d + st.Right.Z * x + st.Up.Z * y);
    }

    // куда смотрит прицел на плоскости панели: (x, y) в юнитах панели; false — мимо панели
    private static bool Cursor(State st, CCSPlayerPawn pawn, out float x, out float y)
    {
        x = y = 0;
        var ang = pawn.EyeAngles;
        double pr = ang.X * Math.PI / 180, yr = ang.Y * Math.PI / 180;
        double dx = Math.Cos(pr) * Math.Cos(yr), dy = Math.Cos(pr) * Math.Sin(yr), dz = -Math.Sin(pr);
        var dot = dx * st.Fwd.X + dy * st.Fwd.Y + dz * st.Fwd.Z;
        if (dot < 0.3) return false;
        var t = Dist / dot;
        double px = dx * t - st.Fwd.X * Dist, py = dy * t - st.Fwd.Y * Dist, pz = dz * t - st.Fwd.Z * Dist;
        x = (float)(px * st.Right.X + py * st.Right.Y + pz * st.Right.Z);
        y = (float)(px * st.Up.X + py * st.Up.Y + pz * st.Up.Z);
        return true;
    }

    // ---------- сущности ----------
    private static CPointWorldText? Text(State st, string text, string hex, int size, float x, float y, float depth = 0f, int alpha = 255)
    {
        var ent = Utilities.CreateEntityByName<CPointWorldText>("point_worldtext");
        if (ent is null) return null;
        ent.MessageText = text;
        ent.Enabled = true;
        ent.Fullbright = true;
        ent.FontName = "Arial Black";
        ent.FontSize = size;
        ent.WorldUnitsPerPx = Units;
        ent.Color = Hex(hex, alpha);
        ent.DrawBackground = false;
        ent.DepthOffset = 0f;
        ent.JustifyHorizontal = PointWorldTextJustifyHorizontal_t.POINT_WORLD_TEXT_JUSTIFY_HORIZONTAL_CENTER;
        ent.JustifyVertical = PointWorldTextJustifyVertical_t.POINT_WORLD_TEXT_JUSTIFY_VERTICAL_TOP;
        ent.ReorientMode = PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE;
        ent.DispatchSpawn();
        ent.Teleport(At(st, x, y, depth), new QAngle(0, st.Yaw + 270, 90 - st.Pitch), new Vector(0, 0, 0));
        return ent;
    }

    private static void SetText(CPointWorldText e, string text, string hex)
    {
        if (!e.IsValid) return;
        e.AcceptInput("SetMessage", null, null, text);
        e.Color = Hex(hex, 255);
        Utilities.SetStateChanged(e, "CPointWorldText", "m_Color");
    }

    private static Color Hex(string hex, int alpha)
    {
        var v = Convert.ToInt32(hex.TrimStart('#'), 16);
        return Color.FromArgb(alpha, (v >> 16) & 255, (v >> 8) & 255, v & 255);
    }

    private static void Clear(State st)
    {
        foreach (var e in st.Elems) if (e.Ent.IsValid) e.Ent.Remove();
        st.Elems.Clear();
        if (st.Back is { IsValid: true }) st.Back.Remove();
        st.Back = null; st.Hover = null;
    }

    private static void Build(State st)
    {
        Clear(st);
        var m = st.Menu;
        // подложка: тёмный прямоугольник из блоков чуть дальше текста, чтобы надписи читались на любом фоне
        var line = new string('█', 26);
        st.Back = Text(st, string.Join("\n", Enumerable.Repeat(line, 13)), "#0b0c0e", 40, 0, TitleY + 0.25f, 0.4f, 200);

        Add(st, Kind.Close, -1, Text(st, "TASHER · " + Esc(Clean(m.Title)), Gold, FontTitle, 0, TitleY), 0, TitleY, 0, 0, "", Gold);

        // вкладки
        var n = m.TabCount;
        if (m._tabs.Count > 1)
        {
            var step = 4.6f / n;
            for (var t = 0; t < n; t++)
            {
                var x = -2.3f + step * (t + 0.5f);
                var name = m._tabs[t].ToUpperInvariant();
                var cur = t == st.Tab;
                var e = Text(st, cur ? $"[ {name} ]" : name, cur ? Gold : Dim, FontTab, x, TabsY);
                Add(st, Kind.Tab, t, e, x, TabsY, step - 0.1f, 0.4f, cur ? $"[ {name} ]" : name, cur ? Gold : Dim, false, cur ? $"[ {name} ]" : $"› {name} ‹");
            }
        }

        // карточки вкладки: 2 колонки
        var items = m.ItemsOf(st.Tab).Take(MaxCards).ToList();
        if (items.Count == 0) Add(st, Kind.Close, -1, Text(st, "Здесь пока ничего нет", Dim, FontCard, 0, CardsY), 0, CardsY, 0, 0, "", Dim);
        for (var k = 0; k < items.Count; k++)
        {
            var o = m.MenuOptions[items[k]];
            var (name, state) = Split(o.Text);
            var disabled = o.Disabled || state is "НЕТ ДОСТУПА" or "NO ACCESS";
            var x = (k % Cols == 0 ? -ColX : ColX);
            if (items.Count == 1) x = 0;
            var y = CardsY - (k / Cols) * RowStep;
            var label = state.Length == 0 ? "" : state is "КУПИТЬ" ? "на сайте" : state is "НЕТ ДОСТУПА" or "NO ACCESS" ? "—" : state;
            var text = label.Length > 0 ? $"{name}\n{label}" : name;
            var col = disabled ? Na : state is "ВКЛ" or "ON" ? On : state is "ВЫКЛ" or "OFF" ? Off : state is "КУПИТЬ" ? Dim : Txt;
            var hover = label.Length > 0 ? $"› {name} ‹\n{label}" : $"› {name} ‹";
            Add(st, Kind.Card, items[k], Text(st, text, col, FontCard, x, y), x, y, CardW, CardH, text, col, disabled, hover);
        }

        // закрыть и подсказка
        Add(st, Kind.Close, -2, Text(st, "✕ Закрыть", Dim, FontTab, 0, HintY + 0.45f), 0, HintY + 0.45f, 1.6f, 0.4f, "✕ Закрыть", Dim, false, "› ✕ Закрыть ‹");
        Add(st, Kind.Close, -1, Text(st, "Наведи прицел и нажми ЛКМ · A/D вкладки · R закрыть", Dim, FontHint, 0, HintY), 0, HintY, 0, 0, "", Dim);
    }

    private static void Add(State st, Kind kind, int index, CPointWorldText? ent, float x, float y, float w, float h, string text, string color, bool disabled = false, string hover = "")
    {
        if (ent is null) return;
        st.Elems.Add(new Elem { Ent = ent, Kind = kind, Index = index, X = x, Y = y, W = w, H = h, Text = text, Color = color, Disabled = disabled, HoverText = hover });
    }

    private static Elem? HitTest(State st, float x, float y)
    {
        foreach (var e in st.Elems)
        {
            if (e.W <= 0 || e.Disabled) continue;
            if (Math.Abs(x - e.X) <= e.W / 2 && y <= e.Y + 0.08f && y >= e.Y - e.H) return e;
        }
        return null;
    }

    private static void SetHover(State st, Elem? h)
    {
        if (ReferenceEquals(st.Hover, h)) return;
        if (st.Hover is { } old) SetText(old.Ent, old.Text, old.Color);
        st.Hover = h;
        if (h is not null) SetText(h.Ent, h.HoverText.Length > 0 ? h.HoverText : h.Text, Gold);
    }

    // ---------- управление ----------
    private static void SetMove(CCSPlayerPawn pawn, MoveType_t t)
    {
        pawn.MoveType = t; pawn.ActualMoveType = t;
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_MoveType");
    }

    // пока меню открыто, оружие не стреляет: следующий выстрел всё время откладываем
    private static void HoldFire(CCSPlayerPawn pawn, bool hold)
    {
        var w = pawn.WeaponServices?.ActiveWeapon.Value;
        if (w is not { IsValid: true }) return;
        var tick = Server.TickCount + (hold ? 8 : 0);
        Schema.SetSchemaValue(w.Handle, "CBasePlayerWeapon", "m_nNextPrimaryAttackTick", tick);
        Schema.SetSchemaValue(w.Handle, "CBasePlayerWeapon", "m_nNextSecondaryAttackTick", tick);
        Utilities.SetStateChanged(w, "CBasePlayerWeapon", "m_nNextPrimaryAttackTick");
        Utilities.SetStateChanged(w, "CBasePlayerWeapon", "m_nNextSecondaryAttackTick");
    }

    public static void Close(CCSPlayerController? p) { if (p is { IsValid: true } && Opened.TryGetValue(p.Slot, out var st)) Close(p, p.Slot, st); }

    private static void Close(CCSPlayerController? p, int slot, State st)
    {
        Opened.Remove(slot);
        Clear(st);
        if (p is not { IsValid: true }) return;
        var pawn = p.PlayerPawn.Value;
        if (pawn is { IsValid: true })
        {
            if (pawn.MoveType == MoveType_t.MOVETYPE_NONE) SetMove(pawn, st.Move);
            HoldFire(pawn, false);
        }
    }

    private static void Tick()
    {
        if (Opened.Count == 0) return;
        foreach (var slot in Opened.Keys.ToArray())
        {
            if (!Opened.TryGetValue(slot, out var st)) continue;
            CCSPlayerController? p = null;
            try
            {
                p = Utilities.GetPlayerFromSlot(slot);
                var pawn = p?.PlayerPawn.Value;
                if (p is not { IsValid: true } || pawn is not { IsValid: true } || pawn.LifeState != (byte)LifeState_t.LIFE_ALIVE
                    || (DateTime.UtcNow - st.Touched).TotalSeconds > IdleClose)
                { Close(p, slot, st); continue; }

                if (pawn.MoveType == MoveType_t.MOVETYPE_WALK) SetMove(pawn, MoveType_t.MOVETYPE_NONE);
                HoldFire(pawn, true);

                var b = p.Buttons; var pressed = b & ~st.Prev; st.Prev = b;
                if (pressed != 0) st.Touched = DateTime.UtcNow;
                if ((pressed & (PlayerButtons.Scoreboard | PlayerButtons.Reload)) != 0) { Close(p, slot, st); continue; }

                var m = st.Menu;
                if ((pressed & PlayerButtons.Moveleft) != 0) { SwitchTab(st, -1); continue; }
                if ((pressed & PlayerButtons.Moveright) != 0) { SwitchTab(st, 1); continue; }

                // курсор — прицел: подсвечиваем то, на что смотрит игрок
                Elem? h = null;
                if (Cursor(st, pawn, out var cx, out var cy)) { h = HitTest(st, cx, cy); st.Touched = h != st.Hover ? DateTime.UtcNow : st.Touched; }
                SetHover(st, h);

                if ((pressed & (PlayerButtons.Attack | PlayerButtons.Use)) != 0 && st.Hover is { } sel)
                {
                    if (sel.Kind == Kind.Tab) { if (sel.Index != st.Tab) { st.Tab = sel.Index; Build(st); } continue; }
                    if (sel.Kind == Kind.Close && sel.Index == -2) { Close(p, slot, st); continue; }
                    if (sel.Kind == Kind.Card)
                    {
                        var o = m.MenuOptions[sel.Index];
                        if (!o.Disabled)
                        {
                            var who = p;
                            // действие пункта — на следующем кадре: оно может открыть это же меню заново (с новыми состояниями)
                            Server.NextFrame(() => { if (who.IsValid) o.OnSelect(who, o); });
                        }
                    }
                }
            }
            catch { Close(p, slot, st); }
        }
    }

    private static void SwitchTab(State st, int dir)
    {
        var m = st.Menu; var n = m.TabCount;
        if (n <= 1) return;
        var t = st.Tab;
        for (var k = 0; k < n; k++)
        {
            t = (t + dir + n) % n;
            if (m.ItemsOf(t).Count > 0) { st.Tab = t; Build(st); return; }
        }
    }

    // панель видит только её владелец
    private static void Transmit(CCheckTransmitInfoList infoList)
    {
        if (Opened.Count == 0) return;
        foreach (var (info, viewer) in infoList)
        {
            if (viewer is not { IsValid: true }) continue;
            foreach (var (slot, st) in Opened)
            {
                if (slot == viewer.Slot) continue;
                foreach (var e in st.Elems) if (e.Ent.IsValid) info.TransmitEntities.Remove(e.Ent);
                if (st.Back is { IsValid: true }) info.TransmitEntities.Remove(st.Back);
            }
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
    private static string Esc(string s) => s;
    private static (string Name, string State) Split(string text)
    {
        var plain = Clean(text);
        foreach (var v in new[] { "НЕТ ДОСТУПА", "КУПИТЬ", "ВЫКЛ", "ВКЛ", "NO ACCESS", "OFF", "ON" })
            if (plain.EndsWith(" " + v, StringComparison.OrdinalIgnoreCase))
                return (plain[..^(v.Length + 1)].Trim(), v.ToUpperInvariant());
        return (plain, "");
    }
}
