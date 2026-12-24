"""Optional lyrics video renderer: draws frames with Pillow and pipes them to FFmpeg.

Uses the exact timestamps stored in the project result (the same data the preview plays).
"""
from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from .audio import FFMPEG
from .config import CACHE_DIR
from .jobs import Job, JobCancelled, update_job

FONT_DIR = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
FONT_CHOICES = {
    "Segoe UI": "segoeui.ttf",
    "Segoe UI Semibold": "seguisb.ttf",
    "Segoe UI Black": "seguibl.ttf",
    "Arial": "arial.ttf",
    "Arial Bold": "arialbd.ttf",
    "Georgia": "georgia.ttf",
    "Georgia Italic": "georgiai.ttf",
    "Impact": "impact.ttf",
    "Trebuchet MS": "trebuc.ttf",
    "Verdana": "verdana.ttf",
    "Consolas": "consola.ttf",
    "Bahnschrift": "bahnschrift.ttf",
}

ASSET_DIR = CACHE_DIR / "video_assets"
ASSET_DIR.mkdir(parents=True, exist_ok=True)

VIDEO_FONTS = ["Inter", "Segoe UI", "Segoe UI Semibold", "Segoe UI Black", "Arial", "Arial Bold", "Georgia", "Georgia Italic", "Impact", "Trebuchet MS", "Verdana", "Consolas", "Bahnschrift"]


def _hex(c: str, default: tuple[int, int, int]) -> tuple[int, int, int]:
    try:
        c = (c or "").strip().lstrip("#")
        if len(c) == 3:
            c = "".join(ch * 2 for ch in c)
        return int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    except Exception:
        return default


def _font(name: str, size: int) -> ImageFont.FreeTypeFont:
    file = FONT_CHOICES.get(name) or name
    candidates = [FONT_DIR / file] if not os.path.isabs(str(file)) else [Path(file)]
    candidates += [FONT_DIR / "segoeuib.ttf", FONT_DIR / "arialbd.ttf", FONT_DIR / "arial.ttf"]
    for p in candidates:
        try:
            if Path(p).exists():
                return ImageFont.truetype(str(p), size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)  # Pillow >= 10
    except Exception:
        return ImageFont.load_default()


def _find_font_file(name: str) -> str | None:
    file = FONT_CHOICES.get(name) or name
    for p in (FONT_DIR / file, Path(file) if os.path.isabs(str(file)) else None):
        if p and Path(p).exists():
            return str(p)
    return None


def _dims(aspect: str, res: str) -> tuple[int, int]:
    tall = 2160 if res == "4k" else 1080
    short = 2160 if res == "4k" else 1080
    if aspect == "9:16":
        return short, tall
    if aspect == "1:1":
        return short, short
    w = 3840 if res == "4k" else 1920
    return w, 2160 if res == "4k" else 1080


def _gradient_base(w: int, h: int, c1: tuple[int, int, int], c2: tuple[int, int, int]) -> np.ndarray:
    # Vertical + diagonal gradient, computed at low resolution then upscaled by Pillow
    lw, lh = 96, 54
    yy, xx = np.mgrid[0:lh, 0:lw].astype(np.float32)
    t = (yy / max(1, lh - 1)) * 0.65 + (xx / max(1, lw - 1)) * 0.35
    img = np.zeros((lh, lw, 3), dtype=np.float32)
    for k in range(3):
        img[..., k] = c1[k] + (c2[k] - c1[k]) * t
    pil = Image.fromarray(img.astype(np.uint8), "RGB").resize((w, h), Image.BICUBIC)
    return np.asarray(pil, dtype=np.float32)


