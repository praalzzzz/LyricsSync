"""CTC forced alignment with a wav2vec2 character model (WhisperX-style).

Main path: align the WHOLE lyric text against the WHOLE song in one monotonic
Viterbi pass over the CTC emissions. That works for mumbled / slurred / heavily
processed vocals where Whisper hears few or no real words, because it only needs
the audio and the lyrics. Word confidence combines the model's character
probabilities with two sanity checks: is there vocal energy under the word, and
is its length plausible for its spelling.

Fallback: the older line-by-line alignment inside rough windows, used when the
global pass is not possible (for example, a very long song).
"""
from __future__ import annotations

import threading
from typing import Any

import numpy as np

from .aligner import normalize

_model_cache: dict[tuple[str, str], Any] = {}
_cache_lock = threading.Lock()


def torch_available() -> bool:
    try:
        import torch  # noqa: F401
        return True
    except Exception:
        return False


def resolve_device(use_gpu: bool) -> str:
    if use_gpu:
        try:
            import torch
            if torch.cuda.is_available():
                return "cuda"
        except Exception:
            pass
    return "cpu"


class CTCAligner:
    """Wav2Vec2 CTC forced aligner for a single language."""

    def __init__(self, model_id: str, device: str):
        from transformers import AutoTokenizer, Wav2Vec2ForCTC

        self.model_id = model_id
        self.device = device
        key = (model_id, device)
        with _cache_lock:
            cached = _model_cache.get(key)
            if cached is None:
                model = Wav2Vec2ForCTC.from_pretrained(model_id)
                model.eval()
                model.to(device)
                tok = AutoTokenizer.from_pretrained(model_id)
                blank_id = getattr(model.config, "pad_token_id", 0)
                if blank_id is None:
                    blank_id = 0
                cached = (model, tok, int(blank_id))
                _model_cache[key] = cached
        self.model, self.tok, self.blank_id = cached
        self.vocab = self.tok.get_vocab()

    def _char_ids(self, word: str) -> list[int]:
        """Map a normalized word to model token ids, dropping unknown characters."""
        ids: list[int] = []
        for ch in word:
            tid = self.vocab.get(ch)
            if tid is None:
                tid = self.vocab.get(ch.upper())
            if tid is None and ch == "'":
                tid = self.vocab.get("'")
            if tid is not None and tid != self.blank_id:
                ids.append(int(tid))
        return ids

    # ------------------------------------------------------------------ emissions
    def _log_probs(self, clip: np.ndarray) -> np.ndarray:
        import torch

        x = torch.from_numpy(clip.astype(np.float32)).to(self.device)
        with torch.inference_mode():
            logits = self.model(x.unsqueeze(0)).logits[0]
            return torch.log_softmax(logits.float(), dim=-1).cpu().numpy()

    def emissions(self, audio: np.ndarray, chunk_sec: float = 20.0, pad_sec: float = 1.0) -> np.ndarray:
        """CTC log-probabilities for the whole audio, computed in overlapping padded chunks."""
        n = len(audio)
        if n == 0:
            return np.zeros((0, 1), dtype=np.float32)
        chunk = int(chunk_sec * 16000)
        pad = int(pad_sec * 16000)
        parts: list[np.ndarray] = []
        start = 0
        while start < n:
            end = min(n, start + chunk)
            a = max(0, start - pad)
            b = min(n, end + pad)
            lp = self._log_probs(audio[a:b])
            fps = lp.shape[0] / ((b - a) / 16000.0)
            i0 = int(round((start - a) / 16000.0 * fps))
            i1 = min(lp.shape[0], int(round((end - a) / 16000.0 * fps)))
            if i1 > i0:
                parts.append(lp[i0:i1])
            start = end
        if not parts:
            return np.zeros((0, 1), dtype=np.float32)
        return np.concatenate(parts, axis=0)

    # ------------------------------------------------------------------ global alignment
    def align_global(self, audio: np.ndarray, words: list[str]) -> list[dict] | None:
        """Force-align the full word sequence to the full audio.

        Returns one dict per word: {"start", "end", "prob"} (absolute seconds), or
        {"start": None, "end": None, "prob": 0.0} for a word with no usable
        characters. Returns None when the audio is too short or the search space is
        too large.
        """
        if not words or len(audio) < 1600:
            return None
        word_ids: list[list[int]] = []
        for w in words:
            n = normalize(w)
            word_ids.append(self._char_ids(n) if n else [])

        seq: list[int] = [self.blank_id]
        owner: list[int] = [-1]
        for wi, ids in enumerate(word_ids):
            for tid in ids:
                seq.append(tid)
                owner.append(wi)
                seq.append(self.blank_id)
                owner.append(-1)
        S = len(seq)
        if S <= 2:
            return None

        logp = self.emissions(audio)
        T = logp.shape[0]
        if T == 0 or T < S or T * S > 300_000_000:
            return None
        frame_sec = len(audio) / 16000.0 / T

        seq_arr = np.asarray(seq, dtype=np.int64)
        owner_arr = np.asarray(owner, dtype=np.int32)
        logp_sel = logp[:, seq_arr]
        NEG = -1e18

        repeat = np.zeros(S, dtype=bool)
        repeat[2:] = (seq_arr[2:] == seq_arr[:-2]) | (seq_arr[2:] == self.blank_id)

        alpha = np.full(S, NEG, dtype=np.float32)
        alpha[0] = logp_sel[0, 0]
        alpha[1] = logp_sel[0, 1]
        back = np.zeros((T, S), dtype=np.int8)
        for t in range(1, T):
            best = alpha.copy()
            arg = np.zeros(S, dtype=np.int8)
            cand = np.empty(S, dtype=np.float32)
            cand[0] = NEG
            cand[1:] = alpha[:-1]
            m = cand > best
            best[m] = cand[m]
            arg[m] = 1
            if S > 2:
                cand2 = np.full(S, NEG, dtype=np.float32)
                cand2[2:] = alpha[:-2]
                cand2[repeat] = NEG
                m2 = cand2 > best
                best[m2] = cand2[m2]
                arg[m2] = 2
            alpha = best + logp_sel[t]
            back[t] = arg

        end_state = S - 1
        if S >= 2 and alpha[S - 2] > alpha[S - 1]:
            end_state = S - 2
        if alpha[end_state] <= NEG / 2:
            return None

        path = np.zeros(T, dtype=np.int64)
        s = end_state
        for t in range(T - 1, -1, -1):
            path[t] = s
            if t > 0:
                s -= int(back[t, s])
        if s != 0:
            return None

        owners = owner_arr[path]
        # Mean probability of the character frames for each word
        out: list[dict] = []
        valid = np.flatnonzero(owners >= 0)
        if len(valid) == 0:
            return None
        frame_probs = np.exp(logp[valid, seq_arr[path[valid]]])
        by_word: dict[int, list[int]] = {}
        for idx, wi in zip(valid.tolist(), owners[valid].tolist()):
            by_word.setdefault(wi, []).append(idx)
        sums: dict[int, float] = {}
        counts: dict[int, int] = {}
        for idx, pr in zip(valid.tolist(), frame_probs.tolist()):
            wi = int(owners[idx])
            sums[wi] = sums.get(wi, 0.0) + float(pr)
            counts[wi] = counts.get(wi, 0) + 1
        for wi in range(len(words)):
            fr = by_word.get(wi)
            if not fr or not word_ids[wi]:
                out.append({"start": None, "end": None, "prob": 0.0})
                continue
            st = fr[0] * frame_sec
            en = max(st + 0.01, (fr[-1] + 1) * frame_sec)
            prob = sums.get(wi, 0.0) / counts[wi] if counts.get(wi) else 0.0
            out.append({"start": st, "end": en, "prob": prob})
        return out

    # ------------------------------------------------------------------ per-line fallback
    def align_window(self, audio: np.ndarray, words: list[str]) -> list[dict] | None:
        """Force-align `words` inside `audio` (16 kHz float32). Returns per-word relative times or None."""
        import torch

        word_ids: list[list[int]] = []
        for w in words:
            n = normalize(w)
            ids = self._char_ids(n) if n else []
            word_ids.append(ids)
        char_targets: list[tuple[int, int]] = []  # (word_index, token_id)
        for wi, ids in enumerate(word_ids):
            for tid in ids:
                char_targets.append((wi, tid))
        if not char_targets:
            return None
        if len(audio) < 1600:
            return None

        logp = torch.from_numpy(self._log_probs(audio))
        T = logp.shape[0]
        if T < len(char_targets):
            return None

        seq: list[int] = [self.blank_id]
        owner: list[int] = [-1]
        for wi, tid in char_targets:
            seq.append(tid)
            owner.append(wi)
            seq.append(self.blank_id)
            owner.append(-1)
        S = len(seq)
        logp_cpu = logp.numpy()
        seq_arr = np.asarray(seq, dtype=np.int64)

        NEG = -1e18
        alpha = np.full((T, S), NEG, dtype=np.float32)
        back = np.zeros((T, S), dtype=np.int8)
        alpha[0, 0] = logp_cpu[0, self.blank_id]
        if S > 1:
            alpha[0, 1] = logp_cpu[0, seq_arr[1]]
        for t in range(1, T):
            prev = alpha[t - 1]
            cur_emit = logp_cpu[t, seq_arr]
            best = prev.copy()
            arg = np.zeros(S, dtype=np.int8)
            cand = np.empty(S, dtype=np.float32)
            cand[0] = NEG
            cand[1:] = prev[:-1]
            m = cand > best
            best[m] = cand[m]
            arg[m] = 1
            if S > 2:
                cand2 = np.full(S, NEG, dtype=np.float32)
                cand2[2:] = prev[:-2]
                repeat = np.zeros(S, dtype=bool)
                repeat[2:] = (seq_arr[2:] == seq_arr[:-2]) | (seq_arr[2:] == self.blank_id)
                cand2[repeat] = NEG
                m2 = cand2 > best
                best[m2] = cand2[m2]
                arg[m2] = 2
            alpha[t] = best + cur_emit
            back[t] = arg

        end_state = S - 1
        if S >= 2 and alpha[T - 1, S - 2] > alpha[T - 1, S - 1]:
            end_state = S - 2
        if alpha[T - 1, end_state] <= NEG / 2:
            return None
        path = np.zeros(T, dtype=np.int64)
        s = end_state
        for t in range(T - 1, -1, -1):
            path[t] = s
            if t > 0:
                s = s - int(back[t, s])
        if path[0] != 0:
            return None

        frame_sec = len(audio) / 16000.0 / T
        word_frames: dict[int, list[int]] = {}
        for t in range(T):
            st = int(path[t])
            w = owner[st]
            if w >= 0:
                word_frames.setdefault(w, []).append(t)

        out: list[dict] = []
        for wi in range(len(words)):
            frames = word_frames.get(wi)
            if not frames:
                out.append({"start": None, "end": None, "score": 0.0})
                continue
            t0, t1 = frames[0], frames[-1] + 1
            start = t0 * frame_sec
            end = max(start + frame_sec, t1 * frame_sec)
            probs = []
            for t in range(t0, t1):
                st = int(path[t])
                if owner[st] == wi:
                    probs.append(float(np.exp(logp_cpu[t, seq_arr[st]])))
            score = float(np.mean(probs)) if probs else 0.0
            out.append({"start": start, "end": end, "score": score})
        return out


