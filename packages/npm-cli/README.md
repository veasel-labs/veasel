# veasel-code

Official npm CLI launcher for [Veasel Code](https://www.veasel.dev/) — an open-source MIT agentic engineering & operations platform written in V.

This zero-dependency package downloads the official native release binary for your platform from [GitHub Releases](https://github.com/veasel-labs/veasel/releases), verifies its **SHA-256** digest against the release `SHA256SUMS` manifest (fail-closed), caches it locally, and executes it directly.

## Installation

```bash
npm install -g veasel-code
```

Or run directly with `npx`:

```bash
npx veasel-code --version
```

## Usage

```bash
veasel --help
veasel --version
veasel                         # Start local V backend + open OpenTUI
veasel triage --json           # Inspect sandbox, CLI harnesses, SQLite WAL & self-hosted readiness
veasel serve --self-hosted     # Start multi-user server with RBAC, Magic-Code/PKCE, OIDC & Runner Nodes
veasel assistant               # Talk to the global Veasel Management Assistant
veasel run --prompt "..."      # Run a task non-interactively
veasel review --uncommitted    # Deterministic git diff review
veasel stats --json            # Summarize session usage, prompt-cache hits & tool reliability
veasel eval inspect <file>     # Inspect/score ATIF-v1.8 trajectories (pass@k, pass^k)
veasel acp                     # Start stdio JSON-RPC ACP v2 server
veasel node register|run       # Register or run a remote runner node
veasel org|fleet|project       # Manage self-hosted orgs, shared fleets & project sharing
```

## Supported Platforms

| OS | Architecture | Release Asset |
|---|---|---|
| Linux | `x64` | `veasel-Linux.tar.gz` |
| macOS | `arm64` | `veasel-macOS.tar.gz` |
| Windows | `x64` | `veasel-Windows.zip` |

## Integrity & Caching

- Binaries are downloaded from `https://github.com/veasel-labs/veasel/releases/download/v0.150.0-next.0/`.
- Every archive is verified against `SHA256SUMS` before extraction or execution. Any checksum mismatch aborts immediately without extracting.
- Cached binaries are stored in your OS cache directory (`~/.cache/veasel-npm/<version>/` on Linux, `~/Library/Caches/veasel-npm/<version>/` on macOS, `%LOCALAPPDATA%\veasel-npm\Cache\<version>\` on Windows), or `$VEASEL_CACHE_DIR/<version>/` if set.

## License

MIT