def _blob_layer(w: int, h: int, t: float) -> Image.Image:
    lw, lh = 192, 108
    layer = Image.new("RGB", (lw, lh), (0, 0, 0))
    d = ImageDraw.Draw(layer)
    blobs = [
        (0.25 + 0.18 * math.sin(t * 0.21), 0.35 + 0.15 * math.cos(t * 0.17), 48, (96, 60, 220)),
        (0.75 + 0.16 * math.cos(t * 0.19 + 1.0), 0.65 + 0.14 * math.sin(t * 0.23 + 2.0), 44, (30, 90, 220)),
        (0.5 + 0.22 * math.sin(t * 0.13 + 3.0), 0.2 + 0.16 * math.cos(t * 0.29), 34, (150, 40, 180)),
    ]
    for bx, by, r, col in blobs:
        x, y = bx * lw, by * lh
        d.ellipse([x - r, y - r, x + r, y + r], fill=col)
    return layer.filter(ImageFilter.GaussianBlur(22)).resize((w, h), Image.BILINEAR)


def _wrap_words(draw: ImageDraw.ImageDraw, words: list[dict], font: ImageFont.FreeTypeFont, max_w: int) -> list[list[tuple[dict, float, float]]]:
    """Wrap words into rows. Returns rows of (word, x_offset, width)."""
    space_w = draw.textlength(" ", font=font)
    rows: list[list[tuple[dict, float, float]]] = []
    cur: list[tuple[dict, float, float]] = []
    x = 0.0
    for w in words:
        ww = draw.textlength(str(w.get("text", "")), font=font)
        if cur and x + ww > max_w:
            rows.append(cur)
            cur = []
            x = 0.0
        cur.append((w, x, ww))
        x += ww + space_w
    if cur:
        rows.append(cur)
    return rows


def _pick_asset(name: Any) -> Path | None:
    if not name:
        return None
    safe = Path(str(name)).name
    p = ASSET_DIR / safe
    return p if p.exists() else None


