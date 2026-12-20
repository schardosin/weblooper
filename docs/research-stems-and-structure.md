# Research: better stem model + song structure analysis

_Date: December 2026. Sources were fetched and checked; nothing was benchmarked locally. Items marked "unverified" could not be confirmed from a primary source._

## Summary

1. **Stems:** yes, there is a clearly better open model. **BS-RoFormer SW** (6 stems, the same names we use) beats our `htdemucs_6s` on every stem by about **+3 to +6 dB SDR**. Guitar improves from 5.2 to 9.1 dB and piano from 2.2 to 7.8 dB. It already has a working **browser build (ONNX + WebGPU)** and is in `audio-separator` for the Colab/CLI path. **Catch:** its weights were published with **no license** and the author account is deleted.
2. **Song structure:** **All-In-One (`allin1`)** is the only open tool that returns **BPM, beats, downbeats/bars and labelled sections** (intro, verse, chorus, bridge, solo, inst, break, outro) in one pass. That covers the whole enriched view. Use the maintained fork **`all-in-one-infer`**, which removes the install problems. **Catch:** the model weights are reported as **non-commercial (CC BY-NC-SA)**. **SongFormer** (2025, CC-BY-4.0) labels sections more accurately but gives no beats; **Beat This!** (with a browser ONNX port) gives beats and downbeats.

## 1. Stem separation

Baseline today: `htdemucs_6s` in the browser via demucs-rs (`src/stems/demucs-rs-adapter.ts`), and in Colab/CLI via `demucs` (`cli/weblooper-stems/src/weblooper_stems/pipeline.py`, `DEFAULT_MODEL = "htdemucs_6s"`).

SDR in dB, higher is better. Scores are on the MVSep 100-song multisong set; guitar and piano come from MVSep's own validation sets.

| Model | Stems | Vocals | Bass | Drums | Other | Guitar | Piano | Size | Weights license |
|---|---|---|---|---|---|---|---|---|---|
| **htdemucs_6s** (current) | 6 | 8.17 | 11.42 | 10.59 | 2.63 | 5.22 | 2.23 | 84 MB | Not stated (MIT code) |
| htdemucs_ft | 4 | 8.33 | 12.05 | 11.24 | 5.74 | – | – | 333 MB | Not stated |
| **BS-RoFormer SW** | **6** | **11.30** | **14.62** | **14.11** | **8.72** | **9.05** | **7.83** | 699 MB ckpt / 336 MB fp16 ONNX | **Unknown** |
| Mel-Band RoFormer (Kim) | vocals/inst | 11.01 | – | – | – | – | – | ~900 MB | **MIT** |
| Mel-Band RoFormer becruily "deux" | vocals/inst | 11.35 | – | – | – | – | – | ~435 MB | CC-BY-NC-4.0 |
| SC-Former / BS-RoFormer 124 (MVSep) | 4 / 2 | 11.5–12.3 | 15.5 | 14.7 | 9.1 | – | – | – | Not released (mvsep.com only) |
| SCNet XL (MUSDB-only) | 4 | 9.68 | 11.94 | 11.58 | 6.48 | – | – | – | Unstated |
| Apollo | — not a separator (lossy-audio restoration) | | | | | | | | |

