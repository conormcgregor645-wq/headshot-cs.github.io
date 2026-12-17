#!/usr/bin/env python3
"""Иконки меню сервера (tools/menu/icons/*.svg) для движка CS2.

Движок Panorama рисует SVG упрощённо: не понимает stroke (обводку) и fill="none" на корне — линии заливаются
чёрным, и перекраска wash-color их не берёт. Ещё он отбраковывает файл без пролога <?xml ?>, записанный в одну строку
или с <circle> (проверено на github.com/shmitzas/CustomHUD) — поэтому пишем по одному <path> на строку. Поэтому иконки задаём линиями (как обычно рисуют иконки),
а этот скрипт превращает каждую линию в залитые белые фигуры: отрезок — прямоугольник, стык и конец —
круглая «таблетка», окружность — кольцо. Без дуг (A) — их движок тоже не понимает.

Запуск: python3 tools/menu/gen-icons.py
"""
import math
import os
import re

W = 2.0  # толщина линии (в единицах 24×24)

# d-строки в стиле обычных линейных иконок 24×24; ("circle", cx, cy, r) — окружность-обводка; ("dot", cx, cy, r) — залитый круг
ICONS = {
    "cash": ["M3 6h18v12H3z", "M6 9v6M18 9v6", ("circle", 12, 12, 3)],
    "regen": ["M12 20C12 20 4 15.2 4 9.6C4 7.1 5.9 5.2 8.2 5.2C9.7 5.2 11.1 6 12 7.2C12.9 6 14.3 5.2 15.8 5.2C18.1 5.2 20 7.1 20 9.6C20 15.2 12 20 12 20Z", "M12 9.5v5M9.5 12h5"],
    "vamp": ["M12 3C12 3 18 9.4 18 14C18 17.3 15.3 20 12 20C8.7 20 6 17.3 6 14C6 9.4 12 3 12 3Z", "M9.5 14.5C9.5 15.9 10.6 17 12 17"],
    "plus": ["M12 5v14M5 12h14"],
    "crown": ["M3 18h18", "M4 8l4 4 4-7 4 7 4-4-1.5 10h-13z"],
    "cart": ["M3 4h2.5l2.2 10.5h10.6L20.5 7H7", ("dot", 9.5, 19, 1.6), ("dot", 17, 19, 1.6)],
    "tracer": ["M3 21L21 3M7 21l4-4M3 17l4-4M15 9l6-6"],
    "gren": [("circle", 11, 14, 6), "M11 8V5h3l2 2M16 4l2-1"],
    "dmg": ["M12 3v5M12 16v5M3 12h5M16 12h5", ("dot", 12, 12, 1.6)],
    "model": [("circle", 12, 6, 3), "M6 21v-5C6 12.7 8.7 10 12 10C15.3 10 18 12.7 18 16v5M9 21v-4M15 21v-4"],
    "boom": ["M12 2l2 6 6-3-3 6 5 2-6 2 2 6-6-3-3 5-1-6-6 1 4-5-4-4h6z"],
    "note": ["M9 18V5l11-2v13", ("circle", 6, 18, 3), ("circle", 17, 16, 3)],
    "rank": ["M4 20v-6M10 20V9M16 20v-7M22 20H2M16 4l2-1v5"],
    "trophy": ["M7 4h10v5C17 11.8 14.8 14 12 14C9.2 14 7 11.8 7 9z", "M7 6H4C4 8.2 5.3 10 7 10M17 6h3C20 8.2 18.7 10 17 10M12 14v3M9 17h6v4H9z"],
    "coin": [("circle", 12, 12, 9), "M9 8.5h6M12 8.5V16"],
    "target": [("circle", 12, 12, 9), ("circle", 12, 12, 5), ("dot", 12, 12, 1.4)],
    "star": ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"],
    "gun": ["M2 9h15l3-2h2v4h-4l-1 2h-4l-1 5H8l1-5H5L2 11z"],
    "fall": ["M12 3v12M7 10l5 5 5-5M4 20h16"],
    "flash": ["M2 12C5 7 8.5 5 12 5C15.5 5 19 7 22 12C19 17 15.5 19 12 19C8.5 19 5 17 2 12Z", ("circle", 12, 12, 3), "M4 4L20 20"],
    "bhop": ["M3 19C4.5 12 8.5 12 10 19M10 19C11.5 9 16.5 9 18 19M2 21h20", ("dot", 20.5, 6, 1.6)],
    "web": ["M12 3V21M3 12H21M5.6 5.6L18.4 18.4M18.4 5.6L5.6 18.4", ("circle", 12, 12, 4), ("circle", 12, 12, 8)],
    "shield": ["M12 3L20 6V12C20 16.5 16.5 20 12 21C7.5 20 4 16.5 4 12V6Z"],
    "syringe": ["M18 2L22 6M20 4L11 13M15 5L19 9M10 8L16 14L10 20L4 14Z M7 17L3 21"],
    "speed": ["M4 18C4 9.5 20 9.5 20 18M12 18L17 12", ("dot", 12, 18, 1.6)],
    "trail": ["M3 20C8 20 8 12 13 12C18 12 18 4 21 4", ("dot", 3, 20, 1.6), ("dot", 13, 12, 1.4)],
    "tag": ["M3 12V4H11L21 14L13 22Z", ("dot", 7.5, 8, 1.5)],
    "respawn": ["M20 12C20 16.4 16.4 20 12 20C7.6 20 4 16.4 4 12C4 7.6 7.6 4 12 4C15 4 17.6 5.6 19 8M19 3V8H14"],
    "kit": ["M4 20L10 14M14 4L20 10L16 14L10 8Z M8 16L6 18"],
    "heart": ["M12 20C12 20 4 15.2 4 9.6C4 7.1 5.9 5.2 8.2 5.2C9.7 5.2 11.1 6 12 7.2C12.9 6 14.3 5.2 15.8 5.2C18.1 5.2 20 7.1 20 9.6C20 15.2 12 20 12 20Z"],
    "check": ["M5 12.5l4.5 4.5L19 7.5"],
    "back": ["M15 5l-7 7 7 7"],
    "next": ["M9 5l7 7-7 7"],
    # меню 12.2026: иконки вкладок, «открыть», особые раунды, подвал
    "sliders": ["M3 6h4M12 6h9M3 17h10M18 17h3M7 3h5v6H7zM13 14h5v6h-5z"],
    "pad": ["M6 7h12C21 7 22 18 19 18C17 18 16 15 14 15h-4C8 15 7 18 5 18C2 18 3 7 6 7z", "M7 11h4M9 9v4", ("dot", 15, 11, 1.2), ("dot", 17.5, 10, 1.2)],
    "info": [("circle", 12, 12, 9), "M12 11v6", ("dot", 12, 7.5, 1.3)],
    "open": ["M7 17L17 7M8 7h9v9"],
    "bolt": ["M14 2L4 14h7l-1 8 10-13h-7z"],
    "clock": [("circle", 12, 12, 9), "M12 7v5l3 2"],
    "play": ["M7 4l12 8-12 8z"],
    "mouse": ["M7 9C7 6.2 9.2 4 12 4C14.8 4 17 6.2 17 9v6C17 17.8 14.8 20 12 20C9.2 20 7 17.8 7 15z", "M12 7v3"],
    "lock": ["M8 10V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7v3M5 10h14v11H5z", "M12 14v3"],
    "close": ["M6 6l12 12M18 6L6 18"],
}
WIDE = {"check": 3.2}