# ---------------------------------------------------------------------- confidence helpers
def _frame_activity(audio: np.ndarray, frame_sec: float = 0.02) -> np.ndarray | None:
    """Boolean per-frame vocal-activity from the audio energy envelope."""
    if len(audio) < 320:
        return None
    hop = 320
    n = len(audio) // hop
    if n == 0:
        return None
    frames = audio[: n * hop].astype(np.float64).reshape(n, hop)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    # Smooth over 0.1 s so short low-energy gaps inside a word do not count as silence
    if len(rms) >= 5:
        rms = np.convolve(rms, np.ones(5) / 5.0, mode="same")
    top = float(rms.max())
    if top <= 1e-6:
        return None
    thr = max(0.05 * top, 1e-4)
    return rms > thr


def _activity_fraction(active: np.ndarray | None, start: float, end: float, total_sec: float) -> float:
    if active is None or len(active) == 0:
        return 1.0
    n = len(active)
    f0 = max(0, int(start / max(total_sec, 1e-6) * n))
    f1 = min(n, max(f0 + 1, int(end / max(total_sec, 1e-6) * n)))
    if f1 <= f0:
        return 1.0
    return float(active[f0:f1].mean())


def _word_confidence(prob: float, activity: float, chars: int, duration: float) -> float:
    """Map CTC character probability + energy + pacing to a 0..1 confidence."""
    base = 0.15 + 2.0 * float(prob)
    fac = 0.55 + 0.45 * float(activity)
    dur = max(float(duration), 1e-3)
    cps = max(chars, 1) / dur
    if cps < 1.5:
        fac *= max(0.4, cps / 1.5)
    return round(max(0.02, min(0.98, base * fac)), 3)


