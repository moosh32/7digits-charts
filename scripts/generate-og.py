#!/usr/bin/env python3
"""Generate public/og-preview.png (1200x630) — deterministic 7-DIGITS social card."""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BG = (11, 14, 17)
PANEL = (17, 21, 26)
GRID = (30, 36, 45)
BORDER = (42, 50, 62)
TEXT = (230, 237, 243)
MUTED = (139, 148, 158)
ACCENT = (59, 130, 246)
UP = (34, 197, 94)
DOWN = (239, 68, 68)

def load_font(size, bold=False):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def load_mono(size, bold=False):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return load_font(size, bold)

img = Image.new("RGB", (W, H), BG)
draw = ImageDraw.Draw(img)

# Outer hairline frame & left accent bar
draw.rectangle([28, 28, W - 28, H - 28], fill=PANEL, outline=BORDER, width=2)
draw.rectangle([28, 28, 34, H - 28], fill=ACCENT)

# Right-side chart card background
cx0, cy0, cx1, cy1 = 560, 110, 1126, 518
draw.rectangle([cx0, cy0, cx1, cy1], fill=BG, outline=GRID, width=2)

# Grid lines inside chart
for i in range(1, 6):
    y = cy0 + int((cy1 - cy0) * i / 6)
    draw.line([(cx0 + 1, y), (cx1 - 1, y)], fill=GRID, width=1)
for i in range(1, 7):
    x = cx0 + int((cx1 - cx0) * i / 7)
    draw.line([(x, cy0 + 1), (x, cy1 - 1)], fill=GRID, width=1)

# Synthetic stylized brand candlesticks (decorative chart card artwork)
candles = []
price = 100.0
for i in range(36):
    drift = 1.9 if i > 8 else -0.6
    wave = math.sin(i * 0.52) * 3.8 + math.cos(i * 0.27) * 2.1
    o = price
    c = price + drift + wave
    h = max(o, c) + 2.4 + (i % 3) * 1.1
    l = min(o, c) - 2.0 - ((i + 1) % 3) * 0.9
    candles.append((o, h, l, c))
    price = c

lo = min(x[2] for x in candles) - 8
hi = max(x[1] for x in candles) + 10
def map_y(p):
    return int(cy1 - 44 - ((p - lo) / (hi - lo)) * (cy1 - cy0 - 76))

# Volume bars + candles
step = (cx1 - cx0 - 40) / len(candles)
ma_pts = []
closes = []
for i, (o, h, l, c) in enumerate(candles):
    x = int(cx0 + 20 + i * step + step * 0.5)
    col = UP if c >= o else DOWN
    # Volume bar
    vh = int(12 + (abs(c - o) * 3.4) + (i % 4) * 5)
    vol_col = (24, 92, 54) if c >= o else (115, 38, 42)
    draw.rectangle([x - 4, cy1 - 6 - vh, x + 4, cy1 - 6], fill=vol_col)
    # Wick & body
    draw.line([(x, map_y(h)), (x, map_y(l))], fill=col, width=2)
    y1, y2 = min(map_y(o), map_y(c)), max(map_y(o), map_y(c))
    if y2 - y1 < 3:
        y2 = y1 + 3
    draw.rectangle([x - 4, y1, x + 4, y2], fill=col)
    closes.append(c)
    win = closes[max(0, i - 6):i + 1]
    ma_pts.append((x, map_y(sum(win) / len(win))))

# Accent moving average curve
draw.line(ma_pts, fill=ACCENT, width=3)

# Brand label inside chart corner
f_mono_sm = load_mono(15, bold=True)
draw.text((cx0 + 18, cy0 + 14), "US EQUITIES · FULL UNIVERSE", fill=MUTED, font=f_mono_sm)

# Left typography
f_badge = load_mono(24, bold=True)
f_title = load_font(76, bold=True)
f_sub = load_font(27, bold=False)
f_meta = load_mono(15, bold=False)

draw.rounded_rectangle([76, 118, 150, 178], radius=10, fill=BG, outline=ACCENT, width=2)
draw.text((113, 148), "7D", fill=TEXT, font=f_badge, anchor="mm")

draw.text((76, 206), "7-DIGITS", fill=TEXT, font=f_title)
draw.text((76, 304), "Personal Trading Platform", fill=MUTED, font=f_sub)

# Feature chips
chips = ["Charts", "Breadth", "Themes", "Screener", "COT"]
px = 76
py = 374
f_chip = load_mono(16, bold=True)
for ch in chips:
    tw = draw.textbbox((0, 0), ch, font=f_chip)[2]
    draw.rounded_rectangle([px, py, px + tw + 24, py + 34], radius=6, fill=BG, outline=BORDER, width=1)
    draw.text((px + 12, py + 8), ch, fill=TEXT, font=f_chip)
    px += tw + 34

draw.line([(76, 468), (520, 468)], fill=GRID, width=2)
draw.text((76, 488), "EOD & on-demand bars · 5 themes · no broker", fill=MUTED, font=f_meta)

out = Path(__file__).resolve().parent.parent / "public" / "og-preview.png"
img.save(out, "PNG", optimize=True)
print(f"Saved {out} ({img.size[0]}x{img.size[1]}, {out.stat().st_size} bytes)")