def tokens(d):
    for t in re.findall(r"[MmLlHhVvCcZz]|-?\d*\.?\d+(?:e-?\d+)?", d):
        yield t


def flatten(d):
    """d-строка -> список ломаных [(x,y)…], closed-флаг. Кривые C — по 12 точек."""
    out, cur, pts = [], (0.0, 0.0), None
    start = (0.0, 0.0)
    toks = list(tokens(d))
    i, cmd = 0, None

    def num():
        nonlocal i
        v = float(toks[i]); i += 1; return v

    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]; i += 1
            if cmd in "Zz":
                if pts:
                    pts.append(start); out.append(pts); pts = None
                cur = start
                continue
        rel = cmd.islower()
        c = cmd.upper()
        if c == "M":
            x, y = num(), num()
            if rel: x, y = cur[0] + x, cur[1] + y
            if pts and len(pts) > 1: out.append(pts)
            pts = [(x, y)]; cur = start = (x, y)
            cmd = "l" if rel else "L"
        elif c == "L":
            x, y = num(), num()
            if rel: x, y = cur[0] + x, cur[1] + y
            pts.append((x, y)); cur = (x, y)
        elif c == "H":
            x = num(); x = cur[0] + x if rel else x
            pts.append((x, cur[1])); cur = (x, cur[1])
        elif c == "V":
            y = num(); y = cur[1] + y if rel else y
            pts.append((cur[0], y)); cur = (cur[0], y)
        elif c == "C":
            a = [num() for _ in range(6)]
            if rel: a = [a[k] + cur[k % 2] for k in range(6)]
            p0, p1, p2, p3 = cur, (a[0], a[1]), (a[2], a[3]), (a[4], a[5])
            for s in range(1, 13):
                t = s / 12
                mt = 1 - t
                pts.append((mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0],
                            mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]))
            cur = p3
        else:
            raise ValueError(cmd)
    if pts and len(pts) > 1: out.append(pts)
    return out


