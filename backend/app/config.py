"""Application configuration and paths."""
from __future__ import annotations

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("LS_DATA_DIR", ROOT_DIR / "data")).resolve()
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
