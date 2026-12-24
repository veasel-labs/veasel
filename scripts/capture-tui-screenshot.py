#!/usr/bin/env python3
"""Capture a high-resolution Veasel TUI screenshot (2400x1360 Retina PNG).

Runs the real Veasel TUI (`tui/` SolidJS + OpenTUI renderer or standalone
`veasel-tui` binary) inside a clean 120x36 Linux PTY against a deterministic
loopback fixture API, parses the truecolor ANSI terminal buffer, renders a
themed terminal card HTML frame with JetBrains Mono, and captures a 2x Retina
PNG via Playwright Chromium.
"""

from __future__ import annotations

import argparse
import codecs
import fcntl
import html
import http.server
import json
import os
import pty
import re
import secrets
import select
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import threading
import time
import unicodedata
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TUI_DIR = REPO_ROOT / "tui"
DESKTOP_DIR = REPO_ROOT / "desktop"

COLS = 120
ROWS = 36
DEFAULT_BG = "#0D101D"
DEFAULT_FG = "#F4EFE6"

THEME_STYLES: dict[str, dict[str, str]] = {
    "twilight": {
        "label": "Twilight",
        "shell_bg": "#0D101D",
        "titlebar_bg": "#101424",
        "border": "#2C3552",
        "hearth_border": "rgba(245, 166, 35, 0.34)",
        "fg": "#F4EFE6",
        "title_fg": "#F4EFE6",
        "muted_fg": "#9791AA",
        "badge_fg": "#34D399",
        "badge_bg": "rgba(52, 211, 153, 0.12)",
        "badge_border": "rgba(52, 211, 153, 0.32)",
    },
    "obsidian": {
        "label": "Obsidian",
        "shell_bg": "#090A0D",
        "titlebar_bg": "#101218",
        "border": "#262C38",
        "hearth_border": "rgba(120, 72, 28, 0.55)",
        "fg": "#F1F3F7",
        "title_fg": "#C9D1D9",
        "muted_fg": "#8B949E",
        "badge_fg": "#39FF9B",
        "badge_bg": "rgba(57, 255, 155, 0.10)",
        "badge_border": "rgba(57, 255, 155, 0.25)",
    },
    "mint": {
        "label": "Mint",
        "shell_bg": "#0B0E12",
        "titlebar_bg": "#11161D",
        "border": "#242E38",
        "hearth_border": "rgba(43, 79, 74, 0.6)",
        "fg": "#B7C0C8",
        "title_fg": "#9AF7C9",
        "muted_fg": "#919CA6",
        "badge_fg": "#9AF7C9",
        "badge_bg": "rgba(154, 247, 201, 0.10)",
        "badge_border": "rgba(154, 247, 201, 0.28)",
    },
    "ember": {
        "label": "Ember",
        "shell_bg": "#100E0C",
        "titlebar_bg": "#1C1712",
        "border": "#3A3228",
        "hearth_border": "rgba(110, 75, 42, 0.6)",
        "fg": "#CBBFB0",
        "title_fg": "#F0B56A",
        "muted_fg": "#9D9181",
        "badge_fg": "#F0B56A",
        "badge_bg": "rgba(240, 181, 106, 0.12)",
        "badge_border": "rgba(240, 181, 106, 0.3)",
    },
    "slate": {
        "label": "Slate",
        "shell_bg": "#0B0E14",
        "titlebar_bg": "#141A24",
        "border": "#2A3444",
        "hearth_border": "rgba(59, 79, 107, 0.5)",
        "fg": "#B4BFCC",
        "title_fg": "#93C5FD",
        "muted_fg": "#8494A8",
        "badge_fg": "#93C5FD",
        "badge_bg": "rgba(147, 197, 253, 0.12)",
        "badge_border": "rgba(147, 197, 253, 0.3)",
    },
    "aurora": {
        "label": "Aurora",
        "shell_bg": "#061012",
        "titlebar_bg": "#0E1C20",
        "border": "#1F3A3E",
        "hearth_border": "rgba(31, 89, 94, 0.55)",
        "fg": "#B4C9CB",
        "title_fg": "#5EEAD4",
        "muted_fg": "#7F9A9E",
        "badge_fg": "#5EEAD4",
        "badge_bg": "rgba(94, 234, 212, 0.12)",
        "badge_border": "rgba(94, 234, 212, 0.3)",
    },
    "hornero-signal": {
        "label": "Hornero Signal",
        "shell_bg": "#11161F",
        "titlebar_bg": "#171E2B",
        "border": "#283449",
        "hearth_border": "rgba(122, 83, 33, 0.55)",
        "fg": "#E7EDF6",
        "title_fg": "#E7EDF6",
        "muted_fg": "#9AA8BF",
        "badge_fg": "#5BC0BE",
        "badge_bg": "rgba(91, 192, 190, 0.12)",
        "badge_border": "rgba(91, 192, 190, 0.3)",
    },
    "hornero-signal-day": {
        "label": "Hornero Signal Day",
        "shell_bg": "#F4F1EA",
        "titlebar_bg": "#F4F1EA",
        "border": "#D5CFC2",
        "hearth_border": "rgba(154, 90, 7, 0.35)",
        "fg": "#151B26",
        "title_fg": "#151B26",
        "muted_fg": "#4B5568",
        "badge_fg": "#0D7377",
        "badge_bg": "rgba(13, 115, 119, 0.10)",
        "badge_border": "rgba(13, 115, 119, 0.28)",
    },
    "day": {
        "label": "Daylight",
        "shell_bg": "#F8FAFC",
        "titlebar_bg": "#F1F5F9",
        "border": "#CBD5E1",
        "hearth_border": "rgba(180, 83, 9, 0.35)",
        "fg": "#0F172A",
        "title_fg": "#0F172A",
        "muted_fg": "#475569",
        "badge_fg": "#047857",
        "badge_bg": "rgba(4, 120, 87, 0.10)",
        "badge_border": "rgba(4, 120, 87, 0.28)",
    },
    "mono": {
        "label": "Mono",
        "shell_bg": "#000000",
        "titlebar_bg": "#111111",
        "border": "#333333",
        "hearth_border": "rgba(85, 85, 85, 0.6)",
        "fg": "#C8C8C8",
        "title_fg": "#F5F5F5",
        "muted_fg": "#9A9A9A",
        "badge_fg": "#7DFFA0",
        "badge_bg": "rgba(125, 255, 160, 0.10)",
        "badge_border": "rgba(125, 255, 160, 0.28)",
    },
    "contrast": {
        "label": "Contrast",
        "shell_bg": "#FFFFFF",
        "titlebar_bg": "#FFFFFF",
        "border": "#000000",
        "hearth_border": "#000000",
        "fg": "#000000",
        "title_fg": "#000000",
        "muted_fg": "#222222",
        "badge_fg": "#006600",
        "badge_bg": "rgba(0, 102, 0, 0.08)",
        "badge_border": "#006600",
    },
}


