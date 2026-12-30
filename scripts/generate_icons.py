#!/usr/bin/env python3
"""
VitalGuard Cross-Platform Icon Generator (offline Pillow 13.0.0)
Draws a crisp, flagship-grade botanical-sage (#305E47) rounded shield/leaf mark
with a clean warm-oat (#FAF7F2) pulse/horizon arc cutout using 4x/8x supersampling
and LANCZOS downsampling.

Generated outputs:
  - web/public/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon}.png
  - mac-extension/icons/{icon-16,icon-32,icon-48,icon-128}.png
  - mac-menubar/assets/{icon,trayTemplate,trayTemplate@2x,trayColor}.png
  - android/app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/{ic_launcher,ic_launcher_round}.png
"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent

# Palette from PROJECT.md (Warm Tactile Daylight — botanical sage + warm oat)
SAGE_TOP = (56, 109, 82)          # gentle top botanical sage (#386D52)
SAGE = (48, 94, 71)               # primary botanical sage (#305E47)
SAGE_BOTTOM = (39, 77, 58)        # grounded deep sage (#274D3A)
OAT = (250, 247, 242, 255)        # crisp warm oat (#FAF7F2)
TRANSPARENT = (0, 0, 0, 0)
BLACK_ALPHA = (0, 0, 0, 255)


def cubic_bezier(p0, p1, p2, p3, steps=56):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def shield_leaf_polygon(cx: float, cy: float, width: float, height: float):
    """Balanced rounded shield silhouette with subtle botanical crown."""
    hw = width * 0.5
    top_y = cy - height * 0.5
    shoulder_y = cy - height * 0.35
    lower_y = cy + height * 0.04
    tip_y = cy + height * 0.5

    pts = []
    # Right crown
    pts.extend(cubic_bezier(
        (cx, top_y),
        (cx + hw * 0.32, top_y + height * 0.02),
        (cx + hw * 0.72, shoulder_y - height * 0.06),
        (cx + hw, shoulder_y),
        steps=32,
    ))
    # Right flank smoothly curving to tip
    pts.extend(cubic_bezier(
        (cx + hw, shoulder_y),
        (cx + hw * 1.02, lower_y),
        (cx + hw * 0.62, cy + height * 0.35),
        (cx, tip_y),
        steps=44,
    )[1:])
    # Left flank back up to left shoulder
    pts.extend(cubic_bezier(
        (cx, tip_y),
        (cx - hw * 0.62, cy + height * 0.35),
        (cx - hw * 1.02, lower_y),
        (cx - hw, shoulder_y),
        steps=44,
    )[1:])
    # Left crown back to top center
    pts.extend(cubic_bezier(
        (cx - hw, shoulder_y),
        (cx - hw * 0.72, shoulder_y - height * 0.06),
        (cx - hw * 0.32, top_y + height * 0.02),
        (cx, top_y),
        steps=32,
    )[1:])
    return pts


def make_vertical_gradient(size: int, top_rgb, bottom_rgb) -> Image.Image:
    """Smooth subtle top-to-bottom sage gradient with zero harsh seams."""
    col = Image.new("RGBA", (1, size))
    px = col.load()
    denom = max(1, size - 1)
    for y in range(size):
        t = y / denom
        # Blend gently through primary SAGE around midpoint
        r = int(round(top_rgb[0] * (1.0 - t) + bottom_rgb[0] * t))
        g = int(round(top_rgb[1] * (1.0 - t) + bottom_rgb[1] * t))
        b = int(round(top_rgb[2] * (1.0 - t) + bottom_rgb[2] * t))
        px[0, y] = (r, g, b, 255)
    return col.resize((size, size), Image.Resampling.NEAREST)


def draw_clean_pulse(draw: ImageDraw.ImageDraw, cx: float, cy: float, span: float, stroke_w: int, fill_val: int) -> None:
    """
    Draws a razor-clean heartbeat + calm horizon arc cutout with crisp rounded joints
    and wide horizontal breathing room so segments never collide at small sizes.
    """
    hw = span * 0.5
    base_y = cy + span * 0.04
    pts = [
        (cx - hw * 0.96, base_y),
        (cx - hw * 0.38, base_y),
        (cx - hw * 0.16, base_y - span * 0.25),
        (cx + hw * 0.08, base_y + span * 0.21),
        (cx + hw * 0.26, base_y),
        (cx + hw * 0.96, base_y),
    ]
    # Draw crisp segments with circular joint disks so corners are sleek & never jagged
    for i in range(len(pts) - 1):
        draw.line([pts[i], pts[i + 1]], fill=fill_val, width=stroke_w)
    r = stroke_w * 0.5
    for px, py in pts:
        draw.ellipse((px - r, py - r, px + r, py + r), fill=fill_val)


def draw_mark_mask(canvas_size: int, shield_w_frac: float, shield_h_frac: float, cy_offset_frac: float = 0.015, crisp_small: bool = False):
    """Returns an 'L' alpha mask: filled shield-leaf with a crisp pulse/horizon cutout."""
    mask = Image.new("L", (canvas_size, canvas_size), 0)
    d = ImageDraw.Draw(mask)
    cx = canvas_size * 0.5
    cy = canvas_size * (0.5 + cy_offset_frac)
    sw = canvas_size * shield_w_frac
    sh = canvas_size * shield_h_frac

    poly = shield_leaf_polygon(cx, cy, sw, sh)
    d.polygon(poly, fill=255)

    # Stroke width proportioned cleanly to the shield width (never oversized)
    stroke_frac = 0.105 if crisp_small else 0.082
    stroke_w = max(2, int(round(sw * stroke_frac)))
    draw_clean_pulse(d, cx, cy, sw * 0.98, stroke_w, fill_val=0)

    # Calm rising horizon arc softly nestled near the top inner rim for larger icons
    if not crisp_small:
        arc_w = max(2, int(round(sw * 0.045)))
        arc_rx = sw * 0.24
        arc_ry = sh * 0.10
        arc_cy = cy - sh * 0.19
        d.arc(
            (cx - arc_rx, arc_cy - arc_ry, cx + arc_rx, arc_cy + arc_ry * 1.4),
            start=200,
            end=340,
            fill=0,
            width=arc_w,
        )

    return mask


def render_app_icon(target_size: int, shape: str = "squircle", safe_zone: bool = False) -> Image.Image:
    """Renders a botanical-sage icon with warm-oat shield-leaf + crisp pulse/horizon arc."""
    scale = 8 if target_size <= 32 else (4 if target_size <= 192 else 2)
    s = target_size * scale

    bg_mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(bg_mask)
    if shape == "full":
        md.rectangle((0, 0, s, s), fill=255)
    elif shape == "circle":
        md.ellipse((0, 0, s - 1, s - 1), fill=255)
    else:
        radius = int(round(s * 0.225))
        md.rounded_rectangle((0, 0, s - 1, s - 1), radius=radius, fill=255)

    grad = make_vertical_gradient(s, SAGE_TOP, SAGE_BOTTOM)
    img = Image.composite(grad, Image.new("RGBA", (s, s), TRANSPARENT), bg_mask)

    crisp_small = target_size <= 32
    if safe_zone:
        mark_mask = draw_mark_mask(s, shield_w_frac=0.45, shield_h_frac=0.52, cy_offset_frac=0.01, crisp_small=False)
    else:
        w_frac = 0.62 if crisp_small else 0.56
        h_frac = 0.70 if crisp_small else 0.64
        mark_mask = draw_mark_mask(s, shield_w_frac=w_frac, shield_h_frac=h_frac, cy_offset_frac=0.015, crisp_small=crisp_small)

    # Composite warm-oat shield cleanly onto the sage gradient
    oat_layer = Image.new("RGBA", (s, s), OAT)
    img = Image.composite(oat_layer, img, mark_mask)

    return img.resize((target_size, target_size), Image.Resampling.LANCZOS)


def render_template_icon(target_size: int) -> Image.Image:
    """Renders pure black-alpha monochrome template icon for macOS menu bar."""
    scale = 12 if target_size <= 16 else 8
    s = target_size * scale
    mask = draw_mark_mask(s, shield_w_frac=0.78, shield_h_frac=0.90, cy_offset_frac=0.01, crisp_small=True)
    out = Image.new("RGBA", (s, s), TRANSPARENT)
    black = Image.new("RGBA", (s, s), BLACK_ALPHA)
    out = Image.composite(black, out, mask)
    resized = out.resize((target_size, target_size), Image.Resampling.LANCZOS)

    # Enforce strictly zero RGB values on every pixel (pure black + alpha channel)
    pixels = resized.load()
    for y in range(target_size):
        for x in range(target_size):
            _, _, _, a = pixels[x, y]
            pixels[x, y] = (0, 0, 0, a)
    return resized


def save_png(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format="PNG", optimize=True)
    print(f"GENERATED: {path.relative_to(ROOT)} ({img.width}x{img.height}, {img.mode})")


def main() -> None:
    # 1. Web PWA icons
    web_dir = ROOT / "web" / "public" / "icons"
    save_png(render_app_icon(192, shape="squircle"), web_dir / "icon-192.png")
    save_png(render_app_icon(512, shape="squircle"), web_dir / "icon-512.png")
    save_png(render_app_icon(512, shape="full", safe_zone=True), web_dir / "icon-maskable-512.png")
    apple_icon = render_app_icon(180, shape="full", safe_zone=False).convert("RGB")
    save_png(apple_icon, web_dir / "apple-touch-icon.png")

    # 2. Chrome/Brave/Arc MV3 extension icons
    ext_dir = ROOT / "mac-extension" / "icons"
    for sz in (16, 32, 48, 128):
        save_png(render_app_icon(sz, shape="squircle"), ext_dir / f"icon-{sz}.png")

    # 3. MacBook menu-bar app icons
    mac_dir = ROOT / "mac-menubar" / "assets"
    save_png(render_app_icon(512, shape="squircle"), mac_dir / "icon.png")
    save_png(render_template_icon(16), mac_dir / "trayTemplate.png")
    save_png(render_template_icon(32), mac_dir / "trayTemplate@2x.png")
    save_png(render_app_icon(32, shape="squircle"), mac_dir / "trayColor.png")

    # 4. Android launcher mipmaps
    res_dir = ROOT / "android" / "app" / "src" / "main" / "res"
    densities = {
        "mipmap-mdpi": 48,
        "mipmap-hdpi": 72,
        "mipmap-xhdpi": 96,
        "mipmap-xxhdpi": 144,
        "mipmap-xxxhdpi": 192,
    }
    for folder, sz in densities.items():
        save_png(render_app_icon(sz, shape="squircle"), res_dir / folder / "ic_launcher.png")
        save_png(render_app_icon(sz, shape="circle"), res_dir / folder / "ic_launcher_round.png")

    print("All VitalGuard icons generated successfully.")


if __name__ == "__main__":
    main()
