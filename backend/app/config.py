"""Application configuration and paths."""
from __future__ import annotations

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]


def _writable_data_dir(root: Path) -> Path:
    """Use <root>/data when it is writable. Else use the user profile (e.g. install in Program Files)."""
    local = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA")
    fallback = (Path(local) / "Lumina Sync" / "data") if local else (Path.home() / ".lumina-sync" / "data")
    for candidate in (root / "data", fallback):
        try:
            candidate.mkdir(parents=True, exist_ok=True)
            probe = candidate / ".write_test"
            probe.write_text("ok", encoding="utf-8")
            probe.unlink()
            return candidate
        except OSError:
            continue
    return fallback


DATA_DIR = Path(os.environ.get("LS_DATA_DIR") or _writable_data_dir(ROOT_DIR)).resolve()
PROJECTS_DIR = DATA_DIR / "projects"
CACHE_DIR = DATA_DIR / "cache"
DB_PATH = DATA_DIR / "projects.db"
SETTINGS_PATH = DATA_DIR / "settings.json"

for _d in (DATA_DIR, PROJECTS_DIR, CACHE_DIR):
    _d.mkdir(parents=True, exist_ok=True)

ALLOWED_AUDIO_EXTS = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".aac", ".opus", ".aiff", ".aif", ".wma", ".webm"}
MAX_UPLOAD_BYTES = 600 * 1024 * 1024  # 600 MB

DEFAULT_SETTINGS = {
    "whisper_model": "small",          # tiny | base | small | medium | large-v3 | large-v3-turbo
    "use_gpu": True,
    "vocal_separation": False,         # Demucs (slow, better on dense mixes / rap)
    "language": "en",                  # ISO code or "auto"
    "quality": "balanced",             # fast | balanced | high | best
    "forced_alignment": True,          # wav2vec2 CTC refinement
    "align_model": "facebook/wav2vec2-base-960h",
    "preset": "standard",               # standard | extreme_mumble
    "refine_model": "facebook/wav2vec2-large-960h-lv60-self",  # second-pass model for hard lines
    "refine_passes": 1,                 # automatic refinement passes (0-1)
    "phonemes": True,                   # estimated phoneme timing per word
    "separate_model": "htdemucs",       # htdemucs | htdemucs_ft (slower, cleaner)
    "default_export": "ttml",
    "default_style": "spicy",
    "animation_intensity": 1.0,
    "font_family": "Inter",
    "font_size": 44,
    "text_color": "#f4f4f5",
    "highlight_color": "#a78bfa",
    "line_spacing": 1.5,
    "text_align": "center",
    "glow": 0.6,
    "preview_bg": "aurora",
    "low_confidence_threshold": 0.55,
    "hf_endpoint": "",
}

# Preset: accuracy over speed for heavily slurred, autotuned or whispered rap.
EXTREME_MUMBLE_PRESET = {
    "preset": "extreme_mumble",
    "whisper_model": "medium",
    "vocal_separation": True,
    "forced_alignment": True,
    "align_model": "facebook/wav2vec2-base-960h",
    "refine_model": "facebook/wav2vec2-large-960h-lv60-self",
    "refine_passes": 1,
    "phonemes": True,
    "separate_model": "htdemucs",
    "mumble_mode": True,
}

STAGE_LABELS = {
    "uploading": "Uploading audio",
    "analyzing": "Analyzing audio",
    "separating": "Separating vocals",
    "transcribing": "Detecting vocal segments & transcribing",
    "detecting": "Reading vocal structure",
    "aligning": "Aligning lyrics",
    "refining": "Generating word timestamps",
    "finalizing": "Finalizing synchronization",
    "complete": "Complete",
    "rendering_video": "Rendering video",
}
