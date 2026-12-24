# Lumina Sync — AI Lyrics Synchronization Studio

Lumina Sync is a local web app that takes **plain song lyrics + an audio file** and produces
**word-by-word synchronized lyrics** automatically. Upload a song, paste lyrics, press
**Auto Sync Lyrics**. No tapping, no manual timing, no paid API.

It runs fully on your Windows 11 PC. Audio and lyrics never leave the computer (the only
network use is the one-time download of open-source AI models).

---

## 1. Quick start (Windows 11)

### Requirements

- Windows 11 (64-bit)
- Python 3.11 or newer (tested with 3.14)
- Node.js 20 or newer
- FFmpeg on PATH — `winget install Gyan.FFmpeg`
- Optional: NVIDIA GPU with a recent driver (tested on RTX 3060, 12 GB, driver 621+). CPU works too.

### Install once

Double-click **`setup.bat`**.

It does all of this for you:

1. Creates a Python virtual environment in `.venv`.
2. Installs PyTorch with CUDA 12.8 (`cu128` wheel index); if that fails, it installs the CPU build.
3. Installs the backend packages (FastAPI, faster-whisper, transformers, Demucs, Pillow…).
4. Runs `npm install` and `npm run build` in `frontend/`.
5. Builds the frontend into `frontend/dist`.

### Start the app

Double-click **`start.bat`**.

- The server starts at **http://127.0.0.1:8000**.
- Your default browser opens automatically after ~3 seconds.
- Keep the console window open. Press `Ctrl+C` there to stop the server.

### First synchronization

The first run downloads two open-source models and caches them:

| Model | Size | Purpose |
|---|---|---|
| Whisper `small` (faster-whisper / CTranslate2) | ≈ 480 MB | Finds sung word positions and vocal segments |
| `facebook/wav2vec2-base-960h` | ≈ 360 MB | CTC forced alignment for precise word boundaries |

Later runs reuse them. On an RTX 3060 the pipeline itself is fast (a full song takes roughly
10–40 seconds depending on model, separation and forced alignment).

---

## 2. Using the studio

### Workspace layout

- **Left panel** — project name, song title, artist, audio upload (drag & drop or click),
  lyrics box, synchronization settings, and the big **Auto Sync Lyrics** button.
- **Center panel** — live lyrics preview with 4 styles: **Spicy, Karaoke, Minimal, Cinematic**.
  Active line is highlighted and auto-centered; the current word glows / fills in real time.
  Click any line to jump there. Fullscreen button (or `F`) gives a clean karaoke view.
- **Bottom panel** — clickable waveform, play/pause, seek ±5 s, current time / duration,
  volume, playback speed (0.5× – 2×).

Keyboard: `Space` play/pause · `←` / `→` seek 5 s · `F` fullscreen.

### Workflow

1. **New Project** (top bar or Projects page).
2. Enter song title and artist (optional, used in exports and metadata).
3. Upload audio: MP3, WAV, FLAC, M4A, OGG (also AAC, OPUS, AIFF, WMA, WEBM). Max 600 MB.
4. Paste the complete plain lyrics. Section headers like `[Verse 1]`, `[Chorus]`, `[Bridge]`
   are optional and become TTML `itunes:song-part` sections.
5. Press **Auto Sync Lyrics**.
6. Watch real progress: analyzing audio → (separating vocals) → detecting vocal segments
   and transcribing → reading vocal structure → aligning lyrics → generating word timestamps →
   finalizing → complete. You can cancel at any time; errors show a retry button.
7. Preview the result. Use **Edit** only if you want to refine, **Export** to download, **Video**
   if you want an MP4.

The project saves itself automatically (name, lyrics, audio link, result) in `data/projects.db`.

---

## 3. How the AI synchronization works

The pasted lyrics are always the **source of truth**. Whisper is never allowed to replace them.

