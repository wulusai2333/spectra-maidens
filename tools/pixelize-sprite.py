#!/usr/bin/env python3
"""
Reusable Touhou-style 80px Double-Outline Pixel Sprite Converter for prism-danmaku.

Converts any clean Q-chibi character image (white/solid background or transparent PNG)
into a crisp, zero-dither 80x80 RGBA pixel sprite with:
  1. Automatic black-bar crop & contiguous border background flood-fill removal
  2. Surgical peripheral pure-white pocket cleanup (hair/tail gaps without touching white aprons/headdresses)
  3. Cel-flattened downsampling + MEDIANCUT quantization (dither=NONE, zero speckle noise)
  4. Crisp arcade double contour: 1px deep dark inner outline + 1px character-theme outer contour

Usage examples:
  python tools/pixelize-sprite.py input.png output.png --preset deepseek
  python tools/pixelize-sprite.py input.png output.png --preset gpt --crop 0,0,0.37,1.0
  python tools/pixelize-sprite.py input.png output.png --size 80 --colors 24 --dark "#0c122a" --outer "#82d2ff" --clean-holes
"""

import argparse
from collections import deque
from pathlib import Path
from PIL import Image, ImageFilter

PRESETS = {
    "deepseek": {"dark": "#0c122a", "outer": "#82d2ff", "clean_holes": True},
    "gpt":      {"dark": "#24143e", "outer": "#c8a5ff", "clean_holes": False},
    "claude":   {"dark": "#2e150c", "outer": "#ffab70", "clean_holes": True},
    "gemini":   {"dark": "#1b143b", "outer": "#b596ff", "clean_holes": True},
    "grok":     {"dark": "#2a0c16", "outer": "#ff6b8b", "clean_holes": True},
    "kimi":     {"dark": "#101836", "outer": "#9ec5ff", "clean_holes": False},
    "glm":      {"dark": "#141624", "outer": "#a5b4fc", "clean_holes": True},
    "qwen":     {"dark": "#16143a", "outer": "#9a8cff", "clean_holes": True},
    "doubao":   {"dark": "#332208", "outer": "#ffe066", "clean_holes": False},
    "seed":     {"dark": "#19183e", "outer": "#88d4ff", "clean_holes": True},
    "minimax":  {"dark": "#331018", "outer": "#ff7e88", "clean_holes": True},
    "mimo":     {"dark": "#2e1608", "outer": "#ff9e58", "clean_holes": True},
    "mistral":  {"dark": "#36110e", "outer": "#ff9e5e", "clean_holes": True},
    "llama":    {"dark": "#1e2236", "outer": "#dbeafe", "clean_holes": False},
    "hunyuan":  {"dark": "#2b0f18", "outer": "#ff7a8a", "clean_holes": True},
    "longcat":  {"dark": "#2b2408", "outer": "#fde047", "clean_holes": True},
    "stepfun":  {"dark": "#0c2233", "outer": "#67e8f9", "clean_holes": True},
    "ernie":    {"dark": "#101b3d", "outer": "#60a5fa", "clean_holes": True},
}


def parse_hex_rgba(code: str) -> tuple[int, int, int, int]:
    c = code.strip().lstrip("#")
    if len(c) == 6:
        return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), 255)
    if len(c) == 8:
        return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), int(c[6:8], 16))
    raise ValueError(f"Invalid hex color: {code}")


