"""Generate Android launcher icons from the shared PWA artwork.

Usage:
    python apps/android/scripts/generate-icons.py
"""

from pathlib import Path
import sys

from PIL import Image


ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "public" / "icons" / "icon-512.png"
RES = ROOT / "apps" / "android" / "res"

DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def main() -> int:
    if not SOURCE.exists():
        print(f"Missing source icon: {SOURCE}", file=sys.stderr)
        return 1

    with Image.open(SOURCE) as image:
        source = image.convert("RGBA")

    for folder, size in DENSITIES.items():
        target_dir = RES / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        resized = source.resize((size, size), Image.Resampling.LANCZOS)
        target = target_dir / "ic_launcher.png"
        resized.save(target, format="PNG", optimize=True)
        print(f"{target.relative_to(ROOT)}: {size}x{size}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