1. **Audio analysis** — FFmpeg decodes any input to 16 kHz mono WAV; duration and format are probed.
2. **Vocal separation (optional)** — Demucs `htdemucs` (two stems) isolates the vocal track.
   Recommended for dense mixes, rap, heavy production and songs with loud instruments.
   Runs on GPU when available, with automatic CPU fallback.
3. **Vocal detection + transcription** — faster-whisper (CTranslate2) with Silero VAD,
   word timestamps and language detection. GPU uses `float16`; CPU uses `int8`.
4. **Lyric-to-transcript alignment** — both texts are normalized and aligned with a global
   monotonic dynamic program (Needleman–Wunsch style, similarity-scored). This gives a rough time
   window for every lyric word and handles repeated choruses, ad-libs and small lyric differences.
   Words Whisper heard but that are not in your lyrics are skipped; words in your lyrics that
   Whisper missed are interpolated between their aligned neighbours and flagged as low confidence.
5. **CTC forced alignment (per line)** — a `wav2vec2` CTC model (WhisperX-style) runs on a window
   around each line. A Viterbi pass over the emission frames aligns the **characters of your
   lyric words** directly to the audio and gives exact word starts/ends and a confidence score.
   If a line cannot be aligned reliably, the transcript-mapping times are kept unchanged.
6. **Post-processing** — monotonic, clamped timestamps; line start/end derived from words;
   per-word and per-line confidence; lines under the threshold (default 55 %) or with many
   interpolated words are marked **for review** so the app never pretends uncertain timing is exact.

### Accuracy notes and limits

- English with the default `wav2vec2-base-960h` model gets the best word boundaries.
- For other languages the app uses Whisper word timestamps + lyric mapping. Choose a matching
  alignment model in **Settings → AI & processing** if you have one (e.g. a multilingual wav2vec2
  fine-tune); the default English model is skipped for non-English audio with a visible note.
- CJK lyrics (Chinese/Japanese/Korean) are split per character for timing and skip the English
  wav2vec2 model.
- Very long sustained notes, screams, heavily processed vocals or lyrics that differ a lot from
  the recording reduce confidence — those lines are flagged. Use the editor to fix them.
- Results depend on audio quality. A clean vocal (or Demucs separation) improves everything.

### Caching

A finished alignment is cached in `data/cache/` keyed by the audio file hash, the lyrics and the
relevant settings. Re-running the same project returns instantly with a **Cached** badge. Changing
audio, lyrics or model settings re-runs the pipeline. You can clear the cache in Settings.

---

## 4. Lyrics editor (optional)

Open with **Edit** after a sync. Everything autosaves (and `Ctrl+Z` / `Ctrl+Y` undo/redo).

- Edit word text, line text, word start/end, line start/end.
- Shift one line or **all timestamps** by ±0.05 s … ±1 s.
- **Split** a line before any word (scissors button) and **merge** with the previous/next line.
- **Replay** a line, a word, or the area around a time field.
- **Search** lyrics and filter **Low confidence only**.
- Low-confidence lines and words are highlighted in amber; confidence chips show percentages.
- Clicking a line also seeks the audio to it.

The editor is not needed for normal use — automatic sync should already be right for most songs.

---

## 5. Export formats

Open with **Export** (top bar or left panel). The modal shows a **live preview**, runs
**validation** before exporting, and lets you **download** or **copy to clipboard**.

| Format | Timing | Notes |
|---|---|---|
| **LRC** | line | `[mm:ss.xx] text` with `[ti:]`, `[ar:]`, `[length:]` tags |
| **Enhanced LRC** | word | `[mm:ss.xx] <mm:ss.xx>word <mm:ss.xx>word …` |
| **TTML** | word | Apple Music / Spicy Lyrics structure, `itunes:timing="Word"` |
| **TTML (line)** | line | Same structure with `itunes:timing="Line"` |
| **JSON** | word | Full document: lines, words, confidence, metadata |
| **SRT** | line | SubRip subtitles |
| **WebVTT** | word in cues | Inline `<hh:mm:ss.mmm>` word timestamps |
| **Plain text** | none | Lyrics only |

