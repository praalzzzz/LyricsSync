"""Export synchronized lyrics to LRC, Enhanced LRC, TTML, JSON, SRT, WebVTT and plain text."""
from __future__ import annotations

import json
import re
from typing import Any
from xml.sax.saxutils import escape as xml_escape

FORMATS = {
    "lrc": {"label": "LRC (line synced)", "ext": "lrc", "mime": "text/plain; charset=utf-8", "timed": True, "word_timing": False},
    "elrc": {"label": "Enhanced LRC (word synced)", "ext": "lrc", "mime": "text/plain; charset=utf-8", "timed": True, "word_timing": True},
    "ttml": {"label": "TTML (Spicy Lyrics / Apple Music word timing)", "ext": "ttml", "mime": "application/ttml+xml; charset=utf-8", "timed": True, "word_timing": True},
    "ttml-line": {"label": "TTML (line timing)", "ext": "ttml", "mime": "application/ttml+xml; charset=utf-8", "timed": True, "word_timing": False},
    "json": {"label": "JSON (full timing data)", "ext": "json", "mime": "application/json; charset=utf-8", "timed": True, "word_timing": True},
    "srt": {"label": "SRT subtitles (line synced)", "ext": "srt", "mime": "application/x-subrip; charset=utf-8", "timed": True, "word_timing": False},
    "vtt": {"label": "WebVTT (line synced with word cues)", "ext": "vtt", "mime": "text/vtt; charset=utf-8", "timed": True, "word_timing": True},
    "txt": {"label": "Plain text", "ext": "txt", "mime": "text/plain; charset=utf-8", "timed": False, "word_timing": False},
}


