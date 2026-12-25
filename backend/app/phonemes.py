"""Phoneme lookup and estimated phoneme timing for aligned words.

The word start/end comes from the CTC aligner. Within that span, phoneme times
are estimated by splitting the word duration by typical phone durations
(vowels are held longer than stops). The phoneme source is stored per word:
"cmudict" when the pronunciation comes from the CMU pronouncing dictionary, and
"rule" when it comes from the built-in letter-to-sound fallback for slang,
names and invented words that are not in the dictionary.
"""
from __future__ import annotations

from typing import Any

try:  # optional dependency
    import pronouncing as _pronouncing
except Exception:  # pragma: no cover
    _pronouncing = None

_VOWELS = set("AEIOU")
_STOPS = {"P", "T", "K", "B", "D", "G"}
_FRICATIVES = {"F", "V", "TH", "DH", "S", "Z", "SH", "ZH", "HH", "CH", "JH"}
_NASALS = {"M", "N", "NG"}

# Longest-first grapheme -> phoneme rules for the fallback (ARPAbet style).
_RULES: list[tuple[str, list[str]]] = [
    ("tion", ["SH", "AH", "N"]),
    ("sion", ["ZH", "AH", "N"]),
    ("igh", ["AY"]),
    ("tch", ["CH"]),
    ("dge", ["JH"]),
    ("sch", ["S", "K"]),
    ("sh", ["SH"]),
    ("ch", ["CH"]),
    ("th", ["TH"]),
    ("ph", ["F"]),
    ("wh", ["W"]),
    ("ck", ["K"]),
    ("ng", ["NG"]),
    ("qu", ["K", "W"]),
    ("oo", ["UW"]),
    ("ee", ["IY"]),
    ("ea", ["IY"]),
    ("ie", ["IY"]),
    ("ai", ["EY"]),
    ("ay", ["EY"]),
    ("ey", ["EY"]),
    ("oa", ["OW"]),
    ("ou", ["AW"]),
    ("ow", ["OW"]),
    ("oi", ["OY"]),
    ("oy", ["OY"]),
    ("au", ["AO"]),
    ("aw", ["AO"]),
    ("ar", ["AA", "R"]),
    ("er", ["ER"]),
    ("ir", ["ER"]),
    ("ur", ["ER"]),
    ("or", ["AO", "R"]),
    ("kn", ["N"]),
    ("wr", ["R"]),
    ("a", ["AE"]),
    ("e", ["EH"]),
    ("i", ["IH"]),
    ("o", ["AA"]),
    ("u", ["AH"]),
    ("y", ["IY"]),
    ("b", ["B"]),
    ("c", ["K"]),
    ("d", ["D"]),
    ("f", ["F"]),
    ("g", ["G"]),
    ("h", ["HH"]),
    ("j", ["JH"]),
    ("k", ["K"]),
    ("l", ["L"]),
    ("m", ["M"]),
    ("n", ["N"]),
    ("p", ["P"]),
    ("q", ["K"]),
    ("r", ["R"]),
    ("s", ["S"]),
    ("t", ["T"]),
    ("v", ["V"]),
    ("w", ["W"]),
    ("x", ["K", "S"]),
    ("z", ["Z"]),
]


def _rule_g2p(word: str) -> list[str]:
    w = word.lower()
    out: list[str] = []
    i = 0
    while i < len(w):
        for pat, phones in _RULES:
            if w.startswith(pat, i):
                if pat == "y" and i == 0 and len(w) > 1:
                    # "yes" -> Y, "you" -> Y
                    out.append("Y")
                elif pat == "c" and i + 1 < len(w) and w[i + 1] in "eiy":
                    out.append("S")
                else:
                    out.extend(phones)
                i += len(pat)
                break
        else:
            i += 1
    return out


def word_phonemes(word: str) -> tuple[list[str], str]:
    """Return (ARPAbet phones, source) for a word. Never returns an empty list for letters."""
    w = (word or "").strip().lower()
    letters = "".join(ch for ch in w if ch.isalpha())
    if not letters:
        return [], "none"
    if _pronouncing is not None:
        try:
            found = _pronouncing.phones_for_word(w) or []
            if not found:
                # try stripping common rap slang suffixes / punctuation leftovers
                for cand in (w.rstrip("s"), w.rstrip("in") + "ing"):
                    if cand and cand != w:
                        found = _pronouncing.phones_for_word(cand) or []
                        if found:
                            break
            if found:
                return [p for p in found[0].split() if p], "cmudict"
        except Exception:
            pass
    phones = _rule_g2p(letters)
    return phones, "rule" if phones else "none"


def _weight(phone: str) -> float:
    base = "".join(ch for ch in phone if ch.isalpha())
    if base in _STOPS:
        return 0.7
    if base in _FRICATIVES:
        return 1.15
    if base in _NASALS:
        return 0.95
    if base in {"L", "R", "W", "Y"}:
        return 0.85
    if base in _VOWELS:
        return 1.6
    return 1.0


def estimate_phoneme_times(start: float, end: float, phones: list[str]) -> list[dict[str, Any]]:
    """Split [start, end] over the phones using typical phone durations."""
    if not phones:
        return []
    st = float(start)
    en = max(float(end), st + 0.02)
    weights = [_weight(p) for p in phones]
    total = sum(weights) or 1.0
    cur = st
    out: list[dict[str, Any]] = []
    for i, (ph, wgt) in enumerate(zip(phones, weights)):
        nxt = en if i == len(phones) - 1 else cur + (en - st) * wgt / total
        out.append({"phone": ph, "start": round(cur, 3), "end": round(max(nxt, cur + 0.01), 3)})
        cur = nxt
    return out


def attach_word_phonemes(word: dict[str, Any]) -> None:
    """Add `phonemes` (with estimated times inside the word) to a word dict in place."""
    text = str(word.get("text") or word.get("word") or "")
    phones, source = word_phonemes(text)
    if not phones:
        word.pop("phonemes", None)
        word.pop("phoneme_source", None)
        return
    try:
        st = float(word.get("start"))
        en = float(word.get("end"))
    except Exception:
        return
    word["phonemes"] = estimate_phoneme_times(st, en, phones)
    word["phoneme_source"] = source
