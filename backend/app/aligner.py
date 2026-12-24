"""Lyrics <-> transcript mapping and word-timing interpolation.

The pasted lyrics are always the source of truth: Whisper is only used to find
where sung words sit in time. Lyric words are matched monotonically against the
transcript with a Needleman-Wunsch style dynamic program, then unmatched words
are interpolated between their aligned neighbours. Matched words keep their
real transcript probability and are flagged as low confidence when uncertain.
"""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

TOKEN_RE = re.compile(r"\S+")
SECTION_RE = re.compile(r"^\[(.{1,60})\]$")
_NONLEXICAL = re.compile(r"^[\W_]+$", re.UNICODE)


def has_cjk(text: str) -> bool:
    for ch in text:
        o = ord(ch)
        if 0x3040 <= o <= 0x30FF or 0x3400 <= o <= 0x9FFF or 0xAC00 <= o <= 0xD7AF or 0xF900 <= o <= 0xFAFF:
            return True
    return False


def split_words(text: str) -> list[str]:
    text = text.strip()
    if not text:
        return []
    if re.search(r"\s", text):
        return TOKEN_RE.findall(text)
    if has_cjk(text):
        return list(text)
    return [text]


def normalize(token: str) -> str:
    t = unicodedata.normalize("NFKC", token).lower()
    t = t.replace("’", "").replace("'", "").replace("`", "")
    out = []
    for ch in t:
        cat = unicodedata.category(ch)
        if cat[0] in ("L", "N"):
            out.append(ch)
    return "".join(out)


def is_nonlexical(norm: str) -> bool:
    return norm == ""


def parse_lyrics(text: str) -> list[dict]:
    """Parse plain lyrics into lines with word tokens. Section headers attach to the next line."""
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines: list[dict] = []
    pending_section: str | None = None
    for raw in text.split("\n"):
        s = raw.strip()
        if not s:
            continue
        m = SECTION_RE.match(s)
        if m and len(s.split()) <= 8:
            name = m.group(1).strip()
            # Normalize common section tags to Apple Music style song parts
            base = re.split(r"[\s:/-]", name, maxsplit=1)[0].strip().lower()
            mapping = {
                "verse": "Verse", "chorus": "Chorus", "pre": "Pre-Chorus", "prechorus": "Pre-Chorus",
                "bridge": "Bridge", "intro": "Intro", "outro": "Outro", "hook": "Chorus",
                "refrain": "Chorus", "interlude": "Interlude", "break": "Interlude",
                "post": "Post-Chorus", "postchorus": "Post-Chorus",
            }
            pending_section = mapping.get(base, name)
            continue
        words = split_words(s)
        if not words:
            continue
        lines.append({"text": s, "section": pending_section, "words": words})
        pending_section = None
    return lines


def transcript_tokens(segments: list[dict]) -> list[dict]:
    """Flatten faster-whisper segments into individual word tokens with timing."""
    out: list[dict] = []
    for seg in segments or []:
        for w in seg.get("words") or []:
            text = (w.get("word") or w.get("text") or "").strip()
            if not text:
                continue
            st, en = w.get("start"), w.get("end")
            if st is None or en is None:
                continue
            prob = w.get("probability")
            if prob is None:
                prob = w.get("score")
            if prob is None:
                prob = 0.7
            toks = split_words(text)
            if len(toks) == 1:
                out.append({"norm": normalize(toks[0]), "start": float(st), "end": float(en), "prob": float(prob)})
            else:
                total = max(1, sum(len(normalize(t)) or 1 for t in toks))
                cur = float(st)
                for t in toks:
                    frac = (len(normalize(t)) or 1) / total
                    nxt = cur + (float(en) - float(st)) * frac
                    out.append({"norm": normalize(t), "start": cur, "end": nxt, "prob": float(prob)})
                    cur = nxt
    # Ensure monotonic transcript tokens
    last = 0.0
    for t in out:
        if t["start"] < last:
            t["start"] = last
        if t["end"] < t["start"]:
            t["end"] = t["start"] + 0.02
        last = t["end"]
    return out