def _fill_line_gaps(words: list[dict]) -> None:
    """Give unmatched words a time between their neighbours (in place)."""
    n = len(words)
    i = 0
    while i < n:
        if words[i].get("start") is not None:
            i += 1
            continue
        run_start = i
        while i < n and words[i].get("start") is None:
            i += 1
        run_end = i
        prev = words[run_start - 1] if run_start > 0 and words[run_start - 1].get("start") is not None else None
        nxt = words[run_end] if run_end < n and words[run_end].get("start") is not None else None
        run = list(range(run_start, run_end))
        weights = [max(1, len(normalize(words[k].get("text", "")))) for k in run]
        total = float(sum(weights))

        def place(st: float, en: float, conf: float, src: str, matched: bool) -> None:
            cur = st
            for k, wgt in zip(run, weights):
                dur = (en - st) * wgt / total
                words[k]["start"] = round(cur, 3)
                words[k]["end"] = round(cur + max(dur, 0.02), 3)
                words[k]["confidence"] = conf
                words[k]["source"] = src
                words[k]["matched"] = matched
                cur += max(dur, 0.02)

        if prev is not None and nxt is not None:
            a = float(prev["end"])
            b = float(nxt["start"])
            if b - a < 0.05 * len(run):
                mid = (a + b) / 2.0
                a = max(a, mid - 0.02 * len(run))
                b = min(b, a + 0.04 * len(run) + 0.04)
                if b <= a:
                    a = float(prev["end"])
                    b = a + 0.05 * len(run)
            place(a, b, 0.12, "interpolated", False)
        elif nxt is not None:
            anchor = float(nxt["start"])
            room = min(anchor, 0.45 * len(run))
            place(max(0.0, anchor - room), anchor, 0.12, "interpolated", False)
        elif prev is not None:
            anchor = float(prev["end"])
            place(anchor, anchor + 0.35 * len(run), 0.12, "interpolated", False)


