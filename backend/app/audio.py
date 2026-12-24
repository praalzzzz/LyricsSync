"""FFmpeg helpers: probing, decoding, waveform peaks."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"


class AudioError(RuntimeError):
    pass


def ffmpeg_available() -> bool:
    try:
        r = subprocess.run([FFMPEG, "-version"], capture_output=True, timeout=10)
        return r.returncode == 0
    except Exception:
        return False


def probe_duration(path: str | Path) -> float:
    cmd = [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=60, text=True)
        data = json.loads(r.stdout or "{}")
        return float(data.get("format", {}).get("duration") or 0.0)
    except Exception as exc:  # pragma: no cover
        raise AudioError(f"Could not read audio file: {exc}") from exc


def probe_info(path: str | Path) -> dict:
    cmd = [
        FFPROBE, "-v", "error", "-show_entries",
        "format=duration,format_name,bit_rate:stream=codec_type,codec_name,sample_rate,channels",
        "-of", "json", str(path),
    ]
    r = subprocess.run(cmd, capture_output=True, timeout=60, text=True)
    try:
        data = json.loads(r.stdout or "{}")
    except Exception:
        data = {}
    streams = data.get("streams", [])
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if audio is None:
        raise AudioError("The file does not contain an audio stream.")
    return {
        "duration": float(data.get("format", {}).get("duration") or 0.0),
        "format": data.get("format", {}).get("format_name", ""),
        "codec": audio.get("codec_name", ""),
        "sample_rate": int(audio.get("sample_rate") or 0),
        "channels": int(audio.get("channels") or 0),
    }


def decode_to_wav16k(src: str | Path, dst: str | Path, cancel=None) -> Path:
    """Decode any audio to 16 kHz mono PCM WAV (used by the AI pipeline)."""
    cmd = [
        FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(dst),
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    import time

    while proc.poll() is None:
        if cancel is not None and cancel.is_set():
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
            raise InterruptedError("Cancelled")
        time.sleep(0.1)
    if proc.returncode != 0:
        err = (proc.stderr.read() if proc.stderr else "").strip()
        raise AudioError(f"FFmpeg could not decode the audio: {err[:400]}")
    return Path(dst)


def read_wav_float(path: str | Path) -> tuple[np.ndarray, int]:
    import soundfile as sf

    data, sr = sf.read(str(path), dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data.astype(np.float32), sr


def read_wav16k(path: str | Path) -> np.ndarray:
    data, sr = read_wav_float(path)
    if sr != 16000:
        raise AudioError(f"Expected 16 kHz audio, got {sr} Hz")
    return data


def write_wav16k(path: str | Path, data: np.ndarray) -> None:
    import soundfile as sf

    sf.write(str(path), np.clip(data, -1.0, 1.0), 16000, subtype="PCM_16")