def f(v):
    return f"{v:.3f}".rstrip("0").rstrip(".")


def poly(points):
    return "M" + " L".join(f"{f(x)} {f(y)}" for x, y in points) + " Z"


def disc(cx, cy, r, n=20):
    return poly([(cx + r * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n)) for k in range(n)])


def ring(cx, cy, r, w, n=40):
    ro, ri = r + w / 2, r - w / 2
    outer = [(cx + ro * math.cos(2 * math.pi * k / n), cy + ro * math.sin(2 * math.pi * k / n)) for k in range(n)]
    inner = [(cx + ri * math.cos(-2 * math.pi * k / n), cy + ri * math.sin(-2 * math.pi * k / n)) for k in range(n)]
    return poly(outer) + " " + poly(inner)


def stroke(line, w):
    parts = []
    h = w / 2
    for (x1, y1), (x2, y2) in zip(line, line[1:]):
        dx, dy = x2 - x1, y2 - y1
        ln = math.hypot(dx, dy)
        if ln < 1e-6: continue
        nx, ny = -dy / ln * h, dx / ln * h
        parts.append(poly([(x1 + nx, y1 + ny), (x2 + nx, y2 + ny), (x2 - nx, y2 - ny), (x1 - nx, y1 - ny)]))
    for x, y in line:
        parts.append(disc(x, y, h, 12))
    return parts


def build(name, items):
    w = WIDE.get(name, W)
    paths = []
    for it in items:
        if isinstance(it, tuple):
            kind, cx, cy, r = it
            if kind == "dot":
                paths.append(disc(cx, cy, r))
            else:
                # кольцо — обводка многоугольника из отдельных полос: не зависит от fill-rule
                n = 32
                pts = [(cx + r * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n)) for k in range(n + 1)]
                paths += stroke(pts, w)
        else:
            for line in flatten(it):
                paths += stroke(line, w)
    # игра принимает SVG только с прологом <?xml ?>, по одному элементу на строку и без <circle> / fill="none" на корне
    body = "\n".join(f'\t<path fill="#ffffff" d="{p}" />' for p in paths)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24">\n{body}\n</svg>\n'


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, "icons")
    os.makedirs(out, exist_ok=True)
    for name, items in ICONS.items():
        with open(os.path.join(out, name + ".svg"), "w") as fh:
            fh.write(build(name, items))
    print(f"иконок: {len(ICONS)} -> {out}")
