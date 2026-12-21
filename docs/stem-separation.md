# Stem Separation — Browser-Powered (Zero Server Compute)

**Vision**: Offer a powerful, free stem separation feature inside weblooper as a normal website. All heavy ML inference runs on the *visitor's own computer* using WASM + WebGPU. The provider pays near-zero marginal cost after hosting the static assets and model weights.

This matches weblooper's philosophy: focused on musicians, no accounts, no tracking, no bullshit — now extended to "no recurring inference bills either".

## Models

All paths produce the same six stems — Drums, Bass, **Guitar**, **Piano**, Vocals, Other — so sessions, storage and the mixer are unchanged.

| Path | Default model | Fallback |
|---|---|---|
| Google Colab notebook | **BS-RoFormer SW** via `audio-separator` (`BS-Roformer-SW.ckpt`) | — |
| `weblooper-stems` CLI (`uvx`) | **BS-RoFormer SW** via `audio-separator` | `--model htdemucs_6s` (extra `demucs`) |
| In the browser | **BS-RoFormer SW** ONNX (fp16, ~336 MB) on ONNX Runtime Web / WebGPU | demucs-rs `htdemucs_6s` (~84 MB) |

BS-RoFormer SW scores roughly +3 to +6 dB SDR over `htdemucs_6s` on every stem (see `docs/research-stems-and-structure.md`).

**Browser engine selection** (`src/stems/engine.ts`): `createBestStemEngine()` picks `RoformerEngine` when a WebGPU adapter exists and the device is not low-memory (`isLowMemoryDevice()`), otherwise `DemucsRsEngine('htdemucs_6s')`. If BS-RoFormer fails during a run, the separation is retried once with the htdemucs_6s engine and the status reads "Retrying with the lighter model…". Session meta records `bs_roformer_sw (browser)` or `htdemucs_6s (browser)`; Colab and CLI sessions record `colab-bs_roformer_sw` / `local-bs_roformer_sw`.

