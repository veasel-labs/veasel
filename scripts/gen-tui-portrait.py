#!/usr/bin/env python3
"""
Quantize the original 256x256 Twilight Workshop Veasel companion PNG into a
32x32 terminal-palette sprite compatible with tui/src/veasel-portrait.ts.

Palette keys:
- ' ': transparent
- D: dark outline
- K: deep shadow / pupil
- R: russet fur
- H: warm light / highlight / brass lantern
- N: cream fur
- B: teal shadow
- L: teal / cyan highlight
- W: eye shine
- C: ear/nose coral
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image


# Reference RGB anchors matching the original Veasel mascot palette
ANCHORS: dict[str, tuple[int, int, int]] = {
    "D": (10, 12, 24),       # #0A0C18 outline
    "K": (27, 20, 36),       # #1B1424 deep shadow / nose / pupil
    "R": (204, 91, 36),      # #CC5B24 russet fur
    "H": (247, 165, 65),     # #F7A541 warm fur / brass highlight
    "N": (244, 239, 230),    # #F4EFE6 cream fur
    "B": (14, 94, 89),       # #0E5E59 teal shadow
    "L": (56, 211, 190),     # #38D3BE teal / cyan highlight
    "W": (255, 255, 255),    # #FFFFFF eye shine
    "C": (230, 146, 126),    # #E6927E ear coral
}


def nearest_key(rgb: tuple[int, int, int]) -> str:
    r, g, b = rgb
    # Exact/high-priority feature detection first
    if r >= 248 and g >= 248 and b >= 248:
        return "W"
    if r <= 20 and g <= 22 and b <= 38:
        return "D"
    if r <= 42 and g <= 38 and b <= 60:
        return "K"

    best_k = "D"
    best_dist = float("inf")
    for key, (ar, ag, ab) in ANCHORS.items():
        if key == "W":
            continue
        dist = (r - ar) ** 2 + (g - ag) ** 2 + (b - ab) ** 2
        if dist < best_dist:
            best_dist = dist
            best_k = key
    return best_k


def quantize_to_32x32(png_path: Path) -> list[str]:
    img = Image.open(png_path).convert("RGBA")
    # Convert 256x256 (4x scale of 64x64) back to 64x64 native grid first
    native = img.resize((64, 64), Image.Resampling.NEAREST)
    arr = np.array(native)

    # Sample 2x2 blocks from 64x64 into 32x32 while preserving key highlights ('W', 'C', 'H', 'L', 'R')
    priority = {"W": 9, "C": 7, "L": 6, "H": 5, "R": 4, "B": 3, "N": 2, "K": 1, "D": 0}
    rows: list[str] = []
    for y in range(32):
        chars: list[str] = []
        for x in range(32):
            block = arr[y * 2 : y * 2 + 2, x * 2 : x * 2 + 2]
            opaque = [
                (int(p[0]), int(p[1]), int(p[2]))
                for row in block
                for p in row
                if int(p[3]) >= 128
            ]
            if len(opaque) < 2:
                # Preserve isolated top ear tips in rows 4..6 if 1 opaque pixel exists
                if len(opaque) == 1 and y <= 6:
                    chars.append(nearest_key(opaque[0]))
                else:
                    chars.append(" ")
                continue
            mapped = [nearest_key(px) for px in opaque]
            # Preserve eye shine ('W') and cyan iris ('L') in 2x2 eye blocks
            if "W" in mapped:
                chosen = "W"
            else:
                counts: dict[str, int] = {}
                for k in mapped:
                    counts[k] = counts.get(k, 0) + 1
                chosen = max(counts.keys(), key=lambda k: (counts[k], priority[k]))
            chars.append(chosen)
        rows.append("".join(chars))

    # Guarantee readable eye catchlight ('W') at terminal resolution if shrunk out
    joined = "".join(rows)
    if "W" not in joined:
        for ry in range(9, 13):
            row_chars = list(rows[ry])
            for rx in range(len(row_chars)):
                if row_chars[rx] == "L":
                    row_chars[rx] = "W"
                    rows[ry] = "".join(row_chars)
                    break
            if "W" in "".join(rows):
                break

    verify_rows(rows)
    return rows


def verify_rows(rows: list[str]) -> None:
    if len(rows) != 32:
        raise ValueError(f"Expected 32 rows, got {len(rows)}")
    for idx, row in enumerate(rows):
        if len(row) != 32:
            raise ValueError(f"Row {idx} expected length 32, got {len(row)}")
        for ch in row:
            if ch != " " and ch not in ANCHORS:
                raise ValueError(f"Row {idx} contains unsupported key {ch!r}")
    if "W" not in "".join(rows):
        raise ValueError("32x32 portrait must contain 'W' eye-shine key")
    if "R" not in rows[5] or "R" not in rows[6]:
        raise ValueError(
            f"Rows 5 and 6 must contain 'R' (for home-splash.test.tsx); got row5={rows[5]!r}, row6={rows[6]!r}"
        )


def main() -> None:
    here = Path(__file__).resolve().parent
    default_in = here.parent / "tui" / "assets" / "veasel-companion-pixel-v8.png"
    default_out = here / "tui-portrait-rows.json"

    parser = argparse.ArgumentParser(description="Quantize Veasel mascot PNG into 32x32 TUI sprite rows.")
    parser.add_argument("--input", type=Path, default=default_in)
    parser.add_argument("--output", type=Path, default=default_out)
    args = parser.parse_args()

    rows = quantize_to_32x32(args.input)
    args.output.write_text(json.dumps({"width": 32, "height": 32, "rows": rows}, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {args.output} (32x32 verified)")
    for i, r in enumerate(rows):
        print(f"{i:02d}: |{r}|")


if __name__ == "__main__":
    main()
