#!/usr/bin/env python3
"""Unit tests for build-screenshots-manifest.py."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import struct
import tempfile
import unittest
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parent / "build-screenshots-manifest.py"
SPEC = importlib.util.spec_from_file_location("build_screenshots_manifest", SCRIPT_PATH)
assert SPEC is not None and SPEC.loader is not None
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def make_minimal_png(width: int, height: int) -> bytes:
    ihdr_data = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_len = struct.pack(">I", len(ihdr_data))
    ihdr_crc = struct.pack(">I", 0)
    return b"\x89PNG\r\n\x1a\n" + ihdr_len + b"IHDR" + ihdr_data + ihdr_crc


class BuildScreenshotsManifestTests(unittest.TestCase):
    def test_build_manifest_records_dimensions_and_sha256(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            shots_dir = Path(tmp)
            desktop_bytes = make_minimal_png(2880, 1800)
            tui_bytes = make_minimal_png(2400, 1360)
            (shots_dir / "desktop-focus-obsidian.png").write_bytes(desktop_bytes)
            (shots_dir / "tui-obsidian.png").write_bytes(tui_bytes)

            out_path = shots_dir / "screenshots-manifest.json"
            rc = MODULE.main(
                [
                    "--screenshots-dir",
                    str(shots_dir),
                    "--output",
                    str(out_path),
                    "--commit-sha",
                    "deadbeef" * 5,
                    "--version",
                    "0.135.0",
                    "--captured-at",
                    "2026-12-15T04:00:00Z",
                ]
            )
            self.assertEqual(rc, 0)
            manifest = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["schema_version"], 1)
            self.assertEqual(manifest["commit_sha"], "deadbeef" * 5)
            self.assertEqual(manifest["version"], "0.135.0")
            self.assertEqual(manifest["captured_at"], "2026-12-15T04:00:00Z")
            self.assertEqual(manifest["count"], 2)

            by_name = {item["filename"]: item for item in manifest["screenshots"]}
            self.assertEqual(by_name["desktop-focus-obsidian.png"]["width"], 2880)
            self.assertEqual(by_name["desktop-focus-obsidian.png"]["height"], 1800)
            self.assertEqual(by_name["desktop-focus-obsidian.png"]["surface"], "desktop")
            self.assertEqual(by_name["desktop-focus-obsidian.png"]["route"], "/focus")
            self.assertEqual(by_name["desktop-focus-obsidian.png"]["theme"], "obsidian")
            self.assertEqual(
                by_name["desktop-focus-obsidian.png"]["sha256"],
                hashlib.sha256(desktop_bytes).hexdigest(),
            )
            self.assertEqual(by_name["tui-obsidian.png"]["width"], 2400)
            self.assertEqual(by_name["tui-obsidian.png"]["height"], 1360)
            self.assertEqual(by_name["tui-obsidian.png"]["surface"], "tui")
            self.assertEqual(manifest["checksums"]["tui-obsidian.png"], hashlib.sha256(tui_bytes).hexdigest())

    def test_rejects_empty_directory_and_bad_png(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            shots_dir = Path(tmp)
            with self.assertRaises(ValueError):
                MODULE.build_manifest(shots_dir)
            (shots_dir / "broken.png").write_bytes(b"not-a-png")
            with self.assertRaises(ValueError):
                MODULE.build_manifest(shots_dir)


if __name__ == "__main__":
    unittest.main()