def _apply_global_alignment(
    result: dict,
    audio: np.ndarray,
    aligned: list[dict],
    *,
    low_conf_threshold: float,
) -> int:
    """Write global CTC timings into result lines. Returns number of aligned words."""
    lines = result.get("lines", [])
    duration = float(result.get("duration") or len(audio) / 16000.0)
    active = _frame_activity(audio)
    frame_sec = 0.02

    refs: list[tuple[dict, dict]] = []  # (word dict, alignment dict)
    k = 0
    for line in lines:
        for w in line.get("words") or []:
            a = aligned[k] if k < len(aligned) else {"start": None, "end": None, "prob": 0.0}
            refs.append((w, a))
            k += 1

    aligned_words = 0
    for w, a in refs:
        norm = normalize(w.get("text", ""))
        w.pop("similarity", None)
        if not norm:
            # non-lexical token (♪, punctuation): handled in the gap fill below
            w["start"] = None
            w["end"] = None
            w["source"] = "nonlexical"
            w["matched"] = True
            continue
        if a.get("start") is None:
            w["start"] = None
            w["end"] = None
            w["source"] = "interpolated"
            w["matched"] = False
            continue
        st = float(a["start"])
        en = max(st + frame_sec, float(a["end"]))
        if en > duration:
            en = min(duration, max(st + 0.01, duration))
        actf = _activity_fraction(active, st, en, duration)
        conf = _word_confidence(float(a.get("prob", 0.0)), actf, len(norm), en - st)
        w["start"] = round(st, 3)
        w["end"] = round(en, 3)
        w["confidence"] = conf
        w["source"] = "forced-aligned"
        w["matched"] = True
        aligned_words += 1

    # Interpolate non-lexical and unaligned tokens between real neighbours
    for line in lines:
        words = line.get("words") or []
        lex_refs = [w for w in words if normalize(w.get("text", ""))]
        _fill_line_gaps(lex_refs)
        # non-lexical tokens: tiny slot between neighbours
        for i, w in enumerate(words):
            if normalize(w.get("text", "")):
                continue
            prev = next((words[q] for q in range(i - 1, -1, -1) if words[q].get("start") is not None), None)
            nxt = next((words[q] for q in range(i + 1, len(words)) if words[q].get("start") is not None), None)
            if prev is not None and nxt is not None:
                mid = (float(prev["end"]) + float(nxt["start"])) / 2.0
            elif prev is not None:
                mid = min(duration, float(prev["end"]) + 0.05)
            elif nxt is not None:
                mid = max(0.0, float(nxt["start"]) - 0.05)
            else:
                mid = 0.0
            w["start"] = round(mid, 3)
            w["end"] = round(min(duration, mid + 0.04), 3)
            w["confidence"] = 0.5
            w["source"] = "nonlexical"
            w["matched"] = True

        for w in words:
            if w.get("start") is None:
                w["start"] = 0.0
                w["end"] = 0.02
                w["confidence"] = 0.05
                w["source"] = "unaligned"
                w["matched"] = False
                w["review"] = True

    _update_lines(lines, low_conf_threshold)
    return aligned_words


