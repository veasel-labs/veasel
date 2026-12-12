# Veasel Desktop

Veasel Desktop is the native Vulpi graphical client for Veasel Code. It uses the
same V backend, data directory, provider settings and persisted sessions as the
`veasel` terminal client. There is one runtime; the native Vulpi V host
(`desktop/src-vulpi/`) owns window, secure loopback proxy, OS credential vault,
native dialogs, and native PTY transport only.

## Architecture

- **Veasel V is the only backend.** The native desktop host starts or securely
  attaches to `veasel serve`. It serves the renderer through a same-origin
  loopback proxy that injects the backend token without exposing it to renderer
  code.
- **Focus and World are views over the same runtime.** Sessions and provider
  configuration live in Veasel's canonical data directory and are shared with
  the TUI.
- **Vulpi host is native infrastructure.** Its capability-gated IPC router
  handles backend lifecycle, workspace selection, native project dialogs,
  clipboard/notifications, and native PTY sessions (`src-vulpi/pty_service.v`).
  It does not run another agent engine.

## Develop

Run these commands from `desktop/`.

```bash
pnpm install
pnpm dev
pnpm dev:desktop
pnpm gen:api
```

For renderer development, `VITE_ATK_BACKEND_URL` can point at a Veasel backend
(default `http://127.0.0.1:4097`). Inside Veasel Desktop, the host serves the
renderer through its capability-gated same-origin proxy.

## Gates

```bash
pnpm lint
pnpm type-check
pnpm test
pnpm test:vulpi
pnpm build
pnpm build:all
pnpm test:e2e
pnpm dist
```
