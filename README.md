# Lumina Sync — AI Lyrics Synchronization Studio

Lumina Sync is a local web app that takes **plain song lyrics + an audio file** and produces
**word-by-word synchronized lyrics** automatically. Upload a song, paste lyrics, press
**Auto Sync Lyrics**. No tapping, no manual timing, no paid API.

It runs fully on your Windows 11 PC. Audio and lyrics never leave the computer (the only
network use is the one-time download of open-source AI models, and the optional **Find lyrics**
search on LRCLIB / Genius).

---

## 1. Quick start (Windows 11)

### Requirements

- Windows 11 (64-bit)
- Internet connection for the first setup and the first sync
- Optional: NVIDIA GPU with a recent driver (tested on RTX 3060, 12 GB, driver 621+). CPU works too.

Python 3.10+ is installed by the installer when it is missing. Node.js is not needed.

### Install once

Download **`LuminaSync-Setup-1.2.0.exe`** from the
[Releases page](https://github.com/praalzzzz/LyricsSync/releases) and double-click it.

1. Choose the install folder (default: `%LOCALAPPDATA%\Programs\Lumina Sync`, no admin rights needed).
2. Keep the box **“Install Python packages now”** ticked. A console window opens and:
   - creates a Python environment in `.venv` inside the install folder,
   - installs PyTorch (CUDA 12.8 build; CPU fallback if it fails),
   - installs the backend packages (FastAPI, faster-whisper, transformers, Demucs, Pillow…),
   - installs FFmpeg with `winget` when it is missing.
   This downloads about 3 GB and takes 5–20 minutes.
3. Finish. The installer adds **Lumina Sync** to the Start Menu (and the desktop if you ticked it).

If you untick the package step, `start.bat` runs it on the first launch instead.

### Start the app

Open **Lumina Sync** from the Start Menu (or double-click `start.bat` in the install folder).

- The server starts at **http://127.0.0.1:8000**.
- Your default browser opens automatically after ~3 seconds.
- Keep the console window open. Press `Ctrl+C` there to stop the server.
- Your projects are stored in the `data` folder inside the install folder.
  If that folder is read-only (for example, when installed in `C:\Program Files`),
  they are stored in `%LOCALAPPDATA%\Lumina Sync\data` instead.
- Uninstall from Windows Settings → Apps. Your `data` folder (projects) is kept.

### Run from the source code (optional)

Clone the repo, then install the runtime with `powershell -ExecutionPolicy Bypass -File installer\install_runtime.ps1`
(frontend build: `cd frontend && npm install && npm run build`), then run `start.bat`.
To build the installer yourself, run `installer\build_installer.cmd` (needs Inno Setup 6: `winget install JRSoftware.InnoSetup`).

### First synchronization

The first run downloads two open-source models and caches them:

| Model | Size | Purpose |
|---|---|---|
| Whisper `small` (faster-whisper / CTranslate2) | ≈ 480 MB | Finds sung word positions and vocal segments |
| `facebook/wav2vec2-base-960h` | ≈ 360 MB | CTC forced alignment for precise word boundaries |
| `facebook/wav2vec2-large-960h-lv60-self` | ≈ 1.2 GB | Second-pass alignment model for hard sections |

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
   are optional and become TTML `itunes:song-part` sections. No lyrics at hand? Press
   **Find lyrics** in the Lyrics section to search LRCLIB and Genius and paste a result.
5. Press **Auto Sync Lyrics**.
6. Watch real progress: analyzing audio → (separating vocals) → detecting vocal segments
   and transcribing → reading vocal structure → aligning lyrics → generating word timestamps →
   finalizing → complete. You can cancel at any time; errors show a retry button.
7. Preview the result. Use **Edit** only if you want to refine, **Export** to download, **Video**
   if you want an MP4.

The project saves itself automatically (name, lyrics, audio link, result) in `data/projects.db`.

### Finding lyrics (LRCLIB and Genius)

Press **Find lyrics** next to the Lyrics heading. The dialog searches two public sources at once
and needs no API key or login:

- **LRCLIB** (`lrclib.net/api`) — community database with a public JSON API. Results marked
  “has timed version” also have synced lyrics there; only the plain text is pasted, because
  timestamps always come from your audio.
- **Genius** (`genius.com`) — results come from Genius's public search endpoint; the lyrics are
  read from the public song page. Section headers like `[Chorus]` are kept.

Type a song title and artist (pre-filled from the project fields), pick a result with
**Use lyrics**, and the text goes into the Lyrics box for you to check or edit before syncing.
If one source does not answer, the dialog shows which one and still lists the other source.
Genius can change its page layout at any time; if reading fails, use an LRCLIB result or paste
the lyrics by hand. Search needs internet access and sends only the song query to those sites.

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
   Words are also compared by **sound** (phonetic key), and 2–3 lyric words can merge into one
   transcript token (or the reverse). This keeps mumbled and slurred singing in sync, for
   example when Whisper writes “bitch ass” as “bihas”. Words Whisper heard but that are not in
   your lyrics are skipped; words in your lyrics that Whisper missed are interpolated between
   their aligned neighbours and flagged as low confidence.
5. **Whole-song CTC forced alignment** — a `wav2vec2` CTC model (WhisperX-style) runs over the
   whole vocal track once. One Viterbi pass over all emission frames aligns the **characters of
   all your lyric words** directly to the audio and gives word starts/ends and a confidence
   score. This does not depend on Whisper hearing the words correctly, so heavily mumbled or
   slurred rap stays in time instead of stretching lines over silent gaps. If the whole-song
   pass is not possible (for example a very long song), the app falls back to aligning each
   line in its own window. The result panel shows **% words aligned** — the share of lyric
   words that got their time from the audio.
6. **Ad-libs and background vocals** — words written in parentheses, like `(Yeah)`, are marked
   as background words. The whole-song pass times them in order with the other words. Then a
   separate local CTC alignment is tried for each ad-lib group and kept only when it is a
   clearly better acoustic match and still fits between its neighbours, so ad-libs never push
   the main lyric out of time. Exports can include or leave out ad-libs; TTML marks them with
   `<span ttm:role="x-bg">` (Apple Music / Spicy Lyrics background-vocal format).
7. **Automatic refinement pass** — lines with low confidence, interpolated words, words with
   no vocal energy under them, or very long durations are collected (up to 60 lines). Each one
   is aligned again with the second-pass model (`wav2vec2-large-960h-lv60-self` by default) on
   a short window around the line. The new candidate is accepted only when it is a clearly
   better acoustic match and stays inside the neighbouring lines. One pass only; the result
   reports how many lines were checked and improved.
8. **Phoneme timing** — for every aligned word the app looks up ARPAbet phonemes (CMU
   pronouncing dictionary, with a letter-to-sound fallback for slang and names not in the
   dictionary) and splits the word duration over them by typical phone lengths. Phoneme times
   are named **estimated** because they are derived from the word timing, not from a phone
   acoustic model.
9. **Post-processing and quality report** — monotonic, clamped timestamps; line start/end
   derived from words; per-word and per-line confidence from CTC character probability, vocal
   energy under the word and word pacing. Lines under the threshold (default 55 %), with many
   interpolated words, or with words placed over silence are marked **for review** and listed
   in the quality report together with the overall confidence, high/medium/low section counts,
   unmatched words and long gaps in the vocal track that have no timed lyrics (energy heuristic).

### Accuracy notes and limits

- English with the default `wav2vec2-base-960h` model gets the best word boundaries.
- For other languages the app uses Whisper word timestamps + lyric mapping. Choose a matching
  alignment model in **Settings → AI & processing** if you have one (e.g. a multilingual wav2vec2
  fine-tune); the default English model is skipped for non-English audio with a visible note.
- CJK lyrics (Chinese/Japanese/Korean) are split per character for timing and skip the English
  wav2vec2 model.
- Very long sustained notes, screams, heavily processed vocals or lyrics that differ a lot from
  the recording reduce confidence — those lines are flagged. Use the editor to fix them.
- Heavily mumbled or slurred vocals (for example Playboi Carti style ad-libs) are hard for any
  speech model. The whole-song audio alignment still places most words in time, but the
  confidence score stays low on mumble rap, so many lines stay marked **for review** — listen to
  them and fix with the editor if needed. Vocal separation (Demucs) usually helps on dense rap mixes.
- **Extreme Mumble Rap Mode** (left panel toggle, or Settings → Processing preset) turns on the
  accuracy-first configuration: Demucs vocal separation, Whisper `medium` with the first words
  of your lyrics as a prompt and Silero VAD off (so quiet or mumbled vocal sounds are not
  skipped), the whole-song CTC aligner, the second-pass refinement model, and phoneme timing.
  It frees Whisper from GPU memory before the alignment models load. It is slower than standard
  mode (about 2–4 minutes for a 3-minute song on an RTX 3060), but uses the same local models
  and no paid service.
- Phoneme timestamps are **estimated** from word timing and dictionary pronunciation; they are
  not a phone-level acoustic model. Treat them as a guide, not exact measurements.
- TTML background vocals use the documented Apple Music / Spicy Lyrics `ttm:role="x-bg"`
  wrapper around timed word spans. The file is checked as valid XML, but it was not uploaded
  into the Spicy Lyrics Spotify extension here — test it in the Lyrics Manager first.
- Results depend on audio quality. A clean vocal (or Demucs separation) improves everything.

### Caching

A finished alignment is cached in `data/cache/` keyed by the audio file hash, the lyrics and the
relevant settings. Re-running the same project returns instantly with a **Cached** badge. Changing
audio, lyrics or model settings re-runs the pipeline. You can clear the cache in Settings.

---

## 4. Lyrics editor (optional)

Open with **Edit** after a sync. Everything autosaves (and `Ctrl+Z` / `Ctrl+Y` undo/redo).

- **Word timeline**: drag the handle between two words to move their shared boundary (arrow
  keys also work: 0.01 s per press, Shift = 0.1 s).
- **Re-align line**: run the CTC aligner again for the selected line only, on a short audio
  window, without re-running the whole pipeline. The old times are kept if the new candidate
  looks unreliable.
- **Loop** the selected line, and slow playback (0.5× / 0.75×) without changing pitch.
- See phoneme chips (with estimated times and source) and markers for ad-libs and words with
  no vocal energy under them.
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
| **JSON** | word | Full document: lines, words, confidence, phonemes, background flags, quality report, metadata |
| **SRT** | line | SubRip subtitles |
| **WebVTT** | word in cues | Inline `<hh:mm:ss.mmm>` word timestamps |
| **Plain text** | none | Lyrics only |

Validation blocks export only when there are no lyric lines at all. A line without a valid
start/end time is left out of timed formats (LRC, Enhanced LRC, TTML, SRT, WebVTT) and kept in
JSON and plain text; this is shown as a warning. Warnings (low-confidence lines, overlaps, lines
past the end) never block export. Re-run Auto Sync to time lines that were left out.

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

**Compatibility statement:** the export is well-formed XML and follows the published Spicy
Lyrics / Apple Music TTML rules, including `ttm:role="x-bg"` for background vocals. It was
**not** uploaded into the Spicy Lyrics Spotify extension during development, so test it locally
with **Lyrics Manager → Upload TTML** before submitting.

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
- **Processing preset**: Standard or Extreme Mumble Rap Mode.
- **Forced word alignment** toggle, alignment model choice, second-pass refinement model,
  phoneme timing toggle, and vocal separation model (`htdemucs` or slower `htdemucs_ft`).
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

- Audio, lyrics, alignment, exports and video rendering run locally and are never sent to a third party.
- Uploaded files are validated (extension, size, FFprobe audio stream) before use.
- The network is used only for local model downloads from Hugging Face (Whisper and wav2vec2
  weights) and, when you press **Find lyrics**, for the song query sent to lrclib.net and
  genius.com. Nothing is uploaded or sent unless you search.
- Deleting a project deletes its folder on disk and its database row.
- No API keys are stored because none are needed.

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
├─ start.bat                  start server + open browser (installed app / source run)
├─ installer/
│  ├─ LuminaSync.iss          Inno Setup installer definition
│  ├─ build_installer.cmd     builds the frontend + LuminaSync-Setup.exe
│  ├─ install_runtime.ps1     creates .venv and installs Python packages (first-time setup)
│  ├─ install_runtime.cmd     console wrapper used by the installer and start.bat
│  └─ assets/app.ico          app icon
├─ backend/
│  ├─ requirements.txt
│  └─ app/
│     ├─ main.py              FastAPI routes (projects, audio, jobs, exports, video, settings)
│     ├─ pipeline.py          orchestration: decode → separate → transcribe → map → forced align
│     ├─ aligner.py           lyric parsing, phonetic monotonic lyric↔transcript alignment, interpolation
│     ├─ forced_align.py      wav2vec2 CTC forced alignment (whole-song Viterbi, refinement pass, region re-align)
│     ├─ phonemes.py          CMU / rule-based phoneme lookup and estimated phoneme times
│     ├─ lyrics.py            LRCLIB and Genius lyrics search + fetch (public endpoints, no key)
│     ├─ exporters.py         LRC, Enhanced LRC, TTML, JSON, SRT, WebVTT, TXT + validation
│     ├─ video.py             Pillow frame renderer + FFmpeg encoder
│     ├─ jobs.py              background jobs, real progress, cancellation
│     ├─ audio.py             FFmpeg probing/decoding helpers
│     ├─ db.py                SQLite projects + settings
│     └─ config.py            paths, defaults, stage labels
├─ frontend/                  React + TypeScript + Vite + Tailwind + Framer Motion + WaveSurfer
│  └─ src/
│     ├─ components/          TopNav, LeftPanel, LyricsPreview, PlayerBar, EditorModal, ExportModal,
│     │                       VideoModal, LyricsSearchModal, ProgressModal, ProjectsView, SettingsView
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
- **Missing Demucs** — run the installer again (or `install_runtime.cmd` in the install folder);
  the package is listed in `backend\requirements.txt`.
