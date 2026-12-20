# VPM & V Package Ecosystem Research for Veasel Labs

**Audit Date:** 2026-12-14  
**Scope:** 37 VPM (`https://vpm.vlang.io/`) and GitHub V ecosystem packages evaluated across 4 domains for `veasel-labs/veasel` (pinned to V `0.5.3` `60dc7622` on `main`; V `0.5.x` compatibility verified via live VPM API, GitHub REST API, `v.mod`, `LICENSE`, CI workflows, and local V stdlib inspection).  
**Companion Docs:** [ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md) · [VLIB_REUSE.md](VLIB_REUSE.md)

**Status Legend:** `Verified/Working` · `Implemented-Unverified` · `Partial` · `Experimental` · `Deprecated / Archived` · `Broken / Missing`

---

## 1. Strategic Findings & License/Maintenance Landmines

1. **`libghostty-vt` C ABI 1.0 is production-ready:** `ghostty-org/ghostty` stabilized `libghostty-vt` at C ABI `1.0` (`1.0.2`, MIT, 31 modular headers). `Delta456/libghostty-v` pins `1.0.2` with SHA-256 verification and runs **green daily CI against V master** on Linux (needs upstream macOS/Windows CI).
2. **Cross-platform PTY/ConPTY is straightforward in pure V:** V's stdlib `term.ui` handles raw terminal I/O only (no PTY, no diffing renderer). `mahdirir/tm` (MIT, POSIX `openpty` + Windows ConPTY) and `tauraamui/lilly` prove a dedicated zero-dependency `veasel-pty` module is low-risk.
3. **First-party `vlang-science` stack is Veasel's strongest asset:** `vsl`, `vtl`, `vdl`, `vql`, `science-mcp`, `studio`, and `langchainv` (transferred from `ulises-jeremias/langchainv`) are MIT-licensed, actively maintained (Dec 2026), and green on V 0.5.x CI (`llama.v` needs a 2026-12-14 CI regression fix before adoption).
4. **Hard license & maintenance landmines identified:**
   - `vlang/v-analyzer` was **archived on 2026-12-01** in favor of `vlang/vls` (**GPL-2.0** — invoke strictly out-of-process via LSP stdio, never link).
   - `vededitor/ved-mini` is **GPL-3.0** and monolithic (`module main`).
   - `herudi/vjs`, `guweigang/vjsx`, `tauraamui/bobatea`, and `Freeboardtortoise/Vcurses` have **no `LICENSE` file** (legally unusable until licensed).
   - `xiusin.vwatch` and `duarteroso.glfw` are **HTTP 404 / deleted** on GitHub despite remaining indexed on VPM.
   - `vlang/pcre` bundles **PCRE1** (EOL since 2021) and uses deprecated `byteptr`; `prantlf/v-onig` (Oniguruma, MIT, 3-OS green CI) strictly dominates it.

---

## 2. Master Evaluation Table (37 Packages)