def _f(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except Exception:
        return default


def sorted_lines(result: dict) -> list[dict]:
    lines = [ln for ln in (result.get("lines") or []) if str(ln.get("text", "")).strip()]
    return sorted(lines, key=lambda l: _f(l.get("start")))


def has_valid_time(ln: dict) -> bool:
    st, en = _f(ln.get("start"), -1), _f(ln.get("end"), -1)
    return st >= 0 and en > st


def timed_lines(result: dict) -> list[dict]:
    """Lines that can carry a real timestamp. Untimed lines are left out of timed formats."""
    return [ln for ln in sorted_lines(result) if has_valid_time(ln)]


def _safe_name(s: str, fallback: str) -> str:
    s = re.sub(r"[^\w\-. ]+", "", s or "", flags=re.UNICODE).strip().strip(".")
    return s or fallback


def filename_for(result: dict, fmt: str) -> str:
    base = _safe_name(f"{result.get('artist') or ''} - {result.get('title') or ''}".strip(" -"), "lyrics")
    return f"{base}.{FORMATS[fmt]['ext']}"


# ------------------------------------------------------------------ time helpers
def ts_lrc(sec: float, digits: int = 2) -> str:
    sec = max(0.0, sec)
    m = int(sec // 60)
    s = sec - m * 60
    if digits == 2:
        # round to centiseconds safely
        cs = int(round(s * 100))
        if cs >= 6000:
            m += 1
            cs -= 6000
        return f"{m:02d}:{cs // 100:02d}.{cs % 100:02d}"
    ms = int(round(s * 1000))
    if ms >= 60000:
        m += 1
        ms -= 60000
    return f"{m:02d}:{ms // 1000:02d}.{ms % 1000:03d}"


def ts_ttml(sec: float) -> str:
    """MM:SS.mmm clock time (Apple Music TTML style, minutes may exceed 59 only for very long songs)."""
    sec = max(0.0, sec)
    ms = int(round(sec * 1000))
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{m:02d}:{s:02d}.{ms:03d}"


def ts_srt(sec: float) -> str:
    sec = max(0.0, sec)
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def ts_vtt(sec: float) -> str:
    return ts_srt(sec).replace(",", ".")


# ------------------------------------------------------------------ validation
def validate(result: dict) -> dict[str, list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    lines = result.get("lines") or []
    if not lines:
        errors.append("There are no lyric lines to export.")
        return {"errors": errors, "warnings": warnings}
    duration = _f(result.get("duration"), 0.0)
    prev_end = -1.0
    unsynced = 0
    overlap = 0
    bad_words = 0
    reviewed = 0
    for i, ln in enumerate(lines):
        text = str(ln.get("text", "")).strip()
        if not text:
            warnings.append(f"Line {i + 1} is empty and will be skipped.")
            continue
        if ln.get("review"):
            reviewed += 1
        st, en = _f(ln.get("start"), -1), _f(ln.get("end"), -1)
        if st < 0 or en < 0 or en <= st:
            unsynced += 1
            continue
        if duration and en > duration + 0.5:
            warnings.append(f"Line {i + 1} ends after the audio duration; it will be clamped.")
        if st < prev_end - 0.05:
            overlap += 1
        prev_end = max(prev_end, en)
        for w in ln.get("words") or []:
            ws, we = _f(w.get("start"), -1), _f(w.get("end"), -1)
            if ws < 0 or we < ws:
                bad_words += 1
            elif we - ws > 20:
                warnings.append(f"A word in line {i + 1} is longer than 20 seconds. Check the timing.")
    if unsynced:
        warnings.append(
            f"{unsynced} line(s) have no valid start/end time. They are left out of timed exports "
            f"(LRC, Enhanced LRC, TTML, SRT, WebVTT) and kept in JSON and plain text. "
            f"Run Auto Sync again to time them."
        )
    if overlap:
        warnings.append(f"{overlap} line(s) start before the previous line ends.")
    if bad_words:
        warnings.append(f"{bad_words} word(s) had invalid start/end times; they were repaired for export.")
    if reviewed:
        warnings.append(f"{reviewed} line(s) are marked for review (low confidence). Listen to them before using the file.")
    if any("timestamp" in (w.get("source") or "") for ln in lines for w in (ln.get("words") or [])):
        pass
    return {"errors": errors, "warnings": warnings}


# ------------------------------------------------------------------ exporters
def to_lrc(result: dict, enhanced: bool = False) -> str:
    lines = timed_lines(result)
    out: list[str] = []
    if not enhanced:
        if result.get("title"):
            out.append(f"[ti:{result['title']}]")
        if result.get("artist"):
            out.append(f"[ar:{result['artist']}]")
        if result.get("duration"):
            total = int(round(_f(result['duration'])))
            out.append(f"[length:{total // 60:02d}:{total % 60:02d}]")
        for ln in lines:
            out.append(f"[{ts_lrc(_f(ln.get('start')))}] {str(ln.get('text', '')).strip()}")
        return "\n".join(out) + "\n"
    # Enhanced LRC: one timestamp per word inside the line, plus a trailing end timestamp
    for ln in lines:
        words = [w for w in (ln.get("words") or []) if str(w.get("text", "")).strip()]
        st = _f(ln.get("start"))
        en = _f(ln.get("end"))
        if not words:
            out.append(f"[{ts_lrc(st)}] {str(ln.get('text', '')).strip()}")
            continue
        parts = []
        for w in words:
            parts.append(f"<{ts_lrc(max(st, _f(w.get('start'), st)))}>{str(w['text'])}")
        parts.append(f"<{ts_lrc(en)}>")
        out.append(f"[{ts_lrc(st)}] " + " ".join(parts))
    return "\n".join(out) + "\n"


def to_ttml(result: dict, timing: str = "Word") -> str:
    lines = timed_lines(result)
    lang = (result.get("language") or "en").split("-")[0] or "en"
    if not re.match(r"^[a-z]{2,3}$", lang):
        lang = "en"
    title = xml_escape(str(result.get("title") or ""))
    artist = str(result.get("artist") or "").strip()
    duration = _f(result.get("duration"), 0.0)
    if lines:
        duration = max(duration, max(_f(l.get("end")) for l in lines))

    out: list[str] = []
    out.append('<?xml version="1.0" encoding="UTF-8"?>')
    out.append(
        '<tt xmlns="http://www.w3.org/ns/ttml" '
        'xmlns:itunes="http://music.apple.com/lyric-ttml-internal" '
        'xmlns:ttm="http://www.w3.org/ns/ttml#metadata" '
        f'itunes:timing="{timing}" xml:lang="{lang}">'
    )
    out.append("  <head>")
    out.append("    <metadata>")
    if title:
        out.append(f"      <ttm:title>{title}</ttm:title>")
    if artist:
        out.append('      <ttm:agent type="person" xml:id="v1">')
        out.append(f'        <ttm:name type="full">{xml_escape(artist)}</ttm:name>')
        out.append("      </ttm:agent>")
    else:
        out.append('      <ttm:agent type="person" xml:id="v1"/>')
    out.append('      <iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal" leadingSilence="0">')
    out.append("        <translations/>")
    out.append("      </iTunesMetadata>")
    out.append("    </metadata>")
    out.append("  </head>")
    out.append(f'  <body dur="{ts_ttml(duration)}">')

    # Group consecutive lines with the same section into <div> blocks
    groups: list[tuple[str | None, list[dict]]] = []
    for ln in lines:
        sec = ln.get("section")
        if groups and groups[-1][0] == sec:
            groups[-1][1].append(ln)
        else:
            groups.append((sec, [ln]))

    key_i = 0
    for sec, glines in groups:
        d_start = ts_ttml(min(_f(l.get("start")) for l in glines))
        d_end = ts_ttml(max(_f(l.get("end")) for l in glines))
        sec_attr = f' itunes:song-part="{xml_escape(str(sec))}"' if sec else ""
        out.append(f'    <div begin="{d_start}" end="{d_end}"{sec_attr}>')
        for ln in glines:
            key_i += 1
            st = _f(ln.get("start"))
            en = max(_f(ln.get("end")), st + 0.001)
            p_open = f'      <p begin="{ts_ttml(st)}" end="{ts_ttml(en)}" itunes:key="L{key_i}" ttm:agent="v1">'
            if timing == "Line":
                out.append(p_open + xml_escape(str(ln.get("text", "")).strip()) + "</p>")
                continue
            words = [w for w in (ln.get("words") or []) if str(w.get("text", "")).strip()]
            if not words:
                out.append(p_open + xml_escape(str(ln.get("text", "")).strip()) + "</p>")
                continue
            spans = []
            for w in words:
                ws = max(st, min(en - 0.001, _f(w.get("start"), st)))
                we = max(ws + 0.001, min(en, _f(w.get("end"), ws + 0.02)))
                spans.append(f'<span begin="{ts_ttml(ws)}" end="{ts_ttml(we)}">{xml_escape(str(w["text"]))}</span>')
            out.append(p_open + " ".join(spans) + "</p>")
        out.append("    </div>")
    out.append("  </body>")
    out.append("</tt>")
    return "\n".join(out) + "\n"


def to_srt(result: dict) -> str:
    lines = timed_lines(result)
    out: list[str] = []
    for i, ln in enumerate(lines, 1):
        st, en = _f(ln.get("start")), max(_f(ln.get("end")), _f(ln.get("start")) + 0.05)
        out.append(str(i))
        out.append(f"{ts_srt(st)} --> {ts_srt(en)}")
        out.append(str(ln.get("text", "")).strip())
        out.append("")
    return "\n".join(out)


def to_vtt(result: dict) -> str:
    lines = timed_lines(result)
    out = ["WEBVTT", ""]
    for i, ln in enumerate(lines, 1):
        st, en = _f(ln.get("start")), max(_f(ln.get("end")), _f(ln.get("start")) + 0.05)
        out.append(f"{i}")
        out.append(f"{ts_vtt(st)} --> {ts_vtt(en)}")
        words = [w for w in (ln.get("words") or []) if str(w.get("text", "")).strip()]
        if words and any(_f(w.get("start"), -1) >= 0 for w in words):
            # Inline cue timestamps: each word is prefixed with its start time in the cue payload
            parts = []
            prev = st
            for w in words:
                ws = max(st, min(en, _f(w.get("start"), prev)))
                parts.append(f"<{ts_vtt(ws)}>{str(w['text'])}")
                prev = ws
            out.append(" ".join(parts))
        else:
            out.append(str(ln.get("text", "")).strip())
        out.append("")
    return "\n".join(out)


def to_json(result: dict) -> str:
    return json.dumps(result, ensure_ascii=False, indent=2)


def to_txt(result: dict) -> str:
    out: list[str] = []
    last_section = object()
    for ln in sorted_lines(result):
        sec = ln.get("section")
        if sec and sec != last_section:
            out.append(f"[{sec}]")
        out.append(str(ln.get("text", "")).strip())
        last_section = sec
    return "\n".join(out) + "\n"


def export_result(result: dict, fmt: str) -> dict[str, Any]:
    if fmt not in FORMATS:
        raise ValueError(f"Unknown export format: {fmt}")
    validation = validate(result)
    if fmt == "lrc":
        content = to_lrc(result, enhanced=False)
    elif fmt == "elrc":
        content = to_lrc(result, enhanced=True)
    elif fmt == "ttml":
        content = to_ttml(result, timing="Word")
    elif fmt == "ttml-line":
        content = to_ttml(result, timing="Line")
    elif fmt == "json":
        content = to_json(result)
    elif fmt == "srt":
        content = to_srt(result)
    elif fmt == "vtt":
        content = to_vtt(result)
    elif fmt == "txt":
        content = to_txt(result)
    else:  # pragma: no cover
        raise ValueError(fmt)
    return {
        "format": fmt,
        "label": FORMATS[fmt]["label"],
        "filename": filename_for(result, fmt),
        "mime": FORMATS[fmt]["mime"],
        "content": content,
        "valid": len(validation["errors"]) == 0,
        "errors": validation["errors"],
        "warnings": validation["warnings"],
        "supports_word_timing": FORMATS[fmt]["word_timing"],
    }
