"""Search and fetch plain lyrics from LRCLIB and Genius (public web endpoints).

No API key is needed:
- LRCLIB has a public JSON API (https://lrclib.net/docs).
- Genius has a public search endpoint used by its own website. The lyrics are
  read from the public song page, so a layout change on Genius can break it.
"""
from __future__ import annotations

import html
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from urllib.parse import quote, urlparse
from html.parser import HTMLParser

import httpx

LRCLIB_API = "https://lrclib.net/api"
LRCLIB_UA = "LyricsSyncStudio/1.0 ( local desktop lyrics sync app )"
GENIUS_SEARCH = "https://genius.com/api/search/multi"
BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
MAX_RESULTS = 8


def _client(headers: dict[str, str]) -> httpx.Client:
    return httpx.Client(headers=headers, timeout=15.0, follow_redirects=True)


def _clean_lyrics(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\[(?:\d{1,3}):\d{2}(?:[.:]\d{1,3})?\]", "", text)  # [mm:ss.xx] tags
    lines = [ln.rstrip() for ln in text.split("\n")]
    out: list[str] = []
    for ln in lines:
        s = ln.strip()
        if s in ("You might also like", "Embed"):
            continue
        out.append(s)
    cleaned = "\n".join(out)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


# ------------------------------------------------------------------ LRCLIB
def search_lrclib(title: str, artist: str, query: str) -> list[dict[str, Any]]:
    params: dict[str, str] = {}
    if title.strip() and artist.strip():
        params = {"track_name": title.strip(), "artist_name": artist.strip()}
    elif title.strip():
        params = {"track_name": title.strip()}
    else:
        params = {"q": (query or f"{title} {artist}").strip()}
    with _client({"User-Agent": LRCLIB_UA, "Accept": "application/json"}) as client:
        res = client.get(f"{LRCLIB_API}/search", params=params)
        res.raise_for_status()
        data = res.json()
    results: list[dict[str, Any]] = []
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict) or not item.get("trackName"):
            continue
        results.append({
            "source": "lrclib",
            "id": str(item.get("id") or ""),
            "title": item.get("trackName") or "",
            "artist": item.get("artistName") or "",
            "album": item.get("albumName") or "",
            "duration": item.get("duration"),
            "has_synced": bool(item.get("syncedLyrics")),
            "instrumental": bool(item.get("instrumental")),
            "url": "https://lrclib.net",
        })
        if len(results) >= MAX_RESULTS:
            break
    return results


def fetch_lrclib(item_id: str) -> dict[str, Any]:
    if not item_id.isdigit():
        raise ValueError("Invalid LRCLIB result id.")
    with _client({"User-Agent": LRCLIB_UA, "Accept": "application/json"}) as client:
        res = client.get(f"{LRCLIB_API}/get/{item_id}")
        res.raise_for_status()
        data = res.json()
    if not isinstance(data, dict):
        raise ValueError("LRCLIB returned an unexpected answer.")
    if data.get("instrumental"):
        raise ValueError("LRCLIB marks this song as instrumental, so it has no lyrics.")
    plain = _clean_lyrics(data.get("plainLyrics") or "")
    synced = data.get("syncedLyrics") or ""
    if not plain and synced:
        plain = _clean_lyrics(synced)
    if not plain:
        raise ValueError("LRCLIB has no plain lyrics for this song.")
    return {
        "source": "lrclib",
        "id": item_id,
        "title": data.get("trackName") or "",
        "artist": data.get("artistName") or "",
        "lyrics": plain,
        "synced_lyrics": synced or None,
        "url": "https://lrclib.net",
    }


# ------------------------------------------------------------------ Genius
def search_genius(query: str) -> list[dict[str, Any]]:
    if not query.strip():
        return []
    with _client({"User-Agent": BROWSER_UA, "Accept": "application/json"}) as client:
        res = client.get(GENIUS_SEARCH, params={"q": query.strip(), "per_page": 5})
        res.raise_for_status()
        data = res.json()
    sections = ((data.get("response") or {}).get("sections")) or []
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for section in sections:
        for hit in section.get("hits") or []:
            if hit.get("type") != "song":
                continue
            item = hit.get("result") or {}
            sid = str(item.get("id") or "")
            url = item.get("url") or ""
            if not sid or not url or sid in seen:
                continue
            seen.add(sid)
            primary = (item.get("primary_artist") or {}).get("name") or item.get("artist_names") or ""
            album = (item.get("album") or {}).get("name") or ""
            results.append({
                "source": "genius",
                "id": sid,
                "title": item.get("title") or "",
                "artist": primary,
                "album": album,
                "duration": None,
                "has_synced": False,
                "instrumental": False,
                "thumbnail": item.get("header_image_thumbnail_url") or item.get("song_art_image_thumbnail_url") or "",
                "url": url,
            })
            if len(results) >= MAX_RESULTS:
                return results
    return results


