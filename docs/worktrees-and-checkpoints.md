# CoW Worktree Pooling (`.veasel.json`) and Shadow Git Checkpoints

## 1. CoW Worktree Pooling (`.veasel.json`)

Parallel `/teamwork` and subagent worktrees can seed heavy dependency caches (`node_modules`, `target`) via copy-on-write reflinks and preserve local `.env*` files automatically by adding a `.veasel.json` file at the repository root:

```json
{
  "worktree": {
    "preserve_patterns": [".env", ".env.local", ".env.*"],
    "reflink_paths": ["node_modules", "desktop/node_modules"],
    "base_port": 4200,
    "port_span": 800
  }
}
```

Safety guarantees:

- All `reflink_paths` are strictly path-confined (rejecting absolute paths, `..` traversal, `.git` metadata, and symlinks).
- Preserved `.env*` files are bounded to 1 MiB and written with owner-only (`0600`) permissions on POSIX systems.
- Each worktree receives a deterministic SHA-256-derived port in `[base_port, base_port + port_span)` to avoid dev-server port collisions across parallel agents.

## 2. Shadow Git Checkpoints (`veasel checkpoint`)

`veasel checkpoint` snapshots and rewinds multi-file workspace changes using an isolated bare shadow repository under `$VEASEL_DATA_DIR/checkpoints/<workspace-hash>`. It never modifies the repository's real `.git` history, branches, or staging index.

```sh
# Snapshot current workspace state before a multi-file experiment
veasel checkpoint create --label "before-refactor"

# List recorded checkpoints
veasel checkpoint list --json

# Rewind tracked files (auto-captures a reversible pre-restore safety checkpoint first)
veasel checkpoint restore <checkpoint-sha>

# Keep only the 20 newest checkpoints
veasel checkpoint prune --keep 20
```
