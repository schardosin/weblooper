# weblooper

[![Deploy to GitHub Pages](https://github.com/schardosin/weblooper/actions/workflows/deploy.yml/badge.svg)](https://github.com/schardosin/weblooper/actions/workflows/deploy.yml)

> **[Try it live](https://schardosin.github.io/weblooper/)** — no install, runs entirely in your browser.

**Pro practice tools for musicians.**

Separate any song into stems, play along with 3D tabs, mix every instrument and loop the hard parts — processed on your own computer, free, available anywhere.

---

## Features

- **3D tab highway** — Import a Guitar Pro (`.gp`, `.gp3`–`.gp7`, `.gpx`) or MusicXML file. WebLooper syncs it to the isolated guitar stem automatically (snapped to the Song Map bars), and notes fall toward a 3D fretboard — or, for a drum part, onto a drum kit with a lane for each drum it plays — powered by [fretfall](https://github.com/fretfall/player) (MIT). Switch to classic 2D tablature (alphaTab), pick any instrument in the file, open the full-window focus view (`F`) and fine-tune with Adjust (±10/±100 ms, "Set bar N here"). The empty Tabs view links to Ultimate Guitar and GProTab searches for the song.
- **Stem separation** — Drums, bass, **lead and rhythm guitar**, piano, vocals and other, with **BS-RoFormer SW** (best open 6-stem model) and Mel-Band RoFormer Lead/Rhythm. Bring your own audio file or a YouTube link.
- **Mixer** — One channel per instrument with a dB fader, live level meters, Solo and Mute. Practice with the band minus you.
- **Song Map & looping** — Tempo, bars and labelled sections (Intro, Verse 1, Chorus 1, Solo…). Tap a section to loop it, shift-tap for a range, snap loop edges to bars or beats, and save every section as a loop in one click.
- **Speed & key** — Slow down without changing pitch; change key without changing speed.
- **Lyrics & chords** — Transcribe the vocals in Google Colab, follow along line by line, tap a line to jump there and fix any words.
- **Library everywhere** — One Library for YouTube videos and stem songs. With Google Drive sync, stems, tabs, saved loops, Song Maps and lyrics follow you to every device — in your own Drive.

## Your computer does the work

There is no WebLooper server. When you separate stems, you choose where it runs:

| Option | What it uses | Notes |
|---|---|---|
| **This computer** (fastest) | Your CPU/GPU via the free `weblooper-stems` helper (`uvx`) | One copied command; results come back through your Google Drive |
| **Browser** | WebGPU in the tab | Works offline once the model (~336 MB, or ~84 MB `htdemucs_6s` fallback) is cached |
| **Cloud** | A free Google Colab GPU in your account | Opens a ready notebook in your Drive |

Your default is set in **Settings › Processing**. Progress for every job shows in the toolbar's **Activity** indicator; the song opens on the Mixer when it's ready.

---

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:5173 → **Open WebLooper**.

### Quick start

1. In the Library, click **Add song** and paste a YouTube link, or choose / drop an audio file.
2. For an audio file, the **Separate stems** sheet opens: pick **This computer**, **Browser** or **Cloud**.
3. In Practice, tap a Song Map section to loop it, or press `[` and `]` at the playhead, and `L` to loop.
4. Slow it down with the speed presets or keys `1`–`6`; open **Player & Loops** with `P`.
5. Switch views at the top: **Video**, **3D Tabs**, **2D Tabs**, **Mixer**, **Lyrics** (only the ones that apply).

### Addresses

Every screen has a real address, so reload and Back always work:

| Address | Screen |
|---|---|
| `#/` | Landing page |
| `#/library` | Library (the old `#/workspace` redirects here) |
| `#/song/<id>/<view>` | Practice — `<view>` is `video`, `tabs3d`, `tabs2d`, `mixer` or `lyrics` |
| `#/settings/<section>` | Settings — `account`, `processing`, `practice`, `storage`, `shortcuts`, `about` |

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

2. In WebLooper: sign in with Google → open a song → ⋯ › **Separate stems** → **This computer**
3. Click **Copy**, paste the command in Terminal / PowerShell, and run it
4. Leave the tab open — Activity shows progress, and the song opens when the stems arrive

The CLI package lives in [`cli/weblooper-stems`](cli/weblooper-stems). See [`docs/local-cli-stems.md`](docs/local-cli-stems.md) for details.

---

## Browser requirements

**Interface baseline: Chrome / Edge 95+, Safari 15+, Firefox 91+.** The production build targets Chromium 95 and is tested in actual Chromium 95.0.4627.0 and current Chromium at desktop, tablet and phone sizes (landing, Library, Add song sheet and focus trap, Settings, design tokens, the solid fallback where `backdrop-filter` is missing, and the focus ring).

This does not add missing WebGPU, OPFS, or tab-capture APIs. YouTube playback and Google Drive sign-in depend on external services and device support. A maintained browser remains preferable where an upgrade is possible.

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

Feature suites run against the dev server (`npm run dev -- --host 127.0.0.1 --port 5173`): `test:ui-kit`, `test:landing`, `test:library`, `test:practice`, `test:song-map`, `test:tab-view`, `test:tab-drive`, `test:guitar-split`, `test:separation-flow`, `test:settings-routes`, `test:roformer`. Logic suites: `test:practice-session`, `test:structure-model`, `test:tab-align`, `test:tab-highway-model`, `test:tab-storage`.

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

Press `?` anywhere in Practice for this list.

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `R` | Restart (loop start when looping) |
| `←` / `→` | Seek 1 second |
| `[` | Set loop start at current time |
| `]` | Set loop end at current time |
| `L` | Loop on / off |
| `1`–`6` | Speed 0.25× · 0.75× · 1× · 1.25× · 1.5× · 2× |
| `−` / `=` | Speed −/+ 0.05× |
| `,` / `.` | Loop previous / next section (`Shift` extends) |
| `Alt+←` / `Alt+→` | Nudge tab sync (Tabs view) |
| `P` | Show / hide Player & Loops |
| `F` | 3D focus view |
| `?` | Keyboard shortcuts |
| `Esc` | Close the topmost panel |

---

## Tech

- Vite + TypeScript, **Preact + @preact/signals** (about 9 kB; signals keep 60 fps readouts cheap), PostCSS/Autoprefixer
- A small design system in `src/app/ui` — tokens (Apple-style dark surfaces, one green accent), UI kit, in-app dialogs, Lucide icons, Inter as bundled fallback font. See [`docs/design-system.md`](docs/design-system.md)
- Tested services in `src/app/services` (practice session, playback, library, separation jobs, routes, keymap, preferences); imperative widgets (StemPlayer, alphaTab, fretfall, Song Map) are hosted without re-rendering
- YouTube IFrame Player API (no backend, no tracking)
- 6-stem separation with **BS-RoFormer SW** (ONNX Runtime Web + WebGPU in the browser; `audio-separator` in Colab and the optional `weblooper-stems` CLI), with **demucs-rs** `htdemucs_6s` as browser fallback
- Song structure via **All-In-One** (+ SongFormer labels in Colab) and an in-browser **Beat This!** beats/bars preview
- Local CLI + Google Colab hand off results through the user’s **Google Drive** (same poll/load path)
- All state lives in `localStorage` + OPFS (Origin Private File System) for stems
- Tab audio capture remains available as a browser-only YouTube path
- Tabs rendered by **alphaTab** (2D tablature) and **fretfall** (`@fretfall/player`, MIT — the 3D note highway). Drum parts come from our fork, [`schardosin/player`](https://github.com/schardosin/player) (`feat/drums`), vendored in `vendor/` until the change lands upstream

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
- Everything runs on your own hardware
- The interface should feel calm, precise and native, even during long sessions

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