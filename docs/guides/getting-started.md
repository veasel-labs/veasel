# Getting Started: Install, Projects & Repositories

## 1. Installing Veasel

1. **Install the binary for your platform:**
   - **Desktop (`veasel-desktop`):** Download the AppImage / `.deb` (Linux), `.dmg` (macOS, unnotarized preview), or `.exe` (Windows, unsigned preview) from the [Veasel Releases](https://github.com/veasel-labs/veasel/releases) page and verify its SHA-256 against `SHA256SUMS`.
   - **CLI & Terminal (`veasel` + `veasel-tui`):** Install via Homebrew (`veasel-labs/tap`), AUR (`create-veasel-code-bin`), or release archives.
2. **Verify your install:**
   ```bash
   veasel --version
   veasel-tui --version
   ```
3. **Connect an AI provider or CLI harness:** Open Veasel Desktop (or run `veasel` and type `/connect`) to enter an API key (stored in your OS keychain) or select an already-authenticated CLI harness (`claude`, `codex`, `opencode`, `muse`).
4. **Enable optional Studio capabilities without restarting:** By default Veasel keeps startup minimal for engineering work. Open **Studios** (`/studios` in Desktop/TUI or `veasel studios enable creative-studio`) whenever you want media production or social workflows—no manual JSON editing or environment variables required.

---

## 2. Creating a Project

A project in Veasel represents an ongoing initiative—not necessarily a Git repository.

1. Open Veasel Desktop and choose **New / Open Project** (or select your workspace folder in **Focus** / `veasel --workspace <dir>`).
2. Give the project a clear outcome, such as *"Ship v0.2 audio filters"*, *"Produce product launch video"*, or *"Run Q1 documentation research"*.
3. Associate what the initiative uses: local folders, repositories, brand guidelines, or media directories.
4. Keep unrelated projects separate: Veasel scopes workspace reads and public-source allowlists per project so private client work never leaks into public social drafts.

---

## 3. Connecting a Repository

1. **In Desktop:** Select your repository directory in the workspace picker (or register repositories in your workspace `projects.yaml` with `visibility: public|private` and `social_enabled: true|false`).
2. **Inspect & verify safely:**
   - Read-only exploration (`read`, `search`, `/map`) runs automatically inside your workspace boundaries.
   - File edits, shell commands, and MCP calls pause for your explicit approval under the default `ask` policy.
   - Multi-step coding tasks can isolate changes in clean Git worktrees so parallel work does not collide on disk.
3. **Switch to Code IDE (`/code`)** anytime to inspect syntax-highlighted files, review git diffs, or check diagnostics alongside your agent conversation.

---

## 4. Working on Non-Software Projects

You do not need `git init`, source code, or pull requests to use Veasel.

1. Create or pick any local folder (for example `~/Videos/my-podcast/` or `~/Documents/product-launch/`).
2. Enable **Creative Studio** (for video, audio, design, or pixel art) or **Social Studio** (for editorial planning and community ops) inside **Studios**.
3. Drop your raw footage, voice recordings, images, markdown notes, or brand assets into the folder and describe the deliverable you want in plain language.
4. Veasel tracks non-code deliverables—native `.kdenlive`, `.blend`, `.svg`, `.xcf`, `.kra`, `.rpp` project files, rendered `.mp4`/`.wav`/`.png` exports, `.srt` captions, and verification reports—using the exact same project context and approval gates.
