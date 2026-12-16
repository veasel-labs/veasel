# Ecosystem Ownership & Integration Boundaries (`Veasel`, `Vulpi`, `HorneroOS`, `Agent Toolkit`)

**Evaluated:** 2026-12-16  
**Canonical Principle:** One canonical runtime (`veasel`), one native shell framework (`vulpi`), one OS/hardware authority (`horneroctl` when present), one portable capability layer (`ulises-jeremias/agent-toolkit`), one reviewed distribution catalog (`veasel-labs/agent-toolkit`), and one user-owned workspace (`~/.ai-workspace`).

---

## 1. Ownership Matrix

| Layer / Product | Repository | Authoritative Ownership | Must Never Own |
|---|---|---|---|
| **Canonical Runtime & Desktop/TUI** | `veasel-labs/veasel` | V HTTP/SSE runtime (`veasel serve`, `store.v` SQLite, `EventBus`), sessions, `goals.v`, `teamwork.v`, `people.v`, `intents.v`, `creative.v`, `creative_assets.v`, `social_*.v`, `loops_runtime.v`, provider/MCP OAuth & keychain secrets, fail-closed OS sandboxing (`Bubblewrap`/`Seatbelt`/`AppContainer+Job`), Vulpi Desktop, SolidJS+OpenTUI TUI, CLI, ACP. | OS package installation, PipeWire/Niri hardware routing, duplicated skill catalogs, personal private memories, or a custom Electron/WebView engine. |
| **Desktop & Cross-Platform Shell** | `vulpi-apps/vulpi` (evaluated at `v0.17.0`) | Native WebView windowing (`WebviewBackend`), custom URI asset table (`vulpi://app/`), `ipc.BinaryStore` (`vulpi://ipc-bin/`), URI/origin/range fuzzing, OS confinement (`Landlock`/`Seccomp`/`Seatbelt`/`Job`), `opener`, `localhost`, `oauth`, `sidecar`, opt-in system tray, mobile packagers. | Veasel business state, AI provider routing, SQLite session logic, or prompt/approval policies. |
| **OS & Studio Hardware Layer** | `HorneroOS/hornero` (+ `config`, `shell`, `editions`) | `editions/catalogue.yaml`, `horneroctl studio <doctor\|selection\|jobs\|mode\|audio\|routing\|app> --json`, `horneroctl capture <screenshot\|record\|clipboard\|ocr\|color\|status> --json`, PipeWire low-latency/virtual audio routing, Hyprland/Niri compositor capture (`sss`, `gpu-screen-recorder`). | AI session state, portable `SKILL.md` skills, MCP server execution inside QML, or a second agent orchestration authority. |
| **Portable Capability Layer** | `ulises-jeremias/agent-toolkit` | Portable `SKILL.md` skills (`core/*`, `creative/*`, `social/*`), agent definitions, reusable workflows, canonical JSON schemas (`person`, `studio-profile`, `intent`, `creative-project`, `social-brand`, `social-platform`, `loop`), SHA-pinned MCP templates, `creative_project.py`, `social_studio.py`, ATIF evals. | A second agent daemon or retired Electron desktop; personal secrets or HorneroOS-only QML/systemd code. |
| **Official Marketplace** | `veasel-labs/agent-toolkit` | Reviewed metadata (`registry/registry.yaml`), 40-char pinned SHAs, `server.json` SHA-256 digests, trust tiers (`first-party`, `verified`, `community`), generated catalogs (`generated/veasel-catalog.json`). Consumes `ulises-jeremias/agent-toolkit` strictly by reference. | Runtime code, mutable `main` refs, or unreviewed installable flags. |
| **Personal Workspace** | `~/.ai-workspace` (`ulises-jeremias/my-ai-workspace`) | User-owned declarative state: `people/`, `studios/`, `intents/`, `brands/`, `projects.yaml`, `packs/`, `knowledge/`, `loops/<id>/lease.json`. | Portable toolkit runtime code or plaintext git-tracked secrets. |

---

## 2. HorneroOS Integration Contract (`ORIGINAL_REQUEST.md` §24)

Inspected directly in `HorneroOS/hornero` (`cli/modules/hornero_core/studio.v`, `studio_jobs.v`, `studio_audio.v`, `studio_routing.v`, `capture.v`, `editions/catalogue.yaml`):

### Verified `--json` Delegation Surface
- **Studio Diagnostics & Hardware:** `veasel`'s `studio_doctor.v` optionally invokes `horneroctl studio doctor --json` when `horneroctl` is on `$PATH`. HorneroOS remains the source of truth for OS studio selections (`studio selection show/set`), PipeWire low-latency profiles (`studio audio`), reversible virtual audio kits (`studio routing`), temporary performance mode (`studio mode`), and system render job wrapping (`studio jobs`).
- **Wayland/Desktop Capture:** `horneroctl capture <screenshot|record|clipboard|ocr|color|status>` owns compositor-aware capture (`sss`, `gpu-screen-recorder`, `grim`+`tesseract`, `hyprpicker`/`slurp`) with explicit `--yes` mutation guards and `--dry-run` previews. Creative Studio treats captured files in `$XDG_VIDEOS_DIR/Recordings` or `$XDG_PICTURES_DIR` as immutable `sources/` inputs rather than reimplementing Wayland capture inside Veasel.