Sources: [mvsep.com/en/algorithms](https://mvsep.com/en/algorithms), [page 2](https://mvsep.com/en/algorithms?page=2), [SW entry 8374](https://mvsep.com/quality_checker/entry/8374), [ZFTurbo pretrained models](https://raw.githubusercontent.com/ZFTurbo/Music-Source-Separation-Training/main/docs/pretrained_models.md), [Demucs README](https://raw.githubusercontent.com/facebookresearch/demucs/main/README.md).

### How to run BS-RoFormer SW

| Path | How | Notes |
|---|---|---|
| **Browser** (replaces demucs-rs) | [elicwhite/bs-roformer-web](https://github.com/elicwhite/bs-roformer-web) + [ONNX weights](https://huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx) | onnxruntime-web on WebGPU; 336 MB fp16 download; 4 s chunks, with STFT/iSTFT done in JS. About **2.5× realtime on Apple M-series** (159 s of audio in about 63 s). Our adapter notes 15–40+ min for a song today. Speed on weaker GPUs is unmeasured. |
| **Colab / local CLI** | `pip install "audio-separator[gpu]"` → `audio-separator -m BS-Roformer-SW.ckpt` ([python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator), MIT) | Drop-in change in `pipeline.py` and `colab_stem_separator.ipynb`; same 6 stem names. Supports CUDA, MPS and fp16. |
| Native | [BSRoformer.cpp](https://github.com/chenmozhijin/BSRoformer.cpp) (GGUF, Metal/CUDA/Vulkan) | Not needed for us. |

### Recommendation (stems)

- **If the app stays personal or non-commercial:** switch to **BS-RoFormer SW** in both paths. Keep `htdemucs_6s` as the fallback when the browser lacks WebGPU or the device is weak. A hybrid (RoFormer vocals + demucs for the rest) is **not** worth it, because SW wins on every stem.
- **If you need a clean license:** keep `htdemucs_6s`, but take vocals from **Kim Mel-RoFormer (MIT, 11.0 dB vs 8.2)**. Run Demucs on the remainder. Piano stays weak.
- Before shipping, confirm the SW weight license. Every mirror says "license unknown".

## 2. Tempo, measures and song sections

| Tool | Gives | Accuracy | License | Status |
|---|---|---|---|---|
| **All-In-One / `all-in-one-infer`** | BPM, beats, downbeats, beat-in-bar, **sections**: `intro, verse, chorus, bridge, solo, inst, break, outro` (+ `start/end` silence) | Harmonix: beat F1 .958, downbeat F1 .915, label accuracy ≈ .74 ([paper](https://arxiv.org/pdf/2307.16425)) | Code MIT; **weights CC BY-NC-SA** (per [fork](https://github.com/openmirlab/all-in-one-infer); upstream card is empty) | Upstream frozen since 2023 with painful NATTEN/madmom installs; the **fork is maintained (Nov 2026)**, needs no NATTEN, Python 3.9+, CPU/CUDA |
| **SongFormer** (2025) | Sections only: `intro, verse, chorus, pre-chorus, bridge, inst, outro, silence` | Label accuracy .807 vs All-In-One .740 (authors' benchmark) | **CC-BY-4.0** | Active; Ubuntu/conda setup |
| **Beat This!** (2024) | Beats + downbeats (BPM derived from beat intervals) | Harmonix 95.8 / 90.7 F1 | Code MIT; weights unverified | Active; `pip install beat-this`; **browser port** [@jgorset/beat-this](https://github.com/jgorset/beat-this) (ONNX, WebGPU, ~83 MB) |
| essentia.js | BPM, key (no downbeats or sections) | Lower than the neural trackers | **AGPL-3.0** | Stale npm release |
| madmom / BeatNet / librosa / MSAF | Beats/tempo; MSAF gives unnamed A/B/C clusters | Baselines | madmom models NC | Old or hard to install |
| Spotify audio-analysis | bars/sections | – | – | **Closed to new apps (Nov 2024)** |
| Chords (optional): ChordFormer, Chord-CNN-LSTM | Time-stamped chords (`.lab`) | ~84% MIREX (unverified) | Check | Server-side |

### Recommended pipeline (structure)

1. **Server side (Colab or the local CLI, which we already have):** run `all-in-one-infer` on a WAV of the song. It returns everything in one pass, roughly 10 s per song on a GPU and minutes on CPU. It runs Demucs internally; it may also accept our stems (the fork supports user-supplied stems), which would avoid separating twice.
2. **Optional, better section labels:** run SongFormer for sections and snap its boundaries to All-In-One's downbeats. This also adds `pre-chorus`.
3. **Optional, instant preview in the browser:** Beat This! ONNX for beats and bars while the full analysis runs.
4. **Store the result** with the stem session and sync it through Drive, the same way lyrics (`lyricTrack.json`) work today.

All-In-One output (identical in the fork):

```json
{ "bpm": 100,
  "beats": [0.33, 0.75, 1.14], "downbeats": [0.33, 1.94],
  "beat_positions": [1, 2, 3, 4, 1, 2],
  "segments": [{ "start": 0.33, "end": 13.13, "label": "intro" },
               { "start": 13.13, "end": 37.53, "label": "chorus" }] }
```

Proposed app model:

```ts
interface SongStructure {
  bpm: number
  timeSignature?: number            // beats per bar, from beat_positions
  beats: { t: number; posInBar: number }[]
  bars: { index: number; start: number; end: number }[]
  sections: { label: 'intro'|'verse'|'pre-chorus'|'chorus'|'bridge'|'solo'|'inst'|'break'|'outro';
              ordinal: number;      // Verse 1, Verse 2… (we number repeats ourselves)
              start: number; end: number; startBar: number; endBar: number }[]
  source: 'allin1' | 'songformer'
}
```

### How it would look in the app

- **Timeline:** a coloured strip of sections (Intro · Verse 1 · Chorus · Solo…) above the waveform, with bar numbers and beat ticks.
- **One-tap loops:** tap a section to loop it; shift-tap or drag to loop several sections. Loop start and end **snap to bars**, and the current Set start / Set end and nudge buttons gain a "snap to beat/bar" mode.
- **Saved loops** can be created from sections automatically ("Chorus 2", "Solo").
- **Practice aids:** show BPM next to Speed (e.g. 0.75× → 90 BPM) and add a count-in click before the loop restarts.

## 3. Licensing — decision needed

| Component | Weights license | Personal / free app | Commercial |
|---|---|---|---|
| htdemucs_6s | assumed MIT | ✅ | ✅ (assumed) |
| BS-RoFormer SW | **unknown** | ⚠️ low practical risk | ❌ until clarified |
| Kim Mel-RoFormer | MIT | ✅ | ✅ |
| All-In-One / madmom | CC BY-NC-SA | ✅ | ❌ |
| SongFormer | CC-BY-4.0 | ✅ | ✅ (attribution) |
| Beat This! | unverified | likely ✅ | verify |

## Decision (implemented)

Licensing was decided in favour of the best models regardless of licence (personal use):

- **Stems:** BS-RoFormer SW everywhere — Colab and CLI through `audio-separator` (`BS-Roformer-SW.ckpt`), the browser through the fp16 ONNX export on ONNX Runtime Web (WebGPU). `htdemucs_6s` stays as the automatic fallback (no WebGPU / low-memory device / BS-RoFormer failure, and `--model htdemucs_6s` in the CLI).
- **Structure:** All-In-One (`all-in-one-infer`, `harmonix-all`) on our own stems in Colab and the CLI; SongFormer refines section labels in Colab with boundaries snapped to downbeats. Beat This! provides an instant in-browser beats/bars preview that never overrides a full analysis.
- **Data and UI:** one typed `SongStructure` stored as `songStructure` in the session `meta.json`, driving the Song Map (tap-to-loop sections, range extension, bar/beat snapping, ±bar nudges, section keys, Save sections, BPM and bar readouts). See `docs/stem-separation.md`.

## 4. Suggested next steps (original)

1. **Prototype structure analysis first**, since it is the bigger feature. Add `all-in-one-infer` to the Colab notebook and CLI, write `structure.json` next to the stems in Drive, and load it into the stem practice view as a section strip with tap-to-loop and bar snapping.
2. **Then upgrade the stems:** switch the Colab/CLI path to `audio-separator` + BS-RoFormer SW (a one-line model change), A/B it on a few songs, then try the browser ONNX build with `htdemucs_6s` as the fallback.
3. Decide on licensing (personal or commercial) before shipping either change.
