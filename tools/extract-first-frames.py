#!/usr/bin/env python3
"""
Extract frame 0 (top-left idle neutral pose) from every 4x2 transparent 2K sprite sheet
under assets-src/characters/sheets_transparent_2k/{q,chibi,adult}/ and save clean RGBA PNGs
into assets-src/characters/{q,chibi,adult}/<id>.png.

Usage:
  python tools/extract-first-frames.py
  python tools/extract-first-frames.py --tier adult
  python tools/extract-first-frames.py --id deepseek
"""

import argparse
import importlib.util
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CHAR_ROOT = ROOT / "assets-src" / "characters"
SHEET_ROOT = CHAR_ROOT / "sheets_transparent_2k"
PIXELIZE_TOOL = ROOT / "tools" / "pixelize-sprite.py"
SHEET_TOOL = ROOT / "tools" / "pixelize-sheet.py"

TIERS = ("q", "chibi", "adult")
MARGIN_PX = 8
ALPHA_BBOX_THRESHOLD = 16


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def crop_frame_zero(sheet_path: Path, ps_mod, psh_mod, margin: int = MARGIN_PX) -> Image.Image:
    im = Image.open(sheet_path).convert("RGBA")
    cells = psh_mod.slice_grid_cells(im, 4, 2, ps_mod)
    if len(cells) != 8:
        raise RuntimeError(f"Expected 8 cells in {sheet_path}, got {len(cells)}")

    frame0 = cells[0][0].convert("RGBA")
    alpha = frame0.getchannel("A")
    mask = alpha.point(lambda v: 255 if v >= ALPHA_BBOX_THRESHOLD else 0)
    bbox = mask.getbbox() or frame0.getbbox()
    if bbox is None:
        raise RuntimeError(f"Frame 0 is completely empty in {sheet_path}")

    cropped = frame0.crop(bbox)
    cw, ch = cropped.size
    canvas = Image.new("RGBA", (cw + margin * 2, ch + margin * 2), (0, 0, 0, 0))
    canvas.paste(cropped, (margin, margin))
    return canvas


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract frame 0 from sheets_transparent_2k into q/chibi/adult PNGs")
    parser.add_argument("--tier", choices=list(TIERS), default=None, help="Extract only one tier")
    parser.add_argument("--id", dest="only_id", default=None, help="Extract only one character id")
    args = parser.parse_args()

    ps_mod = load_module("pixelize_sprite", PIXELIZE_TOOL)
    psh_mod = load_module("pixelize_sheet", SHEET_TOOL)

    tiers = (args.tier,) if args.tier else TIERS
    count = 0
    for tier in tiers:
        src_dir = SHEET_ROOT / tier
        dst_dir = CHAR_ROOT / tier
        dst_dir.mkdir(parents=True, exist_ok=True)
        for src in sorted(src_dir.glob("*.png")):
            cid = src.stem
            if args.only_id and cid != args.only_id:
                continue
            out = dst_dir / f"{cid}.png"
            img = crop_frame_zero(src, ps_mod, psh_mod)
            img.save(out, format="PNG", optimize=True)
            count += 1
            print(f"[{tier:5s}] {cid:10s} -> {out.relative_to(ROOT)} ({img.size[0]}x{img.size[1]})")

    print(f"\nExtracted {count} frame-0 transparent PNGs from {SHEET_ROOT.relative_to(ROOT)}.")


if __name__ == "__main__":
    main()
