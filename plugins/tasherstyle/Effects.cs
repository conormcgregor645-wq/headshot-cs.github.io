// Эффекты, купленные на сайте: эффект убийства, звук убийства, трассеры пуль и светящийся след гранат.
// Всё рисуется лучами (entity "beam") — они есть в самой игре, игрокам ничего скачивать не нужно.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;

public partial class TasherStyle
{
    private static readonly string[] FxColumns = { "kill_fx", "kill_snd", "trail", "tracer", "mvp_snd", "model", "wmodel", "ptrail" };
    private int _beams;
    private int _tick;
    private readonly List<GrenadeTrail> _trails = new();
    private readonly Dictionary<ulong, DateTime> _lastTracer = new();
    // Лучи эффектов (убийство, трассеры, след гранат) передаются только владельцу и тем, кто за ним наблюдает.
    private readonly Dictionary<CBeam, ulong> _spectatorBeams = new();
    private ulong _killFxOwner;

    private sealed class GrenadeTrail
    {
        public required CBaseCSGrenadeProjectile G;
        public Color C;
        public string Anim = "";
        public ulong Owner;
        public float X, Y, Z;
        public int Still, Age;
    }

    private void LoadEffects()
    {
        RegisterEventHandler<EventBulletImpact>(OnBulletImpact);
        RegisterEventHandler<EventPlayerDeath>(OnPlayerDeath);
        // звук MVP убран (25.11.2026): обработчик EventRoundMvp не регистрируется
        RegisterListener<Listeners.OnTick>(OnTick);
        RegisterListener<Listeners.CheckTransmit>(OnEffectsTransmit);
        RegisterListener<Listeners.OnMapStart>(_ => { _beams = 0; _trails.Clear(); _lastTracer.Clear(); _spectatorBeams.Clear(); _killFxOwner = 0; });
    }

    // "r,g,b" или "random" -> цвет
    private static bool TryColor(string s, out Color c)
    {
        if (s == "random") { c = RandomBright(); return true; }
        if (s.StartsWith("anim:")) { c = AnimColor(s[5..], Server.CurrentTime); return true; }
        if (TryRgb(s, out var r, out var g, out var b)) { c = Color.FromArgb(255, (int)r, (int)g, (int)b); return true; }
        c = Color.White; return false;
    }

    // легендарные цвета: переливаются по кругу со временем (у следа гранаты — от сегмента к сегменту)
    private static readonly Dictionary<string, (Color[] Cols, float Speed)> Anims = new()
    {
        ["rainbow"] = (new[] { Cl(255, 77, 77), Cl(255, 184, 77), Cl(245, 245, 77), Cl(93, 255, 107), Cl(77, 195, 255), Cl(176, 107, 255) }, 0.5f),
        ["neon"] = (new[] { Cl(255, 43, 214), Cl(43, 240, 255) }, 0.8f),
        ["flame"] = (new[] { Cl(255, 210, 63), Cl(255, 122, 26), Cl(255, 43, 43) }, 0.9f),
        ["aurora"] = (new[] { Cl(125, 255, 176), Cl(56, 211, 255), Cl(167, 139, 250) }, 0.45f),
        ["gold"] = (new[] { Cl(245, 196, 81), Cl(255, 241, 184) }, 0.7f),
    };
    private static Color Cl(int r, int g, int b) => Color.FromArgb(255, r, g, b);
    private static Color AnimColor(string kind, float t)
    {
        if (!Anims.TryGetValue(kind, out var a)) return Color.White;
        var x = (t * a.Speed) % 1f * a.Cols.Length; var i = (int)x;
        return Mix(a.Cols[i % a.Cols.Length], a.Cols[(i + 1) % a.Cols.Length], x - i);
    }

    private static readonly Color[] Palette =
    {
        Color.FromArgb(255, 181, 232, 83), Color.FromArgb(255, 255, 107, 139), Color.FromArgb(255, 56, 211, 255),
        Color.FromArgb(255, 245, 196, 81), Color.FromArgb(255, 167, 139, 250), Color.FromArgb(255, 255, 138, 61),
    };
    private static Color RandomBright() => Palette[Random.Shared.Next(Palette.Length)];

    // один луч от точки до точки, сам исчезает через life секунд
    private void Beam(float x1, float y1, float z1, float x2, float y2, float z2, Color color, float width, float life)
    {
        if (_beams >= Math.Max(50, Config.MaxBeams)) return;
        var beam = Utilities.CreateEntityByName<CBeam>("beam");
        if (beam == null || !beam.IsValid) return;
        beam.Render = color;
        beam.Width = width;
        beam.EndWidth = width;
        beam.Teleport(new Vector(x1, y1, z1), new QAngle(0, 0, 0), new Vector(0, 0, 0));
        beam.EndPos.X = x2; beam.EndPos.Y = y2; beam.EndPos.Z = z2;
        beam.DispatchSpawn();
        if (_killFxOwner != 0) _spectatorBeams[beam] = _killFxOwner;
        _beams++;
        AddTimer(life, () =>
        {
            _beams = Math.Max(0, _beams - 1);
            _spectatorBeams.Remove(beam);
            if (beam.IsValid) beam.Remove();
        }, TimerFlags.STOP_ON_MAPCHANGE);
    }