### Strict Independence & Non-Duplication Invariants
1. **Veasel must run anywhere without HorneroOS:** If `horneroctl` is absent (generic Linux, macOS, Windows), `studio_doctor.v` skips the `hornero` probe gracefully and checks native binaries/runtimes directly.
2. **HorneroOS must remain useful without Veasel:** `horneroctl studio` and `horneroctl capture` never require a running `veasel serve` daemon.
3. **No second agent orchestrator in HorneroOS:** HorneroOS's native assistant/companion modules stay scoped to OS typed actions; multidisciplinary project orchestration, People, Intents, and Creative/Social workflows belong to Veasel.

---

## 3. Vulpi Framework Evaluation (`vulpi-apps/vulpi` `v0.17.0`, `ORIGINAL_REQUEST.md` §25)

Inspected directly in `vulpi-apps/vulpi` (`v.mod`, `CHANGELOG.md`, `STATUS.md`, `runtime/webview_backend.v`, `ipc/`, `plugins/`, `fuzz/fuzz_uri_origin.c`) and `veasel-labs/veasel` (`desktop/src-vulpi/main.v`, `proxy_server.v`, `ipc_handlers.v`, `ADR-0002`):

### Why Veasel Stays on Pinned Vulpi (Zero Electron)
- `veasel-desktop` is a native `~4.4–6.0 MB` V + Vulpi binary using system WebKitGTK / WKWebView / WebView2, keeping idle footprint far below Electron while sharing V data structures, IPC, and security boundaries (`SEC-01`–`SEC-09`) with `veasel`.
- Reintroducing Electron or another heavyweight runtime is explicitly rejected per `ADR-0002` and `ORIGINAL_REQUEST.md` §6.

### Evaluated Vulpi `0.16.11`–`0.17.0` Capabilities & Framework Placement
| Capability | Current Status in `vulpi` (`v0.17.0`) | Current Usage in `veasel` (`desktop/src-vulpi/`) | Architectural Placement Rule |
|---|---|---|---|
| **`ipc.BinaryStore` (`vulpi://ipc-bin/`) & `Range` handling** | Shipped + hardened with `fuzz/fuzz_uri_origin.c` (URI origin, traversal, `Range`, IPC envelopes) + Sigstore/SLSA provenance. | Veasel currently serves project-contained media previews over authenticated loopback HTTP (`GET /v1/creative/projects/:id/media`) and static `proxy_server.v` (`__veasel_proxy` HttpOnly cookie). | Heavy video/audio streaming belongs either in Veasel's authenticated range-capable HTTP media route or Vulpi's `BinaryStore` (`vulpi://ipc-bin/`) — never buffered into JSON/base64 IPC payloads. |
| **Secure Native App Open (`opener`)** | `vulpi.plugins.opener` provides capability-scoped file/URL opening. | Veasel enforces `SEC-01` in `desktop/src-vulpi/ipc_handlers.v` (`desktop.open_path` blocks `.js`/`.sh`/executables, enforces containment, and uses explicit native editor allowlists for `.kdenlive`/`.blend`/`.svg`/`.xcf`/`.kra`/`.rpp`). | Any generic URI/file-type allowlist hardening belongs upstream in `vulpi.plugins.opener`; Veasel-specific project-root containment and studio editor policies stay in `ipc_handlers.v` + `creative.v`. |
| **System Tray (`XEmbed` / `StatusNotifierItem` / `NSStatusItem` / `Shell_NotifyIconW`)** | Level 3 in `vulpi/STATUS.md` (opt-in desktop backends; live GUI host verification pending). | Not yet enabled in `veasel-desktop` (would be useful for background continuous loop status / global pause). | Only adopt once Vulpi's Wayland `StatusNotifierItem` backend passes live Hyprland/HorneroOS tray verification; never build custom X11/D-Bus tray code inside Veasel. |
| **OS Confinement & Sidecar (`plugins/confinement`, `plugins/sidecar`)** | `Landlock` + `Seccomp-BPF` + `Seatbelt` + `Win32 Job Objects` (`ADR-0011`). | Veasel's `shell_commands.v` + `plugin_mcp_transport.v` use Bubblewrap / Seatbelt / AppContainer+Job, and `ADR-0002` routes Bun extension host sidecars. | Keep Veasel's fail-closed Bubblewrap/Seatbelt/AppContainer+Job security register intact; reuse Vulpi `sidecar` / `confinement` primitives only where conformance tests confirm equivalent or stronger containment. |
| **Mobile (`Android` / `iOS` WebView + QR dev server)** | Shipped in `vulpi v0.17.0` (`ADR-0009`, `ADR-0012`). | Veasel already ships `veasel serve --pair-qr` for local LAN mobile E2E triage; `vulpi` `0.17.0` opens a clean future path for a native mobile companion client without building a separate React Native/Flutter stack. | Evaluate as an optional future mobile companion target; desktop + TUI remain primary. |
