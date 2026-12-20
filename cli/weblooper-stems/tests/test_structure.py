"""Unit tests for weblooper_stems.structure pure helpers.

Runs without audio-separator / all-in-one-infer / torch installed:
    uv run --no-project --with pytest --with numpy pytest -q tests/test_structure.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from weblooper_stems.structure import (  # noqa: E402
    SECTION_LABELS,
    snap_sections_to_downbeats,
    to_song_structure,
)

TOP_KEYS = {
    "version",
    "bpm",
    "beatsPerBar",
    "beats",
    "bars",
    "sections",
    "source",
    "model",
    "duration",
}
SECTION_KEYS = {"id", "label", "ordinal", "start", "end", "startBar", "endBar"}


def _four_four_raw():
    # 120 BPM, 4/4: beat every 0.5s, downbeat every 2s, 8 bars (16s)
    beats = [i * 0.5 for i in range(32)]
    positions = [(i % 4) + 1 for i in range(32)]
    downbeats = [i * 2.0 for i in range(8)]
    segments = [
        {"start": 0.0, "end": 0.0, "label": "start"},
        {"start": 0.0, "end": 4.0, "label": "intro"},
        {"start": 4.0, "end": 8.0, "label": "verse"},
        {"start": 8.0, "end": 10.0, "label": "chorus"},
        {"start": 10.0, "end": 12.0, "label": "silence"},
        {"start": 12.0, "end": 14.0, "label": "verse"},
        {"start": 14.0, "end": 16.0, "label": "chorus"},
        {"start": 16.0, "end": 16.5, "label": "end"},
    ]
    return {
        "bpm": 120,
        "beats": beats,
        "downbeats": downbeats,
        "beat_positions": positions,
        "segments": segments,
    }


def test_exact_key_sets():
    s = to_song_structure(_four_four_raw(), 16.5, source="allin1", model="harmonix-all")
    assert set(s.keys()) == TOP_KEYS
    assert s["version"] == 1
    assert s["source"] == "allin1"
    assert s["model"] == "harmonix-all"
    assert all(set(b.keys()) == {"t", "posInBar"} for b in s["beats"])
    assert all(set(b.keys()) == {"index", "start", "end"} for b in s["bars"])
    assert all(set(sec.keys()) == SECTION_KEYS for sec in s["sections"])

    with_ts = to_song_structure(
        _four_four_raw(), 16.5, "allin1", "harmonix-all", processed_at="2025-01-01T00:00:00Z"
    )
    assert set(with_ts.keys()) == TOP_KEYS | {"processedAt"}


def test_silence_start_end_dropped():
    s = to_song_structure(_four_four_raw(), 16.5, "allin1", "harmonix-all")
    labels = [sec["label"] for sec in s["sections"]]
    assert labels == ["intro", "verse", "chorus", "verse", "chorus"]
    assert "silence" not in labels and "start" not in labels and "end" not in labels


def test_ordinals_for_repeated_labels():
    s = to_song_structure(_four_four_raw(), 16.5, "allin1", "harmonix-all")
    pairs = [(sec["label"], sec["ordinal"], sec["id"]) for sec in s["sections"]]
    assert pairs == [
        ("intro", 1, "intro-1"),
        ("verse", 1, "verse-1"),
        ("chorus", 1, "chorus-1"),
        ("verse", 2, "verse-2"),
        ("chorus", 2, "chorus-2"),
    ]
    ids = [sec["id"] for sec in s["sections"]]
    assert len(ids) == len(set(ids))


def test_bars_between_downbeats_last_ends_at_duration():
    s = to_song_structure(_four_four_raw(), 16.5, "allin1", "harmonix-all")
    bars = s["bars"]
    assert len(bars) == 8
    assert [b["index"] for b in bars] == list(range(1, 9))
    assert bars[0] == {"index": 1, "start": 0.0, "end": 2.0}
    assert bars[3] == {"index": 4, "start": 6.0, "end": 8.0}
    assert bars[-1]["start"] == 14.0
    assert bars[-1]["end"] == 16.5
    assert s["beatsPerBar"] == 4
    assert s["bpm"] == 120.0
    assert s["duration"] == 16.5
    assert s["beats"][0] == {"t": 0.0, "posInBar": 1}
    assert s["beats"][5] == {"t": 2.5, "posInBar": 2}


def test_section_bar_ranges():
    s = to_song_structure(_four_four_raw(), 16.5, "allin1", "harmonix-all")
    ranges = [(sec["label"], sec["startBar"], sec["endBar"]) for sec in s["sections"]]
    # intro 0-4s = bars 1-2, verse 4-8s = bars 3-4, chorus 8-10s = bar 5,
    # verse 12-14s = bar 7, final chorus 14-16s = bar 8
    assert ranges == [
        ("intro", 1, 2),
        ("verse", 3, 4),
        ("chorus", 5, 5),
        ("verse", 7, 7),
        ("chorus", 8, 8),
    ]


def test_three_four_time():
    # 3/4 at 90 BPM: beat every 2/3s, 4 bars
    step = 60.0 / 90.0
    beats = [round(i * step, 6) for i in range(12)]
    positions = [(i % 3) + 1 for i in range(12)]
    downbeats = [beats[i] for i in range(0, 12, 3)]
    raw = {
        "bpm": 90,
        "beats": beats,
        "downbeats": downbeats,
        "beat_positions": positions,
        "segments": [{"start": 0.0, "end": 8.0, "label": "verse"}],
    }
    s = to_song_structure(raw, 8.0, "allin1", "harmonix-all")
    assert s["beatsPerBar"] == 3
    assert len(s["bars"]) == 4
    assert s["bars"][-1]["end"] == 8.0
    assert [b["posInBar"] for b in s["beats"][:6]] == [1, 2, 3, 1, 2, 3]


def test_beats_per_bar_defaults_to_four():
    raw = {"bpm": 100, "beats": [], "downbeats": [], "segments": []}
    s = to_song_structure(raw, 10.0, "allin1", "harmonix-all")
    assert s["beatsPerBar"] == 4
    assert s["bars"] == []
    assert s["sections"] == []


def test_label_mapping():
    raw = {
        "bpm": 120,
        "beats": [0.0, 0.5],
        "downbeats": [0.0],
        "beat_positions": [1, 2],
        "segments": [
            {"start": 0.0, "end": 1.0, "label": "Intro"},
            {"start": 1.0, "end": 2.0, "label": "pre-chorus"},
            {"start": 2.0, "end": 3.0, "label": "solo"},
            {"start": 3.0, "end": 4.0, "label": "bridge"},
            {"start": 4.0, "end": 5.0, "label": "break"},
            {"start": 5.0, "end": 6.0, "label": "outro"},
            {"start": 6.0, "end": 7.0, "label": "rap"},
            {"start": 7.0, "end": 8.0, "label": "mystery"},
        ],
    }
    s = to_song_structure(raw, 8.0, "allin1", "harmonix-all")
    labels = [sec["label"] for sec in s["sections"]]
    assert labels == ["intro", "pre-chorus", "solo", "bridge", "break", "outro", "inst", "inst"]
    assert all(lbl in SECTION_LABELS for lbl in labels)
    assert [sec["ordinal"] for sec in s["sections"]][-2:] == [1, 2]


def test_accepts_object_result():
    class Seg:
        def __init__(self, start, end, label):
            self.start, self.end, self.label = start, end, label

    class Result:
        bpm = 120
        beats = [0.0, 0.5, 1.0, 1.5, 2.0]
        downbeats = [0.0, 2.0]
        beat_positions = [1, 2, 3, 4, 1]
        segments = [Seg(0.0, 3.0, "chorus")]

    s = to_song_structure(Result(), 3.0, "allin1", "harmonix-all")
    assert s["sections"][0]["label"] == "chorus"
    assert len(s["bars"]) == 2


def test_snap_sections_to_downbeats():
    downbeats = [0.0, 2.0, 4.0, 6.0, 8.0]
    sections = [
        {"id": "intro-1", "label": "intro", "start": 0.0, "end": 2.3},
        {"id": "verse-1", "label": "verse", "start": 2.3, "end": 5.8},
        {"id": "chorus-1", "label": "chorus", "start": 5.8, "end": 6.4},
        {"id": "outro-1", "label": "outro", "start": 6.4, "end": 9.0},
    ]
    snapped = snap_sections_to_downbeats(sections, downbeats)
    assert [(s["id"], s["start"], s["end"]) for s in snapped] == [
        ("intro-1", 0.0, 2.0),
        ("verse-1", 2.0, 6.0),
        # chorus 5.8→6.4 collapses to 6.0→6.0 and is dropped
        ("outro-1", 6.0, 8.0),
    ]
    # input not mutated
    assert sections[0]["end"] == 2.3


def test_snap_without_downbeats_returns_copy():
    sections = [{"id": "a", "label": "verse", "start": 1.0, "end": 2.0}]
    out = snap_sections_to_downbeats(sections, [])
    assert out == sections and out[0] is not sections[0]