    // Проверка сетевой передачи происходит отдельно для каждого зрителя.
    // Владелец эффекта видит его всегда. Другие живые игроки не получают эффект, даже если находятся рядом с местом убийства;
    // мёртвые и зрители видят его, только когда наблюдают за владельцем.
    private void OnEffectsTransmit(CCheckTransmitInfoList infoList)
    {
        if (_spectatorBeams.Count == 0) return;
        // Кэшируем владельцев pawn один раз на сетевой вызов, а не для каждого зрителя.
        var pawnOwners = new Dictionary<nint, ulong>();
        foreach (var p in Utilities.GetPlayers())
            if (p is { IsValid: true, IsBot: false } &&
                p.PlayerPawn.Value is { IsValid: true } pawn)
                pawnOwners[pawn.Handle] = p.SteamID;
        foreach (var (info, viewer) in infoList)
        {
            if (viewer is not { IsValid: true } || viewer.IsBot || viewer.IsHLTV) continue;
            ulong watching = 0;
            if (!viewer.PawnIsAlive)
            {
                var target = viewer.PlayerPawn.Value?.ObserverServices?.ObserverTarget.Value
                    ?? viewer.ObserverPawn.Value?.ObserverServices?.ObserverTarget.Value;
                if (target is { IsValid: true } &&
                    pawnOwners.TryGetValue(target.Handle, out var ownerSid))
                    watching = ownerSid;
            }
            var self = viewer.SteamID;
            // эффект видит сам владелец и те, кто за ним наблюдает; остальным живым игрокам он не передаётся
            foreach (var (beam, ownerSid) in _spectatorBeams)
                if (beam.IsValid && self != ownerSid && watching != ownerSid) info.TransmitEntities.Remove(beam);
        }
    }

    // --- трассеры пуль: цветная «пуля» — короткий светящийся отрезок летит от ствола до места попадания
    //     (а не сплошная линия на весь путь); видят стрелок и наблюдающие за ним ---
    private HookResult OnBulletImpact(EventBulletImpact e, GameEventInfo info)
    {
        var p = e.Userid;
        if (p is not { IsValid: true } || p.IsBot || p.IsHLTV) return HookResult.Continue;
        var s = StyleOf(p);
        // белый трассер есть у всех; цветной — купленный на сайте; в !menu можно выключить
        if (!PrefOn(p.SteamID, OffTracer) || !TryColor(s is { Tracer.Length: > 0 } ? s.Tracer : DefaultWhite, out var c)) return HookResult.Continue;
        // Ограничиваем сетевые лучи: дробь и несколько impact одного выстрела не создают десятки сущностей.
        var now = DateTime.UtcNow;
        if (_lastTracer.TryGetValue(p.SteamID, out var last) && (now - last).TotalMilliseconds < 90) return HookResult.Continue;
        _lastTracer[p.SteamID] = now;
        var pawn = p.PlayerPawn.Value;
        if (pawn is not { IsValid: true } || pawn.AbsOrigin is not { } o) return HookResult.Continue;
        float ex = o.X, ey = o.Y, ez = o.Z + (float)pawn.ViewOffset.Z;
        float dx = e.X - ex, dy = e.Y - ey, dz = e.Z - ez;
        var len = MathF.Sqrt(dx * dx + dy * dy + dz * dz);
        if (len < 48f) return HookResult.Continue;
        var k = 24f / len; // начинаем чуть впереди и ниже глаз, чтобы луч не закрывал прицел
        // трассер видит сам стрелок и те, кто за ним наблюдает (как эффект убийства)
        float sx = ex + dx * k, sy = ey + dy * k, sz = ez + dz * k - 3f;
        float ux = (e.X - sx) / len, uy = (e.Y - sy) / len, uz = (e.Z - sz) / len, path = len * (1f - k);
        var dur = Math.Clamp(path / 6500f, 0.06f, 0.22f); // скорость «пули» ~6500 юнитов/с
        var core = Mix(c, Color.White, 0.55f);
        var prev = _killFxOwner; _killFxOwner = p.SteamID;
        try
        {
            Fx(2, dur, (t, i) =>
            {
                // длинная тонкая полоса: короткий толстый отрезок со стороны стрелка выглядел квадратом
                var streak = Math.Clamp(path * 0.3f, 90f, 260f);
                var head = path * t; var l = i == 0 ? streak : streak * 0.55f; var tail = Math.Max(0f, head - l);
                return new Seg(sx + ux * tail, sy + uy * tail, sz + uz * tail, sx + ux * head, sy + uy * head, sz + uz * head, i == 0 ? c : core, i == 0 ? 1.5f : 0.7f);
            }, 48);
        }
        finally { _killFxOwner = prev; }
        return HookResult.Continue;
    }

