"""SQLite persistence for projects and local settings."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any

from .config import DB_PATH, DEFAULT_SETTINGS, PROJECTS_DIR, SETTINGS_PATH

_lock = threading.RLock()


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def db():
    with _lock:
        conn = _connect()
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()


def init_db() -> None:
    with db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                artist TEXT NOT NULL DEFAULT '',
                lyrics TEXT NOT NULL DEFAULT '',
                audio_file TEXT,
                audio_original_name TEXT,
                audio_hash TEXT,
                audio_size INTEGER DEFAULT 0,
                duration REAL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'draft',
                result_json TEXT,
                editor_json TEXT,
                settings_json TEXT,
                error TEXT,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )


def _row_to_project(row: sqlite3.Row, with_result: bool = True) -> dict[str, Any]:
    p: dict[str, Any] = {
        "id": row["id"],
        "name": row["name"],
        "title": row["title"],
        "artist": row["artist"],
        "lyrics": row["lyrics"],
        "audio_file": row["audio_file"],
        "audio_original_name": row["audio_original_name"],
        "audio_hash": row["audio_hash"],
        "audio_size": row["audio_size"],
        "duration": row["duration"],
        "status": row["status"],
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "has_audio": bool(row["audio_file"]) and (PROJECTS_DIR / row["id"] / row["audio_file"]).exists()
        if row["audio_file"]
        else False,
        "has_result": bool(row["result_json"]),
        "editor": json.loads(row["editor_json"]) if row["editor_json"] else None,
    }
    if with_result:
        p["result"] = json.loads(row["result_json"]) if row["result_json"] else None
    return p


def list_projects() -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute("SELECT * FROM projects ORDER BY updated_at DESC").fetchall()
    out = []
    for r in rows:
        p = _row_to_project(r, with_result=False)
        if r["result_json"]:
            try:
                res = json.loads(r["result_json"])
                p["line_count"] = len(res.get("lines", []))
                p["word_count"] = sum(len(l.get("words", [])) for l in res.get("lines", []))
                p["review_count"] = sum(1 for l in res.get("lines", []) if l.get("review"))
            except Exception:
                pass
        out.append(p)
    return out


def create_project(name: str = "Untitled Project", title: str = "", artist: str = "", lyrics: str = "") -> dict[str, Any]:
    pid = uuid.uuid4().hex[:12]
    now = time.time()
    with db() as conn:
        conn.execute(
            "INSERT INTO projects (id, name, title, artist, lyrics, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
            (pid, name or "Untitled Project", title, artist, lyrics, now, now),
        )
    (PROJECTS_DIR / pid).mkdir(parents=True, exist_ok=True)
    return get_project(pid)  # type: ignore[return-value]


def get_project(pid: str) -> dict[str, Any] | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
    return _row_to_project(row) if row else None


def update_project(pid: str, **fields: Any) -> dict[str, Any] | None:
    allowed = {
        "name", "title", "artist", "lyrics", "audio_file", "audio_original_name", "audio_hash",
        "audio_size", "duration", "status", "result_json", "editor_json", "settings_json", "error",
    }
    sets, vals = [], []
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k == "result_json" and v is not None and not isinstance(v, str):
            v = json.dumps(v, ensure_ascii=False)
        if k == "editor_json" and v is not None and not isinstance(v, str):
            v = json.dumps(v, ensure_ascii=False)
        if k == "settings_json" and v is not None and not isinstance(v, str):
            v = json.dumps(v, ensure_ascii=False)
        sets.append(f"{k}=?")
        vals.append(v)
    if sets:
        sets.append("updated_at=?")
        vals.append(time.time())
        vals.append(pid)
        with db() as conn:
            conn.execute(f"UPDATE projects SET {', '.join(sets)} WHERE id=?", vals)
    return get_project(pid)


def delete_project(pid: str) -> bool:
    import shutil

    with db() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id=?", (pid,))
        deleted = cur.rowcount > 0
    pdir = PROJECTS_DIR / pid
    if pdir.exists():
        shutil.rmtree(pdir, ignore_errors=True)
    return deleted


# ---------------------------------------------------------------- settings
def load_settings() -> dict[str, Any]:
    data = dict(DEFAULT_SETTINGS)
    if SETTINGS_PATH.exists():
        try:
            saved = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                data.update({k: v for k, v in saved.items() if k in DEFAULT_SETTINGS})
        except Exception:
            pass
    return data


def save_settings(updates: dict[str, Any]) -> dict[str, Any]:
    data = load_settings()
    for k, v in updates.items():
        if k in DEFAULT_SETTINGS:
            data[k] = v
    SETTINGS_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return data
