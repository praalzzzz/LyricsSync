"""The synchronization pipeline: decode -> (separate) -> transcribe -> map -> forced-align -> finalize."""
from __future__ import annotations

import gc
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
from pathlib import Path
from typing import Any

from . import aligner
from .audio import AudioError, decode_to_wav16k, probe_info, read_wav16k
from .config import CACHE_DIR, PROJECTS_DIR, STAGE_LABELS
from .jobs import Job, JobCancelled, check_cancel, update_job

_whisper_cache: dict[tuple[str, str, str], Any] = {}
# Bump when the alignment algorithm changes so old cached results are not reused.
CACHE_VERSION = 3
_dll_ready = False


def _setup_torch_dlls() -> None:
    """Make bundled CUDA DLLs from the torch wheel visible to ctranslate2/Demucs on Windows."""
    global _dll_ready
    if _dll_ready or os.name != "nt":
        _dll_ready = True
        return
    try:
        import torch

        lib = Path(torch.__file__).resolve().parent / "lib"
        if lib.exists():
            os.add_dll_directory(str(lib))  # type: ignore[attr-defined]
            os.environ["PATH"] = str(lib) + os.pathsep + os.environ.get("PATH", "")
    except Exception:
        pass
    _dll_ready = True


def gpu_info() -> dict[str, Any]:
    info: dict[str, Any] = {"torch": False, "cuda": False, "device_name": None, "vram_gb": None, "ctranslate2": False, "demucs": False, "ffmpeg": False}
    try:
        import torch
        info["torch"] = True
        if torch.cuda.is_available():
            info["cuda"] = True
            info["device_name"] = torch.cuda.get_device_name(0)
            info["vram_gb"] = round(torch.cuda.get_device_properties(0).total_memory / (1024 ** 3), 1)
    except Exception:
        pass
    try:
        info["ctranslate2"] = importlib.util.find_spec("ctranslate2") is not None
    except Exception:
        pass
    try:
        info["demucs"] = importlib.util.find_spec("demucs") is not None
    except Exception:
        pass
    try:
        info["ffmpeg"] = shutil.which("ffmpeg") is not None
    except Exception:
        pass
    return info


def _load_whisper(model_name: str, device: str, compute_type: str):
    from faster_whisper import WhisperModel

    key = (model_name, device, compute_type)
    if key not in _whisper_cache:
        _whisper_cache[key] = WhisperModel(model_name, device=device, compute_type=compute_type)
    return _whisper_cache[key]


def _separate_vocals(wav_path: Path, out_root: Path, device: str, job: Job, cancel_event, model_name: str = "htdemucs") -> Path:
    """Run Demucs two-stem separation. Returns path to vocals.wav."""
    model_name = model_name if model_name in ("htdemucs", "htdemucs_ft") else "htdemucs"
    cmd = [
        sys.executable, "-m", "demucs", "--two-stems", "vocals", "-n", model_name,
        "-d", device, "--out", str(out_root), str(wav_path),
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
                            encoding="utf-8", errors="replace")
    pct_re = re.compile(r"(\d{1,3})%\|")
    tail: list[str] = []
    last_pct = 0.0
    assert proc.stdout is not None
    for line in proc.stdout:
        tail.append(line.rstrip())
        if len(tail) > 40:
            tail.pop(0)
        m = pct_re.search(line)
        if m:
            pct = max(last_pct, min(100.0, float(m.group(1))))
            if pct > last_pct:
                last_pct = pct
                # Separation is ~10% of the total job effort
                update_job(job, stage="separating", label=STAGE_LABELS["separating"],
                           progress=round(10 + pct * 0.15, 1), message=f"Demucs vocal separation {int(pct)}%")
        if cancel_event.is_set():
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
            raise JobCancelled()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError("Vocal separation failed (Demucs). " + " | ".join(tail[-6:]))
    vocals = out_root / model_name / wav_path.stem / "vocals.wav"
    if not vocals.exists():
        raise RuntimeError("Vocal separation finished but vocals.wav was not found.")
    return vocals