    // --- убийство: звук убившему и эффект на месте фрага ---
    private HookResult OnPlayerDeath(EventPlayerDeath e, GameEventInfo info)
    {
        var a = e.Attacker;
        var v = e.Userid;
        if (a is not { IsValid: true } || a.IsBot || a.IsHLTV || v is not { IsValid: true } || a.Slot == v.Slot) return HookResult.Continue;
        var s = StyleOf(a);
        if (s == null) return HookResult.Continue;
        if (s.KillSnd.Length > 0 && PrefOn(a.SteamID, OffKillSnd) && Config.KillSounds.TryGetValue(s.KillSnd, out var snd) && IsSafeSound(snd))
            a.ExecuteClientCommand($"play {snd}");
        if (s.KillFx.Length > 0 && PrefOn(a.SteamID, OffKillFx))
        {
            var vp = v.PlayerPawn.Value;
            if (vp is { IsValid: true } && vp.AbsOrigin is { } o)
            {
                _killFxOwner = a.SteamID;
                try
                {
                    if (!TryStyleScene(s.KillFx, o.X, o.Y, o.Z, a.PlayerPawn.Value?.AbsOrigin))
                        KillEffect(s.KillFx, o.X, o.Y, o.Z);
                }
                finally { _killFxOwner = 0; }
            }
        }
        return HookResult.Continue;
    }

    // --- MVP раунда: свой звук слышат все игроки на сервере ---
    private HookResult OnRoundMvp(EventRoundMvp e, GameEventInfo info)
    {
        var m = e.Userid;
        if (m is not { IsValid: true } || m.IsBot || m.IsHLTV) return HookResult.Continue;
        var s = StyleOf(m);
        if (s == null || s.MvpSnd.Length == 0 || !PrefOn(m.SteamID, OffMvp) || !Config.MvpSounds.TryGetValue(s.MvpSnd, out var snd) || !IsSafeSound(snd)) return HookResult.Continue;
        foreach (var p in Utilities.GetPlayers())
            if (p is { IsValid: true, IsBot: false, IsHLTV: false }) p.ExecuteClientCommand($"play {snd}");
        return HookResult.Continue;
    }

