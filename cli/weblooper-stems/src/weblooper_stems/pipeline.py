"""Download → BS-RoFormer SW (or Demucs) → Opus/WebM encode → structure analysis."""

from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

STEM_NAMES = ["drums", "bass", "guitar", "piano", "vocals", "other"]
DEFAULT_MODEL = "bs_roformer_sw"
DEMUCS_FALLBACK_MODEL = "htdemucs_6s"
MODEL_CHECKPOINTS = {"bs_roformer_sw": "BS-Roformer-SW.ckpt"}
_STEM_TOKEN_RE = re.compile(r"(drums|bass|guitar|piano|vocals|other)", re.IGNORECASE)

# Second pass on the guitar stem: Mel-Band RoFormer Lead/Rhythm Guitar (listra92, OpenRAIL++).
GUITAR_SPLIT_STEMS = ["guitar_lead", "guitar_rhythm"]
LEAD_RHYTHM_CHECKPOINT = "mel_band_roformer_lead_rhythm_guitar_listra92.ckpt"
LEAD_RHYTHM_CONFIG = "config_mel_band_roformer_lead_rhythm_guitar.yaml"
LEAD_RHYTHM_URL = (
    "https://huggingface.co/listra92/MyModels/resolve/main/misc/"
    "model_mel_band_roformer_ep_72_sdr_3.2232.ckpt"
)
LEAD_RHYTHM_SHA256 = "b3c47bca33609ca1ba0bb2d2076410bfd1eb941b051b72afc1f3e24d12b17eef"
LEAD_RHYTHM_SIZE = 337_073_664
LEAD_RHYTHM_MLP_EXPANSION = 2  # from the training config; see _mel_band_mask_estimator_fix
# Every stem file the pipeline can produce, in display order.
ALL_STEM_NAMES = ["drums", "bass", "guitar", *GUITAR_SPLIT_STEMS, "piano", "vocals", "other"]


def playback_stem_names(available) -> list[str]:
    """Stems the app should load and mix, in display order.

    When the guitar was split, lead + rhythm replace the full guitar stem (they
    sum back to it, so playing all three would double the guitar). The full
    ``guitar`` file is still uploaded for tab sync and as a fallback.
    """
    have = set(available)
    split = all(name in have for name in GUITAR_SPLIT_STEMS)
    names = [n for n in ALL_STEM_NAMES if n in have]
    if split:
        return [n for n in names if n != "guitar"]
    return [n for n in names if n not in GUITAR_SPLIT_STEMS]


def detect_device() -> str:
    """Return a human label for the best available compute device."""
    try:
        import torch

        if torch.cuda.is_available():
            return f"cuda ({torch.cuda.get_device_name(0)})"
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps (Apple Silicon)"
    except Exception:
        pass
    return "cpu"


def torch_device() -> str:
    """Return torch device string: cuda | mps | cpu."""
    label = detect_device()
    if label.startswith("cuda"):
        return "cuda"
    if label.startswith("mps"):
        return "mps"
    return "cpu"


def get_ffmpeg_exe() -> str:
    """
    Return path to an ffmpeg binary.

    Prefer imageio-ffmpeg's bundled binary so uvx installs are self-contained
    (no system ffmpeg/ffprobe required). Fall back to PATH if the package fails.
    """
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass

    which = shutil.which("ffmpeg")
    if which:
        return which

    raise RuntimeError(
        "ffmpeg not found. imageio-ffmpeg should provide a bundled binary via uvx; "
        "reinstall the CLI env or install ffmpeg on PATH."
    )


