#!/usr/bin/env python3
"""
Reusable Touhou-style 4x2 (8-frame) Animated Pixel Sprite Sheet Converter for prism-danmaku.

Takes a 4-column x 2-row cel-shaded character animation sheet (pure white / solid / transparent bg):
  Row 0 (Frames 0..3): Hovering Idle loop
  Row 1 (Frames 4..7): Flying Left transition + loop (mirrored in WebGL2 for Flying Right)

Produces a crisp, unified-palette 320x160 RGBA pixel sprite sheet (4x2 grid of 80x80 cells) with:
  1. Valley-based automatic 2-row x 4-column frame slicing (falls back to equal grid splits)
  2. Clean background removal & enclosed hair/tail white-pocket cleanup
  3. Uniform scale across all 8 frames (head/body never shrinks when hair billows)
  4. Upper-body horizontal centroid locking (zero face jitter!) + gentle preserved vertical hover
  5. Single shared 24-color MEDIANCUT palette across all 8 frames (zero inter-frame color flicker)
  6. Crisp 1px dark inner outline + 1px character-theme outer contour per 80x80 cell

Usage:
  python tools/pixelize-sheet.py input.jpg output.png --preset deepseek
"""

import argparse
import importlib.util
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
PIXELIZE_TOOL = ROOT / "tools" / "pixelize-sprite.py"


