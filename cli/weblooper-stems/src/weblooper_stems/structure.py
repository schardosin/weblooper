"""Song structure analysis (tempo, beats, bars, sections) via All-In-One.

The pure helpers (:func:`to_song_structure`, :func:`snap_sections_to_downbeats`)
only need numpy-free Python so they can be unit tested without the heavy ML
dependencies. ``analyze_structure`` imports numpy / soundfile / all-in-one-infer
lazily.

The dict produced by :func:`to_song_structure` uses camelCase keys that exactly
match the TypeScript ``SongStructure`` interface (``src/structure/types.ts``)::

    {
      "version": 1,
      "bpm": float,
      "beatsPerBar": int,
      "beats": [{"t": float, "posInBar": int}],
      "bars": [{"index": int (1-based), "start": float, "end": float}],
      "sections": [{"id", "label", "ordinal", "start", "end", "startBar", "endBar"}],
      "source": str,
      "model": str,
      "processedAt": str (optional),
      "duration": float,
    }
"""

from __future__ import annotations

import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

STRUCTURE_VERSION = 1
ALLINONE_MODEL = "harmonix-all"
DEFAULT_SOURCE = "allin1"  # matches TS StructureSource

SECTION_LABELS = (
    "intro",
    "verse",
    "pre-chorus",
    "chorus",
    "bridge",
    "solo",
    "inst",
    "break",
    "outro",
)
DROPPED_LABELS = {"start", "end", "silence"}
_LABEL_ALIASES = {
    "prechorus": "pre-chorus",
    "pre_chorus": "pre-chorus",
    "pre chorus": "pre-chorus",
    "instrumental": "inst",
}

ALLINONE_STEMS = ("bass", "drums", "other", "vocals")
_OTHER_SOURCES = ("guitar", "piano", "other")


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