def _convert_to_wav(src: Path, wav_path: Path, ffmpeg: str) -> None:
    """Convert any audio container to WAV using the given ffmpeg binary."""
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(src),
        "-vn",
        "-acodec",
        "pcm_s16le",
        str(wav_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0 or not wav_path.is_file():
        tail = (result.stderr or result.stdout or "")[-500:]
        raise RuntimeError(
            f"ffmpeg failed converting {src.name} → WAV.\n"
            f"Binary: {ffmpeg}\n"
            f"{tail}"
        )


def download_youtube_audio(youtube_url: str, out_dir: Path) -> tuple[Path, str, float]:
    """
    Download best audio with yt-dlp, then convert to WAV with bundled ffmpeg.

    We intentionally do NOT use yt-dlp's FFmpegExtractAudio postprocessor:
    imageio-ffmpeg ships a binary not named "ffmpeg", and does not ship ffprobe.
    Passing its parent directory as ffmpeg_location fails on Windows (and any
    machine without system ffmpeg). Converting ourselves is fully self-contained.
    """
    import yt_dlp

    out_dir.mkdir(parents=True, exist_ok=True)
    ffmpeg = get_ffmpeg_exe()
    print(f"Using ffmpeg: {ffmpeg}")

    # Clean previous outputs
    for old in out_dir.glob("audio.*"):
        try:
            old.unlink()
        except OSError:
            pass

    outtmpl = str(out_dir / "audio.%(ext)s")
    wav_path = out_dir / "audio.wav"

    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": outtmpl,
        "quiet": False,
        "no_warnings": True,
        # No FFmpeg postprocessors — avoid ffprobe / name mismatch issues
    }

    print(f"Downloading audio from: {youtube_url}")
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(youtube_url, download=True)
        title = (info or {}).get("title") or "Unknown"
        duration = float((info or {}).get("duration") or 0)

    # Locate downloaded file (webm, m4a, opus, …)
    candidates = sorted(
        (p for p in out_dir.glob("audio.*") if p.suffix.lower() != ".part"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    if not candidates:
        raise FileNotFoundError(f"Download failed — no audio.* in {out_dir}")

    downloaded = candidates[0]
    if downloaded.resolve() == wav_path.resolve() and downloaded.suffix.lower() == ".wav":
        # Already wav (rare)
        pass
    else:
        print(f"Converting {downloaded.name} → audio.wav …")
        _convert_to_wav(downloaded, wav_path, ffmpeg)
        # Drop intermediate container to save disk
        if downloaded != wav_path:
            try:
                downloaded.unlink()
            except OSError:
                pass

    if not wav_path.is_file():
        raise FileNotFoundError(f"WAV not created at {wav_path}")

    size_mb = wav_path.stat().st_size / (1024 * 1024)
    print(f"Title: {title}")
    print(f"Duration: {duration:.0f}s")
    print(f"Audio file: {size_mb:.1f} MB")
    return wav_path, title, duration


def _stem_name_from_filename(filename: str) -> str | None:
    """Return the canonical stem name for an audio-separator output file name.

    audio-separator names outputs like ``audio_(Vocals)_BS-Roformer-SW.wav``; we
    pick the last case-insensitive stem token in the file name.
    """
    matches = _STEM_TOKEN_RE.findall(Path(filename).stem)
    if not matches:
        return None
    return matches[-1].lower()


def separate_stems(audio_path: Path, out_dir: Path, model: str = DEFAULT_MODEL) -> Path:
    """
    Separate ``audio_path`` into the 6 weblooper stems and return the stem directory.

    ``bs_roformer_sw`` (default) runs through ``audio-separator``; any model whose
    name starts with ``htdemucs`` uses the legacy Demucs path.
    """
    if model.startswith("htdemucs"):
        return _separate_with_demucs(audio_path, out_dir, model=model)
    return _separate_with_audio_separator(audio_path, out_dir, model=model)


def _separate_with_audio_separator(audio_path: Path, out_dir: Path, model: str) -> Path:
    """Run BS-RoFormer SW via audio-separator and rename outputs to <stem>.wav."""
    from audio_separator.separator import Separator

    checkpoint = MODEL_CHECKPOINTS.get(model)
    if not checkpoint:
        raise ValueError(
            f"Unknown model {model!r}. Supported: {', '.join(MODEL_CHECKPOINTS)} or htdemucs*"
        )

    if out_dir.exists():
        shutil.rmtree(out_dir)
    stem_dir = out_dir / model / audio_path.stem
    stem_dir.mkdir(parents=True, exist_ok=True)

    print(f"Running {model} ({checkpoint}) stem separation on {detect_device()}…")
    print("(First run may download model weights.)")
    print()

    separator = Separator(output_dir=str(stem_dir), output_format="WAV", use_autocast=True)
    separator.load_model(checkpoint)

    t0 = time.time()
    outputs = separator.separate(str(audio_path)) or []
    print(f"\nSeparation complete in {time.time() - t0:.1f}s")

    # Fall back to scanning the directory if the API returned nothing useful
    output_paths: list[Path] = []
    for out in outputs:
        p = Path(out)
        if not p.is_absolute():
            p = stem_dir / p
        output_paths.append(p)
    if not output_paths:
        output_paths = list(stem_dir.glob("*.wav"))

    for src in output_paths:
        if not src.is_file():
            continue
        name = _stem_name_from_filename(src.name)
        if not name:
            print(f"  WARNING: could not map output {src.name} to a stem")
            continue
        dest = stem_dir / f"{name}.wav"
        if src.resolve() != dest.resolve():
            if dest.exists():
                dest.unlink()
            src.rename(dest)
        size_mb = dest.stat().st_size / (1024 * 1024)
        print(f"  {name}.wav: {size_mb:.1f} MB")

    found = [p.name for p in stem_dir.glob("*.wav")]
    print(f"Stems written to {stem_dir}: {found}")
    for name in STEM_NAMES:
        if not (stem_dir / f"{name}.wav").exists():
            print(f"  WARNING: {name}.wav not found")
    return stem_dir


def _separate_with_demucs(audio_path: Path, out_dir: Path, model: str = DEMUCS_FALLBACK_MODEL) -> Path:
    """
    Run Demucs (htdemucs_6s fallback) and write stem WAVs with soundfile.

    Avoids demucs.separate.main → torchaudio.save, which requires TorchCodec on
    torchaudio 2.9+ and fails when torchcodec is missing.
    """
    import numpy as np
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.audio import convert_audio
    from demucs.pretrained import get_model

    if out_dir.exists():
        shutil.rmtree(out_dir)

    stem_dir = out_dir / model / audio_path.stem
    stem_dir.mkdir(parents=True, exist_ok=True)

    device = torch_device()
    device_label = detect_device()
    print(f"Running {model} stem separation on {device_label}…")
    print("(First run may download model weights.)")
    print("Saving stems via soundfile (no torchcodec required).")
    print()

    net = get_model(model)
    net.eval()

    # Load mix with soundfile only (never torchaudio.load/save)
    data, sr = sf.read(str(audio_path), dtype="float32", always_2d=True)
    # data: [T, C] → torch [C, T]
    wav = torch.from_numpy(np.ascontiguousarray(data.T))

    target_sr = getattr(net, "samplerate", 44100)
    target_ch = getattr(net, "audio_channels", 2)
    wav = convert_audio(wav, sr, target_sr, target_ch)

    # Match demucs.separate normalization for stable levels
    ref = wav.mean(0)
    wav = (wav - ref.mean()) / (ref.std() + 1e-8)

    t0 = time.time()
    with torch.no_grad():
        sources = apply_model(
            net,
            wav[None],
            device=device,
            progress=True,
            num_workers=0,
        )[0]
    sources = sources * (ref.std() + 1e-8) + ref.mean()
    elapsed = time.time() - t0
    print(f"\nSeparation complete in {elapsed:.1f}s")

    # sources: [S, C, T]
    source_names = list(getattr(net, "sources", STEM_NAMES))
    for i, name in enumerate(source_names):
        stem = sources[i].detach().cpu().numpy()  # [C, T]
        out = np.ascontiguousarray(stem.T)  # [T, C] for soundfile
        # Clip lightly to valid float range
        out = np.clip(out, -1.0, 1.0)
        out_path = stem_dir / f"{name}.wav"
        sf.write(str(out_path), out, target_sr, subtype="FLOAT")
        size_mb = out_path.stat().st_size / (1024 * 1024)
        print(f"  {name}.wav: {size_mb:.1f} MB")

    found = [p.name for p in stem_dir.glob("*.wav")]
    print(f"Stems written to {stem_dir}: {found}")

    # Warn if expected 6-stem names missing
    for name in STEM_NAMES:
        if not (stem_dir / f"{name}.wav").exists():
            print(f"  WARNING: {name}.wav not found")

    return stem_dir


def encode_stems_to_webm(stem_dir: Path, webm_dir: Path) -> dict[str, Path]:
    """Encode each stem WAV to Opus in WebM at 128 kbps."""
    ffmpeg = get_ffmpeg_exe()
    webm_dir.mkdir(parents=True, exist_ok=True)
    encoded: dict[str, Path] = {}

    print("Encoding stems to Opus/WebM (128 kbps)…")
    for stem_name in ALL_STEM_NAMES:
        wav_path = stem_dir / f"{stem_name}.wav"
        if not wav_path.exists():
            if stem_name in STEM_NAMES:
                print(f"  Skipping {stem_name} (not found)")
            continue
        webm_path = webm_dir / f"{stem_name}.webm"
        cmd = [
            ffmpeg,
            "-y",
            "-i",
            str(wav_path),
            "-c:a",
            "libopus",
            "-b:a",
            "128k",
            "-vn",
            str(webm_path),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode != 0:
            print(f"  ERROR encoding {stem_name}: {(result.stderr or '')[-300:]}")
            continue
        print(f"  {stem_name}.webm: {webm_path.stat().st_size / (1024 * 1024):.1f} MB")
        encoded[stem_name] = webm_path

    print(f"Encoded {len(encoded)} stems: {', '.join(encoded)}.")
    return encoded


def _mel_band_mask_estimator_fix(expansion: int):
    """Context manager: build Mel-Band RoFormer mask estimators with ``expansion``.

    audio-separator's MelBandRoformer ignores ``mlp_expansion_factor`` for its
    mask estimators (always 4); the lead/rhythm checkpoint was trained with 2,
    so loading fails with size mismatches unless the default is overridden.
    """
    import contextlib

    @contextlib.contextmanager
    def _cm():
        from audio_separator.separator.uvr_lib_v5.roformer import mel_band_roformer as mbr

        original = mbr.MaskEstimator

        class _MaskEstimator(original):  # type: ignore[misc, valid-type]
            def __init__(self, dim, dim_inputs, depth, mlp_expansion_factor=expansion):
                super().__init__(dim, dim_inputs, depth, mlp_expansion_factor)

        mbr.MaskEstimator = _MaskEstimator
        try:
            yield
        finally:
            mbr.MaskEstimator = original

    return _cm()


def _ensure_lead_rhythm_model(model_dir: Path) -> None:
    """Download (once) and verify the lead/rhythm checkpoint; copy its YAML config."""
    import hashlib

    import requests

    model_dir.mkdir(parents=True, exist_ok=True)
    cfg_src = Path(__file__).with_name("models") / LEAD_RHYTHM_CONFIG
    cfg_dest = model_dir / LEAD_RHYTHM_CONFIG
    if not cfg_dest.is_file() or cfg_dest.read_bytes() != cfg_src.read_bytes():
        shutil.copyfile(cfg_src, cfg_dest)

    ckpt = model_dir / LEAD_RHYTHM_CHECKPOINT
    if ckpt.is_file() and ckpt.stat().st_size == LEAD_RHYTHM_SIZE:
        return
    print(f"Downloading lead/rhythm guitar model ({LEAD_RHYTHM_SIZE / 1e6:.0f} MB, once)…")
    tmp = ckpt.with_suffix(".part")
    digest = hashlib.sha256()
    with requests.get(LEAD_RHYTHM_URL, stream=True, timeout=60) as res:
        res.raise_for_status()
        with tmp.open("wb") as f:
            for block in res.iter_content(chunk_size=1 << 20):
                f.write(block)
                digest.update(block)
    if digest.hexdigest() != LEAD_RHYTHM_SHA256:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Lead/rhythm model download is corrupt (SHA-256 mismatch).")
    tmp.replace(ckpt)


def split_guitar_lead_rhythm(stem_dir: Path) -> list[str]:
    """Split ``guitar.wav`` into ``guitar_lead.wav`` + ``guitar_rhythm.wav``.

    Runs the Mel-Band RoFormer Lead/Rhythm Guitar model on the isolated guitar
    stem (never the mix). Returns the stem names written; on any failure it
    logs a warning and returns [] so the normal 6 stems are still delivered.
    """
    guitar = stem_dir / "guitar.wav"
    if not guitar.is_file():
        print("  Guitar split skipped: no guitar stem.")
        return []
    work = stem_dir / "_guitar_split"
    try:
        from audio_separator.separator import Separator

        class _LeadRhythmSeparator(Separator):
            def download_model_files(self, model_filename):
                if model_filename == LEAD_RHYTHM_CHECKPOINT:
                    self.model_friendly_name = "Mel-Band RoFormer Lead/Rhythm Guitar (listra92)"
                    self.model_is_uvr_vip = False
                    return (
                        LEAD_RHYTHM_CHECKPOINT,
                        "MDXC",
                        self.model_friendly_name,
                        str(Path(self.model_file_dir) / LEAD_RHYTHM_CHECKPOINT),
                        LEAD_RHYTHM_CONFIG,
                    )
                return super().download_model_files(model_filename)

        if work.exists():
            shutil.rmtree(work)
        work.mkdir(parents=True)

        print(f"Splitting guitar into lead + rhythm (Mel-Band RoFormer) on {detect_device()}…")
        separator = _LeadRhythmSeparator(output_dir=str(work), output_format="WAV", use_autocast=True)
        _ensure_lead_rhythm_model(Path(separator.model_file_dir))
        with _mel_band_mask_estimator_fix(LEAD_RHYTHM_MLP_EXPANSION):
            separator.load_model(LEAD_RHYTHM_CHECKPOINT)
        t0 = time.time()
        outputs = separator.separate(str(guitar)) or [p.name for p in work.glob("*.wav")]
        print(f"Guitar split complete in {time.time() - t0:.1f}s")

        written: list[str] = []
        for out in outputs:
            src = Path(out) if Path(out).is_absolute() else work / out
            label = re.search(r"\((lead|rhythm)\)", src.name, re.IGNORECASE)
            if not src.is_file() or not label:
                continue
            name = f"guitar_{label.group(1).lower()}"
            dest = stem_dir / f"{name}.wav"
            if dest.exists():
                dest.unlink()
            src.rename(dest)
            written.append(name)
            print(f"  {name}.wav: {dest.stat().st_size / (1024 * 1024):.1f} MB")
        if set(written) != set(GUITAR_SPLIT_STEMS):
            for name in written:
                (stem_dir / f"{name}.wav").unlink(missing_ok=True)
            print("  WARNING: guitar split produced unexpected outputs; keeping the full guitar stem only.")
            return []
        return list(GUITAR_SPLIT_STEMS)
    except Exception as exc:  # noqa: BLE001 — the split is an optional extra
        print(f"  WARNING: guitar lead/rhythm split failed, continuing with the full guitar stem: {exc}")
        return []
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run_pipeline(
    youtube_url: str,
    work_dir: Path | None = None,
    model: str = DEFAULT_MODEL,
    on_stage=None,
    analyze: bool = True,
    split_guitar: bool = True,
) -> tuple[dict[str, Path], str, float, dict | None]:
    """
    Full local pipeline. Returns (encoded_webm_paths, title, duration, structure).

    ``structure`` is a SongStructure dict (camelCase, matches the TS type) or
    ``None`` when analysis was skipped or failed — stems still succeed.
    With ``split_guitar`` the guitar stem is split again into ``guitar_lead`` +
    ``guitar_rhythm`` (Mel-Band RoFormer Lead/Rhythm); failures keep 6 stems.
    on_stage(stage: str, progress: float) optional callback.
    """

    def stage(name: str, progress: float) -> None:
        if on_stage:
            on_stage(name, progress)
        print(f"\n=== stage: {name} ({progress:.0%}) ===")

    if work_dir is None:
        work_dir = Path(tempfile.mkdtemp(prefix="weblooper-stems-"))

    work_dir = Path(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    stage("download", 0.05)
    wav_path, title, duration = download_youtube_audio(youtube_url, work_dir / "download")

    stage("separate", 0.25)
    stem_dir = separate_stems(wav_path, work_dir / "stems", model=model)

    if split_guitar and not model.startswith("htdemucs"):
        stage("split_guitar", 0.6)
        split_guitar_lead_rhythm(stem_dir)

    stage("encode", 0.75)
    encoded = encode_stems_to_webm(stem_dir, work_dir / "webm")

    if not encoded:
        raise RuntimeError("No stems were encoded — cannot continue.")

    structure = None
    if analyze:
        stage("analyze", 0.80)
        structure = analyze_structure_safe(stem_dir, duration)

    stage("encode_done", 0.85)
    return encoded, title, duration, structure


def analyze_structure_safe(stem_dir: Path, duration: float) -> dict | None:
    """Run structure analysis; log a warning and return None on any failure."""
    try:
        from weblooper_stems.structure import analyze_structure

        structure = analyze_structure(stem_dir, duration)
        if structure:
            print(
                f"Structure: {structure.get('bpm')} BPM, "
                f"{len(structure.get('bars') or [])} bars, "
                f"{len(structure.get('sections') or [])} sections"
            )
        return structure
    except Exception as exc:  # noqa: BLE001 — analysis is best-effort
        print(f"  WARNING: structure analysis failed, continuing without it: {exc}")
        return None