def load_pixelize_mod():
    spec = importlib.util.spec_from_file_location("pixelize_sprite", PIXELIZE_TOOL)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def find_content_segments(projection: list[int], expected_count: int, total_len: int) -> list[tuple[int, int]]:
    """Finds contiguous non-empty intervals along an axis, merging tiny gaps if > expected_count."""
    segments: list[tuple[int, int]] = []
    in_seg = False
    start = 0
    for i, val in enumerate(projection):
        if val > 0 and not in_seg:
            in_seg = True
            start = i
        elif val == 0 and in_seg:
            in_seg = False
            if i - start >= 8:
                segments.append((start, i))
    if in_seg and total_len - start >= 8:
        segments.append((start, total_len))

    # Merge smallest gaps if minor detached elements split one character into multiple runs
    while len(segments) > expected_count:
        best_gap = 10**9
        best_idx = 0
        for i in range(len(segments) - 1):
            gap = segments[i + 1][0] - segments[i][1]
            if gap < best_gap:
                best_gap = gap
                best_idx = i
        merged = (segments[best_idx][0], segments[best_idx + 1][1])
        segments = segments[:best_idx] + [merged] + segments[best_idx + 2:]

    if len(segments) != expected_count:
        # Clean equal-division fallback
        step = total_len / expected_count
        return [(int(round(i * step)), int(round((i + 1) * step))) for i in range(expected_count)]

    # Expand each segment slightly into adjacent margin so anti-aliased edges stay intact
    pad = 6
    out: list[tuple[int, int]] = []
    for i, (s, e) in enumerate(segments):
        lo = max(0 if i == 0 else (segments[i - 1][1] + s) // 2, s - pad)
        hi = min(total_len if i == len(segments) - 1 else (e + segments[i + 1][0]) // 2, e + pad)
        out.append((lo, hi))
    return out


def slice_grid_cells(im: Image.Image, cols: int, rows: int, mod) -> list[tuple[Image.Image, float]]:
    """
    Slices a cols x rows sprite sheet into individual cell images, also returning each frame's
    vertical center offset relative to its row baseline (in source pixels) for gentle hover preservation.
    """
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    already_trans = mod.is_already_transparent(rgba)

    if not already_trans:
        bg_r, bg_g, bg_b = px[4, 4][:3]

    def is_fg(x: int, y: int) -> bool:
        r, g, b, a = px[x, y]
        if already_trans:
            return a > 25
        return (abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)) > 36

    # Row projection (sampled every 4px for speed on 2K sheets)
    row_proj = [0] * h
    for y in range(h):
        cnt = 0
        for x in range(0, w, 4):
            if is_fg(x, y):
                cnt += 1
        row_proj[y] = cnt

    row_segs = find_content_segments(row_proj, rows, h)
    results: list[tuple[Image.Image, float]] = []

    for r_idx, (y0, y1) in enumerate(row_segs):
        col_proj = [0] * w
        for x in range(w):
            cnt = 0
            for y in range(y0, y1, 4):
                if is_fg(x, y):
                    cnt += 1
            col_proj[x] = cnt

        col_segs = find_content_segments(col_proj, cols, w)
        row_mid_y = (y0 + y1) * 0.5
        for c_idx, (x0, x1) in enumerate(col_segs):
            cell = im.crop((x0, y0, x1, y1))
            # Measure vertical center of foreground pixels inside this cell relative to row midpoint
            fg_ys = []
            for y in range(y0, y1, 6):
                for x in range(x0, x1, 6):
                    if is_fg(x, y):
                        fg_ys.append(y)
            rel_y = ((sum(fg_ys) / len(fg_ys)) - row_mid_y) if fg_ys else 0.0
            results.append((cell, rel_y))

    return results


def upper_body_center_x(rgba: Image.Image) -> float:
    """Computes horizontal center of the upper 45% (head/shoulders) to prevent hair/tail sway jitter."""
    w, h = rgba.size
    px = rgba.load()
    y_limit = max(1, int(h * 0.45))
    sum_x = 0.0
    cnt = 0
    for y in range(y_limit):
        for x in range(w):
            if px[x, y][3] >= 128:
                sum_x += x
                cnt += 1
    return (sum_x / cnt) if cnt > 0 else (w * 0.5)


def build_animated_sheet(
    src_path: Path,
    out_path: Path,
    cols: int,
    rows: int,
    cell_size: int,
    num_colors: int,
    dark_rgba: tuple[int, int, int, int],
    outer_rgba: tuple[int, int, int, int],
    clean_holes: bool,
    aggressive_holes: bool,
    bg_tol: int,
    keep_largest_cc: bool,
    mod,
) -> Image.Image:
    im = Image.open(src_path)
    raw_cells = slice_grid_cells(im, cols, rows, mod)

    cleaned: list[tuple[Image.Image, float]] = []
    for cell_im, rel_y in raw_cells:
        # Pre-scale huge 2K cells to <= 440px so thin dark outlines around white dresses stay 100% leak-proof!
        cw, ch = cell_im.size
        max_side = max(cw, ch)
        pre_scale = 1.0
        if max_side > 440:
            pre_scale = 440.0 / max_side
            cell_im = cell_im.resize(
                (max(1, int(round(cw * pre_scale))), max(1, int(round(ch * pre_scale)))),
                Image.Resampling.LANCZOS,
            )
        c_rgba = mod.extract_clean_rgba(
            cell_im,
            clean_inner_holes=clean_holes,
            bg_tol=bg_tol,
            keep_largest_cc=keep_largest_cc,
            aggressive_holes=aggressive_holes,
        )
        cleaned.append((c_rgba, rel_y * pre_scale))

    # Uniform scale across ALL 8 frames so character head & body size NEVER jumps between frames!
    pad = 2
    inner_max = cell_size - pad * 2
    max_w = max(fr.size[0] for fr, _ in cleaned)
    max_h = max(fr.size[1] for fr, _ in cleaned)
    scale = min(inner_max / max_w, inner_max / max_h)

    # Downsample each frame with MedianFilter(3) + BOX, collecting opaque pixels into ONE shared strip
    # for a unified 24-color palette across all 8 frames (zero inter-frame palette flicker!)
    frame_data: list[tuple[int, int, list[tuple[int, int]], list[tuple[int, int, int]], float, float]] = []
    all_rgb_samples: list[tuple[int, int, int]] = []

    for idx, (fr_rgba, rel_y) in enumerate(cleaned):
        fw, fh = fr_rgba.size
        nw = max(1, int(round(fw * scale)))
        nh = max(1, int(round(fh * scale)))
        rgb = fr_rgba.convert("RGB").filter(ImageFilter.MedianFilter(size=3))
        alpha = fr_rgba.getchannel("A")
        small_rgb = rgb.resize((nw, nh), Image.Resampling.BOX)
        small_a = alpha.resize((nw, nh), Image.Resampling.BOX)

        a_px = small_a.load()
        s_px = small_rgb.load()
        coords: list[tuple[int, int]] = []
        cols_rgb: list[tuple[int, int, int]] = []
        for y in range(nh):
            for x in range(nw):
                if a_px[x, y] >= 128:
                    coords.append((x, y))
                    c = s_px[x, y]
                    cols_rgb.append(c)
                    all_rgb_samples.append(c)

        head_cx = upper_body_center_x(fr_rgba) * scale
        frame_data.append((nw, nh, coords, cols_rgb, head_cx, rel_y * scale))

    # Quantize ALL 8 frames together on one shared palette (dither=NONE)
    strip = Image.new("RGB", (max(1, len(all_rgb_samples)), 1))
    strip_px = strip.load()
    for i, c in enumerate(all_rgb_samples):
        strip_px[i, 0] = c
    q_strip = strip.quantize(
        colors=num_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    ).convert("RGB")
    q_px = q_strip.load()

    sheet = Image.new("RGBA", (cols * cell_size, rows * cell_size), (0, 0, 0, 0))
    cursor = 0

    for idx, (nw, nh, coords, _cols_rgb, head_cx, scaled_rel_y) in enumerate(frame_data):
        cell = Image.new("RGBA", (cell_size, cell_size), (0, 0, 0, 0))
        o_px = cell.load()

        # Anchor horizontally by head/upper-body center (clamped safely inside pad..cell_size-pad)
        row_idx = idx // cols
        target_cx = cell_size * 0.5
        if row_idx == 0:
            ox = int(round(target_cx - head_cx))
            # Preserve subtle vertical hover float from source row (clamped to +/- 2px)
            bob_y = max(-2, min(2, int(round(scaled_rel_y * 0.55))))
            oy = (cell_size - nh) // 2 + bob_y
        else:
            # Banking left frames: slight head-centered bias while keeping trailing hair inside cell
            ox = int(round(target_cx - head_cx))
            oy = (cell_size - nh) // 2

        ox = max(pad, min(cell_size - pad - nw, ox))
        oy = max(pad, min(cell_size - pad - nh, oy))

        for x, y in coords:
            r, g, b = q_px[cursor, 0]
            cursor += 1
            o_px[ox + x, oy + y] = (r, g, b, 255)

        # Remove single isolated orphan pixels
        for y in range(1, cell_size - 1):
            for x in range(1, cell_size - 1):
                if o_px[x, y][3] == 255:
                    if sum(
                        1 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                        if o_px[nx, ny][3] == 255
                    ) == 0:
                        o_px[x, y] = (0, 0, 0, 0)

        # 1px deep dark inner outline
        rim1 = []
        for y in range(cell_size):
            for x in range(cell_size):
                if o_px[x, y][3] == 0:
                    if any(
                        0 <= nx < cell_size and 0 <= ny < cell_size and o_px[nx, ny][3] == 255
                        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                    ):
                        rim1.append((x, y))
        for x, y in rim1:
            o_px[x, y] = dark_rgba

        # 1px character-theme outer contour
        rim2 = []
        for y in range(cell_size):
            for x in range(cell_size):
                if o_px[x, y][3] == 0:
                    if any(
                        0 <= nx < cell_size and 0 <= ny < cell_size and o_px[nx, ny][3] == 255
                        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                    ):
                        rim2.append((x, y))
        for x, y in rim2:
            o_px[x, y] = outer_rgba

        col_idx = idx % cols
        sheet.paste(cell, (col_idx * cell_size, row_idx * cell_size))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, optimize=True)
    return sheet


