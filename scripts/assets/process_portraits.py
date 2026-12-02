#!/usr/bin/env python3
"""Package character portraits for WeChat MiniGame subpackage and WebUI.

Features:
- Non-destructive per-character framing normalization (NORMALIZE_FRAMING) so all 20
  characters share consistent head size, eye-line height, and upper-body framing.
- Incremental single-character replacement (--only), automatic pre-overwrite backups
  (.tmpwork/portrait-backups/<timestamp>/), rollback (--rollback), optional 5x4 visual
  contact sheet (--contact-sheet), and strict size/integrity verification (--verify).
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import shutil
import sys
from PIL import Image, ImageDraw, ImageFilter

PROJECT_ROOT = Path(__file__).resolve().parents[2]
MINIGAME_SUBPKG_DIR = PROJECT_ROOT / "minigame" / "static" / "subpkg-portraits"
WEB_PORTRAITS_DIR = PROJECT_ROOT / "frontend" / "public" / "portraits"
BACKUP_ROOT = PROJECT_ROOT / ".tmpwork" / "portrait-backups"

EXPECTED_SERIALS = [f"Y{i}" for i in range(1, 20)] + ["Y60"]
SUPPORTED_EXTS = (".png", ".jpg", ".jpeg", ".webp")

MG_SIZE = (600, 800)
WEB_PORTRAIT_SIZE = (768, 1024)
WEB_AVATAR_SIZE = (256, 256)
MAX_SUBPKG_BYTES = 1_900_000

SUBPKG_GAME_JS = "// Stub subpackage entry\nmodule.exports = {};\n"

# Non-destructive 3:4 framing calibration per character: (zoom, center_x, top_bias)
# - zoom > 1 crops tighter around the character to remove excess empty margins
# - center_x in [0, 1]: horizontal focal center (0.5 = centered)
# - top_bias in [0, 1]: vertical anchor of the zoomed crop window (0 = top, 1 = bottom)
NORMALIZE_FRAMING: dict[str, tuple[float, float, float]] = {
    "Y1":  (1.00, 0.50, 0.08),
    "Y2":  (1.00, 0.50, 0.08),
    "Y3":  (1.00, 0.50, 0.10),
    "Y4":  (1.04, 0.50, 0.12),
    "Y5":  (1.30, 0.50, 0.00),
    "Y6":  (1.00, 0.50, 0.06),
    "Y7":  (1.00, 0.50, 0.08),
    "Y8":  (1.00, 0.50, 0.06),
    "Y9":  (1.38, 0.50, 0.56),
    "Y10": (1.02, 0.50, 0.08),
    "Y11": (1.38, 0.51, 0.52),
    "Y12": (1.26, 0.50, 0.48),
    "Y13": (1.48, 0.50, 0.38),
    "Y14": (1.36, 0.50, 0.34),
    "Y15": (1.30, 0.50, 0.34),
    "Y16": (1.38, 0.50, 0.40),
    "Y17": (1.32, 0.50, 0.42),
    "Y18": (0.91, 0.50, 1.00),
    "Y19": (1.36, 0.50, 0.84),
    "Y60": (1.00, 0.50, 0.06),
}


def _apply_framing(img: Image.Image, serial: str) -> Image.Image:
    rgb = img.convert("RGB")
    zoom, cx, top_bias = NORMALIZE_FRAMING.get(serial.upper(), (1.0, 0.5, 0.18))
    w, h = rgb.size
    if zoom < 0.999:
        # Seamless zoom-out with soft watercolor paper edge extension (e.g., Y18 bottom-anchored)
        scaled_w = max(1, int(round(w * zoom)))
        scaled_h = max(1, int(round(h * zoom)))
        scaled = rgb.resize((scaled_w, scaled_h), Image.Resampling.LANCZOS)
        pad_x = max(0, w - scaled_w)
        pad_y = max(0, h - scaled_h)
        paste_x = max(0, min(pad_x, int(round(pad_x * max(0.0, min(1.0, cx))))))
        paste_y = max(0, min(pad_y, int(round(pad_y * max(0.0, min(1.0, top_bias))))))

        # Build a soft extended backdrop from clamped/blurred border strips so no seam appears
        canvas = Image.new("RGB", (w, h))
        top_strip = scaled.crop((0, 0, scaled_w, max(8, scaled_h // 18))).resize((w, h), Image.Resampling.BILINEAR)
        canvas.paste(top_strip, (0, 0))
        if paste_x > 0:
            left_strip = scaled.crop((0, 0, max(8, scaled_w // 18), scaled_h)).resize((paste_x + 24, scaled_h), Image.Resampling.BILINEAR)
            canvas.paste(left_strip, (0, paste_y))
        right_gap = w - (paste_x + scaled_w)
        if right_gap > 0:
            right_strip = scaled.crop((scaled_w - max(8, scaled_w // 18), 0, scaled_w, scaled_h)).resize((right_gap + 24, scaled_h), Image.Resampling.BILINEAR)
            canvas.paste(right_strip, (paste_x + scaled_w - 24, paste_y))
        canvas = canvas.filter(ImageFilter.GaussianBlur(radius=18))

        # Feather only the padded edges so the original artwork blends seamlessly into the backdrop
        mask = Image.new("L", (scaled_w, scaled_h), 255)
        mdraw = ImageDraw.Draw(mask)
        fade = 28
        if paste_y > 0:
            for i in range(fade):
                val = int(round(255 * (i / fade)))
                mdraw.line([(0, i), (scaled_w - 1, i)], fill=val)
        if paste_x > 0:
            for i in range(fade):
                val = int(round(255 * (i / fade)))
                for y_i in range(scaled_h):
                    cur = mask.getpixel((i, y_i))
                    if val < cur:
                        mask.putpixel((i, y_i), val)
        if right_gap > 0:
            for i in range(fade):
                val = int(round(255 * (i / fade)))
                xi = scaled_w - 1 - i
                for y_i in range(scaled_h):
                    cur = mask.getpixel((xi, y_i))
                    if val < cur:
                        mask.putpixel((xi, y_i), val)
        canvas.paste(scaled, (paste_x, paste_y), mask)
        return canvas

    if zoom <= 1.001:
        return rgb
    crop_w = max(1, int(round(w / zoom)))
    crop_h = max(1, int(round(h / zoom)))
    max_x = max(0, w - crop_w)
    max_y = max(0, h - crop_h)
    left = int(round(max(0.0, min(1.0, cx)) * w - crop_w / 2.0))
    left = max(0, min(max_x, left))
    top = int(round(max(0.0, min(1.0, top_bias)) * max_y))
    top = max(0, min(max_y, top))
    return rgb.crop((left, top, left + crop_w, top + crop_h))


def _fit_cover(img: Image.Image, target_w: int, target_h: int, focus_y: float = 0.18) -> Image.Image:
    rgb = img.convert("RGB")
    src_w, src_h = rgb.size
    target_ratio = target_w / target_h
    src_ratio = src_w / src_h
    if src_ratio > target_ratio:
        crop_w = int(round(src_h * target_ratio))
        left = max(0, (src_w - crop_w) // 2)
        cropped = rgb.crop((left, 0, left + crop_w, src_h))
    else:
        crop_h = int(round(src_w / target_ratio))
        max_top = max(0, src_h - crop_h)
        top = int(round(max_top * focus_y))
        cropped = rgb.crop((0, top, src_w, top + crop_h))
    return cropped.resize((target_w, target_h), Image.Resampling.LANCZOS)


def _find_source(src_dir: Path, serial: str) -> Path | None:
    for ext in SUPPORTED_EXTS:
        candidate = src_dir / f"{serial}{ext}"
        if candidate.is_file():
            return candidate
        lower = src_dir / f"{serial.lower()}{ext}"
        if lower.is_file():
            return lower
    return None


def _backup_existing(serials: list[str]) -> Path | None:
    files_to_copy: list[tuple[Path, str]] = []
    for s in serials:
        mg_file = MINIGAME_SUBPKG_DIR / f"{s}.jpg"
        web_p = WEB_PORTRAITS_DIR / f"{s}.webp"
        web_a = WEB_PORTRAITS_DIR / f"{s}-avatar.webp"
        if mg_file.is_file():
            files_to_copy.append((mg_file, f"minigame/{mg_file.name}"))
        if web_p.is_file():
            files_to_copy.append((web_p, f"web/{web_p.name}"))
        if web_a.is_file():
            files_to_copy.append((web_a, f"web/{web_a.name}"))
    if not files_to_copy:
        return None
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    bdir = BACKUP_ROOT / stamp
    for src, rel in files_to_copy:
        dst = bdir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
    (bdir / "manifest.json").write_text(
        json.dumps({"timestamp": stamp, "serials": serials, "count": len(files_to_copy)}, indent=2),
        encoding="utf-8",
    )
    return bdir


def rollback(target: str) -> None:
    if not BACKUP_ROOT.is_dir():
        raise SystemExit(f"No portrait backups found in {BACKUP_ROOT}")
    dirs = sorted([d for d in BACKUP_ROOT.iterdir() if d.is_dir()])
    if not dirs:
        raise SystemExit(f"No portrait backup snapshots found in {BACKUP_ROOT}")
    chosen = dirs[-1] if target == "latest" else BACKUP_ROOT / target
    if not chosen.is_dir():
        raise SystemExit(f"Backup snapshot not found: {chosen}")
    restored = 0
    mg_bak = chosen / "minigame"
    if mg_bak.is_dir():
        MINIGAME_SUBPKG_DIR.mkdir(parents=True, exist_ok=True)
        for f in mg_bak.iterdir():
            if f.is_file():
                shutil.copy2(f, MINIGAME_SUBPKG_DIR / f.name)
                restored += 1
    web_bak = chosen / "web"
    if web_bak.is_dir():
        WEB_PORTRAITS_DIR.mkdir(parents=True, exist_ok=True)
        for f in web_bak.iterdir():
            if f.is_file():
                shutil.copy2(f, WEB_PORTRAITS_DIR / f.name)
                restored += 1
    print(f"Rolled back {restored} file(s) from {chosen.name}")


def package_portraits(src_dir: Path, serials: list[str], mg_quality: int = 84) -> None:
    MINIGAME_SUBPKG_DIR.mkdir(parents=True, exist_ok=True)
    WEB_PORTRAITS_DIR.mkdir(parents=True, exist_ok=True)
    (MINIGAME_SUBPKG_DIR / "game.js").write_text(SUBPKG_GAME_JS, encoding="utf-8")

    bdir = _backup_existing(serials)
    if bdir:
        print(f"Backed up previous portraits to {bdir}")

    processed = 0
    for s in serials:
        src = _find_source(src_dir, s)
        if not src:
            raise FileNotFoundError(f"Missing source portrait for {s} in {src_dir}")
        with Image.open(src) as img:
            framed = _apply_framing(img, s)

            mg_img = _fit_cover(framed, MG_SIZE[0], MG_SIZE[1], focus_y=0.16)
            mg_out = MINIGAME_SUBPKG_DIR / f"{s}.jpg"
            mg_img.save(mg_out, format="JPEG", quality=mg_quality, optimize=True, progressive=True)

            web_p_img = _fit_cover(framed, WEB_PORTRAIT_SIZE[0], WEB_PORTRAIT_SIZE[1], focus_y=0.16)
            web_p_out = WEB_PORTRAITS_DIR / f"{s}.webp"
            web_p_img.save(web_p_out, format="WEBP", quality=86, method=6)

            web_a_img = _fit_cover(framed, WEB_AVATAR_SIZE[0], WEB_AVATAR_SIZE[1], focus_y=0.12)
            web_a_out = WEB_PORTRAITS_DIR / f"{s}-avatar.webp"
            web_a_img.save(web_a_out, format="WEBP", quality=85, method=6)

            zoom = NORMALIZE_FRAMING.get(s.upper(), (1.0, 0.5, 0.18))[0]
            print(
                f"  {s:4s} (x{zoom:.2f}) -> mg:{mg_out.stat().st_size // 1024:3d}KB  "
                f"web:{web_p_out.stat().st_size // 1024:3d}KB  "
                f"avatar:{web_a_out.stat().st_size // 1024:2d}KB"
            )
            processed += 1

    print(f"Packaged {processed} character portrait(s).")


def build_contact_sheet(out_path: Path) -> None:
    cols, rows = 5, 4
    cw, ch = 240, 320
    sheet = Image.new("RGB", (cols * cw, rows * ch), (20, 24, 42))
    draw = ImageDraw.Draw(sheet)
    for idx, s in enumerate(EXPECTED_SERIALS):
        r, c = divmod(idx, cols)
        fp = MINIGAME_SUBPKG_DIR / f"{s}.jpg"
        if not fp.is_file():
            continue
        with Image.open(fp) as im:
            tile = im.resize((cw, ch), Image.Resampling.LANCZOS)
        x0, y0 = c * cw, r * ch
        sheet.paste(tile, (x0, y0))
        draw.line([(x0, y0 + int(ch * 0.08)), (x0 + cw, y0 + int(ch * 0.08))], fill=(255, 80, 80), width=1)
        draw.line([(x0, y0 + int(ch * 0.24)), (x0 + cw, y0 + int(ch * 0.24))], fill=(80, 220, 255), width=1)
        draw.rectangle([x0, y0, x0 + cw - 1, y0 + ch - 1], outline=(240, 200, 100), width=2)
        draw.rectangle([x0 + 4, y0 + 4, x0 + 54, y0 + 26], fill=(16, 20, 38))
        draw.text((x0 + 10, y0 + 8), s, fill=(255, 230, 140))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, quality=88)
    print(f"Saved contact sheet: {out_path}")


def verify_portraits() -> None:
    errors: list[str] = []
    if not (MINIGAME_SUBPKG_DIR / "game.js").is_file():
        errors.append("Missing minigame/static/subpkg-portraits/game.js")

    subpkg_total = sum(f.stat().st_size for f in MINIGAME_SUBPKG_DIR.glob("*") if f.is_file())
    web_total = 0

    for s in EXPECTED_SERIALS:
        mg_file = MINIGAME_SUBPKG_DIR / f"{s}.jpg"
        web_p = WEB_PORTRAITS_DIR / f"{s}.webp"
        web_a = WEB_PORTRAITS_DIR / f"{s}-avatar.webp"
        for label, fp, expected_sz in (
            ("minigame", mg_file, MG_SIZE),
            ("web-portrait", web_p, WEB_PORTRAIT_SIZE),
            ("web-avatar", web_a, WEB_AVATAR_SIZE),
        ):
            if not fp.is_file():
                errors.append(f"Missing {label} file: {fp}")
                continue
            with Image.open(fp) as im:
                if im.size != expected_sz:
                    errors.append(f"Unexpected size for {fp.name}: {im.size} != {expected_sz}")
        if web_p.is_file():
            web_total += web_p.stat().st_size
        if web_a.is_file():
            web_total += web_a.stat().st_size

    if subpkg_total > MAX_SUBPKG_BYTES:
        errors.append(
            f"MiniGame subpkg-portraits total size {subpkg_total} bytes exceeds {MAX_SUBPKG_BYTES} byte budget"
        )

    if errors:
        for err in errors:
            print("ERROR:", err, file=sys.stderr)
        raise SystemExit(1)

    print(
        f"VERIFIED OK: {len(EXPECTED_SERIALS)} characters complete | "
        f"subpkg-portraits = {subpkg_total / 1024:.1f} KB (< {MAX_SUBPKG_BYTES / 1024:.0f} KB limit) | "
        f"web portraits+avatars = {web_total / 1024:.1f} KB"
    )


def main() -> None:
    ap = argparse.ArgumentParser(description="Package & verify character portraits.")
    ap.add_argument("--src", type=Path, help="Directory containing source portraits ({serial}.png/.jpg/.webp)")
    ap.add_argument("--only", nargs="*", help="Only process specific serials (e.g. Y12 Y17)")
    ap.add_argument("--quality", type=int, default=84, help="JPEG quality for MiniGame subpackage (default: 84)")
    ap.add_argument("--rollback", nargs="?", const="latest", help="Restore a previous backup ('latest' or timestamp)")
    ap.add_argument("--contact-sheet", type=Path, help="Write a 5x4 framing verification contact sheet")
    ap.add_argument("--verify", action="store_true", help="Verify all 20 portraits and subpackage size")
    args = ap.parse_args()

    if args.rollback:
        rollback(args.rollback)
        if args.verify:
            verify_portraits()
        return

    if args.src:
        serials = [s.upper() for s in args.only] if args.only else EXPECTED_SERIALS
        package_portraits(args.src, serials, mg_quality=args.quality)

    if args.contact_sheet:
        build_contact_sheet(args.contact_sheet)

    if args.verify or args.src:
        verify_portraits()
    elif not args.src and not args.contact_sheet:
        ap.print_help()


if __name__ == "__main__":
    main()
