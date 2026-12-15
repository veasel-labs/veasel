# veasel-code

Official npm CLI launcher for [Veasel Code](https://www.veasel.dev/) — an AI coding agent and terminal client written in V.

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
veasel
```

## Supported Platforms

| OS | Architecture | Release Asset |
|---|---|---|
| Linux | `x64` | `veasel-Linux.tar.gz` |
| macOS | `arm64` | `veasel-macOS.tar.gz` |
| Windows | `x64` | `veasel-Windows.zip` |

## Integrity & Caching

- Binaries are downloaded from `https://github.com/veasel-labs/veasel/releases/download/v0.134.2-next.0/`.
- Every archive is verified against `SHA256SUMS` before extraction or execution. Any checksum mismatch aborts immediately without extracting.
- Cached binaries are stored in your OS cache directory (`~/.cache/veasel-npm/<version>/` on Linux, `~/Library/Caches/veasel-npm/<version>/` on macOS, `%LOCALAPPDATA%\veasel-npm\Cache\<version>\` on Windows), or `$VEASEL_CACHE_DIR/<version>/` if set.

## License

MIT