def crop_black_letterbox(im: Image.Image) -> Image.Image:
    rgb = im.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    step = max(1, w // 64)
    top, bottom = 0, h - 1
    for y in range(h):
        avg = sum(px[x, y][0] + px[x, y][1] + px[x, y][2] for x in range(0, w, step)) / ((w + step - 1) // step)
        if avg > 30:
            top = y
            break
    for y in range(h - 1, -1, -1):
        avg = sum(px[x, y][0] + px[x, y][1] + px[x, y][2] for x in range(0, w, step)) / ((w + step - 1) // step)
        if avg > 30:
            bottom = y
            break
    return im.crop((0, top, w, bottom + 1))


def is_already_transparent(im: Image.Image) -> bool:
    if "A" not in im.getbands():
        return False
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    step = max(1, w // 32)
    samples = [px[x, 0][3] for x in range(0, w, step)] + [px[x, h - 1][3] for x in range(0, w, step)]
    return sum(1 for a in samples if a < 20) > len(samples) * 0.4


def extract_clean_rgba(
    im: Image.Image,
    clean_inner_holes: bool = True,
    bg_tol: int = 34,
    keep_largest_cc: bool = False,
    aggressive_holes: bool = False,
) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    already_transparent = is_already_transparent(rgba)

    if not already_transparent:
        # Sample the 4 extreme corners (robust even on tightly cropped cells where hair/weapons touch left/right midpoints!)
        ix, iy = min(2, max(0, w // 20)), min(2, max(0, h // 20))
        corner_samples = [
            px[ix, iy][:3],
            px[w - 1 - ix, iy][:3],
            px[ix, h - 1 - iy][:3],
            px[w - 1 - ix, h - 1 - iy][:3],
        ]
        pure_white_corners = sum(
            1 for c in corner_samples if min(c) >= 242 and (max(c) - min(c)) <= 12
        )
        bg_r = sorted(c[0] for c in corner_samples)[2]
        bg_g = sorted(c[1] for c in corner_samples)[2]
        bg_b = sorted(c[2] for c in corner_samples)[2]
        bg_is_pure_white = (pure_white_corners >= 2) or (
            min(bg_r, bg_g, bg_b) >= 242 and (max(bg_r, bg_g, bg_b) - min(bg_r, bg_g, bg_b)) <= 12
        )
        sample_spread = max(abs(c[0] - bg_r) + abs(c[1] - bg_g) + abs(c[2] - bg_b) for c in corner_samples)
        bg_is_uniform_tinted = (not bg_is_pure_white) and sample_spread <= 36 and (max(bg_r, bg_g, bg_b) - min(bg_r, bg_g, bg_b)) > 12

        def is_bg(r: int, g: int, b: int) -> bool:
            mn, mx = min(r, g, b), max(r, g, b)
            if bg_is_pure_white:
                # Strict pure-white threshold prevents flood-fill from ever breaching thin anti-aliased outlines into white clothes/hair!
                return mn >= 246 and (mx - mn) <= 10
            dist = abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)
            if bg_is_uniform_tinted:
                return dist <= bg_tol * 3
            # Uniform/gradient studio neutral-gray backdrop: very low saturation & close to sampled gray range
            sat = mx - mn
            return sat <= 20 and mn >= 165 and (dist <= bg_tol * 3 or mn >= 244)

        visited = bytearray(w * h)
        q = deque()
        for x in range(w):
            for y in (0, h - 1):
                if is_bg(*px[x, y][:3]):
                    idx = y * w + x
                    if not visited[idx]:
                        visited[idx] = 1
                        q.append((x, y))
        for y in range(h):
            for x in (0, w - 1):
                if is_bg(*px[x, y][:3]):
                    idx = y * w + x
                    if not visited[idx]:
                        visited[idx] = 1
                        q.append((x, y))

        while q:
            cx, cy = q.popleft()
            px[cx, cy] = (0, 0, 0, 0)
            for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                if 0 <= nx < w and 0 <= ny < h:
                    idx = ny * w + nx
                    if not visited[idx] and is_bg(*px[nx, ny][:3]):
                        visited[idx] = 1
                        q.append((nx, ny))

        # Remove trapped pure-#FFFFFF background pockets (axe cutouts, dark-hair loops, etc.)
        # Uses two modes:
        # - aggressive_holes=True (dark-clad characters like Grok with ZERO white clothes): removes ALL interior white pockets
        #   outside the tiny face oval consistently across every single frame (zero axe-hole flicker!).
        # - clean_inner_holes=True (standard): removes only high-purity outer-periphery #FFFFFF hair/tail gaps, strictly
        #   protecting face, white dresses, aprons, ribbons, and central body column.
        if (clean_inner_holes or aggressive_holes) and bg_is_pure_white:
            vis2 = bytearray(w * h)
            bbox0 = rgba.getbbox()
            if bbox0:
                bx0, by0, bx1, by1 = bbox0
                bw, bh = bx1 - bx0, by1 - by0
                head_y1 = by0 + max(1, int(bh * 0.42))
                h_sum_x = 0.0
                h_cnt = 0
                for hy in range(by0, head_y1, 2):
                    for hx in range(bx0, bx1, 2):
                        if px[hx, hy][3] > 20:
                            h_sum_x += hx
                            h_cnt += 1
                head_cx = (h_sum_x / h_cnt) if h_cnt > 0 else (bx0 + bw * 0.5)
                removed_any = False

                cand_min = 222 if aggressive_holes else 238
                cand_sat = 22 if aggressive_holes else 12
                max_area_frac = 0.08 if aggressive_holes else 0.025

                for y in range(by0, by1):
                    for x in range(bx0, bx1):
                        idx = y * w + x
                        if vis2[idx] or px[x, y][3] == 0:
                            continue
                        r, g, b, _ = px[x, y]
                        if min(r, g, b) >= cand_min and (max(r, g, b) - min(r, g, b)) <= cand_sat:
                            comp = []
                            border_cols = []
                            pure250_cnt = 0
                            pure245_cnt = 0
                            qq = deque([(x, y)])
                            vis2[idx] = 1
                            while qq:
                                cx, cy = qq.popleft()
                                comp.append((cx, cy))
                                cr, cg, cb, _ = px[cx, cy]
                                cmn, cmx = min(cr, cg, cb), max(cr, cg, cb)
                                if cmn >= 250 and (cmx - cmn) <= 8:
                                    pure250_cnt += 1
                                if cmn >= 242 and (cmx - cmn) <= 14:
                                    pure245_cnt += 1
                                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                                    if bx0 <= nx < bx1 and by0 <= ny < by1:
                                        nidx = ny * w + nx
                                        nr, ng, nb, na = px[nx, ny]
                                        if na == 0:
                                            continue
                                        if min(nr, ng, nb) >= cand_min and (max(nr, ng, nb) - min(nr, ng, nb)) <= cand_sat:
                                            if not vis2[nidx]:
                                                vis2[nidx] = 1
                                                qq.append((nx, ny))
                                        else:
                                            border_cols.append((nr, ng, nb))
                            area = len(comp)
                            if 10 <= area <= int(bw * bh * max_area_frac) and border_cols:
                                p250 = pure250_cnt / area
                                p245 = pure245_cnt / area
                                avg_cx = sum(p[0] for p in comp) / area
                                avg_cy = sum(p[1] for p in comp) / area
                                ry = (avg_cy - by0) / max(1, bh)
                                dist_from_center = abs(avg_cx - head_cx)

                                if aggressive_holes:
                                    # Dark-clad character (e.g. Grok): protect tiny shaded eye whites (small area & lower pure-white ratio),
                                    # while consistently removing ALL pure-#FFFFFF axe/shaft/hair background cutouts across all 8/8 frames!
                                    if p245 < 0.45:
                                        continue
                                    is_tiny_eye = (0.14 <= ry <= 0.48) and (area < int(bw * bh * 0.0015)) and (p245 < 0.82)
                                    if is_tiny_eye:
                                        continue
                                else:
                                    if p250 < 0.68 or p245 < 0.88:
                                        continue
                                    # Protect face, central torso/dress/apron, top headdress, and upper skin
                                    in_face_oval = (0.12 <= ry <= 0.56) and (dist_from_center <= bh * 0.22)
                                    in_body_core = dist_from_center <= bh * 0.20
                                    touches_upper_skin = (ry <= 0.56) and any(
                                        br >= 195 and bg >= 145 and (br - bb) >= 16 and (br >= bg)
                                        for (br, bg, bb) in border_cols
                                    )
                                    if in_face_oval or in_body_core or touches_upper_skin:
                                        continue

                                solid_ratio = sum(
                                    1 for (br, bg, bb) in border_cols
                                    if (br + bg + bb) / 3 < 215 or (max(br, bg, bb) - min(br, bg, bb)) >= 28
                                ) / len(border_cols)
                                if solid_ratio >= 0.50:
                                    removed_any = True
                                    for cx, cy in comp:
                                        px[cx, cy] = (0, 0, 0, 0)
                if removed_any:
                    # Clean 1-pass anti-aliased white halo around freshly punched interior holes
                    halo = []
                    for y in range(max(1, by0), min(h - 1, by1)):
                        for x in range(max(1, bx0), min(w - 1, bx1)):
                            r, g, b, a = px[x, y]
                            if a > 0 and min(r, g, b) >= 210 and (max(r, g, b) - min(r, g, b)) <= 24:
                                if any(px[nx, ny][3] == 0 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                                    halo.append((x, y))
                    for x, y in halo:
                        px[x, y] = (0, 0, 0, 0)

        # Defringe 2 passes of edge halo
        for _ in range(2):
            to_clear = []
            for y in range(1, h - 1):
                for x in range(1, w - 1):
                    r, g, b, a = px[x, y]
                    if a > 0:
                        mn, mx = min(r, g, b), max(r, g, b)
                        near_bg = abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b) <= bg_tol * 3 + 35
                        is_halo = (bg_is_uniform_tinted and near_bg) or ((mx - mn) <= 28 and (mn >= 210 or (not bg_is_pure_white and near_bg)))
                        if is_halo:
                            if any(px[nx, ny][3] == 0 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                                to_clear.append((x, y))
            for x, y in to_clear:
                px[x, y] = (0, 0, 0, 0)

    # Remove disconnected background FX fragments when requested (e.g. floating arcs/text)
    if keep_largest_cc:
        w2, h2 = rgba.size
        px2 = rgba.load()
        vis = bytearray(w2 * h2)
        comps = []
        for y in range(h2):
            for x in range(w2):
                if px2[x, y][3] > 20 and not vis[y * w2 + x]:
                    q = deque([(x, y)])
                    vis[y * w2 + x] = 1
                    pts = []
                    while q:
                        cx, cy = q.popleft()
                        pts.append((cx, cy))
                        for nx in range(max(0, cx - 2), min(w2, cx + 3)):
                            for ny in range(max(0, cy - 2), min(h2, cy + 3)):
                                nidx = ny * w2 + nx
                                if not vis[nidx] and px2[nx, ny][3] > 20:
                                    vis[nidx] = 1
                                    q.append((nx, ny))
                    comps.append(pts)
        if len(comps) > 1:
            comps.sort(key=len, reverse=True)
            for pts in comps[1:]:
                for cx, cy in pts:
                    px2[cx, cy] = (0, 0, 0, 0)

    alpha_mask = rgba.getchannel("A").point(lambda v: 255 if v >= 16 else 0)
    bbox = alpha_mask.getbbox() or rgba.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)
    return rgba


def pixelize_double_outline(
    src_rgba: Image.Image,
    target_size: int = 80,
    num_colors: int = 24,
    outline_dark: tuple[int, int, int, int] = (12, 18, 42, 255),
    outline_outer: tuple[int, int, int, int] = (130, 210, 255, 255),
) -> Image.Image:
    pad = 2
    inner_max = target_size - pad * 2
    w, h = src_rgba.size
    scale = min(inner_max / w, inner_max / h)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))

    # MedianFilter flattens anime gradients into crisp cel clusters before BOX downsampling
    rgb = src_rgba.convert("RGB").filter(ImageFilter.MedianFilter(size=3))
    alpha = src_rgba.getchannel("A")
    small_rgb = rgb.resize((nw, nh), Image.Resampling.BOX)
    small_a = alpha.resize((nw, nh), Image.Resampling.BOX)

    a_px = small_a.load()
    opaque_coords = [(x, y) for y in range(nh) for x in range(nw) if a_px[x, y] >= 128]
    s_px = small_rgb.load()
    strip = Image.new("RGB", (max(1, len(opaque_coords)), 1))
    strip_px = strip.load()
    for i, (x, y) in enumerate(opaque_coords):
        strip_px[i, 0] = s_px[x, y]

    # Zero-dither palette quantization keeps faces and eyes crystal clear
    q_strip = strip.quantize(colors=num_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB")
    q_px = q_strip.load()

    out = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    o_px = out.load()
    ox = (target_size - nw) // 2
    oy = (target_size - nh) // 2  # Centered vertically so visual center == sprite center!
    for i, (x, y) in enumerate(opaque_coords):
        r, g, b = q_px[i, 0]
        o_px[ox + x, oy + y] = (r, g, b, 255)

    # Remove single isolated orphan pixels
    for y in range(1, target_size - 1):
        for x in range(1, target_size - 1):
            if o_px[x, y][3] == 255:
                if sum(1 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)) if o_px[nx, ny][3] == 255) == 0:
                    o_px[x, y] = (0, 0, 0, 0)

    # 1px deep dark inner outline
    rim1 = []
    for y in range(target_size):
        for x in range(target_size):
            if o_px[x, y][3] == 0:
                if any(0 <= nx < target_size and 0 <= ny < target_size and o_px[nx, ny][3] == 255
                       for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                    rim1.append((x, y))
    for x, y in rim1:
        o_px[x, y] = outline_dark

    # 1px character-theme outer contour for dark danmaku readability
    rim2 = []
    for y in range(target_size):
        for x in range(target_size):
            if o_px[x, y][3] == 0:
                if any(0 <= nx < target_size and 0 <= ny < target_size and o_px[nx, ny][3] == 255
                       for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                    rim2.append((x, y))
    for x, y in rim2:
        o_px[x, y] = outline_outer

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert Q-chibi character art to crisp 80px double-outline pixel sprite.")
    parser.add_argument("input", type=Path, help="Source image path")
    parser.add_argument("output", type=Path, help="Output PNG path")
    parser.add_argument("--preset", choices=sorted(PRESETS.keys()), help="Character outline color preset")
    parser.add_argument("--size", type=int, default=80, help="Output square pixel size (default: 80)")
    parser.add_argument("--colors", type=int, default=24, help="Max quantized colors (default: 24)")
    parser.add_argument("--dark", type=str, default=None, help="Inner dark outline hex (e.g. #0c122a)")
    parser.add_argument("--outer", type=str, default=None, help="Outer theme contour hex (e.g. #82d2ff)")
    parser.add_argument("--crop", type=str, default=None, help="Optional normalized crop box x0,y0,x1,y1 (e.g. 0,0,0.37,1)")
    parser.add_argument("--bg-tol", type=int, default=34, help="Background color flood-fill tolerance for light-gray studio backgrounds")
    parser.add_argument("--clean-holes", action="store_true", default=None, help="Enable enclosed hair/tail white-pocket removal")
    parser.add_argument("--no-clean-holes", action="store_true", help="Disable enclosed white-pocket removal")
    parser.add_argument("--largest-cc", action="store_true", help="Keep only the main connected character silhouette (removes floating FX slivers)")
    args = parser.parse_args()

    preset = PRESETS.get(args.preset, {}) if args.preset else {}
    dark_hex = args.dark or preset.get("dark", "#0c122a")
    outer_hex = args.outer or preset.get("outer", "#82d2ff")
    clean_holes = False if args.no_clean_holes else (True if args.clean_holes else preset.get("clean_holes", True))

    im = Image.open(args.input)
    if args.crop:
        fx0, fy0, fx1, fy1 = [float(v) for v in args.crop.split(",")]
        w, h = im.size
        im = im.crop((int(w * fx0), int(h * fy0), int(w * fx1), int(h * fy1)))
    elif not is_already_transparent(im):
        im = crop_black_letterbox(im)

    rgba = extract_clean_rgba(im, clean_inner_holes=clean_holes, bg_tol=args.bg_tol, keep_largest_cc=args.largest_cc)
    sprite = pixelize_double_outline(
        rgba,
        target_size=args.size,
        num_colors=args.colors,
        outline_dark=parse_hex_rgba(dark_hex),
        outline_outer=parse_hex_rgba(outer_hex),
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    sprite.save(args.output, "PNG")
    print(f"Generated {args.size}x{args.size} pixel sprite -> {args.output} (colors={args.colors}, dark={dark_hex}, outer={outer_hex})")


if __name__ == "__main__":
    main()