Validation blocks export when lines are missing start/end times or words have invalid times.
Warnings (low-confidence lines, overlaps, lines past the end) are shown but do not block export.

### TTML details (Spicy Lyrics / Apple Music)

The TTML exporter follows the structure documented in the Spicy Lyrics TTML tutorial and the
Apple Music TTML format:

- Root `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"
  xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="en">`
- `<head><metadata>` with `ttm:title`, a `ttm:agent` for the artist, and `iTunesMetadata`
  with `<translations/>`.
- `<body dur="mm:ss.mmm">` with one `<div>` per section (`itunes:song-part="Verse"` etc.).
- One `<p begin end itunes:key="L1" ttm:agent="v1">` per lyric line, containing
  `<span begin end>word</span>` elements separated by single spaces.
- Empty lines are omitted (Spicy Lyrics rejects empty lines). Timestamps use `mm:ss.mmm`.

**Compatibility statement:** the export is well-formed XML and matches the published Spicy
Lyrics / Apple Music TTML rules. It was **not** uploaded into the Spicy Lyrics Spotify extension
during development, so test it locally with **Lyrics Manager → Upload TTML** before submitting.

### Spicy Lyrics API research

Spicy Lyrics has a developer API (`developers.spicylyrics.org`) that serves existing community /
Apple Music syncs for a track, and an official TTML tool (`tool.spicylyrics.org`). Its API terms
**prohibit downloading or exporting API data**. It is also not needed here: Lumina Sync creates
new synchronization for your own audio from your own lyrics. Therefore:

- no Spicy Lyrics API key is required and no API key field is used;
- no external API is called;
- TTML output is generated locally in a compatible structure.

---

## 6. Optional video rendering

**Video** button → render an MP4 with FFmpeg:

- Resolutions 1080p / 4K, 30 / 60 fps, aspect ratios 16:9, 9:16, 1:1.
- Background: animated gradient, solid color, custom image, or custom looping video.
- Lyrics style: Spicy, Karaoke, Minimal, Cinematic.
- Font, font size, text color, highlight color, alignment, glow intensity.
- Original audio included (AAC) or muted video.

The renderer draws frames with Pillow using the **exact same saved timestamps** as the preview
and pipes them to FFmpeg (H.264 + AAC). Rendering is CPU-bound frame by frame: a 22-second song
at 1080p/30 fps took about 2.5 minutes on the test machine. A full 3–4 minute song takes much
longer, and 4K/60 fps is slower still. Rendering runs as a background job with real progress and
a Cancel button. Save editor changes before rendering. Renders are stored in
`data/projects/<id>/renders/` and can be downloaded or deleted in the Video modal.

---

## 7. Settings

**Settings** page (saved automatically):

- **AI model** (Whisper tiny → large-v3, or Auto from quality), **processing quality**
  (fast/balanced/high/best mapping to base/small/medium/large-v3), **alignment language**.
- **GPU acceleration** toggle (shows the detected GPU; CPU fallback is automatic).
- **Vocal separation** toggle (Demucs).
- **Forced word alignment** toggle + alignment model choice.
- **Low-confidence threshold** for review flags.
- **Default export format**, **default lyrics animation**, font family, font size, text/highlight
  colors, alignment, line spacing, animation intensity, glow, preview background.
- **Storage management**: data folder, sizes per project, clear alignment cache, delete all
  renders, delete Demucs stems, delete temp analysis WAVs.
- **Privacy** and diagnostics (FFmpeg / CUDA / Demucs / CTranslate2 status).

The left panel also lets you override model, language, GPU, separation and forced alignment per
session without touching the saved defaults.

---

## 8. Projects

**Projects** page:

- Create, rename, reopen, delete (also removes audio, analysis files, cache entries and renders).
- Search by name/title/artist.
- **Export project file** (`.luminasync.json`): name, title, artist, lyrics, timestamps, editor state.
  Audio is not embedded.
