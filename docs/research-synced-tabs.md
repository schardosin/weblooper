# Research: synced instrument tabs (e.g. guitar solos)

_December 2026. This combines three research tracks: AI transcription, existing tab sources and licensing, and audio-to-tab alignment._

## Decision (implemented)

Option A is implemented: the user imports a Guitar Pro or MusicXML file, alphaTab renders it, and the in-browser DTW aligner syncs it to the guitar stem with Song Map downbeat snapping. Manual Adjust controls cover any residual drift. Tabs stay private: they are kept locally and in the user's own Drive, with no shared catalogue, because sharing copyrighted tabs is infringement even though the Guitar Pro format itself is free to use. See "Tabs (Guitar Pro / MusicXML)" in `docs/stem-separation.md`.

## Short answer

**No single model "finds the tab on the internet and syncs it".** The task splits into three parts, and each part has a good answer:

| Part | Best option | Status |
|---|---|---|
| **Get the tab** | (a) The user imports a Guitar Pro or MusicXML file, or (b) AI transcribes the isolated guitar stem | (a) Legally clean, human quality. (b) Fully automatic but only a draft |
| **Sync it to the recording** | Score-to-audio DTW (Sync Toolbox, chroma + DLNCO onset features), with each bar snapped to our All-In-One downbeats | Mature, about 10–30 ms per bar |
| **Show it in sync** | **alphaTab**: Guitar Pro 3–8 and MusicXML tab rendering, playback cursor, "sync points", external audio and YouTube | Ready-made (MPL-2.0) |

**Fetching tabs automatically from the internet is not viable.** Songsterr, Ultimate Guitar and MuseScore all ban scraping and redistribution in their terms. Songsterr says outright that its licences don't allow its tabs to be shown in another app. Tabs of copyrighted songs are publisher-owned print rights, and that applies to human and AI tabs alike. The only licensed catalogue route is a business deal: Hal Leonard Connect or Sheet Music Direct, both now Muse Group.

We are well placed for this. We already have the isolated guitar stem from BS-RoFormer SW, and beats, downbeats, bars and labelled sections such as "Solo" from All-In-One. The bar grid makes syncing much easier.

## 1. Getting the tab

### A. User-supplied file (recommended first step)
- The user drops in a `.gp`/`.gp3–7`/`.gpx`/MusicXML file. They can download one for personal use from Ultimate Guitar or Songsterr Plus, or write their own.
- The file is stored per session, like `lyricTrack`: OPFS, plus the user's own Drive folder.
- Songsterr has an **official public search API** (`GET https://www.songsterr.com/api/search?pattern=…`, OpenAPI at `/openapi.json`). Its terms allow us to show "Tabs for this song exist on Songsterr" with a deep link. We may not show their tabs in our own player.

### B. AI transcription of the guitar stem (fully automatic, rougher)

| Option | Output | Notes |
|---|---|---|
| **Klangio API** (Guitar2Tabs) | Tab, GP5, MusicXML, MIDI | Has a dedicated solo distorted-electric model with bends and slides. It is the only service with a developer API. Pricing isn't published |
| **Songsterr AI** | Interactive tab | Best reviewed quality (clean and high-gain alike), but **no API** |
| **Open pipeline** | Notes → string/fret → techniques → beat snap | **Notes:** Riley/GAPS CRNN (code MIT, also has bass and piano models), Basic Pitch (Apache-2.0, runs in the browser, gives bend curves), or MuScriptor (best on distorted electric guitar but weights are **non-commercial**). **String/fret:** Fretting-Transformer-style T5 or a simple fingering search. **Rhythm:** snap to our All-In-One beat grid |
| **TART** (ISMIR 2026) | Full tab plus 9 technique labels | Best published research system. Code and weights are unconfirmed |