def _update_lines(lines: list[dict], low_conf_threshold: float) -> None:
    from .aligner import is_nonlexical

    for ln in lines:
        words = ln.get("words") or []
        if not words:
            continue
        start = min(float(w["start"]) for w in words)
        end = max(float(w["end"]) for w in words)
        lex = [w for w in words if not is_nonlexical(normalize(w.get("text", "")))]
        if lex:
            lconf = sum(float(w.get("confidence", 0.0)) for w in lex) / len(lex)
            unmatched = sum(1 for w in lex if w.get("source") in ("interpolated", "unaligned"))
            review = bool(lconf < low_conf_threshold or (unmatched / len(lex)) > 0.4)
        else:
            lconf = 0.5
            review = False
        ln["start"] = round(start, 3)
        ln["end"] = round(max(end, start + 0.02), 3)
        ln["confidence"] = round(lconf, 3)
        ln["review"] = review


def _finalize_times(lines: list[dict], duration: float) -> None:
    """Keep word and line times monotonic, inside the song, and non-empty."""
    last = 0.0
    for i, ln in enumerate(lines):
        nxt = lines[i + 1]["start"] if i + 1 < len(lines) else duration
        for w in ln["words"]:
            if w["start"] < last:
                w["start"] = last
            if w["start"] >= duration - 0.01:
                w["start"] = max(0.0, duration - 0.02)
            if w["end"] < w["start"] + 0.01:
                w["end"] = w["start"] + 0.01
            if w["end"] > duration:
                w["end"] = duration
            if w["end"] <= w["start"]:
                w["start"] = max(0.0, w["end"] - 0.01)
            w["start"] = round(w["start"], 3)
            w["end"] = round(w["end"], 3)
            if w["end"] <= w["start"]:
                w["end"] = round(min(duration, w["start"] + 0.01), 3)
            last = w["end"]
        ln["start"] = round(min(w["start"] for w in ln["words"]), 3)
        ln["end"] = round(max(w["end"] for w in ln["words"]), 3)
        if ln["end"] > nxt and i + 1 < len(lines):
            ln["end"] = round(max(ln["start"], nxt), 3)
        if ln["end"] <= ln["start"]:
            ln["end"] = round(min(duration, ln["start"] + 0.02), 3)
            if ln["end"] <= ln["start"]:
                ln["start"] = round(max(0.0, ln["end"] - 0.02), 3)


def _update_meta(result: dict, refined_lines: int, refined_words: int, mode: str, low_conf_threshold: float) -> None:
    from .aligner import is_nonlexical

    lines = result.get("lines", [])
    placed = 0
    lex_total = 0
    for ln in lines:
        for w in ln.get("words") or []:
            if is_nonlexical(normalize(w.get("text", ""))):
                continue
            lex_total += 1
            if w.get("source") in ("transcript", "forced-aligned"):
                placed += 1
    meta = result.setdefault("meta", {})
    meta["forced_alignment"] = refined_lines > 0
    meta["forced_aligned_lines"] = refined_lines
    meta["forced_aligned_words"] = refined_words
    meta["alignment_mode"] = mode
    meta["matched_words"] = placed
    meta["total_words"] = lex_total
    meta["coverage"] = round(placed / lex_total, 3) if lex_total else 0.0
    meta["low_confidence_lines"] = sum(1 for l in lines if l.get("review"))
    meta["unaligned_lines"] = sum(
        1 for ln in lines
        if all(w.get("source") in ("interpolated", "unaligned", "nonlexical") for w in ln.get("words") or [])
    )
    meta["low_confidence_threshold"] = low_conf_threshold
    meta["pass"] = "forced-alignment" if refined_lines else meta.get("pass", "transcript-mapping")


