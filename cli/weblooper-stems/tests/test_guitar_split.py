"""Unit tests for the guitar lead/rhythm split helpers (no torch / audio-separator needed).

    uv run --no-project --with pytest pytest -q tests/test_guitar_split.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from weblooper_stems.pipeline import (  # noqa: E402
    ALL_STEM_NAMES,
    GUITAR_SPLIT_STEMS,
    LEAD_RHYTHM_CONFIG,
    playback_stem_names,
    split_guitar_lead_rhythm,
)

SIX = ["drums", "bass", "guitar", "piano", "vocals", "other"]


def test_split_replaces_full_guitar_in_playback():
    uploaded = SIX + GUITAR_SPLIT_STEMS
    assert playback_stem_names(uploaded) == [
        "drums", "bass", "guitar_lead", "guitar_rhythm", "piano", "vocals", "other",
    ]


def test_without_split_playback_is_the_six_stems():
    assert playback_stem_names(SIX) == SIX


def test_half_split_falls_back_to_full_guitar():
    assert playback_stem_names(SIX + ["guitar_lead"]) == SIX


def test_all_stem_names_order():
    assert ALL_STEM_NAMES == ["drums", "bass", "guitar", "guitar_lead", "guitar_rhythm", "piano", "vocals", "other"]


def test_split_skipped_without_guitar_stem(tmp_path):
    assert split_guitar_lead_rhythm(tmp_path) == []
    assert not any(tmp_path.iterdir())


def test_bundled_model_config_matches_checkpoint():
    cfg = (Path(__file__).resolve().parents[1] / "src" / "weblooper_stems" / "models" / LEAD_RHYTHM_CONFIG).read_text()
    # Values the checkpoint needs (mask estimators use mlp_expansion_factor 2).
    for needle in ("dim: 384", "num_bands: 60", "mlp_expansion_factor: 2", "- Lead", "- Rhythm"):
        assert needle in cfg, needle