def _get(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _floats(values: Iterable[Any] | None) -> list[float]:
    if values is None:
        return []
    return [float(v) for v in list(values)]


def normalize_label(label: Any) -> str | None:
    """Map an All-In-One label to a weblooper section label (None = drop)."""
    text = str(label or "").strip().lower()
    if text in DROPPED_LABELS or not text:
        return None
    text = _LABEL_ALIASES.get(text, text)
    if text in SECTION_LABELS:
        return text
    return "inst"


def _nearest_index(values: list[float], t: float) -> int:
    best = 0
    best_d = float("inf")
    for i, v in enumerate(values):
        d = abs(v - t)
        if d < best_d:
            best, best_d = i, d
    return best


def _beats_per_bar(beat_positions: list[int]) -> int:
    """Most common bar length (max beat position before a reset to 1)."""
    lengths: list[int] = []
    current_max = 0
    for pos in beat_positions:
        if pos == 1 and current_max > 0:
            lengths.append(current_max)
            current_max = 0
        current_max = max(current_max, pos)
    if not lengths:
        return 4
    return Counter(lengths).most_common(1)[0][0]


def snap_sections_to_downbeats(
    sections: list[dict[str, Any]], downbeats: Iterable[float]
) -> list[dict[str, Any]]:
    """Snap each section's start/end to the nearest downbeat.

    Sections that collapse to zero length after snapping are dropped. Returns new
    dicts (input not mutated).
    """
    dbs = sorted(_floats(downbeats))
    if not dbs:
        return [dict(s) for s in sections]
    out: list[dict[str, Any]] = []
    for sec in sections:
        start = float(sec["start"])
        end = float(sec["end"])
        s_snap = dbs[_nearest_index(dbs, start)]
        e_snap = dbs[_nearest_index(dbs, end)]
        # Keep the outer song edges as-is when the nearest downbeat is inside.
        if start <= dbs[0]:
            s_snap = start
        if end >= dbs[-1] and e_snap <= start:
            e_snap = end
        if e_snap <= s_snap:
            continue
        new = dict(sec)
        new["start"] = s_snap
        new["end"] = e_snap
        out.append(new)
    return out


def to_song_structure(
    raw: Any,
    duration: float,
    source: str = DEFAULT_SOURCE,
    model: str = ALLINONE_MODEL,
    processed_at: str | None = None,
) -> dict[str, Any]:
    """Convert an All-In-One result (object or dict) to a SongStructure dict."""
    duration = float(duration or 0)
    beats_t = _floats(_get(raw, "beats"))
    downbeats = sorted(_floats(_get(raw, "downbeats")))
    positions_raw = _get(raw, "beat_positions")
    if positions_raw is None:
        positions_raw = _get(raw, "beatPositions")
    positions = [int(p) for p in list(positions_raw)] if positions_raw is not None else []
    segments = list(_get(raw, "segments") or [])

    if not duration:
        candidates = beats_t + downbeats + [float(_get(s, "end", 0) or 0) for s in segments]
        duration = max(candidates) if candidates else 0.0

    beats_per_bar = _beats_per_bar(positions)

    beats: list[dict[str, Any]] = []
    for i, t in enumerate(beats_t):
        pos = positions[i] if i < len(positions) else (i % beats_per_bar) + 1
        beats.append({"t": t, "posInBar": int(pos)})

    if not downbeats and positions:
        downbeats = [b["t"] for b in beats if b["posInBar"] == 1]

    bars: list[dict[str, Any]] = []
    for i, start in enumerate(downbeats):
        end = downbeats[i + 1] if i + 1 < len(downbeats) else duration
        if end <= start:
            end = max(start, duration)
        bars.append({"index": i + 1, "start": start, "end": end})

    bpm_raw = _get(raw, "bpm")
    if bpm_raw is not None:
        bpm = float(bpm_raw)
    elif len(beats_t) > 1:
        intervals = sorted(b - a for a, b in zip(beats_t, beats_t[1:]) if b > a)
        median = intervals[len(intervals) // 2] if intervals else 0
        bpm = round(60.0 / median, 2) if median else 0.0
    else:
        bpm = 0.0

    sections: list[dict[str, Any]] = []
    counts: Counter[str] = Counter()
    for seg in segments:
        label = normalize_label(_get(seg, "label"))
        if label is None:
            continue
        start = float(_get(seg, "start", 0) or 0)
        end = float(_get(seg, "end", 0) or 0)
        if end <= start:
            continue
        counts[label] += 1
        ordinal = counts[label]
        if downbeats:
            start_bar = _nearest_index(downbeats, start) + 1
            # Bar ends: bar i (1-based) ends at downbeats[i] (last bar ends at duration)
            bar_ends = [b["end"] for b in bars]
            end_bar = max(start_bar, _nearest_index(bar_ends, end) + 1)
        else:
            start_bar = 1
            end_bar = 1
        sections.append(
            {
                "id": f"{label}-{ordinal}",
                "label": label,
                "ordinal": ordinal,
                "start": start,
                "end": end,
                "startBar": int(start_bar),
                "endBar": int(end_bar),
            }
        )

    result: dict[str, Any] = {
        "version": STRUCTURE_VERSION,
        "bpm": bpm,
        "beatsPerBar": int(beats_per_bar),
        "beats": beats,
        "bars": bars,
        "sections": sections,
        "source": source,
        "model": model,
        "duration": duration,
    }
    if processed_at:
        result["processedAt"] = processed_at
    return result


# ---------------------------------------------------------------------------
# Analysis (heavy deps imported lazily)
# ---------------------------------------------------------------------------


def build_allinone_stems(stem_dir: Path, out_dir: Path) -> dict[str, Path]:
    """Write All-In-One's 4 stems (other = guitar + piano + other) to ``out_dir``."""
    import numpy as np
    import soundfile as sf

    out_dir.mkdir(parents=True, exist_ok=True)
    written: dict[str, Path] = {}

    for name in ("bass", "drums", "vocals"):
        src = stem_dir / f"{name}.wav"
        if not src.is_file():
            raise FileNotFoundError(f"Missing stem for analysis: {src}")
        data, sr = sf.read(str(src), dtype="float32", always_2d=True)
        dest = out_dir / f"{name}.wav"
        sf.write(str(dest), data, sr, subtype="FLOAT")
        written[name] = dest

    mix = None
    mix_sr = None
    for name in _OTHER_SOURCES:
        src = stem_dir / f"{name}.wav"
        if not src.is_file():
            continue
        data, sr = sf.read(str(src), dtype="float32", always_2d=True)
        if mix is None:
            mix, mix_sr = data.copy(), sr
        else:
            n = min(len(mix), len(data))
            mix = mix[:n] + data[:n]
    if mix is None:
        raise FileNotFoundError(f"No guitar/piano/other stems in {stem_dir}")
    mix = np.clip(mix, -1.0, 1.0)
    dest = out_dir / "other.wav"
    sf.write(str(dest), mix, mix_sr, subtype="FLOAT")
    written["other"] = dest
    return written


def _write_mixture(stems: dict[str, Path], dest: Path) -> Path:
    import numpy as np
    import soundfile as sf

    mix = None
    sr = None
    for path in stems.values():
        data, sr = sf.read(str(path), dtype="float32", always_2d=True)
        if mix is None:
            mix = data.copy()
        else:
            n = min(len(mix), len(data))
            mix = mix[:n] + data[:n]
    assert mix is not None
    sf.write(str(dest), np.clip(mix, -1.0, 1.0), sr, subtype="FLOAT")
    return dest


def _run_allinone(stems: dict[str, Path], work: Path) -> Any:
    """Run all-in-one-infer on pre-separated stems, trying the known APIs."""
    errors: list[str] = []

    # 0) all-in-one-infer (allin1_infer) with our stems supplied directly, so it
    #    never re-separates. multiprocess=False: spawn-based workers on macOS /
    #    Windows re-import the caller and fail outside a __main__ guard.
    try:
        import allin1_infer  # type: ignore
        import torch

        device = "cuda" if torch.cuda.is_available() else "cpu"
        stems_input = allin1_infer.StemsInput(
            bass=Path(stems["bass"]), drums=Path(stems["drums"]),
            other=Path(stems["other"]), vocals=Path(stems["vocals"]),
            identifier="track",
        )
        result = allin1_infer.analyze(
            stems_input=stems_input,
            model=ALLINONE_MODEL,
            device=device,
            demix_dir=str(work / "demix"),
            spec_dir=str(work / "spec"),
            keep_byproducts=True,
            multiprocess=False,
        )
        if isinstance(result, list):
            result = result[0]
        return result
    except ImportError as exc:
        errors.append(f"import allin1_infer: {exc}")
    except Exception as exc:  # noqa: BLE001
        errors.append(f"allin1_infer.analyze(stems_input): {exc}")

    # 1) Session API (all-in-one-infer fork) with supplied stems.
    for mod_name in ("allin1", "allin1_infer", "all_in_one_infer"):
        try:
            mod = __import__(mod_name)
        except ImportError as exc:
            errors.append(f"import {mod_name}: {exc}")
            continue
        session_cls = getattr(mod, "AllInOneSession", None)
        if session_cls is not None:
            try:
                session = session_cls(model=ALLINONE_MODEL)
                for meth in ("analyze_stems", "analyze"):
                    fn = getattr(session, meth, None)
                    if fn is None:
                        continue
                    try:
                        return fn(stems={k: str(v) for k, v in stems.items()})
                    except TypeError:
                        return fn({k: str(v) for k, v in stems.items()})
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{mod_name}.AllInOneSession: {exc}")

        # 2) Classic allin1.analyze(): place stems where its demix step looks
        #    (demix_dir/htdemucs/<track>/{bass,drums,other,vocals}.wav) so it
        #    skips re-separation, then analyze the summed mixture.
        analyze = getattr(mod, "analyze", None)
        if analyze is None:
            continue
        try:
            track = "track"
            demix_dir = work / "demix"
            track_dir = demix_dir / "htdemucs" / track
            track_dir.mkdir(parents=True, exist_ok=True)
            for name, path in stems.items():
                target = track_dir / f"{name}.wav"
                if not target.exists():
                    target.write_bytes(Path(path).read_bytes())
            mix_path = _write_mixture(stems, work / f"{track}.wav")
            result = analyze(
                str(mix_path),
                model=ALLINONE_MODEL,
                demix_dir=str(demix_dir),
                spec_dir=str(work / "spec"),
                keep_byproducts=True,
            )
            if isinstance(result, list):
                result = result[0]
            return result
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{mod_name}.analyze: {exc}")

    raise RuntimeError("all-in-one-infer analysis failed: " + "; ".join(errors))


def analyze_structure(stem_dir: Path, duration: float) -> dict[str, Any]:
    """Analyze tempo/beats/bars/sections from our 6 stems; returns SongStructure."""
    stem_dir = Path(stem_dir)
    work = Path(tempfile.mkdtemp(prefix="weblooper-structure-"))
    stems = build_allinone_stems(stem_dir, work / "stems")
    print(f"Analyzing song structure with All-In-One ({ALLINONE_MODEL})…")
    raw = _run_allinone(stems, work)
    processed_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return to_song_structure(
        raw, duration, source=DEFAULT_SOURCE, model=ALLINONE_MODEL, processed_at=processed_at
    )