| # | Domain | Package | Repository | License | Last Commit | Status | Verdict |
|---:|---|---|---|---|---|---|---|
| 1 | Text/Edit | `brmassa.Rope` | `github.com/brmassa/rope` | MIT (`v.mod`; no `LICENSE`) | 2025-10-22 | Experimental | **Build Native in V** (needs `SumTree`/UTF-16/CoW) |
| 2 | Text/Edit | `vededitor/ved-mini` | `github.com/vededitor/ved-mini` | **GPL-3.0** | 2026-12-03 | Partial (app, CI fail) | **Reject** (copyleft + app-only) |
| 3 | Text/Edit | `whiter001.edit` | `github.com/whiter001/edit.v` | MIT (`v.mod`; no `LICENSE`) | 2026-10-01 | Implemented-Unverified | **Reject** as dep / Study `gap_buffer.v` |
| 4 | Text/Edit | `v-analyzer/v-tree-sitter` | `github.com/v-analyzer/v-tree-sitter` | MIT | 2023-11-21 | Stale (unverified 0.5.x) | **Fork & Improve** (bump Tree-sitter `0.24+`, 3-OS CI) |
| 5 | Text/Edit | `vlang/v-analyzer` | `github.com/vlang/v-analyzer` | MIT | 2026-12-01 | **Archived** | **Reject** (spawn `vlang/vls` out-of-process) |
| 6 | Text/Edit | `prantlf/v-onig` | `github.com/prantlf/v-onig` | MIT | 2026-07-18 | **Verified/Working** (3-OS CI) | **Adopt** (Oniguruma for TextMate + Unicode regex) |
| 7 | Text/Edit | `vlang/pcre` | `github.com/vlang/pcre` | MIT | 2026-12-03 | **Deprecated** (PCRE1 EOL) | **Reject** |
| 8 | Text/Edit | `ArtemkaKun.textproc` | `github.com/ArtemkaKun/text-processing` | Apache-2.0 | 2022-12-02 | **Archived** (pre-0.5) | **Reject** |
| 9 | Text/Edit | `prantlf.strutil` | `github.com/prantlf/v-strutil` | MIT | 2026-07-18 | **Verified/Working** (3-OS CI) | **Adopt** |
| 10 | Text/Edit | `nunsez.intl` | `github.com/nunsez/intl` | MIT | 2026-12-05 | Experimental (CI fail) | **Upstream PR / Watch** |
| 11 | Terminal | `ghostty-org/ghostty` (`libghostty-vt`) | `github.com/ghostty-org/ghostty` | MIT | 2026-12-14 | **Verified/Working** (C ABI 1.0) | **Adopt** (VT emulator core) |
| 12 | Terminal | `Delta456/libghostty-v` | `github.com/Delta456/libghostty-v` | MIT | 2026-12-04 | **Verified/Working** (Linux CI) | **Adopt + Upstream PR** (add macOS/Win CI) |
| 13 | Terminal | `mahdirir/tm` (PTY/ConPTY) | `github.com/mahdirir/tm` | MIT | 2026-11-30 | Implemented-Unverified (app) | **Build Native in V** (`veasel-pty`, inspired by `tm`/`lilly`) |
| 14 | Terminal | V stdlib `term.ui` | `github.com/vlang/v` (`vlib/term/ui`) | MIT | Active (V 0.5.3) | **Verified/Working** | **Adopt** (raw TUI I/O only) |
| 15 | Terminal | `mahdirir/termkit` | `github.com/mahdirir/termkit` | MIT | 2026-11-28 | Implemented-Unverified | **Adopt / Upstream PR** (if pure-V MVU TUI needed) |
| 16 | Terminal | `tauraamui/bobatea` | `github.com/tauraamui/bobatea` | **NONE** (`???`) | 2026-10-16 | Unlicensed / Experimental | **Reject** |
| 17 | Terminal | `Freeboardtortoise/Vcurses` | `github.com/Freeboardtortoise/Vcurses` | **NONE** | 2026-01-29 | Unlicensed / Untested | **Reject** |
| 18 | Protocols | `nedpals.jsonrpc` | `github.com/nedpals/v-jsonrpc` | MIT | 2021-08-21 | **Broken/Stale** (pre-0.3) | **Reject** |
| 19 | Protocols | `Te4nick.jsonrpcv` | `github.com/Te4nick/jsonrpcv` | MIT | 2026-04-24 | Implemented-Unverified | **Fork & Improve** or **Build Native** (LSP/MCP framing) |
| 20 | Protocols | `herudi.vjs` | `github.com/herudi/vjs` | **NONE** | 2024-07-30 | Stale / Unlicensed | **Reject** |
| 21 | Protocols | `guweigang.vjsx` | `github.com/guweigang/vjsx` | **NONE** | 2026-12-01 | Partial (Unlicensed, CI fail) | **Reject** until licensed (**Upstream PR** for MIT) |
| 22 | Protocols | `vlang/markdown` | `github.com/vlang/markdown` | MIT | 2026-12-03 | **Verified/Working** (MD4C) | **Adopt** |
| 23 | Protocols | `vlang/sqlite` | `github.com/vlang/sqlite` | MIT (`v.mod`) | 2026-12-03 | Redundant w/ stdlib | **Reject** VPM pkg → **Adopt** stdlib `db.sqlite` |
| 24 | Protocols | `Henrixounez.git` | `github.com/Henrixounez/v-git` | MIT | 2020-10-11 | **Broken/Stale** (0 tests) | **Reject** → **Build Native in V** (`git --porcelain=v2`) |
| 25 | Protocols | `xiusin.vwatch` | `github.com/xiusin/vwatch` | N/A | N/A | **Missing (HTTP 404)** | **Reject** → **Build Native in V** (`veasel-watch`) |
| 26 | Protocols | `daniel-le97.vssh2` | `github.com/daniel-le97/vssh2` | MIT | 2026-10-31 | Implemented-Unverified (V 0.5.2) | **Fork & Improve** (add CI + Win/SSH tests when needed) |
| 27 | Protocols | `prantlf.config` | `github.com/prantlf/v-config` | MIT | 2026-07-20 | **Verified/Working** (CI green) | **Adopt** (if multi-format config discovery needed) |
| 28 | Protocols | `prantlf.json` | `github.com/prantlf/v-json` | MIT | 2026-08-09 | **Verified/Working** (JSON/C/5) | **Adopt** (essential for JSONC `settings.json`) |
| 29 | Protocols | `prantlf.yaml` | `github.com/prantlf/v-yaml` | MIT | 2026-07-21 | **Verified/Working** (libyaml) | **Adopt** |
| 30 | AI/Sci | `vlang-science/llama.v` | `github.com/vlang-science/llama.v` | MIT | 2026-12-13 | Partial (CI fail 2026-12-14) | **Adopt** (native `llama-v` out-of-process local GGUF provider integrated; zero-cost local inference) |
| 31 | AI/Sci | `vlang-science/vsl` | `github.com/vlang-science/vsl` | MIT | 2026-12-12 | **Verified/Working** (CI green) | **Adopt** (zero-dep linear algebra/ML) |
| 32 | AI/Sci | `vlang-science/vtl` | `github.com/vlang-science/vtl` | MIT | 2026-12-11 | **Verified/Working** (CI green) | **Adopt** (tensors/quantization for `llama.v`) |
| 33 | AI/Sci | `vlang-science/vdl` | `github.com/vlang-science/vdl` | MIT | 2026-12-12 | **Verified/Working** (CI green) | **Adopt** (DataFrames/Arrow/vector tables) |
| 34 | AI/Sci | `vlang-science/vql` | `github.com/vlang-science/vql` | MIT | 2026-12-11 | **Verified/Working** (CI green) | **Adopt** (optional scientific domain plugin) |
| 35 | AI/Sci | `vlang-science/science-mcp` | `github.com/vlang-science/science-mcp` | MIT | 2026-12-12 | **Verified/Working** (CI green) | **Adopt** (standalone MCP server / `vlib/mcp` pattern) |
| 36 | AI/Sci | `vlang-science/studio` | `github.com/vlang-science/studio` | MIT | 2026-12-13 | **Verified/Working** (CI green) | **Adopt** (Vulpi release/SBOM/sandbox reference) |
| 37 | AI/Sci | `vlang-science/langchainv` | `github.com/vlang-science/langchainv` | MIT | 2026-12-11 | **Verified/Working** (0 deps, 122 tests) | **Adopt** (pure-V LLM chains/tools/vectorstores) |