**Expected quality:**
- About 75–85% of notes correct on clean guitar.
- About 60–75% likely on a distorted, fast, separated solo (my estimate; there's no benchmark for this case).
- About 50–55% fully correct tab (right pitch, timing and string).
- Bends and slides are often wrong.
- It's good as an editable draft, not as a finished tab.
- Bass and piano are much easier.

## 2. Syncing the tab to the song

Recommended pipeline:

```
Tab file ──► unroll repeats → list of played bars (barIndex, occurrence, score time)
         ──► MIDI of the tabbed guitar track (score notes)

Stems/structure (already in weblooper):
   guitar stem (BS-RoFormer SW)   downbeats/bars/sections (All-In-One)

1. Tab covers only the solo? → subsequence DTW on the guitar stem,
   with the window narrowed by the "Solo" section from the Song Map
2. Sync Toolbox (MrMsDTW, chroma + DLNCO) score notes vs guitar stem → warping path
3. Read off the start time of every played bar
4. Snap each bar to the nearest All-In-One downbeat (±80 ms); flag outliers
5. Output alphaTab FlatSyncPoint[] {barIndex, barPosition, barOccurence, millisecondOffset}
   + a confidence value
```

- **Accuracy:** about 20 ms with Sync Toolbox, measured on piano. Snapping to downbeats keeps errors from building up from bar to bar. One sync point per bar handles tempo drift and rubato.
- **Runtime:** seconds on a CPU, once per song. Run it in the Colab analyzer and the `weblooper-stems analyze` CLI next to All-In-One.
- **Structure differences** (extra chorus, cut solo): align each section separately, or use JumpDTW. Live or improvised recordings will always need some manual editing.
- **AI-transcribed tabs** are already on the song's timeline, so they need no alignment step.

## 3. Showing it in sync: alphaTab

- Renders Guitar Pro 3–8 and MusicXML tab, including bends, slides and hammer-ons.
- `PlayerMode.EnabledExternalMedia`: alphaTab follows *our* player. We call `output.updatePosition(ms)` from the StemPlayer time event (which already drives the Song Map) or from the YouTube player.
- `score.applyFlatSyncPoints()` + `api.updateSyncPoints()` apply the computed alignment at runtime.
- Loop range, speed, and a cursor that follows the current beat. The loop range maps directly onto our loop region and Song Map sections ("Solo" → tab bars).
- alphaTab's Media Sync Editor is a reference for a "fix sync" UI where markers can be dragged and nudged.

## Recommended roadmap

1. **Tab tab (MVP):** a new **Tab** tab in stem practice and in the YouTube view.
   - Import a GP or MusicXML file.
   - alphaTab renders the guitar track and follows playback.
   - Automatic sync from the tab's tempo map, with the first bar anchored to the first downbeat of the matching section.
   - A simple drag-to-adjust sync editor.
   - Songsterr search link.
2. **Automatic alignment:** add the Sync Toolbox pipeline to the Colab/CLI analysis and store `tabSync` (sync points plus confidence) in `meta.json`, like `songStructure`.
3. **AI tab draft:** "Transcribe guitar", using the Klangio API or the open Riley/GAPS + Basic Pitch + fret-assignment pipeline on the guitar stem. Show it clearly labelled as an editable draft.
4. **Licensed catalogue** (only if commercial): Hal Leonard Connect / Muse Group.

## Licensing notes
- **Safest setup:** files the user provides, kept private (local storage or their own Drive).
- **Model licences to watch:**
  - MuScriptor weights are CC BY-NC (non-commercial only).
  - Models trained on DadaGP (fretting transformers) carry a training-data risk.
  - YourMT3+ code is GPL.
- **Commercially clean:** Basic Pitch (Apache-2.0) and alphaTab (MPL-2.0).
- **Unverified:** TART weights availability, the licence of the Riley/GAPS weights, and Klangio API pricing.

## Key links
- alphaTab audio/video sync: https://www.alphatab.net/docs/guides/audio-video-sync, sync points at runtime: https://alphatab.net/docs/features/play-sync/sync-points-at-runtime
- Sync Toolbox: https://github.com/meinardmueller/synctoolbox, paper https://joss.theoj.org/papers/10.21105/joss.03434
- Songsterr search API: https://www.songsterr.com/openapi.json; terms: https://www.songsterr.com/terms
- Klangio API: https://klang.io/api/
- TART: https://arxiv.org/abs/2609.11904
- Riley/GAPS transcription: https://github.com/xavriley/hf_midi_transcription
- Basic Pitch: https://github.com/spotify/basic-pitch
- MuScriptor: https://github.com/MuScriptor/MuScriptor
- guitar-pro-youtube-sync (example of GP sync-point format): https://github.com/teaqu/guitar-pro-youtube-sync