    private static bool IsSafeSound(string s) => s.Length is > 0 and < 128 && s.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '/' or '_' or '.' or '-');

    // Кадр анимации: рисуется через delay секунд; лучи кадра видны тем же, кому весь эффект (владелец и наблюдающие за ним)
    private void Frame(float delay, ulong owner, Action draw)
    {
        void Run()
        {
            var prev = _killFxOwner; _killFxOwner = owner;
            try { draw(); } finally { _killFxOwner = prev; }
        }
        if (delay <= 0.001f) Run(); else AddTimer(delay, Run, TimerFlags.STOP_ON_MAPCHANGE);
    }

    private static Color Mix(Color a, Color b, float t)
    {
        t = Math.Clamp(t, 0f, 1f);
        return Color.FromArgb(255, (int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t));
    }

    // ---------- эффекты убийства ----------
    // Каждый эффект — постоянный набор лучей, которые плавно двигаются каждый тик (а не мигающие кадры из новых лучей):
    // нет мерцания, мало сущностей (до ~50 на эффект), лимит MaxBeams не обрезает эффект на середине.
    // Лучи складываются по яркости, поэтому «прозрачность» — это затемнение цвета к чёрному (Fade).
    private struct Seg
    {
        public float X1, Y1, Z1, X2, Y2, Z2, W; public Color C;
        public Seg(float x1, float y1, float z1, float x2, float y2, float z2, Color c, float w) { X1 = x1; Y1 = y1; Z1 = z1; X2 = x2; Y2 = y2; Z2 = z2; C = c; W = w; }
    }
    private sealed class FxAnim { public CBeam?[] B = Array.Empty<CBeam?>(); public float Start, Dur; public Func<float, int, Seg?> F = null!; }
    private readonly List<FxAnim> _fx = new();
    private bool _fxHooked;

    private static Color Fade(Color c, float k) { k = Math.Clamp(k, 0f, 1f); return Color.FromArgb(255, (int)(c.R * k), (int)(c.G * k), (int)(c.B * k)); }
    private static float EaseOut(float t) { t = Math.Clamp(t, 0f, 1f); var u = 1f - t; return 1f - u * u * u; }
    // плавное появление в начале и угасание в конце: 0 → 1 → 0
    private static float Env(float t, float fadeIn, float fadeOut) => Math.Clamp(Math.Min(fadeIn <= 0 ? 1f : t / fadeIn, fadeOut <= 0 ? 1f : (1f - t) / fadeOut), 0f, 1f);

    // n лучей живут dur секунд; f(t, i) — луч i в момент t (0..1), null — луч сейчас не виден
    private void Fx(int n, float dur, Func<float, int, Seg?> f, int maxAnims = 16)
    {
        if (!_fxHooked) { _fxHooked = true; RegisterListener<Listeners.OnTick>(FxTick); RegisterListener<Listeners.OnMapStart>(_ => _fx.Clear()); }
        if (_fx.Count >= maxAnims || _beams + n > Math.Max(50, Config.MaxBeams)) return;
        var a = new FxAnim { B = new CBeam?[n], Start = Server.CurrentTime, Dur = dur, F = f };
        var owner = _killFxOwner;
        for (var i = 0; i < n; i++)
        {
            var b = Utilities.CreateEntityByName<CBeam>("beam");
            if (b == null || !b.IsValid) continue;
            var sg = f(0f, i) ?? new Seg(0, 0, -16000, 0, 0, -16000, Color.Black, 0f);
            b.Render = sg.C; b.Width = sg.W; b.EndWidth = sg.W;
            b.Teleport(new Vector(sg.X1, sg.Y1, sg.Z1), new QAngle(0, 0, 0), new Vector(0, 0, 0));
            b.EndPos.X = sg.X2; b.EndPos.Y = sg.Y2; b.EndPos.Z = sg.Z2;
            b.DispatchSpawn();
            if (owner != 0) _spectatorBeams[b] = owner;
            a.B[i] = b; _beams++;
        }
        _fx.Add(a);
    }

    private void FxTick()
    {
        if (_fx.Count == 0) return;
        var now = Server.CurrentTime;
        for (var k = _fx.Count - 1; k >= 0; k--)
        {
            var a = _fx[k];
            var t = (now - a.Start) / a.Dur;
            if (t >= 1f || t < 0f)
            {
                foreach (var b in a.B) { if (b == null) continue; _spectatorBeams.Remove(b); _beams = Math.Max(0, _beams - 1); if (b.IsValid) b.Remove(); }
                _fx.RemoveAt(k); continue;
            }
            for (var i = 0; i < a.B.Length; i++)
            {
                var b = a.B[i]; if (b is not { IsValid: true }) continue;
                Seg sg;
                try { sg = a.F(t, i) ?? new Seg(0, 0, -16000, 0, 0, -16000, Color.Black, 0f); } catch { continue; }
                b.Teleport(new Vector(sg.X1, sg.Y1, sg.Z1), null, null);
                b.EndPos.X = sg.X2; b.EndPos.Y = sg.Y2; b.EndPos.Z = sg.Z2;
                b.Render = sg.C; b.Width = sg.W; b.EndWidth = sg.W;
                Utilities.SetStateChanged(b, "CBeam", "m_vecEndPos");
                Utilities.SetStateChanged(b, "CBaseModelEntity", "m_clrRender");
                Utilities.SetStateChanged(b, "CBeam", "m_fWidth");
                Utilities.SetStateChanged(b, "CBeam", "m_fEndWidth");
            }
        }
    }

    private static Seg Ring(float x, float y, float z, float r, int i, int n, Color c, float w)
    {
        float a1 = MathF.Tau * i / n, a2 = MathF.Tau * (i + 1) / n;
        return new Seg(x + MathF.Cos(a1) * r, y + MathF.Sin(a1) * r, z, x + MathF.Cos(a2) * r, y + MathF.Sin(a2) * r, z, c, w);
    }

    private void KillEffect(string kind, float x, float y, float z)
    {
        var rnd = Random.Shared;
        Color white = Color.FromArgb(255, 255, 255, 255);
        switch (kind)
        {
            case "spark": // искры: брызги из груди разлетаются и падают по дуге, остывая от белого через золото к оранжевому
            {
                const float dur = 0.75f; float cz = z + 44f;
                var sp = Enumerable.Range(0, 16).Select(_ => { var (dx, dy, dz) = RandomDir(rnd); dz = MathF.Abs(dz) * 0.8f + 0.1f; var v = 110f + rnd.NextSingle() * 90f; return (vx: dx * v, vy: dy * v, vz: dz * v + 60f); }).ToArray();
                Color hot = Color.FromArgb(255, 255, 248, 220), gold = Color.FromArgb(255, 255, 196, 81), ember = Color.FromArgb(255, 255, 104, 36);
                Fx(18, dur, (t, i) =>
                {
                    var T = t * dur;
                    if (i >= 16) // вспышка в момент убийства
                    {
                        if (t > 0.16f) return null;
                        var k = 1f - t / 0.16f; var l = 10f + 8f * k; var ax = i == 16 ? 1f : 0f;
                        return new Seg(x - l * ax, y - l * (1 - ax), cz, x + l * ax, y + l * (1 - ax), cz, Fade(hot, k), 4f * k + 0.5f);
                    }
                    var q = sp[i]; float T0 = MathF.Max(0f, T - 0.035f);
                    (float, float, float) P(float tt) => (x + q.vx * tt, y + q.vy * tt, cz + q.vz * tt - 380f * tt * tt);
                    var (x1, y1, z1) = P(T0); var (x2, y2, z2) = P(T);
                    if (z2 < z + 1f) return null;
                    var c = t < 0.25f ? Mix(hot, gold, t / 0.25f) : Mix(gold, ember, (t - 0.25f) / 0.75f);
                    return new Seg(x1, y1, z1, x2, y2, z2, Fade(c, 1f - t * t), 1.5f * (1f - t * 0.5f));
                });
                break;
            }
            case "bolt": // разряд: молния бьёт с неба дважды (с коротким провалом), по земле расходится электрическое кольцо
            {
                const float dur = 0.7f; const int seg = 8;
                Color blue = Color.FromArgb(255, 70, 200, 255);
                var paths = Enumerable.Range(0, 2).Select(_ =>
                {
                    var pts = new (float X, float Y, float Z)[seg + 1];
                    for (var i = 0; i <= seg; i++) { var j = i == seg ? 0f : (i == 0 ? 30f : 22f); pts[i] = (x + (rnd.NextSingle() - 0.5f) * j * 2f, y + (rnd.NextSingle() - 0.5f) * j * 2f, z + 420f * (1f - (float)i / seg)); }
                    return pts;
                }).ToArray();
                Fx(seg * 2 + 14, dur, (t, i) =>
                {
                    if (i < seg * 2)
                    {
                        int v = t < 0.12f ? 0 : t < 0.2f ? -1 : t < 0.5f ? 1 : -1; // вспышка, провал, вторая вспышка, гаснет
                        if (v < 0) return null;
                        var k = v == 0 ? 1f : 1f - (t - 0.2f) / 0.3f * 0.6f;
                        var s = i % seg; var core = i >= seg; var pts = paths[v];
                        return new Seg(pts[s].X, pts[s].Y, pts[s].Z, pts[s + 1].X, pts[s + 1].Y, pts[s + 1].Z, core ? Fade(white, k) : Fade(blue, k), core ? 1.1f : 3.6f);
                    }
                    var r0 = (t - 0.12f) / 0.88f; if (r0 < 0f) return null;
                    var e = EaseOut(r0);
                    return Ring(x, y, z + 3f, 8f + 62f * e, i - seg * 2, 14, Fade(i % 2 == 0 ? blue : white, 1f - r0), 2f * (1f - r0 * 0.6f));
                });
                break;
            }
            case "conf": // конфетти: хлопушка выстреливает вверх, кусочки кувыркаются и плавно оседают
            {
                const float dur = 1.3f; const int n = 24;
                var p = Enumerable.Range(0, n).Select(_ => { var a = rnd.NextSingle() * MathF.Tau; var h = 50f + rnd.NextSingle() * 60f; return (vx: MathF.Cos(a) * h, vy: MathF.Sin(a) * h, vz: 190f + rnd.NextSingle() * 90f, spin: rnd.NextSingle() * MathF.Tau, rs: 8f + rnd.NextSingle() * 8f); }).ToArray();
                Fx(n, dur, (t, i) =>
                {
                    var q = p[i]; var T = t * dur;
                    var drag = (1f - MathF.Exp(-2.2f * T)) / 2.2f; // скорость гаснет — кусочки «парят»
                    float cx = x + q.vx * drag, cy = y + q.vy * drag, cz = z + 36f + q.vz * drag - 150f * T * T;
                    if (cz < z + 2f) return null;
                    var ang = q.spin + T * q.rs;
                    var c = Fade(Palette[i % Palette.Length], Env(t, 0.05f, 0.3f));
                    return new Seg(cx, cy, cz, cx + MathF.Cos(ang) * 4.5f, cy + MathF.Sin(ang) * 4.5f, cz + MathF.Sin(ang * 1.3f) * 2.5f, c, 2.6f);
                });
                break;
            }
            case "ring": // золотое кольцо: две ударные волны мягко расходятся по земле, из центра поднимается и тает столб света
            {
                const float dur = 0.9f;
                Color gold = Color.FromArgb(255, 245, 196, 81), pale = Color.FromArgb(255, 255, 238, 180);
                Fx(34, dur, (t, i) =>
                {
                    if (i < 32)
                    {
                        var w = i / 16; var r0 = (t - w * 0.18f) / 0.75f; if (r0 < 0f || r0 > 1f) return null;
                        var e = EaseOut(r0);
                        return Ring(x, y, z + 3f + w, 10f + 66f * e, i % 16, 16, Fade(Mix(pale, gold, e), MathF.Pow(1f - r0, 1.4f)), 2.8f - 1.6f * r0);
                    }
                    var h = 20f + 110f * EaseOut(t / 0.4f); var k = Env(t, 0.06f, 0.55f);
                    return i == 32 ? new Seg(x, y, z + 2f, x, y, z + h, Fade(gold, k), 4f * k + 0.5f) : new Seg(x, y, z + 2f, x, y, z + h, Fade(white, k), 1.1f);
                });
                break;
            }
            case "frost": // снежинка: шесть ледяных лучей прорастают по земле, на них распускаются веточки, сверху падает снег
            {
                const float dur = 1.2f; float gz = z + 3f;
                Color ice = Color.FromArgb(255, 125, 211, 252), pale = Color.FromArgb(255, 225, 245, 255);
                var flakes = Enumerable.Range(0, 10).Select(_ => (a: rnd.NextSingle() * MathF.Tau, r: 8f + rnd.NextSingle() * 44f, h: 60f + rnd.NextSingle() * 60f, ph: rnd.NextSingle() * 6f)).ToArray();
                Fx(6 + 12 + 10, dur, (t, i) =>
                {
                    var k = Env(t, 0f, 0.3f);
                    if (i < 6) // главные лучи
                    {
                        var a = i * MathF.PI / 3f; var r = 46f * EaseOut(t / 0.35f);
                        return new Seg(x, y, gz, x + MathF.Cos(a) * r, y + MathF.Sin(a) * r, gz, Fade(ice, k), 2.4f);
                    }
                    if (i < 18) // веточки: пара на каждом луче, раскрываются вслед за ним
                    {
                        var j = i - 6; var arm = j / 2; var sgn = j % 2 == 0 ? -1f : 1f;
                        var g = EaseOut((t - 0.18f) / 0.3f); if (g <= 0f) return null;
                        var a = arm * MathF.PI / 3f; float bx = x + MathF.Cos(a) * 28f, by = y + MathF.Sin(a) * 28f, b = a + sgn * 0.8f, l = 14f * g;
                        return new Seg(bx, by, gz, bx + MathF.Cos(b) * l, by + MathF.Sin(b) * l, gz, Fade(pale, k), 1.3f);
                    }
                    var q = flakes[i - 18]; var T = t * dur; float pz = z + q.h - 55f * T; if (pz < gz) return null;
                    float px = x + MathF.Cos(q.a) * q.r + MathF.Sin(T * 3f + q.ph) * 3f, py = y + MathF.Sin(q.a) * q.r;
                    return new Seg(px, py, pz, px, py, pz - 3f, Fade(white, Env(t, 0.1f, 0.25f)), 2.2f);
                });
                break;
            }
            case "fire": // пламя: языки огня колышутся и поднимаются от жёлтого у земли к красному сверху, вверх летят угольки
            {
                const float dur = 1.1f; const int tongues = 8, seg = 3;
                Color core = Color.FromArgb(255, 255, 230, 130), mid = Color.FromArgb(255, 255, 146, 40), top = Color.FromArgb(255, 220, 56, 28);
                var tg = Enumerable.Range(0, tongues).Select(i => (a: MathF.Tau * i / tongues + rnd.NextSingle() * 0.4f, r: 6f + rnd.NextSingle() * 12f, h: 60f + rnd.NextSingle() * 36f, ph: rnd.NextSingle() * 6f)).ToArray();
                var em = Enumerable.Range(0, 6).Select(_ => (a: rnd.NextSingle() * MathF.Tau, r: rnd.NextSingle() * 16f, d: rnd.NextSingle() * 0.4f, v: 90f + rnd.NextSingle() * 60f)).ToArray();
                Fx(tongues * seg + 6, dur, (t, i) =>
                {
                    var T = t * dur;
                    if (i < tongues * seg)
                    {
                        var q = tg[i / seg]; var s = i % seg;
                        var grow = EaseOut(t / 0.25f) * Env(t, 0f, 0.35f);
                        var flick = 0.85f + 0.15f * MathF.Sin(T * 14f + q.ph);
                        float bx = x + MathF.Cos(q.a) * q.r, by = y + MathF.Sin(q.a) * q.r, h = q.h * grow * flick;
                        (float, float, float) P(float u)
                        {
                            var sway = MathF.Sin(T * 7f + q.ph + u * 3f) * 6f * u;
                            return (bx + (x - bx) * u * 0.75f + MathF.Cos(q.a + 1.57f) * sway, by + (y - by) * u * 0.75f + MathF.Sin(q.a + 1.57f) * sway, z + 2f + h * u);
                        }
                        float u0 = (float)s / seg, u1 = (float)(s + 1) / seg;
                        var (x1, y1, z1) = P(u0); var (x2, y2, z2) = P(u1);
                        var c = u0 < 0.34f ? core : u0 < 0.67f ? mid : top;
                        return new Seg(x1, y1, z1, x2, y2, z2, Fade(c, Env(t, 0.08f, 0.3f)), 4.6f * (1f - u0 * 0.7f));
                    }
                    var e = em[i - tongues * seg]; var tt = T - e.d; if (tt < 0f) return null;
                    float ex = x + MathF.Cos(e.a) * e.r + MathF.Sin(tt * 5f) * 3f, ey = y + MathF.Sin(e.a) * e.r, ez = z + 30f + e.v * tt;
                    return new Seg(ex, ey, ez, ex, ey, ez + 4f, Fade(core, 1f - tt / (dur - e.d)), 1.4f);
                });
                break;
            }
            case "tornado": // вихрь: зелёная воронка закручивается, растёт вверх и рассеивается
            {
                const float dur = 1.2f; const int n = 10;
                Color lime = Color.FromArgb(255, 181, 232, 83), pale = Color.FromArgb(255, 226, 255, 186);
                Fx(n * 2 + 14, dur, (t, i) =>
                {
                    var T = t * dur; var k = Env(t, 0.1f, 0.3f);
                    if (i >= n * 2) return Ring(x, y, z + 3f, 24f + 10f * EaseOut(t), i - n * 2, 14, Fade(lime, k * 0.6f), 1.2f);
                    var arm = i / n; var s = i % n; var height = 150f * EaseOut(t / 0.5f); var phase = T * 9f + arm * MathF.PI;
                    (float, float, float) P(float u) { var ang = phase + u * MathF.Tau * 1.4f; var rad = 7f + u * 40f; return (x + MathF.Cos(ang) * rad, y + MathF.Sin(ang) * rad, z + 2f + u * height); }
                    float u0 = (float)s / n, u1 = (float)(s + 1) / n;
                    var (x1, y1, z1) = P(u0); var (x2, y2, z2) = P(u1);
                    return new Seg(x1, y1, z1, x2, y2, z2, Fade(arm == 0 ? lime : Mix(lime, pale, u0), k), arm == 0 ? 2.2f : 1.3f);
                });
                break;
            }
            case "star": // звезда: контур прочерчивается по земле, вспыхивает, мягко пульсирует и тает; в центре — столб света
            {
                const float dur = 1.2f; float gz = z + 3f;
                Color gold = Color.FromArgb(255, 255, 207, 64), pale = Color.FromArgb(255, 255, 244, 200);
                (float X, float Y) P(int i, float sc) { var a = -MathF.PI / 2f + i * MathF.PI / 5f; var r = (i % 2 == 0 ? 48f : 19f) * sc; return (x + MathF.Cos(a) * r, y + MathF.Sin(a) * r); }
                Fx(12, dur, (t, i) =>
                {
                    var k = Env(t, 0f, 0.3f);
                    if (i < 10)
                    {
                        var draw = Math.Clamp((t / 0.35f) * 10f - i, 0f, 1f); if (draw <= 0f) return null; // ребро дорисовывается по очереди
                        var sc = t < 0.35f ? 1f : 1f + 0.08f * MathF.Sin((t - 0.35f) * 18f);
                        var (ax, ay) = P(i, sc); var (bx, by) = P(i + 1, sc);
                        var flash = t is > 0.35f and < 0.45f ? Mix(white, gold, (t - 0.35f) / 0.1f) : gold;
                        return new Seg(ax, ay, gz, ax + (bx - ax) * draw, ay + (by - ay) * draw, gz, Fade(flash, k), 2.6f);
                    }
                    var p0 = (t - 0.35f) / 0.65f; if (p0 < 0f) return null;
                    var h = 30f + 90f * EaseOut(p0 / 0.4f); var kk = Env(p0, 0.1f, 0.5f);
                    return new Seg(x, y, gz, x, y, z + h, Fade(i == 10 ? pale : white, kk), i == 10 ? 3.6f * kk + 0.4f : 1f);
                });
                break;
            }
            case "rainbow": // радуга: дуга вырастает от одного края до другого, держится и тает
            {
                const float dur = 1.5f; const int seg = 8;
                Color[] rb = { Color.FromArgb(255, 255, 80, 80), Color.FromArgb(255, 255, 160, 60), Color.FromArgb(255, 255, 230, 80),
                               Color.FromArgb(255, 120, 230, 100), Color.FromArgb(255, 70, 170, 255), Color.FromArgb(255, 160, 100, 255) };
                var dir = rnd.NextSingle() * MathF.Tau; float ux = MathF.Cos(dir), uy = MathF.Sin(dir);
                Fx(seg * rb.Length, dur, (t, i) =>
                {
                    var band = i / seg; var s = i % seg;
                    var draw = Math.Clamp((t / 0.4f) * seg - s, 0f, 1f); if (draw <= 0f) return null;
                    var r = 64f - band * 5.5f;
                    float a1 = MathF.PI * s / seg, a2 = MathF.PI * (s + draw) / seg;
                    return new Seg(x + ux * MathF.Cos(a1) * r, y + uy * MathF.Cos(a1) * r, z + 3f + MathF.Sin(a1) * r,
                                   x + ux * MathF.Cos(a2) * r, y + uy * MathF.Cos(a2) * r, z + 3f + MathF.Sin(a2) * r, Fade(rb[band], Env(t, 0f, 0.3f)), 3f);
                });
                break;
            }
            case "nova": // сверхновая: свет стягивается в точку, затем взрывается лучами и ударной волной
            {
                const float dur = 1.0f; float cz = z + 40f;
                Color violet = Color.FromArgb(255, 200, 90, 255), pink = Color.FromArgb(255, 255, 90, 200);
                var dirs = Enumerable.Range(0, 18).Select(_ => RandomDir(rnd)).ToArray();
                Fx(12 + 18 + 16, dur, (t, i) =>
                {
                    if (i < 12) // стягивание
                    {
                        if (t > 0.22f) return null; var p0 = t / 0.22f;
                        return Ring(x, y, cz, 52f * (1f - EaseOut(p0)) + 4f, i, 12, Fade(i % 2 == 0 ? violet : pink, 0.4f + 0.6f * p0), 2.2f);
                    }
                    var b = (t - 0.22f) / 0.78f; if (b < 0f) return null;
                    var e = EaseOut(b); var k = MathF.Pow(1f - b, 1.3f);
                    if (i < 30)
                    {
                        var (dx, dy, dz) = dirs[i - 12]; float r1 = 6f + 70f * e, r2 = r1 + 14f * (1f - b) + 4f;
                        return new Seg(x + dx * r1, y + dy * r1, cz + dz * r1, x + dx * r2, y + dy * r2, cz + dz * r2, Fade((i % 3) switch { 0 => violet, 1 => pink, _ => white }, k), i % 3 == 2 ? 1f : 2.2f);
                    }
                    return Ring(x, y, cz, 8f + 80f * e, i - 30, 16, Fade(violet, k), 2.2f * (1f - b * 0.6f));
                });
                break;
            }
            case "storm": // снежная буря (эксклюзив Winter Ops): ледяная воронка вращается, вокруг кружит снег
            {
                const float dur = 1.4f; const int n = 8;
                Color[] cols = { Color.FromArgb(255, 159, 220, 255), Color.FromArgb(255, 94, 240, 200), Color.FromArgb(255, 232, 247, 255) };
                var flakes = Enumerable.Range(0, 12).Select(_ => (a: rnd.NextSingle() * MathF.Tau, r: 14f + rnd.NextSingle() * 44f, h: 15f + rnd.NextSingle() * 100f)).ToArray();
                Fx(n * 3 + 12, dur, (t, i) =>
                {
                    var T = t * dur; var k = Env(t, 0.08f, 0.3f);
                    if (i < n * 3)
                    {
                        var arm = i / n; var s = i % n; var height = 120f * EaseOut(t / 0.5f); var phase = T * 7f + arm * MathF.Tau / 3f;
                        (float, float, float) P(float u) { var ang = phase + u * MathF.Tau * 1.2f; var rad = 10f + u * 38f; return (x + MathF.Cos(ang) * rad, y + MathF.Sin(ang) * rad, z + 3f + u * height); }
                        float u0 = (float)s / n, u1 = (float)(s + 1) / n;
                        var (x1, y1, z1) = P(u0); var (x2, y2, z2) = P(u1);
                        return new Seg(x1, y1, z1, x2, y2, z2, Fade(cols[arm], k), 1.9f);
                    }
                    var q = flakes[i - n * 3]; float ang = q.a + T * 2.5f, pz = z + q.h - 20f * T; if (pz < z + 3f) return null;
                    float px = x + MathF.Cos(ang) * q.r, py = y + MathF.Sin(ang) * q.r;
                    return new Seg(px, py, pz, px + MathF.Cos(ang + 1.57f) * 3.5f, py + MathF.Sin(ang + 1.57f) * 3.5f, pz - 1.5f, Fade(white, k), 2f);
                });
                break;
            }
        }
    }

    private static (float, float, float) RandomDir(Random rnd)
    {
        var z = rnd.NextSingle() * 2f - 1f;
        var a = rnd.NextSingle() * MathF.Tau;
        var r = MathF.Sqrt(1f - z * z);
        return (MathF.Cos(a) * r, MathF.Sin(a) * r, z);
    }

    // --- след гранаты: каждые 7 тиков луч от прошлой точки до текущей; видят бросивший и наблюдающие за ним ---
    private void StartTrail(CBaseCSGrenadeProjectile g, Color c, ulong owner, string anim = "")
    {
        if (g.AbsOrigin is not { } o || _trails.Count >= 32) return;
        _trails.Add(new GrenadeTrail { G = g, C = c, Anim = anim, Owner = owner, X = o.X, Y = o.Y, Z = o.Z });
    }

    private void OnTick()
    {
        if (_trails.Count == 0 || ++_tick % 7 != 0) return;
        for (var i = _trails.Count - 1; i >= 0; i--)
        {
            var t = _trails[i];
            if (!t.G.IsValid || t.G.AbsOrigin is not { } o || ++t.Age > 95) { _trails.RemoveAt(i); continue; }
            float dx = o.X - t.X, dy = o.Y - t.Y, dz = o.Z - t.Z;
            if (dx * dx + dy * dy + dz * dz < 4f)
            {
                if (++t.Still > 8) _trails.RemoveAt(i); // граната легла — след больше не нужен
                continue;
            }
            t.Still = 0;
            var col = t.Anim.Length > 0 ? AnimColor(t.Anim, Server.CurrentTime) : t.C;
            Frame(0, t.Owner, () => Beam(t.X, t.Y, t.Z, o.X, o.Y, o.Z, col, t.Anim.Length > 0 ? 2.2f : 1.6f, t.Anim.Length > 0 ? 0.5f : 0.35f)); // след видят бросивший и наблюдающие за ним
            t.X = o.X; t.Y = o.Y; t.Z = o.Z;
        }
    }
}