def _cache_key(audio_hash: str, lyrics: str, options: dict[str, Any]) -> str:
    relevant = {k: options.get(k) for k in (
        "whisper_model", "use_gpu", "vocal_separation", "language", "quality", "forced_alignment",
        "align_model", "preset", "refine_model", "refine_passes", "phonemes", "separate_model", "mumble_mode",
    )}
    relevant["pipeline_version"] = CACHE_VERSION
    raw = json.dumps({"a": audio_hash, "l": hashlib.sha256(lyrics.encode("utf-8")).hexdigest(), "o": relevant}, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _lyrics_prompt(lyrics_text: str, max_words: int = 40) -> str | None:
    """First words of the pasted lyrics, used as a Whisper prompt to bias it toward the right words."""
    words = [w for w in re.sub(r"\[[^\]]*\]", " ", lyrics_text or "").split() if any(ch.isalpha() for ch in w)]
    if not words:
        return None
    snippet = " ".join(words[:max_words])
    return snippet[:280] or None


def run_sync(job: Job, project: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
    t_start = time.time()
    pid = project["id"]
    pdir = PROJECTS_DIR / pid
    pdir.mkdir(parents=True, exist_ok=True)

    audio_path = pdir / project["audio_file"]
    if not audio_path.exists():
        raise AudioError("The audio file for this project is missing. Upload it again.")

    lyrics_text: str = project.get("lyrics") or ""
    if not lyrics_text.strip():
        raise ValueError("Lyrics are empty. Paste the lyrics before syncing.")
    parsed_lines = aligner.parse_lyrics(lyrics_text)
    if not parsed_lines:
        raise ValueError("No lyric lines were found in the lyrics text.")

    update_job(job, stage="analyzing", label=STAGE_LABELS["analyzing"], progress=2.0, message="Reading audio file")
    check_cancel(job)
    info = probe_info(audio_path)
    duration = float(info["duration"] or 0.0)
    if duration <= 0.2:
        raise AudioError("The audio file is too short or its duration could not be read.")

    # Cache lookup: identical audio + lyrics + options -> skip processing
    cache_file = CACHE_DIR / f"{_cache_key(project.get('audio_hash') or '', lyrics_text, options)}.json"
    if cache_file.exists():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("lines"):
                cached.setdefault("meta", {})["cached"] = True
                cached["title"] = project.get("title") or cached.get("title") or ""
                cached["artist"] = project.get("artist") or cached.get("artist") or ""
                cached["meta"]["elapsed_sec"] = round(time.time() - t_start, 2)
                update_job(job, stage="complete", label=STAGE_LABELS["complete"], progress=100.0,
                           message="Loaded cached alignment (audio, lyrics and settings unchanged)")
                (pdir / "result.json").write_text(json.dumps(cached, ensure_ascii=False), encoding="utf-8")
                return cached
        except Exception:
            traceback.print_exc()

    wav16 = pdir / "analysis.wav"
    decode_to_wav16k(audio_path, wav16, cancel=job.cancel_event)
    update_job(job, progress=8.0, message="Audio decoded for analysis")
    check_cancel(job)

    _setup_torch_dlls()
    prefer_gpu = bool(options.get("use_gpu", True))
    device = "cpu"
    if prefer_gpu:
        try:
            import torch
            if torch.cuda.is_available():
                device = "cuda"
        except Exception:
            device = "cpu"

    analysis_audio_path = wav16
    separated = False
    if options.get("vocal_separation"):
        if importlib.util.find_spec("demucs") is None:
            raise RuntimeError("Vocal separation needs Demucs, which is not installed. Run setup.bat (or turn vocal separation off).")
        update_job(job, stage="separating", label=STAGE_LABELS["separating"], progress=10.0,
                   message="Separating vocals with Demucs (htdemucs)")
        try:
            sep_root = pdir / "separated"
            if device == "cpu":
                sep_device = "cpu"
            else:
                sep_device = "cuda"
            sep_model = str(options.get("separate_model") or "htdemucs")
            update_job(job, message=f"Separating vocals with Demucs ({sep_model})")
            vocals = _separate_vocals(wav16, sep_root, sep_device, job, job.cancel_event, sep_model)
            # Demucs writes 44.1 kHz stereo; convert to the 16 kHz mono analysis format
            analysis_audio_path = decode_to_wav16k(vocals, pdir / "vocals16k.wav", cancel=job.cancel_event)
            separated = True
        except JobCancelled:
            raise
        except Exception as exc:
            # GPU separation can fail on low VRAM setups: retry on CPU once
            if device != "cpu":
                update_job(job, message="GPU separation failed, retrying on CPU")
                try:
                    vocals = _separate_vocals(wav16, pdir / "separated", "cpu", job, job.cancel_event, sep_model)
                    analysis_audio_path = decode_to_wav16k(vocals, pdir / "vocals16k.wav", cancel=job.cancel_event)
                    separated = True
                except JobCancelled:
                    raise
                except Exception:
                    raise RuntimeError(f"Vocal separation failed: {exc}") from exc
            else:
                raise
        update_job(job, progress=25.0, message="Vocals separated")
        check_cancel(job)

    # ------------------------------------------------------------ transcription
    model_name = str(options.get("whisper_model") or "small")
    language = str(options.get("language") or "en")
    lang_arg = None if language in ("auto", "") else language
    update_job(job, stage="transcribing", label=STAGE_LABELS["transcribing"], progress=None,
               message=f"Loading Whisper model '{model_name}' on {device.upper()} (the first run downloads it)")
    check_cancel(job)

    compute_type = "float16" if device == "cuda" else "int8"
    try:
        model = _load_whisper(model_name, device, compute_type)
    except Exception as exc:
        if device == "cuda":
            update_job(job, message="GPU Whisper failed to start, using CPU")
            device = "cpu"
            compute_type = "int8"
            model = _load_whisper(model_name, device, compute_type)
        else:
            raise RuntimeError(f"Could not load Whisper model '{model_name}': {exc}") from exc
    check_cancel(job)

    update_job(job, progress=30.0, message="Transcribing vocals (Whisper with word timestamps)")
    check_cancel(job)
    # Pass the decoded float32 waveform directly: this avoids faster-whisper's own
    # decoder and keeps a single decoding path (FFmpeg -> 16 kHz mono).
    audio_input = read_wav16k(analysis_audio_path)
    mumble_mode = bool(options.get("mumble_mode")) or str(options.get("preset") or "") == "extreme_mumble"
    asr_kwargs: dict[str, Any] = dict(
        language=lang_arg,
        beam_size=5,
        word_timestamps=True,
        condition_on_previous_text=False,
        temperature=[0.0, 0.2, 0.4, 0.6, 0.8, 1.0],
    )
    prompt = _lyrics_prompt(lyrics_text)
    if prompt:
        asr_kwargs["initial_prompt"] = prompt
    if mumble_mode:
        # Extreme mumble rap: let Whisper hear everything, even low-confidence vocal sounds.
        # The whole-song CTC aligner decides the final timings, so a rougher transcript is fine.
        asr_kwargs["vad_filter"] = False
        asr_kwargs["no_speech_threshold"] = 0.85
    else:
        asr_kwargs["vad_filter"] = True
        asr_kwargs["vad_parameters"] = {"min_silence_duration_ms": 500, "speech_pad_ms": 200}
    segments_iter, info_asr = model.transcribe(audio_input, **asr_kwargs)
    detected_lang = getattr(info_asr, "language", None) or (lang_arg or "en")
    seg_total = float(getattr(info_asr, "duration", None) or duration)
    segments: list[dict] = []
    for seg in segments_iter:
        check_cancel(job)
        seg_words = []
        for w in (seg.words or []):
            seg_words.append({"word": w.word, "start": w.start, "end": w.end, "probability": w.probability})
        segments.append({"start": float(seg.start), "end": float(seg.end), "text": seg.text, "words": seg_words})
        pct = 30.0 + 25.0 * min(1.0, max(0.0, float(seg.end) / max(1.0, seg_total)))
        update_job(job, progress=round(pct, 1), message=f"Transcribed {len(segments)} vocal segments")
    check_cancel(job)
    if mumble_mode:
        # Free Whisper VRAM before the alignment models load (sequential model use).
        _whisper_cache.pop((model_name, device, compute_type), None)
        model = None
        gc.collect()
        try:
            import torch
            if device == "cuda":
                torch.cuda.empty_cache()
        except Exception:
            pass
    if not segments:
        raise RuntimeError("Whisper found no vocals in the audio. Check the audio file or turn vocal separation on.")

    # ------------------------------------------------------------ lyric mapping + VAD ranges
    update_job(job, stage="detecting", label=STAGE_LABELS["detecting"], progress=56.0,
               message=f"Vocal segments detected ({len(segments)} segments, language: {detected_lang})")
    check_cancel(job)

    low_conf = float(options.get("low_confidence_threshold", 0.55))
    update_job(job, stage="aligning", label=STAGE_LABELS["aligning"], progress=60.0,
               message="Aligning your lyrics to the sung words")
    result = aligner.build_result(
        lyrics_text=lyrics_text,
        segments=segments,
        duration=duration,
        title=project.get("title") or "",
        artist=project.get("artist") or "",
        language=detected_lang,
        low_conf_threshold=low_conf,
    )
    update_job(job, progress=70.0,
               message=f"Matched {result['meta']['matched_words']} of {result['meta']['total_words']} words "
                       f"({round(result['meta']['coverage'] * 100)}%)")
    check_cancel(job)

    # ------------------------------------------------------------ forced alignment refinement
    fa_used = False
    fa_note = None
    use_fa = bool(options.get("forced_alignment", True))
    align_model = str(options.get("align_model") or "facebook/wav2vec2-base-960h")
    cjk_lyrics = aligner.has_cjk(lyrics_text)
    if use_fa and cjk_lyrics and "960h" in align_model:
        use_fa = False
        fa_note = "The English wav2vec2 alignment model cannot align CJK characters; choose a matching align model or disable forced alignment."
    if use_fa and detected_lang not in ("en", "en-US", "en-GB") and "960h" in align_model:
        fa_note = f"English wav2vec2 model skipped for language '{detected_lang}'. Word times come from Whisper + lyric mapping."
        # still try? CTC model on non-English yields poor alignment; skip honestly
        use_fa = False
    if use_fa:
        update_job(job, stage="refining", label=STAGE_LABELS["refining"], progress=None,
                   message=f"Running wav2vec2 forced alignment ({align_model}) on {device.upper()} (first run downloads the model)")
        check_cancel(job)
        try:
            audio_arr = audio_input

            def on_fa_progress(frac: float) -> None:
                update_job(job, progress=round(72.0 + 24.0 * min(1.0, max(0.0, frac)), 1),
                           message=f"Refining word timestamps ({int(frac * 100)}% of lines)")

            # update label for initial model load
            update_job(job, progress=72.0)
            from .forced_align import refine_with_forced_alignment
            refine_passes = int(options.get("refine_passes") or 0)
            refine_model = str(options.get("refine_model") or "") if refine_passes > 0 else None
            result = refine_with_forced_alignment(
                result, audio_arr, model_id=align_model, device=device,
                check_cancel=lambda: check_cancel(job), on_progress=on_fa_progress,
                low_conf_threshold=low_conf,
                refine_model=refine_model or None,
                add_phonemes=bool(options.get("phonemes", False)),
                mumble_mode=mumble_mode,
            )
            fa_used = bool(result["meta"].get("forced_alignment"))
            if result["meta"].get("forced_alignment_note"):
                fa_note = result["meta"]["forced_alignment_note"]
        except JobCancelled:
            raise
        except Exception as exc:
            fa_note = f"Forced alignment skipped: {exc}"
            result["meta"]["forced_alignment"] = False
            traceback.print_exc()
    if fa_note:
        result["meta"]["forced_alignment_note"] = fa_note

    # ------------------------------------------------------------ finalize
    update_job(job, stage="finalizing", label=STAGE_LABELS["finalizing"], progress=98.0, message="Saving synchronized lyrics")
    check_cancel(job)
    result["title"] = project.get("title") or ""
    result["artist"] = project.get("artist") or ""
    result["meta"].update({
        "whisper_model": model_name,
        "device": device,
        "separation": separated,
        "transcribe_language": detected_lang,
        "forced_alignment": fa_used,
        "align_model": align_model if fa_used else None,
        "elapsed_sec": round(time.time() - t_start, 2),
        "created_at": time.time(),
        "cached": False,
        "vocal_segments": len(segments),
        "preset": str(options.get("preset") or "standard"),
        "mumble_mode": bool(mumble_mode),
    })

    # strip internal keys not meant for clients
    for ln in result["lines"]:
        for w in ln["words"]:
            w.pop("similarity", None)

    (pdir / "result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    try:
        cache_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    update_job(job, progress=100.0, message="Alignment complete")
    return result
