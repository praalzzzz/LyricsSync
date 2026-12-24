"""CTC forced alignment with a wav2vec2 phoneme/character model (WhisperX-style).

For every lyric line we take the rough time window from the transcript-mapping
pass, cut the audio around it, run a wav2vec2 CTC model and align the line's
characters to the emission frames with Viterbi. That yields word-level start/end
times and per-word confidence directly from the audio, without changing the
user's lyric text.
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

    def _char_ids(self, word: str) -> list[int]:
        """Map a normalized word to model token ids, dropping unknown characters."""
        ids: list[int] = []
        vocab = self.tok.get_vocab()
        for ch in word:
            tid = vocab.get(ch)
            if tid is None:
                tid = vocab.get(ch.upper())
            if tid is None and ch == "'":
                tid = vocab.get("'")
            if tid is None:
                tid = vocab.get(" ")
            if tid is not None and tid != self.blank_id:
                ids.append(int(tid))
        return ids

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

        x = torch.from_numpy(audio.astype(np.float32)).to(self.device)
        with torch.inference_mode():
            logits = self.model(x.unsqueeze(0)).logits[0]
            logp = torch.log_softmax(logits.float(), dim=-1)
        T = logp.shape[0]
        if T < len(char_targets):
            # audio too short for the number of characters -> cannot align reliably
            return None

        # Build state sequence: blank, c0, blank, c1, blank, ... cN, blank
        seq: list[int] = [self.blank_id]
        owner: list[int] = [-1]  # word index for each state, -1 for blanks
        for wi, tid in char_targets:
            seq.append(tid)
            owner.append(wi)
            seq.append(self.blank_id)
            owner.append(-1)
        S = len(seq)
        logp_cpu = logp.cpu().numpy()
        seq_arr = np.asarray(seq, dtype=np.int64)

        NEG = -1e18
        alpha = np.full((T, S), NEG, dtype=np.float32)
        back = np.zeros((T, S), dtype=np.int8)
        # t = 0
        alpha[0, 0] = logp_cpu[0, self.blank_id]
        if S > 1:
            alpha[0, 1] = logp_cpu[0, seq_arr[1]]
        for t in range(1, T):
            prev = alpha[t - 1]
            cur_emit = logp_cpu[t, seq_arr]
            # stay
            best = prev.copy()
            arg = np.zeros(S, dtype=np.int8)
            # from s-1
            cand = np.empty(S, dtype=np.float32)
            cand[0] = NEG
            cand[1:] = prev[:-1]
            m = cand > best
            best[m] = cand[m]
            arg[m] = 1
            # from s-2 when seq[s] != blank and seq[s] != seq[s-2]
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

        # Backtrack from best ending state (blank or last token)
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
            # Confidence: mean probability of the occupied character states
            probs = []
            for t in range(t0, t1):
                st = int(path[t])
                if owner[st] == wi:
                    probs.append(float(np.exp(logp_cpu[t, seq_arr[st]])))
            score = float(np.mean(probs)) if probs else 0.0
            out.append({"start": start, "end": end, "score": score})
        return out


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
    """Refine word timings of `result` line-by-line. Falls back silently per line on failure."""
    try:
        aligner = CTCAligner(model_id, device)
    except Exception as exc:  # model download / load failure
        result["meta"]["forced_alignment"] = False
        result["meta"]["forced_alignment_note"] = f"Unavailable: {exc}"
        return result

    duration = float(result.get("duration") or len(audio) / 16000.0)
    lines = result.get("lines", [])
    total = len(lines) or 1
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

        # Window around the rough line, padded, without swallowing whole neighbour lines
        pad = 0.35
        w_start = max(0.0, min(rough_start - pad, (prev_end + rough_start) / 2.0 if li > 0 else rough_start - pad))
        w_end = min(duration, max(rough_end + pad, (rough_end + next_start) / 2.0 if li + 1 < len(lines) else rough_end + pad))
        if li > 0:
            w_start = max(w_start, prev_end - 0.05)
        if li + 1 < len(lines):
            w_end = min(w_end, next_start + 0.05)
        # Lines that Whisper did not match at all (mumbled or slurred singing) still
        # get a direct audio alignment: use the whole gap between the neighbours.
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
            # too long a window: not trustworthy for CTC in one pass
            if on_progress:
                on_progress((li + 1) / total)
            continue
        a = int(round(w_start * 16000))
        b = int(round(w_end * 16000))
        clip = audio[a:b]
        try:
            aligned = aligner.align_window(clip, [w["text"] for w in words])
        except Exception:
            aligned = None
        if aligned and all(x["start"] is not None for x in aligned):
            new = []
            ok = True
            for w, al in zip(words, aligned):
                st = w_start + float(al["start"])
                en = w_start + float(al["end"])
                if en <= st:
                    en = st + 0.02
                new.append((st, en, float(al["score"]), w))
            # sanity: monotonic and inside song, and not wildly away from rough line
            for k in range(len(new)):
                if new[k][1] > new[k][0] + 12.0:
                    ok = False
                if k > 0 and new[k][0] < new[k - 1][0] - 0.001:
                    ok = False
            if ok and new[0][0] <= rough_end + 1.0 and new[-1][1] >= rough_start - 1.0:
                # blend confidence: CTC score blended with transcript-match agreement
                for (st, en, score, w) in new:
                    base = float(w.get("confidence", 0.5))
                    ctc = float(np.exp(np.log(max(1e-4, score)) * 0.6))  # soften
                    new_conf = round(max(0.02, min(1.0, 0.55 * ctc + 0.45 * base)), 3)
                    if unmatched:
                        # No Whisper anchor for this line: keep it marked for review
                        new_conf = min(new_conf, 0.4)
                    w["start"] = round(st, 3)
                    w["end"] = round(en, 3)
                    w["confidence"] = new_conf
                    w["source"] = "forced-aligned"
                    refined_words += 1
                line["start"] = round(min(w["start"] for w in words), 3)
                line["end"] = round(max(w["end"] for w in words), 3)
                # recompute line confidence
                from .aligner import is_nonlexical
                lex = [w for w in words if not is_nonlexical(normalize(w["text"]))]
                lconf = sum(w["confidence"] for w in (lex or words)) / max(1, len(lex or words))
                line["confidence"] = round(lconf, 3)
                line["review"] = bool(lconf < low_conf_threshold)
                refined_lines += 1
        if on_progress:
            on_progress((li + 1) / total)

    # Final monotonic cleanup across lines; keep word boundaries inside their line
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
            # pull line end back to the next line's start boundary
            ln["end"] = round(max(ln["start"], nxt), 3)
        if ln["end"] <= ln["start"]:
            ln["end"] = round(min(duration, ln["start"] + 0.02), 3)
            if ln["end"] <= ln["start"]:
                ln["start"] = round(max(0.0, ln["end"] - 0.02), 3)

    result["meta"]["forced_alignment"] = refined_lines > 0
    result["meta"]["forced_aligned_lines"] = refined_lines
    result["meta"]["forced_aligned_words"] = refined_words
    result["meta"]["align_model"] = model_id
    result["meta"]["low_confidence_lines"] = sum(1 for l in lines if l.get("review"))
    result["meta"]["pass"] = "forced-alignment" if refined_lines else "transcript-mapping"
    return result