def resolve_theme_style(theme_id: str) -> dict[str, str]:
    normalized = (theme_id or "twilight").strip().lower()
    if normalized == "dusk":
        normalized = "twilight"
    elif normalized in ("meadow", "daylight", "iris"):
        normalized = "day"
    elif normalized == "grove":
        normalized = "mint"
    return THEME_STYLES.get(normalized, THEME_STYLES["twilight"])

STANDARD_PALETTE = [
    "#0B0D11",  # 0 black
    "#F85149",  # 1 red
    "#39FF9B",  # 2 green
    "#F5A623",  # 3 yellow / signal amber
    "#58A6FF",  # 4 blue
    "#BC8CFF",  # 5 magenta
    "#56D4DD",  # 6 cyan
    "#C9D1D9",  # 7 white
    "#6E7681",  # 8 bright black
    "#FF7B72",  # 9 bright red
    "#56D364",  # 10 bright green
    "#E3B341",  # 11 bright yellow
    "#79C0FF",  # 12 bright blue
    "#D2A8FF",  # 13 bright magenta
    "#76E3EA",  # 14 bright cyan
    "#F0F6FC",  # 15 bright white
]


def xterm_256_to_hex(index: int) -> str:
    if 0 <= index < 16:
        return STANDARD_PALETTE[index]
    if 16 <= index <= 231:
        idx = index - 16
        r = idx // 36
        g = (idx % 36) // 6
        b = idx % 6
        steps = [0, 95, 135, 175, 215, 255]
        return f"#{steps[r]:02X}{steps[g]:02X}{steps[b]:02X}"
    if 232 <= index <= 255:
        v = 8 + (index - 232) * 10
        return f"#{v:02X}{v:02X}{v:02X}"
    return DEFAULT_FG


def char_width(ch: str) -> int:
    if unicodedata.combining(ch):
        return 0
    return 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1


class Cell:
    __slots__ = ("ch", "fg", "bg", "bold", "dim", "italic", "underline")

    def __init__(
        self,
        ch: str = " ",
        fg: str = DEFAULT_FG,
        bg: str = DEFAULT_BG,
        bold: bool = False,
        dim: bool = False,
        italic: bool = False,
        underline: bool = False,
    ) -> None:
        self.ch = ch
        self.fg = fg
        self.bg = bg
        self.bold = bold
        self.dim = dim
        self.italic = italic
        self.underline = underline

    def clone(self) -> Cell:
        return Cell(self.ch, self.fg, self.bg, self.bold, self.dim, self.italic, self.underline)