class _LyricsHTML(HTMLParser):
    """Collect the text inside <div data-lyrics-container="true"> blocks."""

    _VOID = {"br", "img", "input", "meta", "link", "hr", "source", "area", "base", "col", "embed", "param", "track", "wbr"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.depth = 0
        self.container_depth: int | None = None
        self.skip_depth: int | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self._VOID:
            if self.container_depth is not None and tag == "br":
                self.parts.append("\n")
            return
        attr = dict(attrs)
        if tag in ("script", "style") or attr.get("data-exclude-from-selection") == "true":
            # Genius puts contributor credits, translation links and the song
            # description inside the lyrics container with this marker.
            self.skip_depth = self.depth
        self.depth += 1
        if tag == "div" and self.container_depth is None and attr.get("data-lyrics-container") == "true":
            self.container_depth = self.depth
            if self.parts and not self.parts[-1].endswith("\n"):
                self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self._VOID:
            return
        self.depth = max(0, self.depth - 1)
        if self.skip_depth is not None and self.depth <= self.skip_depth:
            self.skip_depth = None
        if self.container_depth is not None and self.depth < self.container_depth:
            self.container_depth = None
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self.container_depth is not None and self.skip_depth is None:
            self.parts.append(data)


def fetch_genius(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http") or parsed.hostname not in ("genius.com", "www.genius.com"):
        raise ValueError("Only genius.com song links can be opened.")
    with _client({"User-Agent": BROWSER_UA, "Accept": "text/html,application/xhtml+xml"}) as client:
        res = client.get(url)
        res.raise_for_status()
        page = res.text
    parser = _LyricsHTML()
    parser.feed(page)
    lyrics = _clean_lyrics(html.unescape("".join(parser.parts)))
    if not lyrics:
        raise ValueError("Could not read the lyrics from the Genius page. Genius may have changed its page layout.")
    title_match = re.search(r"<title>(.*?)</title>", page, re.S)
    title = html.unescape(title_match.group(1)).strip() if title_match else ""
    title = re.sub(r"\s+[–-]\s+Lyrics.*$", "", title, flags=re.I).strip()
    artist = ""
    artist_match = re.search(r'"primary_artist":\{[^}]*"name":"(.*?)"', page)
    if artist_match:
        artist = artist_match.group(1).replace("\\u0026", "&")
    return {
        "source": "genius",
        "id": "",
        "title": title,
        "artist": artist,
        "lyrics": lyrics,
        "synced_lyrics": None,
        "url": url,
    }


# ------------------------------------------------------------------ combined
def search_all(title: str, artist: str, query: str = "") -> dict[str, Any]:
    q = (query or "").strip() or " ".join(x for x in (title, artist) if x).strip()
    if not q:
        raise ValueError("Type a song title to search.")
    errors: dict[str, str] = {}

    def run_lrclib() -> list[dict[str, Any]]:
        try:
            return search_lrclib(title, artist, q)
        except Exception as exc:
            errors["lrclib"] = _short_error(exc)
            return []

    def run_genius() -> list[dict[str, Any]]:
        try:
            return search_genius(q)
        except Exception as exc:
            errors["genius"] = _short_error(exc)
            return []

    with ThreadPoolExecutor(max_workers=2) as pool:
        lrclib_future = pool.submit(run_lrclib)
        genius_future = pool.submit(run_genius)
        lrclib_results = lrclib_future.result()
        genius_results = genius_future.result()

    return {"query": q, "results": lrclib_results + genius_results, "errors": errors}


def fetch(source: str, item_id: str = "", url: str = "") -> dict[str, Any]:
    source = (source or "").lower()
    if source == "lrclib":
        return fetch_lrclib(item_id)
    if source == "genius":
        return fetch_genius(url)
    raise ValueError("Unknown lyrics source. Use 'lrclib' or 'genius'.")


def _short_error(exc: Exception) -> str:
    msg = str(exc) or exc.__class__.__name__
    msg = re.sub(r"\s+", " ", msg).strip()
    return msg[:200]


__all__ = ["search_all", "fetch", "search_lrclib", "search_genius", "fetch_lrclib", "fetch_genius", "quote"]
