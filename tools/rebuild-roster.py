#!/usr/bin/env python3
"""
One-click Roster Pixel Sprite Rebuilder for prism-danmaku.

Reads raw character source images directly from:
  assets-src/characters/q/<id>.<ext>       (Q版 · 二头身)
  assets-src/characters/chibi/<id>.<ext>   (少女版)
  assets-src/characters/adult/<id>.<ext>   (成女版)

Converts every available image into a crisp 80x80 double-outline RGBA sprite in:
  apps/web/public/assets/sprites/roster/{q,chibi,adult}/

And regenerates:
  apps/web/public/assets/sprites/pixel-roster.json

Usage:
  python tools/rebuild-roster.py               # Rebuild all tiers
  python tools/rebuild-roster.py --tier chibi  # Rebuild only 少女版
  python tools/rebuild-roster.py --id seed     # Rebuild only Seedance across all tiers
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TOOL = ROOT / "tools" / "pixelize-sprite.py"
SHEET_TOOL = ROOT / "tools" / "pixelize-sheet.py"
SRC_ROOT = ROOT / "assets-src" / "characters"
SHEET_SRC_ROOT = ROOT / "assets-src" / "characters" / "sheets_transparent_2k"
SHEET_SRC_FALLBACK = ROOT / "assets-src" / "characters" / "sheets"
PREVIEW_ROOT = ROOT / "assets-src" / "characters" / "_previews"
OUT_ROOT = ROOT / "apps" / "web" / "public" / "assets" / "sprites" / "roster"
SHEET_OUT_ROOT = OUT_ROOT / "sheets"
PORTRAIT_OUT_ROOT = ROOT / "apps" / "web" / "public" / "assets" / "portraits" / "roster"
MANIFEST_PATH = ROOT / "apps" / "web" / "public" / "assets" / "sprites" / "pixel-roster.json"
DEFAULT_PLAYER_FALLBACK = ROOT / "apps" / "web" / "public" / "assets" / "sprites" / "player_whale_pixel.png"
DEFAULT_BOSS_FALLBACK = ROOT / "apps" / "web" / "public" / "assets" / "sprites" / "boss_dragon_pixel.png"

IMAGE_EXTS = (".png", ".webp", ".jpg", ".jpeg")

_PIXELIZE_MOD = None


def load_pixelize_mod():
    global _PIXELIZE_MOD
    if _PIXELIZE_MOD is None:
        spec = importlib.util.spec_from_file_location("pixelize_sprite", TOOL)
        assert spec and spec.loader
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _PIXELIZE_MOD = mod
    return _PIXELIZE_MOD


def build_portrait_webp(src: Path, out_webp: Path, cid: str, max_height: int = 680) -> str:
    """Export a clean transparent WebP portrait from the adult illustration for Cut-in & Gallery."""
    mod = load_pixelize_mod()
    im = Image.open(src)
    flags = SPECIAL_FLAGS.get(("adult", cid), [])
    bg_tol = 34
    if "--bg-tol" in flags:
        bg_tol = int(flags[flags.index("--bg-tol") + 1])
    clean_holes = False if "--no-clean-holes" in flags else mod.PRESETS.get(cid, {}).get("clean_holes", True)
    largest_cc = "--largest-cc" in flags

    if not mod.is_already_transparent(im):
        im = mod.crop_black_letterbox(im)
        # Sample border background color before removal for optional enclosed backdrop pocket cleanup
        rgb_ref = im.convert("RGB")
        rw, rh = rgb_ref.size
        rpx = rgb_ref.load()
        bg_sample = rpx[min(8, rw // 10), min(8, rh // 10)]
        rgba = mod.extract_clean_rgba(im, clean_inner_holes=clean_holes, bg_tol=bg_tol, keep_largest_cc=largest_cc)
        if cid == "doubao":
            # Clear trapped pale-blue studio background pockets between legs/arms
            w0, h0 = rgba.size
            px0 = rgba.load()
            for yy in range(int(h0 * 0.55), h0):
                for xx in range(w0):
                    r, g, b, a = px0[xx, yy]
                    if a > 0:
                        dist = abs(r - bg_sample[0]) + abs(g - bg_sample[1]) + abs(b - bg_sample[2])
                        if dist <= 65 and b >= r + 4:
                            px0[xx, yy] = (0, 0, 0, 0)
    else:
        rgba = im.convert("RGBA")
        alpha = rgba.getchannel("A")
        mask = alpha.point(lambda v: 255 if v >= 16 else 0)
        bbox = mask.getbbox() or rgba.getbbox()
        if bbox:
            rgba = rgba.crop(bbox)

    w, h = rgba.size
    if h > max_height:
        scale = max_height / h
        nw = max(1, int(round(w * scale)))
        nh = max_height
        rgba = rgba.resize((nw, nh), Image.Resampling.LANCZOS)

    out_webp.parent.mkdir(parents=True, exist_ok=True)
    rgba.save(out_webp, format="WEBP", quality=86, method=6)
    kb = out_webp.stat().st_size / 1024.0
    return f"portrait {cid}: {rgba.size[0]}x{rgba.size[1]} ({kb:.1f} KB) -> {out_webp.relative_to(ROOT)}"

CHARACTERS = [
    {"id": "deepseek", "name": "DeepSeek 鲸鱼娘",     "ox": 0.0, "oy": 0.0, "aft": 0x5fd2ff, "core": 0xe0f7ff, "rim": 0x4ec0ff},
    {"id": "gpt",      "name": "GPT 白紫龙娘",        "ox": 0.0, "oy": 0.0, "aft": 0xd4a5ff, "core": 0xfaf0ff, "rim": 0xc38aff},
    {"id": "claude",   "name": "Claude 橘发娘",       "ox": 0.0, "oy": 0.0, "aft": 0xffab70, "core": 0xfff3e6, "rim": 0xff944d},
    {"id": "gemini",   "name": "Gemini 紫发猫耳",     "ox": 0.0, "oy": 0.0, "aft": 0xb596ff, "core": 0xf3e8ff, "rim": 0x9f7aea},
    {"id": "qwen",     "name": "千问 Qwen 执扇娘",    "ox": 0.0, "oy": 0.0, "aft": 0x9a8cff, "core": 0xede9fe, "rim": 0x7c6cff},
    {"id": "kimi",     "name": "Kimi 月夜笛娘",       "ox": 0.0, "oy": 0.0, "aft": 0x9ec5ff, "core": 0xeff6ff, "rim": 0x60a5fa},
    {"id": "doubao",   "name": "豆包",                "ox": 0.0, "oy": 0.0, "aft": 0xffe066, "core": 0xfffbeb, "rim": 0xfacc15},
    {"id": "grok",     "name": "Grok 战斧吸血鬼",     "ox": 0.0, "oy": 0.0, "aft": 0xff6b8b, "core": 0xffe4e6, "rim": 0xf43f5e},
    {"id": "glm",      "name": "智谱 GLM 阔耳狐娘",   "ox": 0.0, "oy": 0.0, "aft": 0xa5b4fc, "core": 0xeef2ff, "rim": 0x818cf8},
    {"id": "minimax",  "name": "MiniMax 记者海螺娘",  "ox": 0.0, "oy": 0.0, "aft": 0xff7e88, "core": 0xffe4e6, "rim": 0xfb7185},
    {"id": "mimo",     "name": "小米 MiMo 兔娘",      "ox": 0.0, "oy": 0.0, "aft": 0xff9e58, "core": 0xfff7ed, "rim": 0xf97316},
    {"id": "seed",     "name": "Seedance 紫发科技娘", "ox": 0.0, "oy": 0.0, "aft": 0x88d4ff, "core": 0xe0f2fe, "rim": 0x38bdf8},
    {"id": "mistral",  "name": "Mistral 法棍猫猫",    "ox": 0.0, "oy": 0.0, "aft": 0xff9e5e, "core": 0xfff7ed, "rim": 0xfb923c},
    {"id": "llama",    "name": "Llama 羊驼娘",        "ox": 0.0, "oy": 0.0, "aft": 0xdbeafe, "core": 0xf8fafc, "rim": 0x93c5fd},
    {"id": "hunyuan",  "name": "混元 Hunyuan 娘",     "ox": 0.0, "oy": 0.0, "aft": 0xff7a8a, "core": 0xfff1f2, "rim": 0xf43f5e},
    {"id": "longcat",  "name": "美团 LongCat 龙猫",   "ox": 0.0, "oy": 0.0, "aft": 0xfde047, "core": 0xfefce8, "rim": 0xeab308},
    {"id": "stepfun",  "name": "阶跃星辰 StepFun",    "ox": 0.0, "oy": 0.0, "aft": 0x67e8f9, "core": 0xecfeff, "rim": 0x06b6d4},
    {"id": "ernie",    "name": "文心一言 ERNIE",      "ox": 0.0, "oy": 0.0, "aft": 0x60a5fa, "core": 0xeff6ff, "rim": 0x2563eb},
]

# Optional per-(tier, id) conversion tuning flags (empty by default now that all 54 sources
# are clean transparent frame-0 PNGs extracted from sheets_transparent_2k/)
SPECIAL_FLAGS: dict[tuple[str, str], list[str]] = {}

# Animated sprite sheet geometry: 96x96 padded cells preserving crisp 74px sprite density
# so torso-core anchoring has ~11px breathing room on every side without edge clamping!
SHEET_CELL_PX = 96
SHEET_CONTENT_PX = 74

# Optional per-(tier, id) manual fine-tuning (dx, dy) in cell pixels applied on top of torso-core anchor
# Positive dy shifts sprite DOWN (hitbox moves UP); negative dy shifts sprite UP (hitbox moves DOWN).
SHEET_ANCHOR_TWEAKS: dict[tuple[str, str], tuple[float, float]] = {
    ("chibi", "qwen"): (0.0, -4.0),
    ("q", "claude"): (0.0, -2.0),
    ("q", "gemini"): (0.0, -2.0),
    ("q", "seed"): (0.0, -2.0),
    ("adult", "mimo"): (0.0, 2.0),
}


def find_source(tier: str, cid: str) -> Path | None:
    folder = SRC_ROOT / tier
    if not folder.exists():
        return None
    for ext in IMAGE_EXTS:
        candidate = folder / f"{cid}{ext}"
        if candidate.exists():
            return candidate
    return None


def find_sheet_source(tier: str, cid: str) -> Path | None:
    for base in (SHEET_SRC_ROOT, SHEET_SRC_FALLBACK):
        folder = base / tier
        if not folder.exists():
            continue
        for ext in IMAGE_EXTS:
            candidate = folder / f"{cid}{ext}"
            if candidate.exists():
                return candidate
    return None


def rebuild_showcase_previews() -> None:
    """Regenerate dark-bg QA showcase grids for all 3 tiers (both static sprites & 8-frame sheets)."""
    from PIL import ImageDraw

    tier_meta = [
        ("q", "roster_q_showcase.png", "sheets_q_showcase.png"),
        ("chibi", "roster_maiden_showcase.png", "sheets_maiden_showcase.png"),
        ("adult", "roster_adult_showcase.png", "sheets_adult_showcase.png"),
    ]
    PREVIEW_ROOT.mkdir(parents=True, exist_ok=True)

    for tier, static_name, sheet_name in tier_meta:
        # 1) Static sprite showcase (6 cols x 3 rows, 2x zoom + 1x corner preview)
        cols, rows = 6, 3
        cell_w, cell_h = 264, 276
        header_h = 40
        canvas = Image.new("RGB", (cols * cell_w + 6, rows * cell_h + header_h), (12, 17, 34))
        draw = ImageDraw.Draw(canvas)
        draw.text((16, 12), f"Roster Static Sprites ({tier}) - 18 / 18 (from sheets_transparent_2k frame 0)", fill=(215, 232, 255))

        for idx, ch in enumerate(CHARACTERS):
            cid = ch["id"]
            r, c = divmod(idx, cols)
            x0, y0 = 3 + c * cell_w, header_h + r * cell_h
            draw.rectangle((x0, y0, x0 + cell_w - 2, y0 + cell_h - 2), outline=(36, 48, 82), width=1)
            draw.text((x0 + 10, y0 + 8), f"{idx + 1:02d}. {cid}", fill=(168, 206, 255))
            sp = OUT_ROOT / tier / f"{cid}_{tier}.png"
            if sp.exists():
                im = Image.open(sp).convert("RGBA")
                big = im.resize((160, 160), Image.Resampling.NEAREST)
                canvas.paste(big, (x0 + 16, y0 + 48), big)
                canvas.paste(im, (x0 + 174, y0 + 180), im)
        canvas.save(PREVIEW_ROOT / static_name, format="PNG", optimize=True)

        # 2) Animated sheet showcase (3 cols x 6 rows showing Idle frame 0 + Bank-left frame 6)
        scols, srows = 3, 6
        scw, sch = 360, 196
        scanvas = Image.new("RGBA", (scols * scw, srows * sch), (12, 17, 34, 255))
        sdraw = ImageDraw.Draw(scanvas)
        qa_canvas = Image.new("RGBA", (scols * scw, srows * sch), (10, 14, 28, 255))
        qdraw = ImageDraw.Draw(qa_canvas)
        tile_sz = 160
        for idx, ch in enumerate(CHARACTERS):
            cid = ch["id"]
            r, c = divmod(idx, scols)
            x0, y0 = c * scw, r * sch
            sdraw.text((x0 + 8, y0 + 4), f"{cid} ({tier})", fill=(176, 204, 240, 255))
            qdraw.rectangle((x0, y0, x0 + scw - 1, y0 + sch - 1), outline=(28, 40, 68, 255), width=1)
            qdraw.text((x0 + 8, y0 + 4), f"{cid} ({tier})  [idle | bank-L]", fill=(176, 204, 240, 255))
            sh = SHEET_OUT_ROOT / tier / f"{cid}_{tier}_sheet.png"
            if sh.exists():
                sim = Image.open(sh).convert("RGBA")
                cw = sim.width // 4
                ch_px = sim.height // 2
                f0 = sim.crop((0, 0, cw, ch_px)).resize((tile_sz, tile_sz), Image.Resampling.NEAREST)
                f6 = sim.crop((2 * cw, ch_px, 3 * cw, 2 * ch_px)).resize((tile_sz, tile_sz), Image.Resampling.NEAREST)
                scanvas.alpha_composite(f0, (x0 + 12, y0 + 26))
                scanvas.alpha_composite(f6, (x0 + 186, y0 + 26))

                # QA overlay: concentric magic circle (exact scale) + sprite + red hitbox orb
                rim_hex = ch["rim"]
                rim_col = ((rim_hex >> 16) & 0xff, (rim_hex >> 8) & 0xff, rim_hex & 0xff, 120)
                mc_r = int(round(tile_sz * (76.0 / (104.0 * (cw / 80.0)))))
                hb_r = max(3, int(round(tile_sz * (7.04 / (104.0 * (cw / 80.0))))))
                core_r = max(2, int(round(hb_r * 0.52)))
                for dx_tile, fr_im in ((12, f0), (186, f6)):
                    cx = x0 + dx_tile + tile_sz // 2
                    cy = y0 + 26 + tile_sz // 2
                    qdraw.ellipse((cx - mc_r, cy - mc_r, cx + mc_r, cy + mc_r), outline=rim_col, width=2)
                    qdraw.line((cx - 10, cy, cx + 10, cy), fill=(120, 210, 255, 80), width=1)
                    qdraw.line((cx, cy - 10, cx, cy + 10), fill=(120, 210, 255, 80), width=1)
                    qa_canvas.alpha_composite(fr_im, (x0 + dx_tile, y0 + 26))
                    qdraw.ellipse((cx - hb_r, cy - hb_r, cx + hb_r, cy + hb_r), fill=(255, 46, 99, 235), outline=(255, 190, 210, 255), width=1)
                    qdraw.ellipse((cx - core_r, cy - core_r, cx + core_r, cy + core_r), fill=(255, 255, 255, 255))
        scanvas.save(PREVIEW_ROOT / sheet_name, format="PNG", optimize=True)
        qa_name = sheet_name.replace("sheets_", "hitbox_qa_")
        qa_canvas.save(PREVIEW_ROOT / qa_name, format="PNG", optimize=True)
    print(f"[prev ] Regenerated showcase & hitbox QA previews in {PREVIEW_ROOT.relative_to(ROOT)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Rebuild pixel sprite roster, animated sheets & transparent Cut-in portraits")
    parser.add_argument("--tier", choices=["q", "chibi", "adult", "portraits", "sheets"], default=None, help="Rebuild only one tier, portraits, or sheets")
    parser.add_argument("--id", dest="only_id", default=None, help="Rebuild only one character id")
    args = parser.parse_args()

    tiers_to_run = [args.tier] if args.tier in ("q", "chibi", "adult") else ([] if args.tier in ("portraits", "sheets") else ["q", "chibi", "adult"])
    build_portraits = args.tier in (None, "portraits")
    build_sheets = args.tier in (None, "sheets")
    counts = {"q": 0, "chibi": 0, "adult": 0, "portraits": 0, "sheets": 0}
    manifest_chars = []

    # Per-character animated sheet hole-cleanup policy to guarantee 100% inter-frame consistency (zero flicker!):
    # - grok: dark-clad gothic vampire with battle-axe cutouts -> aggressive-holes cleans all 8/8 frames identically
    # - white-haired / white-outfit characters -> --no-clean-holes so no clothing/hair/ribbon can ever flicker
    SHEET_FLAGS_BY_ID: dict[str, list[str]] = {
        "grok":     ["--aggressive-holes"],
        "mimo":     ["--no-clean-holes"],
        "gpt":      ["--no-clean-holes"],
        "kimi":     ["--no-clean-holes"],
        "llama":    ["--no-clean-holes"],
        "doubao":   ["--no-clean-holes"],
        "hunyuan":  ["--no-clean-holes"],
        "glm":      ["--no-clean-holes"],
        "longcat":  ["--no-clean-holes"],
        "minimax":  ["--no-clean-holes"],
        "mistral":  ["--no-clean-holes"],
        "qwen":     ["--no-clean-holes"],
        "seed":     ["--no-clean-holes"],
        "claude":   ["--no-clean-holes"],
    }

    # Pre-run animated sheet builds in parallel across CPU cores (fast 54-sheet batch!)
    if build_sheets:
        sheet_jobs: list[tuple[str, str, list[str]]] = []
        for ch in CHARACTERS:
            cid = ch["id"]
            if args.only_id is not None and args.only_id != cid:
                continue
            for tier in ("q", "chibi", "adult"):
                sheet_src = find_sheet_source(tier, cid)
                sheet_out = SHEET_OUT_ROOT / tier / f"{cid}_{tier}_sheet.png"
                if sheet_src is not None:
                    dx, dy = SHEET_ANCHOR_TWEAKS.get((tier, cid), (0.0, 0.0))
                    cmd = [
                        sys.executable, str(SHEET_TOOL), str(sheet_src), str(sheet_out),
                        "--preset", cid,
                        "--tier", tier,
                        "--size", str(SHEET_CELL_PX),
                        "--content-size", str(SHEET_CONTENT_PX),
                        "--colors", "24",
                    ] + SHEET_FLAGS_BY_ID.get(cid, [])
                    if dx != 0.0:
                        cmd += ["--anchor-dx", str(dx)]
                    if dy != 0.0:
                        cmd += ["--anchor-dy", str(dy)]
                    sheet_jobs.append((tier, cid, cmd))
        if sheet_jobs:
            workers = min(8, max(1, os.cpu_count() or 4))
            with ThreadPoolExecutor(max_workers=workers) as ex:
                fut_map = {ex.submit(subprocess.run, cmd, capture_output=True, text=True): (tier, cid) for tier, cid, cmd in sheet_jobs}
                for fut in as_completed(fut_map):
                    tier, cid = fut_map[fut]
                    res = fut.result()
                    if res.returncode != 0:
                        print(f"ERROR [sheet/{tier}/{cid}]: {res.stderr}", file=sys.stderr)
                        sys.exit(1)
                    print(f"[sheet/{tier:5s}] {res.stdout.strip()}")

    for ch in CHARACTERS:
        cid = ch["id"]
        variants: dict[str, str] = {}
        sheets: dict[str, str] = {}
        for tier in ("q", "chibi", "adult"):
            src = find_source(tier, cid)
            out_png = OUT_ROOT / tier / f"{cid}_{tier}.png"
            if src is not None:
                should_build = (tier in tiers_to_run) and (args.only_id is None or args.only_id == cid)
                if should_build:
                    cmd = [
                        sys.executable, str(TOOL), str(src), str(out_png),
                        "--preset", cid, "--size", "80", "--colors", "24",
                    ] + SPECIAL_FLAGS.get((tier, cid), [])
                    res = subprocess.run(cmd, capture_output=True, text=True)
                    if res.returncode != 0:
                        print(f"ERROR [{tier}/{cid}]: {res.stderr}", file=sys.stderr)
                        sys.exit(1)
                    print(f"[{tier:5s}] {res.stdout.strip()}")
                if out_png.exists():
                    variants[tier] = f"/assets/sprites/roster/{tier}/{cid}_{tier}.png"
                    counts[tier] += 1
            elif out_png.exists():
                variants[tier] = f"/assets/sprites/roster/{tier}/{cid}_{tier}.png"
                counts[tier] += 1

            sheet_out = SHEET_OUT_ROOT / tier / f"{cid}_{tier}_sheet.png"
            if sheet_out.exists():
                sheets[tier] = f"/assets/sprites/roster/sheets/{tier}/{cid}_{tier}_sheet.png"
                counts["sheets"] += 1

        adult_src = find_source("adult", cid)
        portrait_out = PORTRAIT_OUT_ROOT / f"{cid}.webp"
        portrait_url = ""
        tier_portraits: dict[str, str] = {}
        for tier in ("q", "chibi", "adult"):
            t_src = find_source(tier, cid)
            t_port_out = PORTRAIT_OUT_ROOT / tier / f"{cid}.webp"
            if t_src is not None and build_portraits and (args.only_id is None or args.only_id == cid):
                msg = build_portrait_webp(t_src, t_port_out, cid)
                print(f"[port/{tier:5s}] {msg}")
            if t_port_out.exists():
                tier_portraits[tier] = f"/assets/portraits/roster/{tier}/{cid}.webp"
        if adult_src is not None and build_portraits and (args.only_id is None or args.only_id == cid):
            msg = build_portrait_webp(adult_src, portrait_out, cid)
            print(f"[port ] {msg}")
        if portrait_out.exists():
            portrait_url = f"/assets/portraits/roster/{cid}.webp"
            counts["portraits"] += 1

        default_tier = "q" if "q" in variants else ("chibi" if "chibi" in variants else "adult")
        entry_obj = {
            "id": cid,
            "name": ch["name"],
            "sprite": variants[default_tier],
            "portrait": portrait_url,
            "portraits": tier_portraits,
            "defaultTier": default_tier,
            "variants": variants,
            "sizePx": 80,
            "pixelArt": True,
            "visualOffsetX": ch["ox"],
            "visualOffsetY": ch["oy"],
            "breathScaleAmp": 0.025,
            "breathFreqRad": 4.4,
            "afterimageHex": ch["aft"],
            "afterimageAlpha": 1.0,
            "magicCircleRadius": 76,
            "magicCircleCoreHex": ch["core"],
            "magicCircleRimHex": ch["rim"],
        }
        if sheets:
            entry_obj["sheets"] = sheets
            entry_obj["sheetGrid"] = [4, 2]
            entry_obj["sheetCellPx"] = SHEET_CELL_PX
        manifest_chars.append(entry_obj)

    manifest = {
        "schemaVersion": 3,
        "spriteSizePx": 80,
        "sheetCellPx": SHEET_CELL_PX,
        "tiers": {
            "q":     {"label": "Q版（二头身）", "count": counts["q"]},
            "chibi": {"label": "少女版", "count": counts["chibi"]},
            "adult": {"label": "成女版（正常比例）", "count": counts["adult"]},
        },
        "portraitCount": counts["portraits"],
        "sheetCount": counts["sheets"],
        "characters": manifest_chars,
    }
    # Sync default fallback textures (player_whale_pixel.png / boss_dragon_pixel.png)
    import shutil
    deepseek_q = OUT_ROOT / "q" / "deepseek_q.png"
    gpt_q = OUT_ROOT / "q" / "gpt_q.png"
    if deepseek_q.exists() and (args.only_id in (None, "deepseek")) and (args.tier in (None, "q")):
        shutil.copyfile(deepseek_q, DEFAULT_PLAYER_FALLBACK)
    if gpt_q.exists() and (args.only_id in (None, "gpt")) and (args.tier in (None, "q")):
        shutil.copyfile(gpt_q, DEFAULT_BOSS_FALLBACK)

    if (args.tier is None or args.tier == "sheets") and args.only_id is None:
        rebuild_showcase_previews()

    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nManifest updated -> {MANIFEST_PATH} (Q={counts['q']}, 少女={counts['chibi']}, 成女={counts['adult']}, 立绘={counts['portraits']}, 动态表={counts['sheets']})")


if __name__ == "__main__":
    main()
