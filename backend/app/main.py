"""FastAPI application: projects, audio upload, sync jobs, exports, video renders, settings."""
from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import db, exporters, lyrics as lyric_sources, pipeline, video
from .audio import AudioError, ffmpeg_available, probe_info
from .config import (
    ALLOWED_AUDIO_EXTS, CACHE_DIR, DATA_DIR, EXTREME_MUMBLE_PRESET, MAX_UPLOAD_BYTES, PROJECTS_DIR, ROOT_DIR,
    STAGE_LABELS,
)
from .jobs import jobs, update_job

app = FastAPI(title="Lyrics Sync Studio API", version="1.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8000", "http://127.0.0.1:8000"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    db.init_db()
    if not ffmpeg_available():
        print("WARNING: FFmpeg was not found on PATH. Install FFmpeg to decode audio and render video.")


# ------------------------------------------------------------------ helpers
def _project_or_404(pid: str) -> dict[str, Any]:
    p = db.get_project(pid)
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    return p


def _project_dir(pid: str) -> Path:
    return PROJECTS_DIR / pid


def _opts_from_settings(overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    s = db.load_settings()
    opts = {
        "whisper_model": s.get("whisper_model", "small"),
        "use_gpu": bool(s.get("use_gpu", True)),
        "vocal_separation": bool(s.get("vocal_separation", False)),
        "language": s.get("language", "en"),
        "quality": s.get("quality", "balanced"),
        "forced_alignment": bool(s.get("forced_alignment", True)),
        "align_model": s.get("align_model", "facebook/wav2vec2-base-960h"),
        "preset": s.get("preset", "standard"),
        "refine_model": s.get("refine_model", "facebook/wav2vec2-large-960h-lv60-self"),
        "refine_passes": int(s.get("refine_passes", 1)),
        "phonemes": bool(s.get("phonemes", True)),
        "separate_model": s.get("separate_model", "htdemucs"),
        "low_confidence_threshold": float(s.get("low_confidence_threshold", 0.55)),
    }
    for k, v in (overrides or {}).items():
        if k in opts and v is not None:
            opts[k] = v
    preset = str(opts.get("preset") or "standard")
    if preset == "extreme_mumble":
        # The preset defines model, separation, refinement and phoneme timing.
        # Language and the review threshold still come from the user.
        keep = {k: opts[k] for k in ("language", "low_confidence_threshold")}
        opts.update(EXTREME_MUMBLE_PRESET)
        opts.update(keep)
    opts["preset"] = preset
    opts["mumble_mode"] = preset == "extreme_mumble"
    return opts


def _resolve_quality_model(opts: dict[str, Any]) -> dict[str, Any]:
    """If the user left the model on 'auto', derive it from the quality setting."""
    if str(opts.get("whisper_model", "")).lower() == "auto":
        q = opts.get("quality", "balanced")
        opts["whisper_model"] = {"fast": "base", "balanced": "small", "high": "medium", "best": "large-v3"}.get(q, "small")
    return opts


# ------------------------------------------------------------------ health / info
@app.get("/api/health")
def health() -> dict[str, Any]:
    info = pipeline.gpu_info()
    return {
        "ok": True,
        "ffmpeg": ffmpeg_available(),
        "gpu": info,
        "demucs": info.get("demucs", False),
        "stages": STAGE_LABELS,
        "version": "1.2.0",
    }


# ------------------------------------------------------------------ projects
class ProjectCreate(BaseModel):
    name: str | None = None
    title: str = ""
    artist: str = ""
    lyrics: str = ""


class ProjectUpdate(BaseModel):
    name: str | None = None
    title: str | None = None
    artist: str | None = None
    lyrics: str | None = None
    result: dict[str, Any] | None = None
    editor: dict[str, Any] | None = None
    status: str | None = None
    error: str | None = None


@app.get("/api/projects")
def list_projects() -> list[dict[str, Any]]:
    return db.list_projects()


@app.post("/api/projects")
def create_project(body: ProjectCreate) -> dict[str, Any]:
    name = (body.name or "").strip() or (f"{body.title} - {body.artist}".strip(" -") if (body.title or body.artist) else "Untitled Project")
    return db.create_project(name=name, title=body.title or "", artist=body.artist or "", lyrics=body.lyrics or "")


@app.get("/api/projects/{pid}")
def get_project(pid: str) -> dict[str, Any]:
    p = _project_or_404(pid)
    # Include any active job for this project so the frontend can resume the progress screen
    active = next((j for j in jobs.list() if j.project_id == pid and j.status in ("queued", "running")), None)
    p["active_job"] = active.to_dict() if active else None
    return p


@app.patch("/api/projects/{pid}")
def patch_project(pid: str, body: ProjectUpdate) -> dict[str, Any]:
    _project_or_404(pid)
    fields: dict[str, Any] = {}
    for k in ("name", "title", "artist", "lyrics", "status", "error"):
        v = getattr(body, k)
        if v is not None:
            fields[k] = v
    if body.result is not None:
        fields["result_json"] = body.result
    if body.editor is not None:
        fields["editor_json"] = body.editor
    if body.result is not None and "status" not in fields:
        fields["status"] = "synced"
    p = db.update_project(pid, **fields)
    return p or {}


@app.delete("/api/projects/{pid}")
def delete_project(pid: str) -> dict[str, Any]:
    _project_or_404(pid)
    # cancel running jobs for this project
    for j in jobs.list():
        if j.project_id == pid and j.status in ("queued", "running"):
            jobs.cancel(j.id)
    ok = db.delete_project(pid)
    return {"ok": ok}


# ------------------------------------------------------------------ audio upload
@app.post("/api/projects/{pid}/audio")
async def upload_audio(pid: str, file: UploadFile = File(...)) -> dict[str, Any]:
    p = _project_or_404(pid)
    orig_name = file.filename or "audio"
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported audio format '{ext or '?'}'. Use MP3, WAV, FLAC, M4A or OGG.")
    pdir = _project_dir(pid)
    pdir.mkdir(parents=True, exist_ok=True)
    tmp_path = pdir / f"upload_{uuid.uuid4().hex}{ext}"
    h = hashlib.sha256()
    size = 0
    try:
        with open(tmp_path, "wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Audio file is larger than 600 MB.")
                h.update(chunk)
                f.write(chunk)
    except HTTPException:
        tmp_path.unlink(missing_ok=True)
        raise
    finally:
        await file.close()
    if size < 1024:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="The uploaded file is empty or too small.")
    try:
        info = probe_info(tmp_path)
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Invalid audio file: {exc}")
    if not info.get("duration") or info["duration"] < 0.5:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="The audio file has no playable audio.")
    audio_hash = h.hexdigest()[:32]
    # Remove previous audio files
    old = p.get("audio_file")
    if old:
        try:
            (pdir / old).unlink(missing_ok=True)
        except Exception:
            pass
    final_name = f"audio{ext}"
    target = pdir / final_name
    try:
        tmp_path.replace(target)
    except Exception:
        shutil.move(str(tmp_path), str(target))
    # Old analysis artifacts are now stale
    for stale in ("analysis.wav", "result.json"):
        try:
            (pdir / stale).unlink(missing_ok=True)
        except Exception:
            pass
    shutil.rmtree(pdir / "separated", ignore_errors=True)
    updated = db.update_project(
        pid, audio_file=final_name, audio_original_name=orig_name, audio_hash=audio_hash,
        audio_size=size, duration=round(info["duration"], 3), result_json=None, status="ready", error=None,
    )
    return updated or {}


