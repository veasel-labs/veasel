# Creative Production: Video, Media Editing & Artifact Review

## 9. Creating a Video

Turn raw recordings, voiceovers, music, and brand assets into an editable project and verified export:

1. **Enable Creative Studio & check tools:** Open **Studios** (`/studios`), enable `creative-studio`, and run **Doctor** (or `veasel studios doctor creative-studio`) to confirm `ffmpeg`, `ffprobe`, `kdenlive`, `melt`, and `kdenlive-mcp` are ready.
2. **Point Veasel at your source folder:** Create a creative project (via `/creative` or `creative_project.py init <dir>`) and ingest source clips into `sources/`. Source files are SHA-256 fingerprinted and **never overwritten**.
3. **Follow the guided production stages:**
   - **Brief & Storyboard:** Lock target aspect ratio (`16:9`, `9:16`, `1:1`), duration, and loudness (`-14 LUFS`), then review the timestamped storyboard before editing starts.
   - **Transcription (opt-in):** When local transcription is enabled (`creative-transcribe` / `faster-whisper`), audio is pre-decoded to 16 kHz mono WAV via `ffmpeg` to produce real word-timed `.srt`/`.ass` captions.
   - **Native Edit & Render:** Assemble cuts and titles in an editable `.kdenlive` file (and optional headless Blender `.blend` intro/outro using your official brand SVGs), then render into `export/`.
4. **Verify before delivery:** Veasel runs objective QA (resolution, fps, codec, duration, EBU R128 loudness, frame samples, and reopening the `.kdenlive` file) and surfaces the result for your final watch-through.

---

## 10. Editing Existing Media

You can use Veasel for targeted media work without running a full multi-agent video production:

- **Audio restoration & loudness:** Normalize voice or music tracks to broadcast/YouTube targets (`-14 LUFS` / `-16 LUFS`) via `ffmpeg` while keeping original files intact in `sources/`.
- **Format cuts & vertical shorts:** Produce `1080x1920` vertical or `1:1` social cuts from an existing master timeline.
- **Thumbnails, vectors & pixel art:** Edit layered `.xcf` (GIMP), `.kra` (Krita), or `.svg` (Inkscape) assets, or author `.px.js` pixel-art DSL files in **Code** (`/code`) and preview rendered PNG/sprite sheets inside **Creative** (`/creative`).
- **Open in Native App:** Whenever you want hands-on timeline or layer control, click **Open in Native App** in `/creative` to launch the `.kdenlive`, `.blend`, `.xcf`, `.kra`, `.svg`, or `.rpp` file directly in its desktop editor.

---

## 14. Reviewing Artifacts

All deliverables—diffs, documents, renders, audio tracks, thumbnails, captions, and QA reports—are previewable without leaving Veasel:

1. Open **Creative** (`/creative`) or the task's artifact drawer to inspect:
   - HTML5 `<video>` playback, `<audio>` waveform/player, high-resolution images/SVGs, and `.srt`/`.ass` caption cues.
   - Side-by-side QA frame samples, LUFS loudness readings, and file provenance/SHA-256 digests.
2. **Request timestamped revisions:** Leave specific notes (e.g., *"Trim 2 seconds at 00:42 and raise narration +2 dB"*). Each revision creates a tracked iteration while preserving earlier exports and project backups.
3. **Approve for handoff:** Only explicitly approved deliverables move from `export/` to Social Studio or release packaging.