class AnsiTruecolorScreen:
    """120x36 VT terminal model preserving 24-bit truecolor & SGR attributes."""

    def __init__(
        self,
        rows: int = ROWS,
        cols: int = COLS,
        default_bg: str = DEFAULT_BG,
        default_fg: str = DEFAULT_FG,
    ) -> None:
        self.rows = rows
        self.cols = cols
        self.default_bg = default_bg
        self.default_fg = default_fg
        self._grid = self._blank_grid()
        self._alt_grid: list[list[Cell]] | None = None
        self._row = 0
        self._col = 0
        self._saved = (0, 0)
        self._scroll_top = 0
        self._scroll_bottom = rows - 1
        self._fg = default_fg
        self._bg = default_bg
        self._bold = False
        self._dim = False
        self._italic = False
        self._underline = False
        self._inverse = False
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._state = ""
        self._params = ""

    def _blank_cell(self) -> Cell:
        return Cell(" ", self.default_fg, self._bg)

    def _blank_grid(self) -> list[list[Cell]]:
        return [[Cell(" ", self.default_fg, self.default_bg) for _ in range(self.cols)] for _ in range(self.rows)]

    def feed(self, data: bytes) -> None:
        for ch in self._decoder.decode(data):
            self._consume(ch)

    def plain_text(self) -> str:
        return "\n".join("".join(c.ch for c in row).rstrip() for row in self._grid)

    def _consume(self, ch: str) -> None:
        if self._state == "esc":
            self._state = ""
            if ch == "[":
                self._state = "csi"
                self._params = ""
            elif ch == "]":
                self._state = "osc"
            elif ch in "_PXM^":
                self._state = "esc_str"
            elif ch in "()#%":
                self._state = "charset"
            elif ch == "7":
                self._saved = (self._row, self._col)
            elif ch == "8":
                self._row, self._col = self._saved
            elif ch == "M":
                if self._row == self._scroll_top:
                    self._scroll_down(1)
                else:
                    self._row = max(0, self._row - 1)
            elif ch in "DE":
                self._newline()
                if ch == "E":
                    self._col = 0
            elif ch == "c":
                self._grid = self._blank_grid()
                self._row = self._col = 0
            return
        if self._state == "osc":
            if ch in ("\x07", "\x1b"):
                self._state = "esc" if ch == "\x1b" else ""
            return
        if self._state == "esc_str":
            if ch == "\x1b":
                self._state = "esc"
            return
        if self._state == "charset":
            self._state = ""
            return
        if self._state == "csi":
            if "@" <= ch <= "~":
                self._csi(ch)
                self._state = ""
            else:
                self._params += ch
            return
        if ch == "\x1b":
            self._state = "esc"
        elif ch == "\r":
            self._col = 0
        elif ch in ("\n", "\x0b", "\x0c"):
            self._newline()
        elif ch == "\b":
            self._col = max(0, self._col - 1)
        elif ch == "\t":
            self._col = min(self.cols - 1, (self._col // 8 + 1) * 8)
        elif ch >= " ":
            self._put(ch)

    def _put(self, ch: str) -> None:
        w = char_width(ch)
        if w == 0:
            return
        if self._col >= self.cols:
            self._col = 0
            self._newline()
        fg = self._bg if self._inverse else self._fg
        bg = self._fg if self._inverse else self._bg
        self._grid[self._row][self._col] = Cell(
            ch, fg, bg, self._bold, self._dim, self._italic, self._underline
        )
        if w == 2 and self._col + 1 < self.cols:
            self._grid[self._row][self._col + 1] = Cell(
                "", fg, bg, self._bold, self._dim, self._italic, self._underline
            )
        self._col += w

    def _newline(self) -> None:
        if self._row == self._scroll_bottom:
            self._scroll_up(1)
        elif self._row < self.rows - 1:
            self._row += 1

    def _scroll_up(self, count: int) -> None:
        for _ in range(count):
            del self._grid[self._scroll_top]
            self._grid.insert(self._scroll_bottom, [self._blank_cell() for _ in range(self.cols)])

    def _scroll_down(self, count: int) -> None:
        for _ in range(count):
            del self._grid[self._scroll_bottom]
            self._grid.insert(self._scroll_top, [self._blank_cell() for _ in range(self.cols)])

    def _erase_line(self, mode: int) -> None:
        row = self._grid[self._row]
        if mode == 0:
            start, end = self._col, self.cols
        elif mode == 1:
            start, end = 0, min(self.cols, self._col + 1)
        else:
            start, end = 0, self.cols
        for col in range(start, end):
            row[col] = self._blank_cell()

    def _erase_screen(self, mode: int) -> None:
        if mode == 0:
            self._erase_line(0)
            for r in range(self._row + 1, self.rows):
                self._grid[r] = [self._blank_cell() for _ in range(self.cols)]
        elif mode == 1:
            self._erase_line(1)
            for r in range(0, self._row):
                self._grid[r] = [self._blank_cell() for _ in range(self.cols)]
        else:
            self._grid = [[self._blank_cell() for _ in range(self.cols)] for _ in range(self.rows)]

    def _parse_nums(self, raw: str, default: int = 1) -> list[int]:
        if not raw:
            return [default]
        out: list[int] = []
        for part in raw.split(";"):
            if part == "":
                out.append(default)
            else:
                try:
                    out.append(int(part))
                except ValueError:
                    out.append(default)
        return out

    def _apply_sgr(self, raw: str) -> None:
        if not raw:
            tokens = ["0"]
        else:
            tokens = raw.split(";")
        i = 0
        while i < len(tokens):
            tok = tokens[i]
            if ":" in tok:
                sub = tok.split(":")
                if sub[0] in ("38", "48") and len(sub) >= 5 and sub[1] == "2":
                    r, g, b = int(sub[-3] or 0), int(sub[-2] or 0), int(sub[-1] or 0)
                    color = f"#{r:02X}{g:02X}{b:02X}"
                    if sub[0] == "38":
                        self._fg = color
                    else:
                        self._bg = color
                i += 1
                continue
            code = int(tok) if tok.isdigit() else 0
            if code == 0:
                self._fg = self.default_fg
                self._bg = self.default_bg
                self._bold = False
                self._dim = False
                self._italic = False
                self._underline = False
                self._inverse = False
            elif code == 1:
                self._bold = True
            elif code == 2:
                self._dim = True
            elif code == 3:
                self._italic = True
            elif code == 4:
                self._underline = True
            elif code == 7:
                self._inverse = True
            elif code == 22:
                self._bold = False
                self._dim = False
            elif code == 23:
                self._italic = False
            elif code == 24:
                self._underline = False
            elif code == 27:
                self._inverse = False
            elif 30 <= code <= 37:
                self._fg = STANDARD_PALETTE[code - 30]
            elif code == 39:
                self._fg = self.default_fg
            elif 40 <= code <= 47:
                self._bg = STANDARD_PALETTE[code - 40]
            elif code == 49:
                self._bg = self.default_bg
            elif 90 <= code <= 97:
                self._fg = STANDARD_PALETTE[8 + (code - 90)]
            elif 100 <= code <= 107:
                self._bg = STANDARD_PALETTE[8 + (code - 100)]
            elif code in (38, 48):
                is_fg = code == 38
                if i + 1 < len(tokens) and tokens[i + 1] == "5" and i + 2 < len(tokens):
                    idx = int(tokens[i + 2]) if tokens[i + 2].isdigit() else 0
                    color = xterm_256_to_hex(idx)
                    if is_fg:
                        self._fg = color
                    else:
                        self._bg = color
                    i += 2
                elif i + 1 < len(tokens) and tokens[i + 1] == "2" and i + 4 < len(tokens):
                    r = max(0, min(255, int(tokens[i + 2] or 0)))
                    g = max(0, min(255, int(tokens[i + 3] or 0)))
                    b = max(0, min(255, int(tokens[i + 4] or 0)))
                    color = f"#{r:02X}{g:02X}{b:02X}"
                    if is_fg:
                        self._fg = color
                    else:
                        self._bg = color
                    i += 4
            i += 1

    def _csi(self, final: str) -> None:
        params = self._params
        private = params.startswith("?")
        clean = params.lstrip("?>=<! ")
        if final == "m" and not private:
            self._apply_sgr(clean)
            return
        if private:
            modes = self._parse_nums(clean, 0)
            if final == "h" and any(m in (1049, 47, 1047) for m in modes):
                if self._alt_grid is None:
                    self._alt_grid = self._grid
                self._grid = self._blank_grid()
                self._row = self._col = 0
            elif final == "l" and any(m in (1049, 47, 1047) for m in modes):
                if self._alt_grid is not None:
                    self._grid = self._alt_grid
                    self._alt_grid = None
            return
        if final in ("H", "f"):
            vals = self._parse_nums(clean, 1)
            row = (vals[0] if len(vals) >= 1 else 1) - 1
            col = (vals[1] if len(vals) >= 2 else 1) - 1
            self._row = max(0, min(self.rows - 1, row))
            self._col = max(0, min(self.cols - 1, col))
        elif final == "A":
            self._row = max(0, self._row - self._parse_nums(clean, 1)[0])
        elif final == "B":
            self._row = min(self.rows - 1, self._row + self._parse_nums(clean, 1)[0])
        elif final == "C":
            self._col = min(self.cols - 1, self._col + self._parse_nums(clean, 1)[0])
        elif final == "D":
            self._col = max(0, self._col - self._parse_nums(clean, 1)[0])
        elif final == "G":
            self._col = max(0, min(self.cols - 1, self._parse_nums(clean, 1)[0] - 1))
        elif final == "d":
            self._row = max(0, min(self.rows - 1, self._parse_nums(clean, 1)[0] - 1))
        elif final == "J":
            self._erase_screen(self._parse_nums(clean, 0)[0])
        elif final == "K":
            self._erase_line(self._parse_nums(clean, 0)[0])
        elif final == "X":
            n = self._parse_nums(clean, 1)[0]
            for c in range(self._col, min(self.cols, self._col + n)):
                self._grid[self._row][c] = self._blank_cell()
        elif final == "S":
            self._scroll_up(self._parse_nums(clean, 1)[0])
        elif final == "T":
            self._scroll_down(self._parse_nums(clean, 1)[0])
        elif final == "r":
            vals = self._parse_nums(clean, 1)
            top = max(0, (vals[0] if len(vals) >= 1 else 1) - 1)
            bot = min(self.rows - 1, (vals[1] if len(vals) >= 2 else self.rows) - 1)
            if top < bot:
                self._scroll_top = top
                self._scroll_bottom = bot
        elif final == "s":
            self._saved = (self._row, self._col)
        elif final == "u":
            self._row, self._col = self._saved

    def to_html_rows(self) -> str:
        lines: list[str] = []
        for row in self._grid:
            spans: list[str] = []
            cur_style: tuple[str, str, bool, bool, bool, bool] | None = None
            buf: list[str] = []

            def flush() -> None:
                if not buf or cur_style is None:
                    return
                fg, bg, bold, dim, italic, underline = cur_style
                css_parts = [f"color:{fg}"]
                if bg != self.default_bg:
                    css_parts.append(f"background:{bg}")
                if bold:
                    css_parts.append("font-weight:700")
                if dim:
                    css_parts.append("opacity:0.72")
                if italic:
                    css_parts.append("font-style:italic")
                if underline:
                    css_parts.append("text-decoration:underline")
                text = html.escape("".join(buf))
                spans.append(f'<span style="{";".join(css_parts)}">{text}</span>')
                buf.clear()

            for cell in row:
                if cell.ch == "":
                    continue
                style = (cell.fg, cell.bg, cell.bold, cell.dim, cell.italic, cell.underline)
                if style != cur_style:
                    flush()
                    cur_style = style
                buf.append(cell.ch)
            flush()
            lines.append(f'<div class="term-row">{"".join(spans)}</div>')
        return "".join(lines)


def build_tui_fixture_data() -> dict[str, object]:
    session_id = "sess-obsidian-auth"
    sessions = [
        {
            "id": session_id,
            "title": "Harden sandbox policy",
            "directory": "/ws/veasel",
            "created_at": "2026-12-15T03:12:00.000Z",
            "preferred_provider": "claude-code",
            "preferred_model": "claude-sonnet-4-6",
            "last_provider": "claude-code",
            "last_model": "claude-sonnet-4-6",
            "permission_mode": "ask",
            "prefs_version": 3,
        },
        {
            "id": "sess-refinery-queue",
            "title": "Refinery Gate 2",
            "directory": "/ws/veasel",
            "created_at": "2026-12-15T02:40:00.000Z",
            "preferred_provider": "codex",
            "preferred_model": "gpt-5.4",
            "permission_mode": "accept-edits",
            "prefs_version": 2,
        },
        {
            "id": "sess-gateway-ratelimit",
            "title": "SSE backpressure",
            "directory": "/ws/api-gateway",
            "created_at": "2026-12-15T01:55:00.000Z",
            "preferred_provider": "muse",
            "preferred_model": "muse-wonder-1.0",
            "permission_mode": "ask",
            "prefs_version": 1,
        },
    ]

    messages = [
        {
            "id": 1,
            "session_id": session_id,
            "role": "user",
            "content": "Audit src/sandbox_policy.v so stdio MCP servers fail closed without bubblewrap, and verify with tests.",
            "created_at": "2026-12-15T03:12:04.000Z",
        },
        {
            "id": 2,
            "session_id": session_id,
            "role": "tool",
            "content": "read_file: src/sandbox_policy.v (142 lines) · 18ms",
            "created_at": "2026-12-15T03:12:06.000Z",
        },
        {
            "id": 3,
            "session_id": session_id,
            "role": "tool",
            "content": "edit_file: src/sandbox_policy.v (+14 -3 lines, queued for review) · 24ms",
            "created_at": "2026-12-15T03:12:09.000Z",
        },
        {
            "id": 4,
            "session_id": session_id,
            "role": "tool",
            "content": "shell: v -cc clang test sandbox_policy_test.v · 14 passed in 420ms",
            "created_at": "2026-12-15T03:12:14.000Z",
        },
        {
            "id": 5,
            "session_id": session_id,
            "role": "assistant",
            "content": (
                "Hardened `evaluate_sandbox_policy()` in `src/sandbox_policy.v` to fail closed on Linux when "
                "`bwrap` is missing:\n\n"
                "- **Fail closed**: returns `.refused_missing_runtime` unless `allow_unsandboxed` is explicitly set\n"
                "- **Verification**: `sandbox_policy_test.v` passes 14/14 assertions under `VJOBS=1`\n\n"
                "```v\n"
                "pub fn evaluate_sandbox_policy(policy SandboxPolicy, has_bwrap bool) SandboxDecision {\n"
                "    if has_bwrap { return .isolated }\n"
                "    return if policy.allow_unsandboxed { .unsandboxed_override } else { .refused_missing_runtime }\n"
                "}\n"
                "```"
            ),
            "created_at": "2026-12-15T03:12:18.000Z",
        },
    ]

    model_settings = {
        "active_provider": "claude-code",
        "active_model": "claude-sonnet-4-6",
        "active_provider_source": "auto-cli",
        "model_ready": True,
        "profiles": {},
        "providers": [
            {"id": "claude-code", "name": "Claude Code", "protocol": "installed-cli", "models": []},
            {"id": "codex", "name": "OpenAI Codex", "protocol": "installed-cli", "models": []},
        ],
        "cli_providers": [
            {
                "id": "claude-code",
                "name": "Claude Code",
                "exec": "claude",
                "protocol": "stream-json",
                "installed": True,
                "version": "2.1.12",
                "auth_probe_present": True,
                "auth_state": "verified",
                "auth_method": "oauth",
                "account_mode": "max",
                "permission_modes": ["ask", "accept-edits", "plan", "bypass"],
                "session_resume_verified": True,
                "usage_reporting": "session",
                "launchable": True,
            }
        ],
    }

    pending_edits = [
        {
            "id": "edit-sandbox-1",
            "path": "src/sandbox_policy.v",
            "status": "pending",
            "summary": "Enforce fail-closed bubblewrap check on Linux",
            "created_at": "2026-12-15T03:12:09.000Z",
        }
    ]

    return {
        "session_id": session_id,
        "sessions": sessions,
        "messages": messages,
        "model_settings": model_settings,
        "pending_edits": pending_edits,
    }


def start_mock_server(token: str) -> tuple[http.server.ThreadingHTTPServer, int, threading.Event]:
    fixtures = build_tui_fixture_data()
    stop_event = threading.Event()

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: object) -> None:
            return

        def _send_json(self, status: int, payload: object) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            path = self.path.split("?", 1)[0]
            if path == "/v1/health":
                self._send_json(200, {"healthy": True, "auth": "bearer", "protocol": 1, "version": "0.135.0"})
                return

            auth = self.headers.get("Authorization", "")
            if auth != f"Bearer {token}":
                self._send_json(401, {"error": "unauthorized"})
                return

            if path == "/v1/capabilities":
                self._send_json(200, {"features": ["editor", "lsp", "teamwork"]})
            elif path == "/v1/config/model":
                self._send_json(200, fixtures["model_settings"])
            elif path == "/v1/sessions":
                self._send_json(200, fixtures["sessions"])
            elif path == "/v1/providers/cli":
                self._send_json(200, fixtures["model_settings"]["cli_providers"])
            elif path == "/v1/usage":
                self._send_json(200, {"usage_reported": True, "input_tokens": 184320, "output_tokens": 42190, "cost_usd": 1.482})
            elif path == "/v1/plugins":
                self._send_json(200, {"plugins": []})
            elif path == "/v1/plugins/links":
                self._send_json(200, {"links": []})
            elif path == "/v1/plugins/library":
                self._send_json(200, {"plugins": []})
            elif path == "/v1/mcp-servers":
                self._send_json(200, {"servers": []})
            elif path == "/v1/events":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                try:
                    self.wfile.write(b": connected\n\n")
                    self.wfile.flush()
                    while not stop_event.is_set():
                        time.sleep(0.1)
                except OSError:
                    pass
            elif path.startswith("/v1/sessions/"):
                rest = path[len("/v1/sessions/"):]
                sid, _, sub = rest.partition("/")
                if sub == "messages":
                    self._send_json(200, fixtures["messages"] if sid == fixtures["session_id"] else [])
                elif sub == "workspace/edits":
                    self._send_json(200, fixtures["pending_edits"] if sid == fixtures["session_id"] else [])
                elif sub in ("workspace/commands", "mcp-tool-calls", "cli-approvals", "subagents", "operations", "skills"):
                    self._send_json(200, [])
                elif sub == "teamwork":
                    self._send_json(200, {"session_id": sid, "active": None, "runs": []})
                elif sub == "usage":
                    self._send_json(200, {"usage_reported": True, "input_tokens": 12480, "output_tokens": 2140, "cost_usd": 0.0842})
                elif sub == "workspace/git/worktrees":
                    self._send_json(200, {"worktrees": [{"path": "/ws/veasel", "branch": "main", "is_main": True}]})
                else:
                    self._send_json(200, {})
            else:
                self._send_json(200, {})

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    server.handle_error = lambda request, client_address: None
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port, stop_event


def capture_pty_frame(
    port: int,
    token: str,
    tui_bin: Path | None,
    theme: str = "twilight",
    screen_mode: str = "session",
) -> AnsiTruecolorScreen:
    theme_style = resolve_theme_style(theme)
    screen = AnsiTruecolorScreen(
        ROWS,
        COLS,
        default_bg=theme_style["shell_bg"],
        default_fg=theme_style["fg"],
    )
    tmp_home = Path(tempfile.mkdtemp(prefix="veasel-tui-shot-"))
    data_dir = tmp_home / "data"
    cfg_dir = tmp_home / "config"
    data_dir.mkdir()
    cfg_dir.mkdir()

    env = os.environ.copy()
    env.update(
        {
            "HOME": str(tmp_home),
            "XDG_CONFIG_HOME": str(cfg_dir),
            "VEASEL_DATA_DIR": str(data_dir),
            "VEASEL_API_URL": f"http://127.0.0.1:{port}",
            "VEASEL_API_TOKEN": token,
            "VEASEL_TUI_THEME": theme,
            "VEASEL_TUI_REDUCED_MOTION": "1",
            "VEASEL_PROJECT_DIR": "/ws/veasel",
            "TERM": "xterm-256color",
            "COLORTERM": "truecolor",
            "LANG": "C.UTF-8",
        }
    )

    if tui_bin is not None:
        cmd = [str(tui_bin)]
        cwd = str(tui_bin.parent)
    else:
        bun_path = shutil.which("bun") or str(Path.home() / ".bun" / "bin" / "bun")
        if not Path(bun_path).exists():
            raise FileNotFoundError("bun binary not found; pass --tui-bin or install bun")
        cmd = [bun_path, "run", "src/entry.ts"]
        cwd = str(TUI_DIR)

    master_fd, slave_fd = pty.openpty()
    fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))
    fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))

    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        env=env,
        stdin=slave_fd,
        stdout=slave_fd,
        stderr=slave_fd,
        start_new_session=True,
        close_fds=True,
    )
    os.close(slave_fd)

    def drain_for(timeout_s: float, stop_predicate=None) -> bool:
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            remaining = max(0.01, min(0.1, deadline - time.monotonic()))
            readable, _, _ = select.select([master_fd], [], [], remaining)
            if readable:
                try:
                    chunk = os.read(master_fd, 65536)
                except OSError:
                    break
                if not chunk:
                    break
                screen.feed(chunk)
                if stop_predicate and stop_predicate(screen.plain_text()):
                    return True
        return False

    try:
        # 1. Wait for home session list + HomeSplash to render.
        home_ready = drain_for(
            15.0,
            lambda txt: "Harden sandbox policy" in txt and ("VEASEL" in txt if screen_mode == "splash" else True),
        )
        if not home_ready:
            raise RuntimeError(f"TUI did not render home sessions.\nScreen:\n{screen.plain_text()}")

        if screen_mode == "session":
            # Let home settle briefly, then press Enter to open the primary session.
            drain_for(0.25)
            os.write(master_fd, b"\r")

            # 2. Wait for transcript + markdown code block + composer to render.
            session_ready = drain_for(
                15.0,
                lambda txt: "evaluate_sandbox_policy" in txt and "sandbox_policy_test.v" in txt,
            )
            if not session_ready:
                raise RuntimeError(f"TUI did not render active session transcript.\nScreen:\n{screen.plain_text()}")

        # Drain remaining differential frame bytes until output settles.
        last_change = time.monotonic()
        end_deadline = time.monotonic() + 2.5
        while time.monotonic() < end_deadline:
            readable, _, _ = select.select([master_fd], [], [], 0.1)
            if readable:
                try:
                    chunk = os.read(master_fd, 65536)
                except OSError:
                    break
                if chunk:
                    screen.feed(chunk)
                    last_change = time.monotonic()
            elif time.monotonic() - last_change >= 0.45:
                break
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except OSError:
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
        os.close(master_fd)
        shutil.rmtree(tmp_home, ignore_errors=True)

    return screen