@app.get("/api/projects/{pid}/audio")
def get_audio(pid: str):
    p = _project_or_404(pid)
    if not p.get("audio_file"):
        raise HTTPException(status_code=404, detail="No audio uploaded for this project")
    path = _project_dir(pid) / p["audio_file"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Audio file is missing on disk")
    mime = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    if path.suffix.lower() == ".flac":
        mime = "audio/flac"
    return FileResponse(path, media_type=mime, filename=p.get("audio_original_name") or path.name, content_disposition_type="inline")


# ------------------------------------------------------------------ sync job
class SyncRequest(BaseModel):
    whisper_model: str | None = None
    use_gpu: bool | None = None
    vocal_separation: bool | None = None
    language: str | None = None
    quality: str | None = None
    forced_alignment: bool | None = None
    align_model: str | None = None
    low_confidence_threshold: float | None = None
    preset: str | None = None
    refine_model: str | None = None
    refine_passes: int | None = None
    phonemes: bool | None = None
    separate_model: str | None = None
    mumble_mode: bool | None = None


@app.post("/api/projects/{pid}/sync")
def start_sync(pid: str, body: SyncRequest | None = None) -> dict[str, Any]:
    p = _project_or_404(pid)
    if not p.get("audio_file") or not p.get("has_audio"):
        raise HTTPException(status_code=400, detail="Upload an audio file first.")
    if not (p.get("lyrics") or "").strip():
        raise HTTPException(status_code=400, detail="Paste the lyrics first.")
    if not ffmpeg_available():
        raise HTTPException(status_code=500, detail="FFmpeg is not installed or not on PATH. Run setup.bat.")
    # Return the running job if one already exists for this project
    for j in jobs.list():
        if j.project_id == pid and j.type == "sync" and j.status in ("queued", "running"):
            return {"job_id": j.id, "existing": True}
    overrides = body.model_dump(exclude_none=True) if body else {}
    opts = _resolve_quality_model(_opts_from_settings(overrides))
    db.update_project(pid, status="syncing", error=None, settings_json={k: opts.get(k) for k in ("whisper_model", "use_gpu", "vocal_separation", "language", "quality", "forced_alignment", "align_model", "preset")})
    job = jobs.create("sync", pid)
    update_job(job, stage="analyzing", label="Preparing", progress=0.0, message="Starting synchronization job")

    def work(jb):
        proj = db.get_project(pid)
        if not proj:
            raise RuntimeError("Project was deleted")
        try:
            res = pipeline.run_sync(jb, proj, opts)
            db.update_project(pid, result_json=res, status="synced", error=None)
            update_job(jb, stage="complete", label=STAGE_LABELS["complete"], progress=100.0, message="Synchronization complete")
            return res
        except Exception as exc:
            if jb.cancel_event.is_set():
                db.update_project(pid, status="ready" if proj.get("result") else "ready", error=None)
            else:
                db.update_project(pid, status="error", error=str(exc))
            raise

    jobs.submit(job, work)
    return {"job_id": job.id, "existing": False}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    j = jobs.get(job_id)
    if not j:
        raise HTTPException(status_code=404, detail="Job not found")
    return j.to_dict()


@app.get("/api/projects/{pid}/jobs/active")
def active_job(pid: str) -> dict[str, Any]:
    j = next((x for x in jobs.list() if x.project_id == pid and x.status in ("queued", "running")), None)
    return {"job": j.to_dict() if j else None}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict[str, Any]:
    ok = jobs.cancel(job_id)
    j = jobs.get(job_id)
    if not ok and (not j or j.status not in ("queued", "running")):
        return {"ok": False, "status": j.status if j else "missing"}
    return {"ok": True, "status": "cancelling"}


# ------------------------------------------------------------------ exports
class ExportRequest(BaseModel):
    format: str = "ttml"
    result: dict[str, Any] | None = None
    project_id: str | None = None
    include_adlibs: bool = True


@app.get("/api/export/formats")
def export_formats() -> list[dict[str, Any]]:
    return [{"id": k, **v} for k, v in exporters.FORMATS.items()]


@app.post("/api/export")
def do_export(body: ExportRequest) -> dict[str, Any]:
    result = body.result
    if result is None and body.project_id:
        p = _project_or_404(body.project_id)
        result = p.get("result")
    if not result:
        raise HTTPException(status_code=400, detail="No synchronized lyrics to export yet.")
    try:
        return exporters.export_result(result, body.format, include_adlibs=body.include_adlibs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ------------------------------------------------------------------ section re-alignment (editor)
class RealignRequest(BaseModel):
    start_line: int
    end_line: int
    align_model: str | None = None


@app.post("/api/projects/{pid}/realign")
def realign_section(pid: str, body: RealignRequest) -> dict[str, Any]:
    """Re-run CTC alignment for selected lines of an existing result (no full pipeline run)."""
    from . import forced_align
    from .audio import read_wav16k

    p = _project_or_404(pid)
    result = p.get("result")
    if not result or not (result.get("lines") or []):
        raise HTTPException(status_code=400, detail="Run Auto Sync Lyrics first.")
    pdir = _project_dir(pid)
    wav = pdir / "vocals16k.wav"
    if not wav.exists():
        wav = pdir / "analysis.wav"
    if not wav.exists():
        raise HTTPException(status_code=400, detail="The analysis audio for this project is missing. Run Auto Sync Lyrics again.")
    s = db.load_settings()
    try:
        import torch
        device = "cuda" if (s.get("use_gpu", True) and torch.cuda.is_available()) else "cpu"
    except Exception:
        device = "cpu"
    audio = read_wav16k(str(wav))
    model_id = body.align_model or str(s.get("align_model") or "facebook/wav2vec2-base-960h")
    result = forced_align.refine_region(
        result, audio, body.start_line, body.end_line,
        model_id=model_id, device=device,
        low_conf_threshold=float(s.get("low_confidence_threshold", 0.55)),
        add_phonemes=bool(result.get("meta", {}).get("phonemes", True)) or bool(s.get("phonemes", True)),
    )
    db.update_project(pid, result_json=result)
    return {"result": result, "note": result.get("meta", {}).get("realign_note")}


# ------------------------------------------------------------------ project bundle import/export
@app.get("/api/projects/{pid}/bundle")
def export_bundle(pid: str) -> dict[str, Any]:
    p = _project_or_404(pid)
    return {
        "app": "LyricsSyncStudio",
        "bundle_version": 1,
        "exported_at": time.time(),
        "project": {
            "name": p["name"], "title": p["title"], "artist": p["artist"], "lyrics": p["lyrics"],
            "duration": p["duration"], "status": p["status"], "result": p.get("result"),
            "editor": p.get("editor"),
        },
        "note": "Audio is not included in this bundle. Upload the same audio file after importing.",
    }


@app.post("/api/projects/import")
def import_bundle(bundle: dict[str, Any] = Body(...)) -> dict[str, Any]:
    if bundle.get("app") != "LyricsSyncStudio" or "project" not in bundle:
        raise HTTPException(status_code=400, detail="Not a Lyrics Sync Studio project file.")
    src = bundle["project"]
    p = db.create_project(
        name=str(src.get("name") or "Imported Project"), title=str(src.get("title") or ""),
        artist=str(src.get("artist") or ""), lyrics=str(src.get("lyrics") or ""),
    )
    fields: dict[str, Any] = {}
    if src.get("result"):
        fields["result_json"] = src["result"]
        fields["status"] = "synced"
    if src.get("editor"):
        fields["editor_json"] = src["editor"]
    if src.get("duration"):
        fields["duration"] = float(src["duration"])
    if fields:
        p = db.update_project(p["id"], **fields) or p
    return p


# ------------------------------------------------------------------ video rendering
class VideoRequest(BaseModel):
    resolution: str = "1080p"
    fps: int = 30
    aspect: str = "16:9"
    style: str = "spicy"
    bg_type: str = "gradient"
    bg_color1: str = "#0b0614"
    bg_color2: str = "#101a3a"
    bg_image: str | None = None
    bg_video: str | None = None
    font_family: str = "Segoe UI"
    font_size: int = 64
    text_color: str = "#ffffff"
    highlight_color: str = "#a78bfa"
    text_align: str = "center"
    glow: float = 0.6
    include_audio: bool = True


@app.get("/api/video/fonts")
def video_fonts() -> dict[str, Any]:
    return {"fonts": video.VIDEO_FONTS}


@app.post("/api/video/assets")
async def upload_video_asset(kind: str = Form(...), file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower()
    if kind == "image":
        if ext not in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
            raise HTTPException(status_code=400, detail="Background image must be PNG, JPG, WEBP or BMP.")
        limit = 50 * 1024 * 1024
    elif kind == "video":
        if ext not in {".mp4", ".webm", ".mov", ".mkv"}:
            raise HTTPException(status_code=400, detail="Background video must be MP4, WEBM, MOV or MKV.")
        limit = 400 * 1024 * 1024
    else:
        raise HTTPException(status_code=400, detail="Unknown asset kind")
    name = f"{kind}_{uuid.uuid4().hex[:10]}{ext}"
    path = video.ASSET_DIR / name
    size = 0
    with open(path, "wb") as f:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > limit:
                f.close()
                path.unlink(missing_ok=True)
                raise HTTPException(status_code=413, detail="File is too large.")
            f.write(chunk)
    await file.close()
    return {"name": name, "size": size, "kind": kind}


@app.post("/api/projects/{pid}/video")
def start_video(pid: str, body: VideoRequest) -> dict[str, Any]:
    p = _project_or_404(pid)
    if not p.get("result") or not (p["result"].get("lines") or []):
        raise HTTPException(status_code=400, detail="Synchronize the lyrics before rendering a video.")
    if not p.get("has_audio"):
        raise HTTPException(status_code=400, detail="Audio file is missing.")
    if not ffmpeg_available():
        raise HTTPException(status_code=500, detail="FFmpeg is not installed or not on PATH.")
    for j in jobs.list():
        if j.project_id == pid and j.type == "video" and j.status in ("queued", "running"):
            return {"job_id": j.id, "existing": True}
    job = jobs.create("video", pid)
    update_job(job, stage="rendering_video", label="Rendering video", progress=0.0, message="Starting video render")
    opts = body.model_dump()

    def work(jb):
        proj = db.get_project(pid)
        if not proj or not proj.get("result"):
            raise RuntimeError("Project or result missing")
        proj["_dir"] = str(_project_dir(pid))
        res = video.render_video(jb, proj, proj["result"], opts)
        result_doc = proj["result"]
        result_doc.setdefault("renders", []).append(res)
        db.update_project(pid, result_json=result_doc)
        return res

    jobs.submit(job, work)
    return {"job_id": job.id, "existing": False}


@app.get("/api/projects/{pid}/renders")
def list_renders(pid: str) -> list[dict[str, Any]]:
    p = _project_or_404(pid)
    res = p.get("result") or {}
    renders = []
    for r in res.get("renders") or []:
        path = _project_dir(pid) / "renders" / r.get("file", "")
        if path.exists():
            r = dict(r)
            r["size"] = path.stat().st_size
            r["mtime"] = path.stat().st_mtime
            renders.append(r)
    return renders


@app.get("/api/projects/{pid}/renders/{name}")
def get_render(pid: str, name: str):
    _project_or_404(pid)
    safe = Path(name).name
    path = _project_dir(pid) / "renders" / safe
    if not path.exists() or path.suffix.lower() != ".mp4":
        raise HTTPException(status_code=404, detail="Render not found")
    return FileResponse(path, media_type="video/mp4", filename=safe, content_disposition_type="inline")


@app.delete("/api/projects/{pid}/renders/{name}")
def delete_render(pid: str, name: str) -> dict[str, Any]:
    p = _project_or_404(pid)
    safe = Path(name).name
    path = _project_dir(pid) / "renders" / safe
    if path.exists():
        path.unlink()
    res = p.get("result")
    if res and res.get("renders"):
        res["renders"] = [r for r in res["renders"] if r.get("file") != safe]
        db.update_project(pid, result_json=res)
    return {"ok": True}


# ------------------------------------------------------------------ settings & storage
@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    return db.load_settings()


@app.put("/api/settings")
def put_settings(updates: dict[str, Any] = Body(...)) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    s = db.load_settings()
    for k, v in updates.items():
        if k not in db.DEFAULT_SETTINGS:
            continue
        if k in ("use_gpu", "vocal_separation", "forced_alignment"):
            v = bool(v)
        elif k in ("font_size",):
            v = int(v)
        elif k in ("animation_intensity", "glow", "low_confidence_threshold", "line_spacing"):
            v = float(v)
        clean[k] = v
    return db.save_settings(clean)


def _dir_size(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
            except Exception:
                pass
    return total


@app.get("/api/storage")
def storage_info() -> dict[str, Any]:
    projects = []
    for p in db.list_projects():
        pdir = _project_dir(p["id"])
        projects.append({
            "id": p["id"], "name": p["name"], "status": p["status"],
            "size": _dir_size(pdir),
            "audio_size": p.get("audio_size") or 0,
            "renders_size": _dir_size(pdir / "renders"),
            "separated_size": _dir_size(pdir / "separated"),
            "has_result": p.get("has_result"),
        })
    return {
        "data_dir": str(DATA_DIR),
        "total": _dir_size(DATA_DIR),
        "cache": _dir_size(CACHE_DIR),
        "projects": projects,
        "project_count": len(projects),
        "db_size": db.DB_PATH.stat().st_size if Path(db.DB_PATH).exists() else 0,
    }


class StorageClear(BaseModel):
    what: str


@app.post("/api/storage/clear")
def storage_clear(body: StorageClear) -> dict[str, Any]:
    freed = 0
    if body.what == "cache":
        for item in CACHE_DIR.iterdir():
            if item.name == "video_assets":
                continue
            if item.is_file():
                freed += item.stat().st_size
                item.unlink(missing_ok=True)
    elif body.what == "renders":
        for pdir in PROJECTS_DIR.iterdir():
            rdir = pdir / "renders"
            if rdir.exists():
                freed += _dir_size(rdir)
                shutil.rmtree(rdir, ignore_errors=True)
    elif body.what == "separated":
        for pdir in PROJECTS_DIR.iterdir():
            sdir = pdir / "separated"
            if sdir.exists():
                freed += _dir_size(sdir)
                shutil.rmtree(sdir, ignore_errors=True)
    elif body.what == "temp":
        for pdir in PROJECTS_DIR.iterdir():
            wav = pdir / "analysis.wav"
            if wav.exists():
                freed += wav.stat().st_size
                wav.unlink(missing_ok=True)
    else:
        raise HTTPException(status_code=400, detail="Unknown storage area")
    return {"ok": True, "freed": freed}


# ------------------------------------------------------------------ lyrics search (LRCLIB / Genius)
@app.get("/api/lyrics/search")
def lyrics_search(
    q: str = Query("", max_length=200),
    title: str = Query("", max_length=200),
    artist: str = Query("", max_length=200),
) -> dict[str, Any]:
    try:
        return lyric_sources.search_all(title=title, artist=artist, query=q)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/lyrics/fetch")
def lyrics_fetch(source: str = Query(...), id: str = Query("", max_length=40), url: str = Query("", max_length=500)) -> dict[str, Any]:
    try:
        return lyric_sources.fetch(source=source, item_id=id, url=url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Lyrics source error: {str(exc)[:200]}")


# ------------------------------------------------------------------ static frontend
DIST_DIR = ROOT_DIR / "frontend" / "dist"
if DIST_DIR.exists():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = DIST_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(DIST_DIR / "index.html")
