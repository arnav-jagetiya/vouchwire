import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "visual-artifacts").resolve()
SHEETS_DIR = OUT_DIR / "sheets"
SHEETS_DIR.mkdir(parents=True, exist_ok=True)

manifest = json.loads((OUT_DIR / "capture-manifest.json").read_text(encoding="utf-8"))
records = manifest["records"]

THEMES = ["solar-ember", "abyssal-aurora", "glacier"]
VIEWPORTS = ["desktop", "tablet", "mobile"]
COMPARE_SLUGS = [
    "landing",
    "login",
    "console",
    "workspaces",
    "application-console",
    "inspector",
    "settings",
    "playground",
    "docs",
    "evidence",
    "architecture",
    "proto-conduit-3d",
]

def load_font(size: int, bold: bool = False):
    candidates = [
        r"C:\Windows\Fonts\segoeui.ttf" if not bold else r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arial.ttf" if not bold else r"C:\Windows\Fonts\arialbd.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

F_TITLE = load_font(32, bold=True)
F_SUB = load_font(18)
F_LABEL = load_font(16, bold=True)

def build_grid_sheet(items, title, subtitle, out_path, cols=3, thumb_w=640):
    if not items:
        return
    with Image.open(OUT_DIR / items[0]["file"]) as sample:
        sw, sh = sample.size
    thumb_h = round(thumb_w * (sh / sw))
    pad = 28
    gap = 20
    card_label_h = 42
    header_h = 84
    rows = (len(items) + cols - 1) // cols
    card_h = thumb_h + card_label_h
    w = pad * 2 + cols * thumb_w + (cols - 1) * gap
    h = pad * 2 + header_h + rows * card_h + (rows - 1) * gap

    canvas = Image.new("RGB", (w, h), (17, 13, 11))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, pad), title, fill=(245, 239, 230), font=F_TITLE)
    draw.text((pad, pad + 42), subtitle, fill=(184, 168, 152), font=F_SUB)

    for idx, rec in enumerate(items):
        r = idx // cols
        c = idx % cols
        x = pad + c * (thumb_w + gap)
        y = pad + header_h + r * (card_h + gap)
        draw.rounded_rectangle([x, y, x + thumb_w, y + card_h], radius=10, fill=(28, 21, 18), outline=(74, 53, 41), width=2)
        with Image.open(OUT_DIR / rec["file"]) as im:
            im_rgb = im.convert("RGB").resize((thumb_w - 4, thumb_h - 4), Image.Resampling.LANCZOS)
            canvas.paste(im_rgb, (x + 2, y + 2))
        overflow_note = "OK" if rec["overflowX"] <= 1 else f"OVERFLOW +{rec['overflowX']}px"
        draw.text(
            (x + 12, y + thumb_h + 10),
            f"{rec['route']}  ·  {rec['theme']}  ·  {rec['viewport']} ({overflow_note})",
            fill=(245, 239, 230),
            font=F_LABEL,
        )
    canvas.save(out_path, optimize=True)

generated_sheets = []

# 1. Viewport + Theme sheets (split 14 routes into 2 readable sheets of 7 routes each)
for vp in VIEWPORTS:
    cols = 3 if vp == "desktop" else (3 if vp == "tablet" else 4)
    thumb_w = 560 if vp == "desktop" else (420 if vp == "tablet" else 300)
    for theme in THEMES:
        subset = [r for r in records if r["viewport"] == vp and r["theme"] == theme]
        for part_idx, chunk in enumerate([subset[:7], subset[7:]], start=1):
            if not chunk:
                continue
            fname = f"sheet-{vp}-{theme}-part{part_idx}.png"
            build_grid_sheet(
                chunk,
                f"VOUCHWIRE · {vp.upper()} · {theme.upper()} (Part {part_idx}/2)",
                f"Full route inventory captures at {chunk[0]['width']}x{chunk[0]['height']}",
                SHEETS_DIR / fname,
                cols=cols,
                thumb_w=thumb_w,
            )
            generated_sheets.append(("Viewport+Theme", fname, f"{vp} / {theme} (routes {1 if part_idx == 1 else 8}-{7 if part_idx == 1 else len(subset)})"))

# 2. Side-by-side Theme Comparison sheets for major routes (Desktop)
for slug in COMPARE_SLUGS:
    subset = [
        next(r for r in records if r["slug"] == slug and r["viewport"] == "desktop" and r["theme"] == t)
        for t in THEMES
        if any(r["slug"] == slug and r["viewport"] == "desktop" and r["theme"] == t for r in records)
    ]
    if len(subset) == 3:
        fname = f"compare-desktop-{slug}.png"
        build_grid_sheet(
            subset,
            f"THEME COMPARISON · {subset[0]['route']} (1440x900)",
            "Solar Ember (Default)  |  Abyssal Aurora  |  Glacier",
            SHEETS_DIR / fname,
            cols=3,
            thumb_w=640,
        )
        generated_sheets.append(("Theme Comparison", fname, f"Desktop 3-theme comparison for {subset[0]['route']}"))

# 3. Index README.md
lines = [
    "# Vouchwire Visual Audit Contact Sheets",
    "",
    f"- **Total full-resolution screenshots:** {manifest['totalShots']} (`screenshots/`)",
    f"- **Overflow failures (`scrollWidth > innerWidth + 1`):** {manifest['overflowFailures']}",
    f"- **Contact sheets generated:** {len(generated_sheets)} (`sheets/`)",
    "",
    "| Category | Sheet File | Coverage |",
    "| :--- | :--- | :--- |",
]
for cat, fname, cov in generated_sheets:
    lines.append(f"| {cat} | `sheets/{fname}` | {cov} |")

(OUT_DIR / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"CONTACT_SHEETS_BUILT: {len(generated_sheets)} sheets in {SHEETS_DIR}")