*(Additional ecosystem candidates audited: `gil-silva.vrepo` [MIT, CI green → **Adopt** for token-budgeted repo maps], `gil-silva.vmcpserver` [MIT, scheduled CI fail → **Upstream PR / Reference**], `axisvela.praxocore` [MIT, 0 tests in mirror → **Reject**, redundant with `langchainv`], and `duarteroso.glfw` [404 dead upstream → **Reject**].)*

---

## 3. Recommended Veasel Labs Dependency & Build Blueprint

1. **Adopt Immediately (MIT, Green CI on V 0.5.x):**
   - `prantlf.onig` + `prantlf.strutil` (TextMate grammars & Unicode regex)
   - `prantlf.json` + `prantlf.yaml` + `prantlf.config` (JSON/JSONC/JSON5 & YAML configuration)
   - `vlang/markdown` (MD4C CommonMark/GFM) and V stdlib `db.sqlite` (not VPM `vlang/sqlite`)
   - `Delta456/libghostty-v` (`libghostty-vt 1.0.2`) — contribute macOS/Windows CI upstream
   - `vlang-science/langchainv`, `vsl`, `vtl`, `vdl`, `vql`, `science-mcp`, `studio`, plus `llama.v` once its CI regression is resolved
   - `gil-silva.vrepo` (token-budgeted repo maps)
2. **Fork & Improve:**
   - `v-analyzer/v-tree-sitter` → upgrade vendored Tree-sitter C runtime to `0.24+` with 3-OS V 0.5.3 CI and dynamic grammar loading
   - `daniel-le97.vssh2` → add CI & Windows support when Remote-SSH enters scope
   - `Te4nick.jsonrpcv` (or build ~300-LOC native module) → add LSP `Content-Length` and MCP NDJSON framing
3. **Build Native in V (Clean Core Modules):**
   - `veasel-rope` (`SumTree`/Rope with UTF-8/UTF-16/line summaries + immutable CoW snapshots + Helix `Transaction`)
   - `veasel-pty` (POSIX `openpty` + Windows ConPTY modeled on `mahdirir/tm`)
   - `veasel-watch` (native `inotify` / `FSEvents` / `ReadDirectoryChangesW`)
   - `veasel-git` (async `git --porcelain=v2` wrapper)
4. **Hard Rejections:**
   - **Copyleft:** `vededitor/ved-mini` (GPL-3.0), `vlang/vls` (GPL-2.0 — external LSP subprocess only)
   - **Unlicensed:** `herudi.vjs`, `guweigang.vjsx`, `tauraamui/bobatea`, `Freeboardtortoise/Vcurses`
   - **Archived / EOL / 404:** `vlang/v-analyzer`, `ArtemkaKun.textproc`, `vlang/pcre`, `nedpals.jsonrpc`, `Henrixounez.git`, `xiusin.vwatch`, `duarteroso.glfw`