def build_html_card(
    screen: AnsiTruecolorScreen,
    theme: str = "twilight",
    screen_mode: str = "session",
) -> str:
    theme_style = resolve_theme_style(theme)
    shell_bg = theme_style["shell_bg"]
    titlebar_bg = theme_style["titlebar_bg"]
    border = theme_style["border"]
    hearth_border = theme_style["hearth_border"]
    fg = theme_style["fg"]
    title_fg = theme_style["title_fg"]
    muted_fg = theme_style["muted_fg"]
    badge_fg = theme_style["badge_fg"]
    badge_bg = theme_style["badge_bg"]
    badge_border = theme_style["badge_border"]
    theme_label = theme_style["label"]
    screen_suffix = " · HomeSplash" if screen_mode == "splash" else ""
    rows_html = screen.to_html_rows()
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: 1200px;
    height: 680px;
    background: {shell_bg};
    color: {fg};
    overflow: hidden;
    font-family: 'JetBrains Mono', 'IBM Plex Mono', 'DejaVu Sans Mono', monospace;
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }}
  .frame {{
    width: 1200px;
    height: 680px;
    background: {shell_bg};
    border: 1px solid {border};
    box-shadow: inset 0 1px 0 {hearth_border};
    display: flex;
    flex-direction: column;
  }}
  .titlebar {{
    height: 36px;
    padding: 0 16px;
    background: {titlebar_bg};
    border-bottom: 1px solid {hearth_border};
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: {muted_fg};
  }}
  .dots {{
    display: flex;
    gap: 8px;
    align-items: center;
  }}
  .dot {{ width: 10px; height: 10px; border-radius: 50%; }}
  .dot.r {{ background: #FF5F56; }}
  .dot.y {{ background: #FFBD2E; }}
  .dot.g {{ background: #27C93F; }}
  .title {{
    letter-spacing: 0.02em;
    color: {title_fg};
    font-weight: 500;
  }}
  .badge {{
    font-size: 11px;
    color: {badge_fg};
    background: {badge_bg};
    border: 1px solid {badge_border};
    padding: 2px 8px;
    border-radius: 4px;
  }}
  .terminal {{
    flex: 1;
    padding: 12px 16px;
    background: {shell_bg};
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
  }}
  .screen {{
    display: flex;
    flex-direction: column;
    font-size: 15px;
    line-height: 17px;
    font-variant-ligatures: none;
  }}
  .term-row {{
    height: 17px;
    line-height: 17px;
    white-space: pre;
  }}
</style>
</head>
<body>
  <div class="frame">
    <div class="titlebar">
      <div class="dots">
        <span class="dot r"></span>
        <span class="dot y"></span>
        <span class="dot g"></span>
      </div>
      <div class="title">veasel-tui · {html.escape(theme_label)}{screen_suffix} · 120×36</div>
      <div class="badge">OPENTUI</div>
    </div>
    <div class="terminal">
      <div class="screen">{rows_html}</div>
    </div>
  </div>
</body>
</html>
"""


def render_html_to_png(html_content: str, out_png: Path) -> None:
    out_png.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="veasel-tui-html-") as tmp:
        html_path = Path(tmp) / "tui-card.html"
        html_path.write_text(html_content, encoding="utf-8")
        desktop_pkg = json.dumps(str(DESKTOP_DIR / "package.json"))
        node_script = f"""
import {{ createRequire }} from 'node:module';
const require = createRequire({desktop_pkg});
const {{ chromium }} = require('@playwright/test');
const [htmlPath, outPng] = process.argv.slice(2);
const browser = await chromium.launch({{ headless: true }});
try {{
  const page = await browser.newPage({{
    viewport: {{ width: 1200, height: 680 }},
    deviceScaleFactor: 2,
  }});
  await page.goto('file://' + htmlPath, {{ waitUntil: 'load' }});
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({{ path: outPng, type: 'png' }});
}} finally {{
  await browser.close();
}}
"""
        render_mjs = Path(tmp) / "render.mjs"
        render_mjs.write_text(node_script, encoding="utf-8")
        node_bin = shutil.which("node") or "node"
        subprocess.run(
            [node_bin, str(render_mjs), str(html_path), str(out_png)],
            cwd=str(DESKTOP_DIR),
            check=True,
        )


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        default=REPO_ROOT / "dist" / "screenshots" / "tui-obsidian.png",
        help="Output PNG path (default: dist/screenshots/tui-obsidian.png)",
    )
    parser.add_argument(
        "--tui-bin",
        type=Path,
        default=None,
        help="Optional prebuilt veasel-tui executable (defaults to `bun run src/entry.ts` in tui/)",
    )
    parser.add_argument(
        "--theme",
        type=str,
        default="twilight",
        help="Builtin or custom TUI theme id (default: twilight)",
    )
    parser.add_argument(
        "--screen",
        choices=("session", "splash"),
        default="session",
        help="Screen to capture: 'session' (active transcript) or 'splash' (HomeSplash) (default: session)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    token = secrets.token_hex(32)
    server, port, stop_event = start_mock_server(token)
    try:
        screen = capture_pty_frame(port, token, args.tui_bin, theme=args.theme, screen_mode=args.screen)
        card_html = build_html_card(screen, theme=args.theme, screen_mode=args.screen)
        render_html_to_png(card_html, args.out.resolve())
        print(f"Captured {args.out}")
    finally:
        stop_event.set()
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