**BS-RoFormer in the browser** (`src/stems/roformer-adapter.ts`, `workers/roformer-worker.ts`, `roformer-dsp.ts`): the fp16 ONNX export from `huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx` is downloaded once with MB progress and cached in Cache Storage (`weblooper-models-v1`). Audio is processed at 44.1 kHz stereo in fixed 4 s chunks (the graph's trace length, T = 345 frames) joined with a 50% Hann overlap-add. STFT/iSTFT run in JavaScript and match `torch.stft(n_fft=2048, hop=512, hann, center=True)` — the export's I/O contract.

### Lead / rhythm guitar split (browser, CLI and Colab)

After BS-RoFormer SW, a second model runs on the isolated **guitar** stem: **Mel-Band RoFormer Lead/Rhythm Guitar** by listra92 (OpenRAIL++). The checkpoint is `model_mel_band_roformer_ep_72_sdr_3.2232.ckpt` (337 MB, SHA-256 `b3c47bca…7eef`), from `huggingface.co/listra92/MyModels`. It is downloaded once and verified. It writes `guitar_lead` (solos, melodies, fills) and `guitar_rhythm` (chords, riffs). The two sum back to the guitar stem, with a residual of about −94 dB. On Apple Silicon (MPS) it takes about 5 s per minute of audio.

- **Playback:** the session's `stemNames` list `guitar_lead` and `guitar_rhythm` *instead of* `guitar`, so the mixer shows **Lead guitar** and **Rhythm guitar** rows that can be soloed or muted on their own. `guitar.webm` is still uploaded to the Drive folder: tab sync uses it, and `downloadStemSession` skips it whenever both split stems exist, so the guitar is never doubled.
- **Tab sync:** `guitarStemForTabs()` (`src/stems/guitar-split.ts`) aligns tabs to the full guitar stem, or to lead + rhythm summed when only the split is present.
- **Fallback:** if the model can't be downloaded or loaded, the run keeps the normal six stems and logs a warning. Turn the split off with `weblooper-stems run --no-guitar-split` or `"splitGuitar": false` in the job payload, or untick `SPLIT_GUITAR` in Colab.
- **Loader note:** audio-separator always builds Mel-Band RoFormer mask estimators with an MLP expansion of 4, but this checkpoint was trained with `mlp_expansion_factor: 2`. The pipeline therefore overrides that default while loading (`_mel_band_mask_estimator_fix`). The model's YAML is bundled in `weblooper_stems/models/`.
- **Quality:** the model's validation SDR is about 3.2 dB, which is modest. It separates well when the lead is a distinct part (a solo over a riff). It is weaker when both guitars play the same thing, and some lead can bleed into rhythm and the other way round.

**In the browser** (`src/stems/lead-rhythm-adapter.ts`, `workers/lead-rhythm-worker.ts`, `lead-rhythm-dsp.ts`):
- **Automatic after separation:** after a browser separation on a WebGPU device, the guitar is split automatically.
- **On demand:** any session that still has a single `guitar` stem shows **SPLIT** on its mixer row. This covers older sessions and CLI/Colab runs made with `--no-guitar-split`. SPLIT swaps the row for Lead guitar and Rhythm guitar in place, keeping position, loop, speed and the guitar's fader. It saves `guitar_lead.pcm` / `guitar_rhythm.pcm` next to `guitar.pcm` and, for cloud sessions, uploads both `.webm` files.
- **Graph:** the ONNX graph (`public/models/guitar-lead-rhythm/lead_rhythm_core.onnx`, 9 MB) is the model's band split, transformers and mask estimator. Every weight is *external data* pointing into the original, unmodified checkpoint, which is fetched once from Hugging Face (pinned commit) and cached in Cache Storage. No re-hosted weights.
- **DSP in JavaScript:** STFT (n_fft 2048, hop 441), mel-band gathering, mask averaging and the iSTFT run in JS. The audio is processed in 3 s chunks with 50% overlap. Rhythm is the guitar minus the lead, so the two always sum to the guitar.
- **Verification:** the browser output matches PyTorch at about 64 dB SNR on a real guitar chunk (`npm run test:lead-rhythm-model`). On an M-series Mac, one minute of guitar takes about 30 s on the first run, including the download.
- **Rebuilding:** regenerate the graph with `cli/weblooper-stems/tools/export_lead_rhythm_onnx.py`.
- **Export workarounds:** WebGPU allows at most 10 storage buffers per shader, so wide Concat/Split nodes are split into trees. float64 Cast constants are folded, and the rotary embedding, GLU and reshapes are traced in an export-friendly but identical form.

### htdemucs_6s fallback (demucs-rs)

**Important (May 2026):** The original Hugging Face repo `nikhilunni/demucs-rs` now returns 404.  
The model weights (`htdemucs_6s.safetensors` etc.) are hosted at:

> https://huggingface.co/set-soft/audio_separation/tree/main/Demucs

This location is the source of truth referenced inside the demucs-rs project itself (`demucs-core/src/model/metadata.rs`).  
The code in `src/stems/workers/demucs-rs-worker.ts` and the adapter now point here. A free Hugging Face read token may still be required for the download.

## Technical Foundations Already in Place

- [vite.config.ts](/Users/I851355/Projects/weblooper/vite.config.ts) — COOP/COEP headers in dev + preview (required for SharedArrayBuffer / multi-threaded WASM).
- `src/stems/` — clean type + engine abstraction started.
- Local audio file input UI wired in the loader section (non-breaking addition).

## Next Steps

See the generated design document (produced via the design skill) for the full architecture, integration plan, PR breakdown, and open questions.

The design lives at:
- `/tmp/grok-design-doc-7526fe2b.md` (during active design run)
- Will be moved into `docs/` once the write/review loop completes.

## Key Constraints (non-negotiable)

- Processing must be 100% client-side in the default path.
- Must feel like a natural extension of weblooper, not a generic ML demo.
- Preserve keyboard-first, precise, minimal aesthetic.
- Caching via OPFS so re-processing the same song is instant on repeat visits.

## How to Enable Real 6-Stem Separation (demucs-rs)

The UI and architecture are fully ready for 6-stem. The missing piece is the compiled WASM artifact from the demucs-rs project.

### Step-by-step (one time)

1. Clone demucs-rs:
   ```bash
   git clone https://github.com/nikhilunni/demucs-rs.git
   cd demucs-rs
   ```

2. Install wasm-pack (if you don't have it):
   ```bash
   cargo install wasm-pack
   ```

3. Build the WASM for the web (release):
   ```bash
   cd demucs-wasm
   wasm-pack build --target web --out-dir /tmp/demucs-wasm-out --release
   ```

4. Copy the generated files into weblooper (source tree, not public/):
   ```bash
   mkdir -p /path/to/weblooper/src/vendor/demucs-rs
   cp /tmp/demucs-wasm-out/* /path/to/weblooper/src/vendor/demucs-rs/
   ```

5. (Optional) Also copy the model weights if you want offline use.

6. Run `npm run dev` in weblooper and load an audio file → "Separate Stems".

The worker will detect the WASM and the real inference will run.

**Current state**: The WASM artifacts must be built locally (see script below) and placed in `src/vendor/demucs-rs/`. Once present, the worker loads them via proper Vite `import.meta.url` resolution. The model weights are fetched at runtime from Hugging Face (set-soft/audio_separation) when the user triggers separation.

## Song Map (tempo, bars and sections)

A full-width **Song Map** and the timeline sit under the header on every page (Stem Mixer, Tabs and Lyrics), so sections can be tapped and loop handles dragged while any page is showing:

- **Header:** `♩ 120 BPM · 4/4` and the current `Bar 12.3`; when the speed is not 1×, the effective tempo is shown (`90 BPM at 0.75×`). A **Snap** control (Off / Beat / Bar, remembered in `weblooper_snap_mode`; Bar by default when a song map exists) and **‹ Section / Section ›** buttons.
- **Section strip:** colour-coded blocks sized to their duration (Intro, Verse 1, Chorus 1, Solo…). Narrow blocks shorten to `V1`, `C1`, `S`.
- **Bar ruler:** drawn on the timeline behind the loop region, playhead and handles — bar lines with numbers every 1/2/4/8… bars (labels ≥ 36 px apart) and beat ticks when there is room.

**Looping by section:** tap a block to loop exactly that section — loop start/end jump to it, LOOP turns on, playback seeks to its start (and keeps playing if it was) and the block is highlighted. Shift-click or long-press (450 ms) another block to extend the loop over the contiguous range. Tapping the only selected block again clears the loop, exactly like Clear loop. Keys: `,` / `.` loop the previous / next section, `Shift+,` / `Shift+.` extend the range.

**Snapping:** with Snap on, handle drags, Set start/end, typed start/end times and the `[` / `]` keys snap to the nearest bar or beat (the 0.2 s minimum loop length still applies), and the nudge buttons become **−1 bar / +1 bar** (or beat). Snap Off restores the ±0.5 s nudges.

**Saved loops:** **Save sections** creates one card per section (e.g. "Chorus 2 · bars 21–24"), skipping ranges that already exist (±0.2 s). Cards show bar ranges whenever a song map exists. The transport shows `Bar 12 · Beat 3`.

**States:**

| State | What you see |
|---|---|
| Ready | Sections, bars and beats |
| Beats only | Bar ruler + BPM, "Sections unavailable" and **Analyze song** |
| Not analyzed | "Song map not analyzed yet", **Analyze song (Colab)** and **Quick beats** |
| Analyzing | Spinner and progress; all other controls stay usable |
| Error | Message and **Retry** |

**Analyze song (Colab)** needs Google Drive sign-in (otherwise "Sign in to analyze"). It uploads the session if needed, writes `weblooper-song-analyzer.ipynb` into the session folder, opens Colab and polls `meta.json` every 15 s for up to 15 minutes; a "Copy command" option runs the same analysis locally with `weblooper-stems analyze`. **Quick beats** runs Beat This! (`@jgorset/beat-this`, `final0` model, ~83 MB, WebGPU then WASM) in a Web Worker on the summed stems and fills the bar ruler and BPM in seconds. Its result (`source: 'beat-this'`) is saved locally, uploaded only when Drive has no structure yet, and never replaces a Colab/CLI analysis. On opening a session without a song map, a finished analysis already in Drive is loaded automatically.

**Analysis pipeline (Colab / CLI):** after BS-RoFormer SW separation, All-In-One (`all-in-one-infer`, `harmonix-all`) runs on 4 merged stems (bass, drums, vocals, other = guitar + piano + other) to get BPM, beats, downbeats and sections. In Colab, SongFormer then refines the section labels, with boundaries snapped to the nearest downbeat (`source: 'allin1+songformer'`); if it fails the All-In-One labels are kept (`allin1`). Analysis failures never fail the stem job.

**Data:** the result is a `SongStructure` (`src/structure/types.ts`) stored additively as `songStructure` (+ `songStructureProcessedAt`) in the session folder's `meta.json` and in the local session meta. Shape: `{ version: 1, bpm, beatsPerBar, beats: [{t, posInBar}], bars: [{index, start, end}], sections: [{id, label, ordinal, start, end, startBar, endBar}], source, model?, processedAt?, duration }`. Labels: intro, verse, pre-chorus, chorus, bridge, solo, inst, break, outro. Data from Drive or storage is checked with `isValidStructure`; sessions without `songStructure` work exactly as before.

Code: `src/structure/model.ts` (pure helpers, `npm run test:structure-model`), `src/structure/song-map.ts` + `.css` (UI), `src/structure/beat-preview.ts` + `workers/beat-this-worker.ts` (Quick beats), `cli/weblooper-stems/src/weblooper_stems/structure.py` (Python twin, `pytest tests/test_structure.py`). Browser checks: `npm run test:song-map` (section looping, range extension, bar snapping, nudges, section keys, Save sections, BPM/bar readouts, empty/analyzing/error/beats-only states, seven viewports without page scrolling) and `npm run test:roformer` (engine selection, fallback, STFT round trip).

## Stem Practice Workspace

Opening separated stems fills the browser viewport without requiring browser fullscreen mode. Under the header and the always-visible Song Map + timeline, the workspace has **Stem Mixer**, **Tabs** and **Lyrics** pages; it opens on Tabs when the session has a saved tab, otherwise on the Mixer. Playback controls remain visible across pages, and switching pages preserves the current audio and mixer settings.

**Player & Loops** is a panel on the right, not a page:

- **Screens 1024 px and wider:** docked at 30% of the width (340–460 px); the page beside it shrinks, and the 3D highway, tablature and mixer re-fit. Open the first time; afterwards it stays as you last left it (`localStorage['weblooper_loops_panel']`).
- **Smaller screens:** an overlay over the page area only (the Song Map, timeline and play controls stay usable), closed with ✕ or Escape. It always starts closed.
- **Closed:** a thin strip (on the right, or a bar above the play controls on phones) shows the current loop — the saved-loop or Song Map section name and range, e.g. `Solo · 0:48–0:56`, or `Full track` — a loop on/off dot and the speed (`0.75×`). Tap the strip, the header **Loops** button, or press **P** to open or close the panel.

Inside the panel, top to bottom: **Loop Region** (start/end with −/+ and Set, Loop on/off, Clear loop), **Speed and key** (speed presets in two rows, then the manual speed (0.25–2.00) and key fields), and **Saved loops** as a vertical grid of cards with Save current / Save sections. Only the panel scrolls when it is taller than the screen; the page never scrolls. Clear loop resets the current region to the full track with looping off; it does not delete saved loops. The mixer remains a single column of full-width stem rows. Long lyric tracks retain an independently scrolling lyric list, not a scrolling workspace. Back restores the regular workspace and releases the page scroll lock. Tests: `npm run test:stem-practice` (pages, panel docked/overlay open and closed at seven viewports, strip summary, P/Escape/header toggle, persistence).

Layout code is isolated in `src/stems/practice-layout.ts` and `practice-layout.css`; audio processing and session persistence are unchanged. To run the live browser checks, start `npm run dev`, then run `npm run test:stem-practice` in a second terminal. The test uses installed Google Chrome by default; `CURRENT_CHROMIUM_EXECUTABLE` overrides the executable and `WEBLOOPER_URL` overrides the dev URL. It checks seven viewport sizes, responsive player grouping, Clear loop, and single-column mixer rows, lyric states, loop navigation/save/delete, mixer state/reset, playback, keyboard tab navigation, and exit cleanup using generated audio buffers (no separation download needed).

## Tabs (Guitar Pro / MusicXML)

The **Tabs** page in stem practice shows a tab you import yourself, kept in sync with the stems.

- **Formats:** Guitar Pro 3–8 (`.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`) and MusicXML (`.musicxml`, `.mxl`, `.xml`), parsed and rendered by alphaTab (MPL-2.0). Stringed parts are shown as tablature; drums, piano and vocals as notation. Every track in the file is loaded: the file opens on its best guitar track (guitar-named, 6/7-string, not drums), and the **Instrument** menu in the Tabs toolbar (e.g. "Lead Guitar · 6 strings", "Bass · 4 strings", "Drums · drums") switches the 3D highway and the 2D view to any other part instantly, while playing. Sync points are per bar and shared by all tracks, so switching never re-syncs; auto-sync and Re-align always match the guitar track chosen at import (`trackIndex`) against the guitar stem. The viewed part is saved as the optional `viewTrackIndex` in the tab data. Parts without strings (drums, piano, vocals) show in 2D with "This part can't be shown in 3D" and the 3D button disabled. alphaTab's synthesizer is not used: audio always comes from the stems, and alphaTab runs in external-media mode, following the StemPlayer clock.
- **Privacy:** tab files are never fetched from or shared with anyone. The file is stored as `tab.<ext>` in the session's OPFS folder (`weblooper-stems/<id>/`) and, when signed in, in the session's folder in your own Google Drive — uploaded on import when the session is already on Drive, or together with the stems by **Sync to Drive** when the tab was imported first. **Remove** deletes it from both places (`npm run test:tab-drive`, against a fake Drive). It is never named `.webm`, so stem downloads ignore it. The empty Tabs page has a **Find a Guitar Pro file online** search: the field is pre-filled from the song title (extension, `YouTube — ` and `(Official Video)`-style tags removed). **Search Ultimate Guitar** (or Enter) opens Ultimate Guitar's title search filtered to Guitar Pro files (`https://www.ultimate-guitar.com/search.php?search_type=title&value=…&type=500`), where community tabs show ratings and votes; downloading them needs a free account. **GProTab** (`https://gprotab.net/en/search?type=song&q=…`) is a smaller alternative that needs no account. Both open in a new tab; WebLooper fetches nothing itself — download the file there and drop it in. Tabs from these sites are for personal practice only.
- **Auto-sync:** `src/tabs/align.ts` runs in a Worker (`src/tabs/workers/align-worker.ts`). It builds a chromagram from the selected track's notes (repeats unrolled) and a chroma + onset feature set from the guitar stem (STFT 4096/1024 at 22.05 kHz). It then runs DTW, using subsequence mode when the tab covers less than 80% of the song (for example a solo-only tab). Each bar start is snapped to the nearest Song Map downbeat within ±90 ms. The result is one alphaTab sync point per played bar.
- **Confidence:** this reflects where the bars land, not how clean the guitar sounds. Distortion, palm mutes, bends and bleed raise the raw note-match cost even when the sync is exact. The match is therefore judged against a chance baseline for the same recording: *contrast* = 1 − cost ÷ cost against random frames. With Song Map downbeats, **high** needs at least 70% of bars on a downbeat and contrast ≥ 0.25. **Medium** needs at least 40% on a downbeat with contrast ≥ 0.15, or contrast ≥ 0.4. Without downbeats, contrast ≥ 0.4 is high and ≥ 0.25 is medium. Anything below is **low**, which usually means the tab is for a different version of the song. Hovering the badge explains it. If alignment fails, the tab follows its own tempo. Bars between two snapped bars are also placed on the downbeats between them when the counts match one-to-one.
- **Adjust:** shift everything by −100/−10/+10/+100 ms. Alternatively, pick a bar with ‹ › and press **Set bar N here** to pin it to the current playback time; alignment re-runs around the anchors. **Re-align** uses the current loop as the search window when looping is on, so a solo-only tab locks onto the selected Solo section. `Alt+←`/`Alt+→` nudge by −10 / +10 ms while the Tabs page is open.
- **Views:** the Tabs page has a **3D | 2D** switch in its toolbar.
  - **3D highway (default):** drawn by fretfall's `drawHighway` (`@fretfall/player` 0.5.0, MIT © Angelo Dini). Notes fall toward a 3D fretboard showing hand positions, suggested fingering, chord names and techniques (bends, slides, hammer-ons, palm mutes and more). The song model comes from fretfall's `songFromScore`, copied under MIT in `src/tabs/fretfall/song-from-score.ts`; it is built headless from the same MIDI tick lookup the aligner uses.
  - **2D tablature:** the alphaTab view, with the bar cursor and click-to-seek.
  - **Timing:** stem time is mapped to tab time through the same sync points the 2D cursor uses (`src/tabs/time-map.ts`, piecewise linear between bar starts), so Adjust nudges, anchors, Re-align, loops, speed changes and Song Map taps work in both views.
  - **Note speed:** a selector for how fast notes travel: Slower, Normal or Faster.
  - **Saved choices:** the view and the note speed are stored in localStorage (`weblooper_tab_display`, `weblooper_tab_note_speed`).
  - **Focus view:** the ⤢ button in the top-right corner of the 3D highway (or **F**) makes the highway fill the whole window, not browser fullscreen, with only **Play/Pause**, **Restart** (Restart loop when looping) and ✕. **Escape**, ✕ or **F** go back. Sync, loops and speed keep working as usual.
  - **Fonts:** the highway uses system fonts, so nothing is loaded from Google Fonts.
  - **Drawing:** frames are drawn only while the 3D view is visible, and pausing draws a still frame.
  - **Fallback:** a track with no stringed staff, or one that can't be modelled, falls back to 2D with a note.
- **Song Map link:** tapping a section, or loading a loop preset, moves the tab cursor to that point without changing audio. Clicking a beat in the tab seeks the stems.
- **Stored meta:** the optional `tabSheet` field on the stem session (local list and `meta.json` in Drive) holds `{ version, fileName, format, trackIndex, syncPoints, confidence, offsetMs, anchors, alignedAt }`. Sessions without it are unchanged.

Tests: `npm run test:tab-storage`, `npm run test:tab-align`, `npm run test:tab-highway-model` (fretfall model from the fixture, and the time map) (synthetic audio with tempo drift, where every bar must land within 40 ms), and `npm run test:tab-view` (Playwright: import, render, sync, cursor follow, Adjust, Song Map link, persistence, 7 viewports).

## Workspace Library

The workspace start screen fills the browser viewport when no song is open, using the full width on tablets and laptops (only screens wider than 1680px are capped and centered). Recent YouTube videos and stem separations are split into **YouTube videos** and **Stem separations** tabs with item counts; the selected tab is remembered. Each tab has its own entry point: the YouTube link input and example links appear only in the YouTube tab, and the local audio-file action only in the stems tab.

Items appear as large cards (YouTube thumbnail when available) placed side by side across the full width; when a row is full they wrap to the next row, and the grid scrolls top-down once the rows exceed the available height — it never scrolls sideways. Column widths stretch so whole cards fill each row without an empty strip at the edge. Scroll with a finger, the mouse wheel, or the full-height up/down buttons (which page by whole rows). Clicking a card opens it, while Load, Sync, and Delete keep their existing behavior. Phones show one card per row; very short screens switch to compact cards. Opening a video or stem session releases the viewport lock so the practice views work as before.

To verify, start `npm run dev`, then run `npm run test:workspace-library`. It checks nine viewport sizes (including iPad), full-width layout, tab-scoped search, row-first wrapping with vertical-only scrolling, no unused band at the bottom, no overlapping card content, no page scrolling, up/down paging and wheel scrolling, tab memory, delete, and card opening.

## Related

- Main README "Planned" section
- `src/stems/` (`engine.ts`, `roformer-adapter.ts`, `workers/roformer-worker.ts`, `demucs-rs-adapter.ts`, `workers/demucs-rs-worker.ts`)
- `src/structure/` (Song Map, song structure model, Quick beats)
- `docs/research-stems-and-structure.md` (model research and decision)
- `src/audio/decoder.ts` (audio file handling)