def refine_with_forced_alignment(
    result: dict,
    audio: np.ndarray,
    *,
    model_id: str,
    device: str,
    check_cancel=None,
    on_progress=None,
    low_conf_threshold: float = 0.55,
) -> dict:
    """Refine word timings of `result` from the audio. Whole-song CTC pass first."""
    try:
        aligner = CTCAligner(model_id, device)
    except Exception as exc:  # model download / load failure
        result["meta"]["forced_alignment"] = False
        result["meta"]["forced_alignment_note"] = f"Unavailable: {exc}"
        return result

    duration = float(result.get("duration") or len(audio) / 16000.0)
    lines = result.get("lines", [])
    if on_progress:
        on_progress(0.05)

    # ---------------------------------------------------------- whole-song pass
    word_index: list[tuple[dict, str]] = []
    for line in lines:
        for w in line.get("words") or []:
            word_index.append((w, w.get("text", "")))
    texts = [t for _, t in word_index]
    aligned = None
    try:
        aligned = aligner.align_global(audio, texts)
    except Exception:
        aligned = None
    if check_cancel:
        check_cancel()
    if on_progress:
        on_progress(0.75)

    if aligned is not None:
        refined_words = _apply_global_alignment(result, audio, aligned, low_conf_threshold=low_conf_threshold)
        _finalize_times(lines, duration)
        refined_lines = len(lines)
        _update_lines(lines, low_conf_threshold)
        _update_meta(result, refined_lines, refined_words, "global", low_conf_threshold)
        if on_progress:
            on_progress(1.0)
        return result

    # ---------------------------------------------------------- line-by-line fallback
    refined_lines = 0
    refined_words = 0
    for li, line in enumerate(lines):
        if check_cancel:
            check_cancel()
        words = line.get("words") or []
        if not words:
            continue
        rough_start = float(line["start"])
        rough_end = float(line["end"])
        prev_end = float(lines[li - 1]["end"]) if li > 0 else 0.0
        next_start = float(lines[li + 1]["start"]) if li + 1 < len(lines) else duration

        pad = 0.35
        w_start = max(0.0, min(rough_start - pad, (prev_end + rough_start) / 2.0 if li > 0 else rough_start - pad))
        w_end = min(duration, max(rough_end + pad, (rough_end + next_start) / 2.0 if li + 1 < len(lines) else rough_end + pad))
        if li > 0:
            w_start = max(w_start, prev_end - 0.05)
        if li + 1 < len(lines):
            w_end = min(w_end, next_start + 0.05)
        unmatched = not any(w.get("source") == "transcript" for w in words)
        if unmatched:
            w_start = max(0.0, prev_end - 0.05)
            w_end = min(duration, next_start + 0.05)
            if w_end - w_start > 28.0:
                mid = (rough_start + rough_end) / 2.0
                w_start = max(w_start, mid - 14.0)
                w_end = min(w_end, w_start + 28.0)
        if w_end - w_start < 0.3:
            w_end = min(duration, w_start + 0.3)
        if w_end - w_start > 28.0:
            if on_progress:
                on_progress((li + 1) / max(1, len(lines)))
            continue
        a = int(round(w_start * 16000))
        b = int(round(w_end * 16000))
        try:
            line_aligned = aligner.align_window(audio[a:b], [w.get("text", "") for w in words])
        except Exception:
            line_aligned = None
        if line_aligned and all(x["start"] is not None for x in line_aligned):
            new = []
            ok = True
            for w, al in zip(words, line_aligned):
                st = w_start + float(al["start"])
                en = w_start + float(al["end"])
                if en <= st:
                    en = st + 0.02
                new.append((st, en, float(al["score"]), w))
            for k in range(len(new)):
                if new[k][1] > new[k][0] + 12.0:
                    ok = False
                if k > 0 and new[k][0] < new[k - 1][0] - 0.001:
                    ok = False
            if ok and new[0][0] <= rough_end + 1.0 and new[-1][1] >= rough_start - 1.0:
                for (st, en, score, w) in new:
                    base = float(w.get("confidence", 0.5))
                    ctc = float(np.exp(np.log(max(1e-4, score)) * 0.6))
                    new_conf = round(max(0.02, min(1.0, 0.55 * ctc + 0.45 * base)), 3)
                    if unmatched:
                        new_conf = min(new_conf, 0.4)
                    w["start"] = round(st, 3)
                    w["end"] = round(en, 3)
                    w["confidence"] = new_conf
                    w["source"] = "forced-aligned"
                    refined_words += 1
                refined_lines += 1
        if on_progress:
            on_progress((li + 1) / max(1, len(lines)))

    _finalize_times(lines, duration)
    _update_lines(lines, low_conf_threshold)
    _update_meta(result, refined_lines, refined_words, "per-line", low_conf_threshold)
    return result
