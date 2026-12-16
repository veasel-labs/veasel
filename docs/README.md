# Veasel Code documentation

Product docs for the V-native coding agent. Start at the repository
[README](../README.md) or [veasel.dev](https://www.veasel.dev/) for installs;
use this index when you need a specific contract or ledger.

## Start here

| Need | Document |
|------|----------|
| Product vision (7 surfaces) | [PRODUCT_VISION.md](PRODUCT_VISION.md) |
| Outcome-oriented user guides (20 journeys) | [guides/README.md](guides/README.md) |
| Studios, People, Creative & Social guide | [STUDIOS.md](STUDIOS.md) |
| Ecosystem boundaries (`Veasel`, `Vulpi`, `HorneroOS`) | [ECOSYSTEM_BOUNDARIES.md](ECOSYSTEM_BOUNDARIES.md) |
| Design system (Obsidian / Precision Instrument) | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Live engineering status | [STATUS.md](STATUS.md) |
| Session continuity handoff | [RESUME.md](RESUME.md) |
| Architecture decisions | [ADR-0001](adr/0001-one-product-one-runtime.md) · [ADR-0002 (Vulpi Native-Hybrid)](adr/ADR-0002-vulpi-native-hybrid-architecture.md) |
| What is implemented vs open | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) |
| Install & release policy | [RELEASES.md](RELEASES.md) |
| Provider catalog & setup | [PROVIDERS.md](PROVIDERS.md) |
| Shell approval & risk model | [SHELL_COMMANDS.md](SHELL_COMMANDS.md) |
| HTTP API (OpenAPI) | [openapi.yaml](openapi.yaml) |
| Security threat model & risk register | [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md) · [security/threat-model.md](security/threat-model.md) |
| Agent Toolkit integration | [integrations/agent-toolkit.md](integrations/agent-toolkit.md) |

## Compatibility & research

| Topic | Document |
|-------|----------|
| 2026 competitive matrix & top 10 gaps | [COMPETITOR_MATRIX.md](COMPETITOR_MATRIX.md) |
| VPM & V package ecosystem research (37 packages) | [VPM_RESEARCH.md](VPM_RESEARCH.md) |
| Agent Plugins v1.0.0 ledger | [compatibility/agent-plugins.md](compatibility/agent-plugins.md) |
| OpenCode contract notes | [compatibility/opencode.md](compatibility/opencode.md) |
| Harbor adapter notes | [compatibility/harbor.md](compatibility/harbor.md) |
| Linux Bubblewrap shell sandbox pin | [compatibility/shell-bubblewrap-sandbox.md](compatibility/shell-bubblewrap-sandbox.md) |
| macOS Seatbelt shell sandbox pin | [compatibility/shell-seatbelt-sandbox.md](compatibility/shell-seatbelt-sandbox.md) |
| Windows AppContainer + Job Object shell sandbox pin | [compatibility/shell-windows-job-sandbox.md](compatibility/shell-windows-job-sandbox.md) |
| TUI interactive smoke matrix (Linux/macOS CI, Windows checklist) | [compatibility/tui-interactive-smoke.md](compatibility/tui-interactive-smoke.md) |
| Durable queued session operations | [compatibility/durable-queued-session-operations.md](compatibility/durable-queued-session-operations.md) |
| Prompt-cache accounting + Anthropic/OpenAI request markers | [compatibility/prompt-cache-accounting.md](compatibility/prompt-cache-accounting.md) |
| Competitive capability matrix | [COMPETITIVE_CAPABILITIES.md](COMPETITIVE_CAPABILITIES.md) |
| Competitive source study | [COMPETITIVE_SOURCE_STUDY.md](COMPETITIVE_SOURCE_STUDY.md) |
| Full 2026-10-25 source audit (26 pinned repositories) | [COMPETITIVE_SOURCE_AUDIT_2026-10-25.md](COMPETITIVE_SOURCE_AUDIT_2026-10-25.md) |
| Ecosystem research notes | [RESEARCH.md](RESEARCH.md) |
| V standard library reuse map | [VLIB_REUSE.md](VLIB_REUSE.md) |

## Builds & benchmarks

| Topic | Document |
|-------|----------|
| Compiler / production build profile | [V_BUILD_PROFILE.md](V_BUILD_PROFILE.md) |
| ATIF export & benchmark honesty | [benchmarking.md](benchmarking.md) |

## Reading order for contributors

1. [CONTRIBUTING.md](../CONTRIBUTING.md) and [AGENTS.md](../AGENTS.md)
2. [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)
3. [openapi.yaml](openapi.yaml) for API surface
4. [security/threat-model.md](security/threat-model.md) before enabling tools
5. Compatibility ledgers before claiming external parity
