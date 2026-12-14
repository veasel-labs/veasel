# Veasel Engineering Resume & Session Handoff Protocol

**Last Updated:** 2026-12-14  
**Canonical Base:** `veasel-labs/veasel` `origin/main` at `a9047eab` (`v0.129.2-next.0`, V `0.5.3` pin `60dc7622e6bc`)

Use this file to resume autonomous or human engineering sessions without re-discovering repository state, safety constraints, or open priorities.

---

## 1. Workstation & Execution Safety Invariants

1. **V Compiler Memory Safety (Mandatory on Local Linux Hosts):**
   - Check `pgrep -a -x v` first; wait until no other V process is running.
   - Run **one** V command at a time wrapped in:
     ```bash
     systemd-run --user --scope -p MemoryMax=2G -p MemorySwapMax=0 -p CPUQuota=400% -p TasksMax=128 -- env VJOBS=1 v ...
     ```
   - **Never** use `systemd-run` inside GitHub Actions workflows (use `VJOBS=1` directly).
   - Keep `.v-version` (`60dc7622e6bc12996707172281b0e2dc8ee8445a`, V `0.5.3`) as the single source of truth for V compiler pinning.
2. **Git & Worktree Hygiene:**
   - Always branch from `origin/main` in a dedicated worktree; never force-push shared branches or commit credentials.
   - Note: GitHub refuses even `--admin` merges while a required check is in progress; use auto-merge (`gh pr merge --auto --squash`) after checks are green.
   - Local cleanup pending: reconcile stale local checkout `veasel/` (behind at `900b4b51`) and prune ~160 orphaned local worktrees.
3. **Truthfulness & Testing Rules:**
   - Never disable failing tests, silence linters without justification, or fabricate benchmark/usage numbers.
   - Never use chained `or { return }` in V tests (silently skips assertions on error).

---

## 2. Prioritized Execution Queue

### P0 — Immediate Release, Security & Hygiene Fixes
1. **Unblock `v0.129.2-next.0` Distribution (`aur-package` & `homebrew-tap`):**
   - Align Linux Desktop `.deb` naming (`linux-amd64.deb` vs `linux-x86_64.deb`) across `veasel` bundler and `aur-package/scripts/update-packages.py:164` + `veasel-desktop-bin/PKGBUILD`.
   - Fix macOS `veasel-desktop-*-mac-arm64.dmg` bundle layout so `Veasel.app` is present at the Caskroom top level (`homebrew-tap/Casks/veasel-desktop.rb`).
   - Resolve bot draft PR `action_required` deadlock across `website`, `aur-package`, and `homebrew-tap` (`website#267`).
2. **Close High-Severity Security Register Items (`SEC-01`–`SEC-03` in [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md)):**
   - `SEC-01`: Allowlist/sandbox `desktop.pty.create`, restrict `desktop.open_path`, pin CSP `connect-src` to bound proxy port.
   - `SEC-02`: Default `filter_environment: true` for approved shell commands on Linux/macOS (`shell_commands.v:569,577`).
   - `SEC-03`: Move local IPC to `0700` Unix domain socket (`SO_PEERCRED`) / Windows Named Pipe; close SSE streams on `/v1/auth/rotate`.
3. **Remove Dead TypeScript & Post-Electron Debt:**
   - Delete `tui/src/classic-main.ts` (4,750 lines) and either re-mount (`operations/`) or remove orphaned `desktop/src/features/*` dirs (8,802 lines).
   - Rename `desktop/src/types/electron.d.ts` → `desktop-bridge.d.ts` (`AtkBridge` → `VeaselDesktopBridge`).
   - Fix or mark `github-copilot` unverified in `model_settings.generated.v:101`.

### P1 — Stage 2 Core Performance & Architecture ([ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md))
1. **In-Process `EventBus` + SQLite WAL Concurrency:** Replace 250 ms SQLite SSE polling (`api.v:2879-2906`) with pub-sub fanout (`≤ 10 ms p95`); add `PRAGMA synchronous=NORMAL`, `temp_store=MEMORY`, reader/writer separation, and on-disk WAL contention benchmark.
2. **Modularize Root V Monolith:** Split flat root `module main` god-files (`store.v`, `provider.v`, `api.v`, `agent_runtime.v`) into cohesive internal modules; adopt `vlang-science` standards (`audit_public_docs.py`, `v -no-parallel check-md`, CycloneDX 1.5 SBOM + SLSA provenance).
3. **Native V Editor Engine & Code Intelligence:** Build `veasel-rope` (`SumTree` + Helix `Transaction`), `MultiBuffer`, fork/upgrade `v-analyzer/v-tree-sitter`, adopt `prantlf/v-onig`, and add native V LSP client + programmatic script-mode tool batching.
4. **Refresh Website Proof Artifacts (`website#266`):** Update `verified-release.json`, publish `v0.125+` benchmarks, ATIF+OTLP trace sample, and Desktop `/teamwork` + Fleet Triage screenshots.

### P2 — Ecosystem & Stage 3 Readiness
1. **VS Code Extension Host Sidecar (Bun) + `libghostty-vt`:** Port `PersistentProtocol` + `rpcProtocol.ts` to V; contribute macOS/Windows CI upstream to `Delta456/libghostty-v`; build `veasel-pty`.
2. **Local GGUF & Remote/Mobile Companion:** Integrate `vlang-science/llama.v` (post-CI fix); build opt-in Tailscale/WireGuard PWA approval client.
3. **Code-Signing & Marketplace:** Sign/notarize macOS DMG and Windows NSIS; cut `ulises-jeremias/agent-toolkit` `v1.52.0` and complete independent reviews in `veasel-labs/agent-toolkit#21`.

---

## 3. Quick Verification Commands

```bash
# DangerJS policy typecheck & tests (no V compiler needed)
npm --prefix tools/danger ci --ignore-scripts
npm --prefix tools/danger run check
npm --prefix tools/danger test

# Verify YAML workflows parse cleanly
python3 -c "import glob, yaml; [yaml.safe_load(open(f)) for f in glob.glob('.github/workflows/*.yml')]; print('All workflows valid')"

# Check git linguist attributes on V files
git check-attr linguist-language -- main.v
```