def render_video(job: Job, project: dict, result: dict, opts: dict) -> dict[str, Any]:
    pid = project["id"]
    pdir = Path(project["_dir"])
    audio_path = pdir / project["audio_file"]
    if not audio_path.exists():
        raise RuntimeError("Audio file is missing for this project.")
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("FFmpeg is not installed or not on PATH.")

    res = opts.get("resolution", "1080p")
    fps = 60 if str(opts.get("fps", 30)) in ("60", "60fps") else 30
    aspect = opts.get("aspect", "16:9")
    style = opts.get("style", "spicy")
    align = opts.get("text_align", "center")
    font_size = int(opts.get("font_size", 64))
    text_color = _hex(opts.get("text_color", "#ffffff"), (255, 255, 255))
    hi_color = _hex(opts.get("highlight_color", "#a78bfa"), (167, 139, 250))
    glow = float(opts.get("glow", 0.6))
    bg_type = opts.get("bg_type", "gradient")
    bg_c1 = _hex(opts.get("bg_color1", "#0b0614"), (11, 6, 20))
    bg_c2 = _hex(opts.get("bg_color2", "#101a3a"), (16, 26, 58))
    font_name = opts.get("font_family") or "Segoe UI"
    bg_image = _pick_asset(opts.get("bg_image"))
    bg_video = _pick_asset(opts.get("bg_video"))
    if bg_type == "image" and bg_image is None:
        bg_type = "gradient"
    if bg_type == "video" and bg_video is None:
        bg_type = "gradient"
    include_audio = bool(opts.get("include_audio", True))

    W, H = _dims(aspect, res)
    scale = min(W, H) / 1080.0
    base_size = max(24, int(font_size * scale))

    duration = float(result.get("duration") or 0.0)
    try:
        from .audio import probe_duration
        duration = max(duration, probe_duration(audio_path))
    except Exception:
        pass
    if duration <= 0:
        raise RuntimeError("Cannot render a video for an empty audio file.")

    lines = sorted([ln for ln in (result.get("lines") or []) if str(ln.get("text", "")).strip()], key=lambda l: float(l.get("start") or 0))
    if not lines:
        raise RuntimeError("No synchronized lyrics to render.")

    font_cache: dict[int, ImageFont.FreeTypeFont] = {}

    def font(sz: int) -> ImageFont.FreeTypeFont:
        sz = max(10, sz)
        if sz not in font_cache:
            font_cache[sz] = _font(font_name, sz)
        return font_cache[sz]

    max_text_w = int(W * 0.86)
    probe_draw = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    # Pre-layout lines: wrapped rows, row heights, total heights
    layout = []
    for ln in lines:
        words = [w for w in (ln.get("words") or []) if str(w.get("text", "")).strip()]
        if not words:
            words = [{"text": str(ln.get("text", "")), "start": ln.get("start", 0), "end": ln.get("end", 0)}]
        fs = base_size
        rows = _wrap_words(probe_draw, words, font(fs), max_text_w)
        # shrink font for very long lines (max 4 rows)
        tries = 0
        while len(rows) > 4 and tries < 6:
            fs = int(fs * 0.88)
            rows = _wrap_words(probe_draw, words, font(fs), max_text_w)
            tries += 1
        row_h = int(fs * 1.28)
        layout.append({"line": ln, "words": words, "rows": rows, "fs": fs, "row_h": row_h, "h": row_h * len(rows)})

    bg_static: np.ndarray | None = None
    base_grad = _gradient_base(W, H, bg_c1, bg_c2)
    if bg_type == "color":
        solid = np.zeros((H, W, 3), dtype=np.float32)
        solid[:] = np.array(opts.get("bg_color1", "#07070c") if opts.get("bg_color1") else (7, 7, 12), dtype=np.float32)
        try:
            c = _hex(opts.get("bg_color1", "#07070c"), (7, 7, 12))
            solid[:] = np.array(c, dtype=np.float32)
        except Exception:
            pass
        bg_static = solid
    elif bg_type == "image" and bg_image is not None:
        im = Image.open(bg_image).convert("RGB")
        ratio = max(W / im.width, H / im.height)
        im = im.resize((max(W, int(im.width * ratio + 0.5)), max(H, int(im.height * ratio + 0.5))), Image.LANCZOS)
        left = (im.width - W) // 2
        top = (im.height - H) // 2
        im = im.crop((left, top, left + W, top + H))
        arr = np.asarray(im, dtype=np.float32)
        bg_static = arr * 0.55 + base_grad * 0.25  # darken for legibility

    bg_proc: subprocess.Popen | None = None
    if bg_type == "video" and bg_video is not None:
        vf = (f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={fps},format=rgb24")
        bg_proc = subprocess.Popen(
            [FFMPEG, "-stream_loop", "-1", "-i", str(bg_video), "-an", "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )

    out_dir = pdir / "renders"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_name = f"lyrics_{int(time.time())}_{uuid.uuid4().hex[:4]}.mp4"
    out_path = out_dir / out_name

    total_frames = max(1, int(math.ceil(duration * fps)))
    cmd = [
        FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-",
    ]
    if include_audio:
        cmd += ["-i", str(audio_path)]
    cmd += ["-map", "0:v:0"]
    if include_audio:
        cmd += ["-map", "1:a:0", "-c:a", "aac", "-b:a", "192k"]
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", "-t", f"{duration:.3f}", str(out_path)]
    enc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    last_style = style
    update_job(job, stage="rendering_video", label="Rendering video", progress=0.0, message=f"Rendering {total_frames} frames at {W}x{H} @ {fps} fps")
    try:
        space_cache: dict[int, float] = {}
        active_idx = 0
        # The slow aurora background is recomputed every few frames; text still updates every frame.
        cached_bg: Image.Image | None = None
        bg_step = 1 if (bg_type == "video" and bg_proc is not None) else 3
        for fi in range(total_frames):
            if job.cancel_event.is_set():
                raise JobCancelled()
            t = fi / fps
            while active_idx + 1 < len(layout) and float(layout[active_idx + 1]["line"].get("start") or 0) <= t:
                active_idx += 1
            cur_layout = layout[active_idx]
            cur_start = float(cur_layout["line"].get("start") or 0)
            # Background
            if cached_bg is not None and fi % bg_step != 0:
                frame = cached_bg.copy()
            else:
                if bg_proc is not None and bg_proc.stdout is not None:
                    raw = bg_proc.stdout.read(W * H * 3)
                    if raw and len(raw) == W * H * 3:
                        frame = Image.frombytes("RGB", (W, H), raw)
                        frame = Image.blend(frame, Image.fromarray(base_grad.astype(np.uint8), "RGB"), 0.25)
                    else:
                        frame = Image.fromarray(base_grad.astype(np.uint8), "RGB")
                elif bg_static is not None:
                    if style == "cinematic" or bg_type == "color":
                        frame = Image.fromarray((bg_static * 0.85 + base_grad * 0.15).astype(np.uint8), "RGB")
                    else:
                        frame = Image.fromarray(bg_static.astype(np.uint8), "RGB")
                else:
                    frame = Image.fromarray(base_grad.astype(np.uint8), "RGB")

                if style == "cinematic":
                    layer = _blob_layer(W, H, t * 0.6)
                    frame = Image.blend(frame, Image.fromarray(np.clip(np.asarray(frame, dtype=np.float32) * 0.82 + np.asarray(layer, dtype=np.float32) * 0.55, 0, 255).astype(np.uint8), "RGB"), 0.85)
                else:
                    layer = _blob_layer(W, H, t)
                    frame = Image.blend(frame, Image.fromarray(np.clip(np.asarray(frame, dtype=np.float32) * 0.9 + np.asarray(layer, dtype=np.float32) * 0.35, 0, 255).astype(np.uint8), "RGB"), 0.8)
                cached_bg = frame.copy()

            overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            glow_layer: Image.Image | None = Image.new("RGBA", (W, H), (0, 0, 0, 0)) if glow > 0.05 and style != "minimal" else None
            gd = ImageDraw.Draw(glow_layer) if glow_layer is not None else None
            d = ImageDraw.Draw(overlay)

            # Draw a window of lines around the active line
            win = range(max(0, active_idx - 2), min(len(layout), active_idx + 3))
            center_y = int(H * 0.46)
            y_cursor = center_y - cur_layout["h"] // 2
            # previous lines above
            for idx in range(active_idx - 1, -1, -1):
                lay = layout[idx]
                gap = int(lay["fs"] * 0.55)
                y0 = y_cursor - gap - lay["h"]
                if y0 + lay["h"] < 0:
                    break
                dist = active_idx - idx
                alpha = max(40, 150 - dist * 60) if style != "minimal" else max(50, 130 - dist * 45)
                _draw_line_rows(d, lay, font, W, y0, text_color, alpha, align, active=False, t=t, space_cache=space_cache, glow_pad=0)
                y_cursor = y0
            # active line
            _draw_line_rows(d, cur_layout, font, W, center_y - cur_layout["h"] // 2, text_color, 255, align, active=True, t=t,
                            space_cache=space_cache, glow_pad=0, style=style, hi_color=hi_color, gd=gd, cur_start=cur_start)
            # next lines below
            y_cursor = center_y + cur_layout["h"] // 2
            for idx in range(active_idx + 1, min(len(layout), active_idx + 3)):
                lay = layout[idx]
                gap = int(cur_layout["fs"] * 0.55) if idx == active_idx + 1 else int(lay["fs"] * 0.55)
                if idx == active_idx + 1:
                    y_cursor += gap
                alpha = 150 if style != "minimal" else 130
                _draw_line_rows(d, lay, font, W, y_cursor, text_color, alpha, align, active=False, t=t, space_cache=space_cache, glow_pad=0)
                y_cursor += lay["h"] + gap

            frame = frame.convert("RGBA")
            if glow_layer is not None and glow > 0.05:
                blur_r = max(4, int(10 * scale * (0.5 + glow)))
                g = glow_layer.filter(ImageFilter.GaussianBlur(blur_r))
                # scale glow alpha by intensity
                ga = g.split()[3].point(lambda v: int(v * min(1.0, 0.75 * glow)))
                g.putalpha(ga)
                frame = Image.alpha_composite(frame, g)
            frame = Image.alpha_composite(frame, overlay).convert("RGB")

            try:
                assert enc.stdin is not None
                enc.stdin.write(frame.tobytes())
            except (BrokenPipeError, OSError) as exc:
                raise RuntimeError("FFmpeg stopped while rendering: " + (enc.stderr.read().decode("utf-8", "replace")[:400] if enc.stderr else str(exc)))

            if fi % 5 == 0 or fi == total_frames - 1:
                update_job(job, progress=round((fi + 1) / total_frames * 100.0, 1), message=f"Rendering frame {fi + 1} / {total_frames}")
        assert enc.stdin is not None
        enc.stdin.close()
        rc = enc.wait()
        if rc != 0:
            err = enc.stderr.read().decode("utf-8", "replace")[:500] if enc.stderr else ""
            raise RuntimeError(f"FFmpeg failed to encode the video: {err}")
    except (JobCancelled, InterruptedError):
        try:
            enc.kill()
        except Exception:
            pass
        try:
            if out_path.exists():
                out_path.unlink()
        except Exception:
            pass
        raise
    except Exception:
        try:
            enc.kill()
        except Exception:
            pass
        try:
            if out_path.exists():
                out_path.unlink()
        except Exception:
            pass
        raise
    finally:
        if bg_proc is not None:
            try:
                bg_proc.kill()
            except Exception:
                pass

    update_job(job, progress=100.0, message="Video rendered")
    return {
        "file": out_name,
        "url": f"/api/projects/{pid}/renders/{out_name}",
        "width": W, "height": H, "fps": fps,
        "duration": round(duration, 2),
        "size": out_path.stat().st_size if out_path.exists() else 0,
    }


def _draw_line_rows(
    d: ImageDraw.ImageDraw,
    lay: dict,
    font_fn,
    W: int,
    y_top: int,
    text_color: tuple[int, int, int],
    alpha: int,
    align: str,
    *,
    active: bool,
    t: float,
    space_cache: dict[int, float],
    glow_pad: int,
    style: str = "spicy",
    hi_color: tuple[int, int, int] = (167, 139, 250),
    gd: ImageDraw.ImageDraw | None = None,
    cur_start: float = 0.0,
) -> None:
    f = font_fn(lay["fs"])
    fs = lay["fs"]
    row_h = lay["row_h"]
    space_w = d.textlength(" ", font=f)
    for ri, row in enumerate(lay["rows"]):
        row_w = (row[-1][1] + row[-1][2]) if row else 0
        if align == "left":
            x0 = int(W * 0.07)
        elif align == "right":
            x0 = int(W - W * 0.07 - row_w)
        else:
            x0 = int((W - row_w) / 2)
        y = y_top + ri * row_h + (row_h - fs) // 2
        for (w, xoff, ww) in row:
            x = x0 + xoff
            wtxt = str(w.get("text", ""))
            ws = float(w.get("start") or 0)
            we = float(w.get("end") or ws + 0.05)
            if not active:
                d.text((x, y), wtxt, font=f, fill=(*text_color, alpha))
                continue
            if t < ws:
                # not sung yet
                col = (*text_color, 210) if style != "minimal" else (*text_color, 170)
                col = (int(text_color[0] * 0.62), int(text_color[1] * 0.62), int(text_color[2] * 0.62), 200)
                d.text((x, y), wtxt, font=f, fill=col)
            elif t >= we or style in ("spicy", "minimal", "cinematic"):
                # fully sung: highlight colour (with short fade in)
                k = min(1.0, max(0.0, (t - ws) / max(0.08, min(0.22, we - ws))))
                c = tuple(int(text_color[i] + (hi_color[i] - text_color[i]) * k) for i in range(3))
                d.text((x, y), wtxt, font=f, fill=(*c, 255))
                if gd is not None and t < we + 0.6:
                    gd.text((x, y), wtxt, font=f, fill=(*hi_color, 220))
            elif style == "karaoke":
                # progressive fill left -> right
                frac = min(1.0, max(0.0, (t - ws) / max(0.02, we - ws)))
                d.text((x, y), wtxt, font=f, fill=(*text_color, 230))
                if frac > 0:
                    clip_w = int(ww * frac)
                    if clip_w > 0:
                        tmp = Image.new("RGBA", (max(1, clip_w), row_h), (0, 0, 0, 0))
                        td = ImageDraw.Draw(tmp)
                        td.text((0, (row_h - fs) // 2), wtxt, font=f, fill=(*hi_color, 255))
                        layer = d._image  # type: ignore[attr-defined]
                        layer.alpha_composite(tmp, (int(x), y - (row_h - fs) // 2))
