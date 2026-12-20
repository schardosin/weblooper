# weblooper-stems

Local CLI for [weblooper](https://schardosin.github.io/weblooper/) stem separation.

Runs on **your computer**: downloads YouTube audio with `yt-dlp`, separates 6 stems (drums, bass, guitar, piano, vocals, other) with **BS-RoFormer SW** (`BS-Roformer-SW.ckpt` via [`audio-separator`](https://github.com/nomadkaraoke/python-audio-separator)), encodes Opus/WebM, analyzes the song structure (tempo, beats, bars and sections such as intro / verse / chorus / solo) with **All-In-One** ([`all-in-one-infer`](https://github.com/openmirlab/all-in-one-infer), `harmonix-all`), and updates the Drive session created by the website.

The structure is written to the session's `meta.json` as `songStructure` (plus `songStructureProcessedAt`). If analysis fails, the stems are still uploaded and a warning is printed.

Meta's `htdemucs_6s` is still available as a fallback: set `"model": "htdemucs_6s"` in the job and install the `demucs` extra.

## Quick start (from the website)

1. Sign in to Google Drive on weblooper.
2. Load a YouTube video → **Separate Stems** → **On this computer**.
3. Install [uv](https://github.com/astral-sh/uv) once (if needed):

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

4. Paste the one-liner the site gives you:

```bash
uvx weblooper-stems@0.2.0 run '<payload-from-site>'
```

Options:

- `run --no-analyze '<payload>'` — separate stems only, skip structure analysis.
- `run --no-guitar-split '<payload>'` — keep a single guitar stem. By default the guitar stem is split again into `guitar_lead` + `guitar_rhythm` with **Mel-Band RoFormer Lead/Rhythm Guitar** (listra92, OpenRAIL++; 337 MB, downloaded once). If the split fails, the normal six stems are still uploaded.
- `analyze '<payload>'` — re-run download + separation + structure analysis for an existing session and patch only `songStructure` / `songStructureProcessedAt` (stems are not re-uploaded).



5. Leave the weblooper tab open — it polls Drive and loads stems automatically.

## Auth model

The **website** is the SSO. The job payload includes a short-lived Google access token (`drive.file` scope) so this CLI can update the placeholder stem files the site created. No second Google login in the terminal.

If the token expired, go back to weblooper and copy a fresh command.

## Requirements

- Python 3.10+ (provided by `uvx` automatically)
- Disk space for PyTorch + BS-RoFormer SW / All-In-One models (first run downloads a lot)
- `git` (All-In-One is installed from GitHub)
- Optional: NVIDIA CUDA or Apple Silicon MPS for much faster separation
- Network access to YouTube, Google Drive, and model hosts

## Dev install

```bash
cd cli/weblooper-stems
uv sync
uv run weblooper-stems run path/to/job.json

# optional Demucs fallback
uv sync --extra demucs
```

## Tests

The structure conversion helpers are pure Python and testable without the ML stack:

```bash
cd cli/weblooper-stems
uv run --no-project --with pytest --with numpy pytest -q tests/test_structure.py
```

## License

MIT
