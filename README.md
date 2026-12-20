# weblooper

[![Deploy to GitHub Pages](https://github.com/schardosin/weblooper/actions/workflows/deploy.yml/badge.svg)](https://github.com/schardosin/weblooper/actions/workflows/deploy.yml)

> **[Try it live](https://schardosin.github.io/weblooper/)** — no install, runs entirely in your browser.

**The beautiful, focused practice tool for musicians.**

Loop any part of a song with pixel-perfect precision. Separate stems with AI that runs entirely in your browser. Save your work and come back anytime — everything stays on your device.

![Hero](public/brand/hero.jpg)

---

## What makes weblooper special

- **Precision looping** — Drag timeline handles or use `[` and `]` keys. Save as many presets as you want.
- **AI stem separation** — Full 6-stem separation (drums, bass, **guitar**, **piano**, vocals, other) with **BS-RoFormer SW**, the best open 6-stem model — in Colab, on your computer, or in the browser via WebGPU (automatic `htdemucs_6s` fallback). No uploads to us. No monthly fees. The guitar is also split into **lead** and **rhythm** guitar (Mel-Band RoFormer Lead/Rhythm). This happens automatically in the browser, in Colab and on your computer, or with **SPLIT** on the mixer for older sessions, so you can solo the guitar solo or mute it and play over the rhythm.
- **Song Map** — See tempo, bars and labelled sections (Intro, Verse 1, Chorus 1, Solo…). Tap a section to loop it, shift-click to loop a range, snap loop edges to bars or beats, nudge by ±1 bar, and save every section as a loop in one click.
- **Synced tabs** — Import your own Guitar Pro (`.gp`, `.gp3`–`.gp5`, `.gpx`) or MusicXML file in the stem view's **Tabs** page. weblooper aligns it to the isolated guitar stem automatically (snapped to the Song Map bars), and the tab follows playback, loops and speed changes. It is shown as a 3D note highway, powered by [fretfall](https://github.com/fretfall/player) (MIT), or as classic 2D tablature. Fine-tune with Adjust (±10/±100 ms, "Set bar N here"). Tab files stay on your device and in your own Google Drive.
- **YouTube + local files** — Paste any YouTube link or load a local audio file. Works the same way.
- **Decoupled stems** — When you separate stems from a YouTube video they become first-class sessions (exactly like local audio). No weird syncing, no video relationship.
- **Recent videos & previous stems** — Jump straight back into anything you were working on. All your loops and stem sessions are saved locally.
- **Beautiful, calm interface** — Designed for long practice sessions. No ads, no accounts, no distractions.

![Stem Separation](public/brand/stems.jpg)

---

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:5173.

### Quick start (YouTube)

1. Paste a YouTube link and hit **LOAD**
2. Drag the timeline or press `[` and `]` to set your loop
3. Press `L` to turn looping on
4. Use the speed chips or keys `1`–`6` to slow it down
5. (Optional) Click **Separate Stems** and pick a method:
   - **On this computer** (recommended) — copy one Terminal command (`uvx`); clean YouTube download + BS-RoFormer SW stems and song analysis on your CPU/GPU
   - **Google Colab** — free cloud GPU notebook (BS-RoFormer SW + song map, no local install)
   - **In browser** — WebGPU in the tab (tab audio capture; quality can vary)

### Local stems with `uvx` (recommended for YouTube)

No server costs — processing uses **your machine**, results land in **your Google Drive**, and the site auto-loads them.

**Only host prerequisite:** [uv](https://docs.astral.sh/uv/) (`uvx`). Python packages (PyTorch, audio-separator, All-In-One, yt-dlp, …) install into an **isolated** cache — nothing needs to be installed system-wide. Works on **macOS, Windows, and Linux**.

1. Install uv once (if needed):

```bash
# macOS / Linux
curl -LsSf https://astral.sh/uv/install.sh | sh
```

```powershell
# Windows (PowerShell)
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

2. On weblooper: sign in with Google → load a video → **Separate Stems** → **On this computer**
3. Click **Copy command**, paste it in Terminal / PowerShell, and run it
4. Leave the tab open — when the CLI finishes, stems appear automatically

The CLI package lives in [`cli/weblooper-stems`](cli/weblooper-stems). See [`docs/local-cli-stems.md`](docs/local-cli-stems.md) for details.

### Quick start (local audio + stems)

1. Click **Load local audio file (for stems)**
2. Choose a WAV, MP3, FLAC, etc.
3. Click **Separate Stems** (first run downloads the ~336 MB BS-RoFormer SW model, or ~84 MB `htdemucs_6s` on devices without enough memory / WebGPU support; cached afterwards)
4. In stem practice, use **Quick beats** for an instant bar ruler or **Analyze song (Colab)** for full sections
5. Once stems are ready you get the full practice workspace with independent timeline, loop handles, mixer, and speed control

![Looping](public/brand/looping.jpg)

---

## Browser requirements

**Interface baseline: Chromium 95+.** The production build uses Tailwind 3.4's flat, RGB-based CSS and explicitly targets Chromium 95. Dark styling, navigation, responsive layout, shortcuts, and local WAV loading are tested in actual Chromium 95.0.4627.0 and current Chromium on desktop and touch-tablet viewports. Minor palette differences from Tailwind 4 are intentional.

This does not add missing WebGPU, OPFS, or tab-capture APIs. YouTube playback and Google Drive sign-in depend on external services and device support; Android tab capture must not be assumed from desktop support. The LAVA STUDIO itself still needs a final check after deployment. A maintained browser remains preferable where an upgrade is possible.

### Compatibility tests

Use a Node version supported by Vite 8 (Node 22.12+ recommended) and `unzip`:

```bash
npm ci
npm run setup:browser-compat
npm run build
npm run test:browser-compat -- --base /
GITHUB_PAGES=true npm run build
npm run test:browser-compat -- --base /weblooper/
```

Setup provisions the pinned current Playwright Chromium and historical Chromium snapshot 916288, validating the historical archive against upstream integrity metadata and recording SHA-256. Automatic historical downloads support macOS ARM64 and Linux x64; Linux may require browser system libraries and has not been verified here. Override paths with `CHROMIUM95_EXECUTABLE` and `CURRENT_CHROMIUM_EXECUTABLE`. Missing or wrong-version browsers fail the test; changing a user-agent is not a substitute.

The harness serves the local production build, uses fresh profiles and loopback-only CDP, and cleans up its processes. Downloads, hashes, JSON results and screenshots are kept in ignored `.browser-compat.local/`, separately for root and Pages builds. Never use the historical browser for ordinary browsing or sign-in, expose CDP publicly, or disable its sandbox. External scripts are replaced with empty responses during these deterministic tests; YouTube, Google Drive and WebGPU operations are not exercised.

`--baseline` is only for the pre-migration Tailwind 4 build: it expects the old CSS failure. Normal checks retain measured baseline geometry and work without local baseline files on a fresh checkout.

**Known unrelated issue:** invalid audio triggers the existing error alert and restores the styled loader, but the decoder fallback also rejects with `Cannot decode detached ArrayBuffer`. The test records that specific error during the intentional invalid-file case; unexpected application errors still fail. Decoder logic is unchanged.

**For stem separation** (the powerful part):
- **Strongly recommended**: Chrome or Edge (best WebGPU support)
- Firefox works but is usually slower
- Safari is often unreliable or very slow

**For YouTube stem separation**:
- Requires a Chromium-based browser (Chrome, Edge, Brave, etc.)
- Uses the tab audio capture API (`getDisplayMedia` + `preferCurrentTab`)

The first in-browser stem separation downloads a large model (~336 MB BS-RoFormer SW, or ~84 MB htdemucs_6s as fallback). After that everything is local.

---

## Keyboard shortcuts

| Key       | Action                              |
|-----------|-------------------------------------|
| `Space`   | Play / Pause                        |
| `[`       | Set loop **start** at current time  |
| `]`       | Set loop **end** at current time    |
| `L`       | Toggle looping                      |
| `R`       | Restart from the beginning of the loop |
| `1`–`6`   | Change playback speed (0.5× → 2×)   |
| `←` / `→` | Nudge playhead by 1 second          |
| `,` / `.` | Stem practice: loop previous / next section (`Shift` extends) |
| `Alt+←` / `Alt+→` | Stem practice, Tabs page: nudge tab sync by −10 / +10 ms |
| `?`       | Show shortcuts modal                |
| `Esc`     | Close modals                        |

You can also drag the green timeline handles for precise visual control.

---

## Tech

- Vite + TypeScript + Tailwind CSS v3.4 + PostCSS/Autoprefixer
- YouTube IFrame Player API (no backend, no tracking)
- 6-stem separation with **BS-RoFormer SW** (ONNX Runtime Web + WebGPU in the browser; `audio-separator` in Colab and the optional `weblooper-stems` CLI), with **demucs-rs** `htdemucs_6s` as browser fallback
- Song structure via **All-In-One** (+ SongFormer labels in Colab) and an in-browser **Beat This!** beats/bars preview
- Local CLI + Google Colab hand off results through the user’s **Google Drive** (same poll/load path)
- All state lives in `localStorage` + OPFS (Origin Private File System) for stems
- Tab audio capture remains available as a browser-only YouTube path
- Tabs rendered by **alphaTab** (2D tablature) and **fretfall** (`@fretfall/player`, MIT — the 3D note highway)

---

## Live Site & Deployment

The site is automatically built and deployed via GitHub Actions on every push to `main`.

**Live site:** [https://schardosin.github.io/weblooper/](https://schardosin.github.io/weblooper/)

### One-time manual setup (required the first time)

GitHub requires you to enable GitHub Actions as the deployment source **once** in the UI:

1. Go to **Settings → Pages** in this repository.
2. Under **"Build and deployment" → Source**, select **GitHub Actions**.
3. Save.

After this one-time step, the workflow will automatically build and deploy on every push to `main`.

**Live site (after first successful deploy):**  
https://schardosin.github.io/weblooper/

---

## Philosophy

weblooper exists for one reason: help musicians practice the hard parts.

- No accounts
- No tracking
- No bullshit
- Everything runs locally when possible
- The interface should feel calm and precise, even during long sessions

---

## Deploy

Pure static site. Works anywhere:

- Vercel / Netlify / Cloudflare Pages (just point at the repo)
- GitHub Pages (`npm run build` then push `dist`)

---

## License

MIT — do whatever you want with it.

---

Made with focus for people who actually practice the hard parts.