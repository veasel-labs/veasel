#!/usr/bin/env python3
"""Build screenshots-manifest.json with SHA-256 checksums, dimensions, and metadata."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import struct
import subprocess
import sys
from pathlib import Path

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

KNOWN_SCREENSHOTS: dict[str, dict[str, str]] = {
    "desktop-focus-obsidian.png": {"surface": "desktop", "route": "/focus", "theme": "obsidian"},
    "desktop-focus-daylight.png": {"surface": "desktop", "route": "/focus", "theme": "daylight"},
    "desktop-code-obsidian.png": {"surface": "desktop", "route": "/code", "theme": "obsidian"},
    "desktop-mission-control-obsidian.png": {
        "surface": "desktop",
        "route": "/mission-control",
        "theme": "obsidian",
    },
    "desktop-world-obsidian.png": {"surface": "desktop", "route": "/world", "theme": "obsidian"},
    "desktop-providers-obsidian.png": {"surface": "desktop", "route": "/providers", "theme": "obsidian"},
    "tui-obsidian.png": {"surface": "tui", "route": "tui", "theme": "obsidian"},
}


def read_png_dimensions(png_path: Path) -> tuple[int, int]:
    """Read (width, height) from a PNG file's IHDR chunk."""
    with png_path.open("rb") as fh:
        header = fh.read(24)
    if len(header) < 24 or header[:8] != PNG_SIGNATURE or header[12:16] != b"IHDR":
        raise ValueError(f"Invalid PNG header in {png_path}")
    width, height = struct.unpack(">II", header[16:24])
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid PNG dimensions ({width}x{height}) in {png_path}")
    return width, height


def compute_sha256(file_path: Path) -> str:
    """Compute lowercase SHA-256 hex digest of a file."""
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def detect_commit_sha(repo_root: Path) -> str:
    env_sha = os.environ.get("GITHUB_SHA", "").strip()
    if env_sha:
        return env_sha
    try:
        out = subprocess.check_output(
            ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        return out.strip() or "unknown"
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def detect_version(repo_root: Path) -> str:
    env_ver = os.environ.get("VEASEL_VERSION", "").strip()
    if env_ver:
        return env_ver
    pkg_json = repo_root / "desktop" / "package.json"
    if pkg_json.is_file():
        try:
            data = json.loads(pkg_json.read_text(encoding="utf-8"))
            ver = str(data.get("version", "")).strip()
            if ver:
                return ver
        except (OSError, ValueError):
            pass
    return "0.0.0-dev"


def build_manifest(
    screenshots_dir: Path,
    *,
    commit_sha: str | None = None,
    version: str | None = None,
    captured_at: str | None = None,
    repo_root: Path | None = None,
) -> dict[str, object]:
    """Scan PNGs in screenshots_dir and construct the manifest payload."""
    if not screenshots_dir.is_dir():
        raise FileNotFoundError(f"Screenshots directory does not exist: {screenshots_dir}")

    root = repo_root or Path(__file__).resolve().parents[1]
    png_files = sorted(p for p in screenshots_dir.iterdir() if p.is_file() and p.suffix.lower() == ".png")
    if not png_files:
        raise ValueError(f"No PNG screenshots found in {screenshots_dir}")

    entries: list[dict[str, object]] = []
    checksums: dict[str, str] = {}

    for png in png_files:
        width, height = read_png_dimensions(png)
        sha256 = compute_sha256(png)
        meta = KNOWN_SCREENSHOTS.get(png.name, {})
        entry: dict[str, object] = {
            "filename": png.name,
            "surface": meta.get("surface", "tui" if png.name.startswith("tui-") else "desktop"),
            "route": meta.get("route", "unknown"),
            "theme": meta.get("theme", "daylight" if "daylight" in png.name else "obsidian"),
            "width": width,
            "height": height,
            "bytes": png.stat().st_size,
            "sha256": sha256,
        }
        entries.append(entry)
        checksums[png.name] = sha256

    timestamp = captured_at or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema_version": 1,
        "commit_sha": commit_sha or detect_commit_sha(root),
        "version": version or detect_version(root),
        "captured_at": timestamp,
        "count": len(entries),
        "screenshots": entries,
        "checksums": checksums,
    }


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--screenshots-dir",
        type=Path,
        required=True,
        help="Directory containing captured PNG screenshots",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output manifest JSON path (default: <screenshots-dir>/screenshots-manifest.json)",
    )
    parser.add_argument("--commit-sha", default=None, help="Git commit SHA to record")
    parser.add_argument("--version", default=None, help="Product version string to record")
    parser.add_argument("--captured-at", default=None, help="UTC ISO-8601 timestamp override")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    output_path = args.output or (args.screenshots_dir / "screenshots-manifest.json")
    manifest = build_manifest(
        args.screenshots_dir,
        commit_sha=args.commit_sha,
        version=args.version,
        captured_at=args.captured_at,
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(f"{json.dumps(manifest, indent=2)}\n", encoding="utf-8")
    print(f"Wrote {output_path} ({manifest['count']} screenshots)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