def main() -> None:
    mod = load_pixelize_mod()
    parser = argparse.ArgumentParser(description="Convert 4x2 character animation sheet to crisp 320x160 double-outline pixel sheet.")
    parser.add_argument("input", type=Path, help="Source 4x2 sprite sheet image")
    parser.add_argument("output", type=Path, help="Output 320x160 PNG sprite sheet")
    parser.add_argument("--preset", choices=sorted(mod.PRESETS.keys()), help="Character outline preset")
    parser.add_argument("--cols", type=int, default=4, help="Grid columns (default: 4)")
    parser.add_argument("--rows", type=int, default=2, help="Grid rows (default: 2)")
    parser.add_argument("--size", type=int, default=80, help="Cell square pixel size (default: 80)")
    parser.add_argument("--colors", type=int, default=24, help="Shared quantized palette size (default: 24)")
    parser.add_argument("--bg-tol", type=int, default=34, help="Background flood-fill tolerance")
    parser.add_argument("--no-clean-holes", action="store_true", help="Disable enclosed white-pocket cleanup")
    parser.add_argument("--aggressive-holes", action="store_true", help="Aggressively clean all non-face white background holes (for dark-clad characters like Grok)")
    parser.add_argument("--largest-cc", action="store_true", help="Keep only largest connected component per cell")
    parser.add_argument("--preview", type=Path, default=None, help="Optional 3x dark-bg QA preview PNG")
    args = parser.parse_args()

    preset = mod.PRESETS.get(args.preset, {}) if args.preset else {}
    dark_rgba = mod.parse_hex_rgba(preset.get("dark", "#0c122a"))
    outer_rgba = mod.parse_hex_rgba(preset.get("outer", "#82d2ff"))
    clean_holes = False if args.no_clean_holes else preset.get("clean_holes", True)

    sheet = build_animated_sheet(
        src_path=args.input,
        out_path=args.output,
        cols=args.cols,
        rows=args.rows,
        cell_size=args.size,
        num_colors=args.colors,
        dark_rgba=dark_rgba,
        outer_rgba=outer_rgba,
        clean_holes=clean_holes,
        aggressive_holes=args.aggressive_holes,
        bg_tol=args.bg_tol,
        keep_largest_cc=args.largest_cc,
        mod=mod,
    )

    if args.preview:
        zoom = 3
        bg = Image.new("RGBA", (sheet.width * zoom, sheet.height * zoom), (10, 14, 28, 255))
        up = sheet.resize((sheet.width * zoom, sheet.height * zoom), Image.Resampling.NEAREST)
        bg.alpha_composite(up, (0, 0))
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        bg.save(args.preview)

    kb = args.output.stat().st_size / 1024.0
    print(f"OK {args.output} ({sheet.width}x{sheet.height}, {kb:.1f} KB)")


if __name__ == "__main__":
    main()