- **Import**: re-creates the project (and its timestamps). Upload the same audio afterwards to
  preview it again.
- Resume: open a project whose sync is still running and the progress window reappears with the
  live job.

Data lives in `data/` (`projects.db` SQLite, `projects/<id>/` files, `cache/`, `settings.json`).

---

## 9. Privacy and security

- Audio, lyrics, alignment and video rendering run locally and are never sent to a third party.
- Uploaded files are validated (extension, size, FFprobe audio stream) before use.
- Only local model downloads from Hugging Face use the network (Whisper and wav2vec2 weights).
- Deleting a project deletes its folder on disk and its database row.
- No API keys are stored because no external API is used.

---

## 10. Manual commands (if you prefer the terminal)

```bat
:: Backend
python -m venv .venv
.venv\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

:: Frontend
cd frontend
npm install
npm run build
cd ..

:: Run
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --app-dir backend
```

Frontend development with hot reload (optional):

```bat
:: terminal 1
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --app-dir backend --reload
:: terminal 2
cd frontend
npm run dev
```

---

## 11. Project structure

```
LyricsSync/
├─ setup.bat                  one-time installer
├─ start.bat                  start server + open browser
├─ backend/
│  ├─ requirements.txt
│  └─ app/
│     ├─ main.py              FastAPI routes (projects, audio, jobs, exports, video, settings)
│     ├─ pipeline.py          orchestration: decode → separate → transcribe → map → forced align
│     ├─ aligner.py           lyric parsing, monotonic lyric↔transcript alignment, interpolation
│     ├─ forced_align.py      wav2vec2 CTC forced alignment (Viterbi) per lyric line
│     ├─ exporters.py         LRC, Enhanced LRC, TTML, JSON, SRT, WebVTT, TXT + validation
│     ├─ video.py             Pillow frame renderer + FFmpeg encoder
│     ├─ jobs.py              background jobs, real progress, cancellation
│     ├─ audio.py             FFmpeg probing/decoding helpers
│     ├─ db.py                SQLite projects + settings
│     └─ config.py            paths, defaults, stage labels
├─ frontend/                  React + TypeScript + Vite + Tailwind + Framer Motion + WaveSurfer
│  └─ src/
│     ├─ components/          TopNav, LeftPanel, LyricsPreview, PlayerBar, EditorModal,
│     │                       ExportModal, VideoModal, ProgressModal, ProjectsView, SettingsView
│     ├─ audioEngine.ts       WaveSurfer wrapper; audio clock is the sync source of truth
│     ├─ store.tsx            app state, jobs polling, toasts
│     └─ api.ts, types.ts, lib/
└─ data/                      local projects, cache, settings (created at runtime)
```

---

## 12. Troubleshooting

- **"FFmpeg is not installed or not on PATH"** — run `winget install Gyan.FFmpeg`, reopen the
  terminal/`start.bat`.
- **GPU not used** — check `nvidia-smi` and `Settings → AI & processing`. The status should show
  `NVIDIA GeForce RTX 3060 · CUDA via PyTorch`. If PyTorch installed the CPU build, rerun:
  `.venv\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128`.
- **First sync takes long** — it is downloading the models. Progress messages in the modal tell you
  when a model is being loaded.
- **Vocal separation fails / very slow** — Demucs is heavy. Try CPU (turn GPU off) or disable
  separation; modern Whisper often works directly on the mix.
- **"No vocals found" or poor alignment** — try a larger Whisper model, enable vocal separation,
  check the language, or verify the lyrics match the song.
- **Some lines flagged for review** — the audio did not clearly match the lyric text there. Use
  the editor to adjust or accept the flag.
- **Port 8000 already in use** — stop the other process or start manually on another port:
  `.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010 --app-dir backend`
  (the frontend uses relative `/api` calls, so opening the new port works).
- **Missing Demucs** — rerun `setup.bat`; the package is listed in `backend\requirements.txt`.