def sim(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if not a or not b:
        return 0.0
    la, lb = len(a), len(b)
    if min(la, lb) >= 3 and (a.startswith(b) or b.startswith(a)):
        return 0.86
    if min(la, lb) == 1:
        return 0.0
    if la >= 2 and lb >= 2 and abs(la - lb) <= max(2, max(la, lb) // 2):
        sa = {a[i:i + 2] for i in range(la - 1)}
        sb = {b[i:i + 2] for i in range(lb - 1)}
        if sa and sb:
            dice = 2.0 * len(sa & sb) / (len(sa) + len(sb))
            if dice >= 0.4:
                return round(0.5 + 0.5 * dice, 4)
    return 0.0


def align_tokens(lyr: list[str], tr: list[str]) -> list[tuple[int, int, float]]:
    """Monotonic global alignment. Returns matched (lyric_idx, transcript_idx, similarity)."""
    n, m = len(lyr), len(tr)
    if n == 0 or m == 0:
        return []
    NEG = -1e9
    GAP_L = -0.55   # lyric word with no transcript counterpart (skipped)
    GAP_T = -0.12   # transcript word not in lyrics (ad-lib, error, repetition)
    MINSIM = 0.5

    # Precompute similarity matrix sparsely (only candidate pairs) to keep it fast.
    score_cols: list[dict[int, float]] = []
    for i in range(n):
        a = lyr[i]
        row: dict[int, float] = {}
        for j in range(m):
            b = tr[j]
            s = sim(a, b)
            if s >= MINSIM:
                row[j] = 1.0 + 1.5 * (s - MINSIM)
        score_cols.append(row)

    dp = [[NEG] * (m + 1) for _ in range(n + 1)]
    bt = [bytearray(m + 1) for _ in range(n + 1)]
    dp[0][0] = 0.0
    for j in range(1, m + 1):
        dp[0][j] = dp[0][j - 1] + GAP_T
        bt[0][j] = 2  # skip transcript
    for i in range(1, n + 1):
        dp[i][0] = dp[i - 1][0] + GAP_L
        bt[i][0] = 1  # skip lyric
        row = score_cols[i - 1]
        dpi, dpp = dp[i], dp[i - 1]
        bti = bt[i]
        for j in range(1, m + 1):
            best = dpp[j] + GAP_L
            choice = 1
            v = dpi[j - 1] + GAP_T
            if v > best:
                best = v
                choice = 2
            s = row.get(j - 1)
            if s is not None:
                v = dpp[j - 1] + s
                if v > best:
                    best, choice = v, 3
            dpi[j] = best
            bti[j] = choice

    matches: list[tuple[int, int, float]] = []
    i, j = n, m
    while i > 0 or j > 0:
        c = bt[i][j] if i >= 0 and j >= 0 else 0
        if i > 0 and j > 0 and c == 3:
            matches.append((i - 1, j - 1, sim(lyr[i - 1], tr[j - 1])))
            i -= 1
            j -= 1
        elif i > 0 and (j == 0 or c == 1):
            i -= 1
        else:
            j -= 1
    matches.reverse()
    return matches


def _fill_times(items: list[dict], timed: list[dict | None], duration: float) -> None:
    """Interpolate timings for unmatched tokens between matched anchors (in place)."""
    n = len(items)
    idx = 0
    while idx < n:
        if timed[idx] is not None:
            idx += 1
            continue
        run_start = idx
        while idx < n and timed[idx] is None:
            idx += 1
        run_end = idx  # exclusive
        run = list(range(run_start, run_end))
        prev = timed[run_start - 1] if run_start > 0 else None
        nxt = timed[run_end] if run_end < n else None
        weights = [max(1, len(items[k]["norm"])) for k in run]
        total_w = float(sum(weights))

        if prev is not None and nxt is not None:
            a, b = prev["end"], nxt["start"]
            if b - a < 0.08 * len(run):
                # Not enough room: stack words at the midpoint
                mid = min(max((a + b) / 2.0, prev["end"]), nxt["start"])
                a = max(prev["end"], min(mid - 0.02 * len(run), prev["end"]))
                b = min(nxt["start"], a + 0.02 * len(run) + 0.02)
                if b <= a:
                    a = prev["end"]
                    b = max(a + 0.02, nxt["start"])
            cur = a
            for k, wgt in zip(run, weights):
                dur = (b - a) * wgt / total_w
                timed[k] = {"start": cur, "end": cur + dur, "confidence": 0.12, "matched": False, "source": "interpolated"}
                cur += dur
        elif nxt is not None:
            # Leading unmatched run before the first anchor
            anchor = nxt["start"]
            room = min(anchor, 0.55 * len(run))
            start = max(0.0, anchor - room)
            cur = start
            span = max(0.0, anchor - start)
            for k, wgt in zip(run, weights):
                dur = span * wgt / total_w if span > 0 else 0.0
                timed[k] = {"start": cur, "end": cur + max(dur, 0.02), "confidence": 0.12, "matched": False, "source": "interpolated"}
                cur += dur
        elif prev is not None:
            anchor = prev["end"]
            cur = anchor
            for k, wgt in zip(run, weights):
                dur = min(0.55 * wgt, max(0.05, duration - cur) / max(1, len(run)))
                dur = max(dur, 0.02)
                timed[k] = {"start": cur, "end": min(duration, cur + dur), "confidence": 0.12, "matched": False, "source": "interpolated"}
                cur += dur
        else:
            # Nothing matched at all: cannot place honestly -> mark as unaligned
            for k in run:
                timed[k] = {"start": None, "end": None, "confidence": 0.0, "matched": False, "source": "unaligned"}


def enforce_monotonic(timed: list[dict | None], duration: float) -> None:
    last = 0.0
    for t in timed:
        if t is None or t.get("start") is None:
            continue
        if t["start"] < last:
            t["start"] = last
        if t["end"] is None or t["end"] < t["start"]:
            t["end"] = t["start"] + 0.02
        if t["start"] > duration:
            t["start"] = duration
        if t["end"] > duration:
            t["end"] = duration
        if t["end"] < t["start"]:
            t["end"] = t["start"]
        last = t["end"]


def build_result(
    *,
    lyrics_text: str,
    segments: list[dict],
    duration: float,
    title: str = "",
    artist: str = "",
    language: str = "en",
    low_conf_threshold: float = 0.55,
) -> dict:
    """Build the synchronized lyrics document from Whisper segments (rough timing pass)."""
    parsed = parse_lyrics(lyrics_text)
    tr = transcript_tokens(segments)

    # Flatten alignable lyric tokens while keeping pointers back to lines
    flat: list[dict] = []
    line_word_refs: list[list[int]] = []  # per line: indices into timed array
    for li, line in enumerate(parsed):
        refs = []
        for wi, wtxt in enumerate(line["words"]):
            norm = normalize(wtxt)
            refs.append(len(flat))
            flat.append({"line": li, "word": wi, "text": wtxt, "norm": norm})
        line_word_refs.append(refs)

    lex_idx = [k for k, f in enumerate(flat) if not is_nonlexical(f["norm"])]
    lex = [flat[k]["norm"] for k in lex_idx]
    tr_norm = [t["norm"] for t in tr]
    matches = align_tokens(lex, tr_norm)

    timed: list[dict | None] = [None] * len(flat)
    for l_i, t_i, s in matches:
        k = lex_idx[l_i]
        t = tr[t_i]
        timed[k] = {
            "start": t["start"],
            "end": t["end"],
            "confidence": round(max(0.05, min(1.0, (0.45 + 0.55 * s) * (0.55 + 0.45 * t["prob"]))), 3),
            "matched": True,
            "source": "transcript",
            "similarity": round(s, 3),
        }

    # Fill gaps on the lexical subsequence, then copy back to flat array
    sub_items = [{"norm": flat[k]["norm"]} for k in lex_idx]
    sub_timed = [timed[k] for k in lex_idx]
    _fill_times(sub_items, sub_timed, duration)
    for k, t in zip(lex_idx, sub_timed):
        timed[k] = t

    # Non-lexical tokens (♪, punctuation-only, etc.) get neutral interpolation between neighbours
    for k, f in enumerate(flat):
        if timed[k] is None:
            prev = next((timed[q] for q in range(k - 1, -1, -1) if timed[q] and timed[q]["start"] is not None), None)
            nxt = next((timed[q] for q in range(k + 1, len(flat)) if timed[q] and timed[q]["start"] is not None), None)
            if prev and nxt:
                mid = (prev["end"] + nxt["start"]) / 2.0
            elif prev:
                mid = min(duration, prev["end"] + 0.1)
            elif nxt:
                mid = max(0.0, nxt["start"] - 0.1)
            else:
                mid = 0.0
            timed[k] = {"start": mid, "end": mid + 0.05, "confidence": 0.5, "matched": True, "source": "nonlexical"}

    enforce_monotonic(timed, duration)

    lines_out = []
    matched_count = sum(1 for t in timed if t and t.get("matched"))
    total_lex = len(lex_idx)
    for li, line in enumerate(parsed):
        words_out = []
        for k in line_word_refs[li]:
            t = timed[k]  # type: ignore[index]
            f = flat[k]
            words_out.append({
                "text": f["text"],
                "start": round(float(t["start"]), 3),
                "end": round(float(t["end"]), 3),
                "confidence": float(t["confidence"]),
                "source": t["source"],
            })
        # non-lexical tokens do not count against the line confidence
        lex_words = [w for w, k in zip(words_out, line_word_refs[li]) if not is_nonlexical(flat[k]["norm"])]
        if lex_words:
            lconf = sum(w["confidence"] for w in lex_words) / len(lex_words)
        else:
            lconf = 0.5
        lstart = min(w["start"] for w in words_out)
        lend = max(w["end"] for w in words_out)
        unmatched = sum(1 for w in lex_words if w["source"] == "interpolated")
        review = bool(lconf < low_conf_threshold or (lex_words and unmatched / len(lex_words) > 0.4))
        lines_out.append({
            "id": f"L{li + 1}",
            "start": round(lstart, 3),
            "end": round(lend, 3),
            "text": line["text"],
            "section": line["section"],
            "words": words_out,
            "confidence": round(lconf, 3),
            "review": review,
        })

    for i, ln in enumerate(lines_out):
        nxt_start = lines_out[i + 1]["start"] if i + 1 < len(lines_out) else duration
        if ln["end"] > nxt_start:
            ln["end"] = max(ln["start"], nxt_start)

    unaligned_lines = sum(
        1 for ln in lines_out
        if all(w["source"] in ("interpolated", "unaligned") for w in ln["words"] if not is_nonlexical(normalize(w["text"])))
    )
    return {
        "title": title,
        "artist": artist,
        "language": language,
        "duration": round(float(duration), 3),
        "lines": lines_out,
        "meta": {
            "matched_words": matched_count,
            "total_words": total_lex,
            "coverage": round(matched_count / total_lex, 3) if total_lex else 0.0,
            "transcript_words": len(tr),
            "low_confidence_lines": sum(1 for l in lines_out if l["review"]),
            "unaligned_lines": unaligned_lines,
            "low_confidence_threshold": low_conf_threshold,
            "pass": "transcript-mapping",
        },
    }


def line_normalized_words(line: dict) -> list[str]:
    return [normalize(w["text"]) for w in line["words"] if not is_nonlexical(normalize(w["text"]))]


__all__ = [
    "parse_lyrics", "split_words", "normalize", "sim", "align_tokens", "build_result",
    "transcript_tokens", "enforce_monotonic", "is_nonlexical", "line_normalized_words",
    "SequenceMatcher",
]
