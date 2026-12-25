import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  CheckCircle2,
  FileText,
  Film,
  Flame,
  FolderOpen,
  ListMusic,
  Music2,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  UploadCloud,
  Wand2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, uploadAudio } from '../api'
import { useStudio } from '../store'
import { fmtBytes, fmtTime, pluralize } from '../lib/format'
import type { QualityReport as QualityReportData, RefinementInfo } from '../types'
import LyricsSearchModal from './LyricsSearchModal'
import { Field, Select, Spinner, Toggle } from './ui'

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'auto', label: 'Auto-detect' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'it', label: 'Italian' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'pl', label: 'Polish' },
  { value: 'nl', label: 'Dutch' },
  { value: 'sv', label: 'Swedish' },
  { value: 'ru', label: 'Russian' },
  { value: 'uk', label: 'Ukrainian' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'zh', label: 'Chinese' },
  { value: 'hi', label: 'Hindi' },
  { value: 'ar', label: 'Arabic' },
  { value: 'tr', label: 'Turkish' },
]

const MODELS = [
  { value: 'auto', label: 'Auto (from quality)' },
  { value: 'tiny', label: 'Whisper Tiny — fastest' },
  { value: 'base', label: 'Whisper Base — fast' },
  { value: 'small', label: 'Whisper Small — recommended' },
  { value: 'medium', label: 'Whisper Medium — high accuracy' },
  { value: 'large-v3', label: 'Whisper Large v3 — best accuracy' },
  { value: 'large-v3-turbo', label: 'Whisper Large v3 Turbo — fast + accurate' },
]

const ACCEPT = '.mp3,.wav,.flac,.m4a,.ogg,.aac,.opus,.aiff,.aif,.wma,.webm,audio/*'

export default function LeftPanel({
  onOpenExport,
  onOpenEditor,
  onOpenVideo,
}: {
  onOpenExport: () => void
  onOpenEditor: () => void
  onOpenVideo: () => void
}) {
  const { project, patchProject, openProject, settings, health, job, jobKind, startSync, toast, newProject, setView } = useStudio()
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved')
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadPct, setUploadPct] = useState(0)
  const [uploadName, setUploadName] = useState('')
  const [showSyncOpts, setShowSyncOpts] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const saveTimer = useRef<number | null>(null)
  const hydrated = useRef<string | null>(null)

  // AI options (initialised from global settings, overridable per session)
  const [model, setModel] = useState('auto')
  const [useGpu, setUseGpu] = useState(true)
  const [separation, setSeparation] = useState(false)
  const [language, setLanguage] = useState('en')
  const [forcedAlign, setForcedAlign] = useState(true)
  const [mumbleMode, setMumbleMode] = useState(false)

  useEffect(() => {
    if (settings) {
      setModel(settings.whisper_model === 'small' && settings.quality === 'balanced' ? 'auto' : settings.whisper_model)
      setUseGpu(settings.use_gpu)
      setSeparation(settings.vocal_separation)
      setLanguage(settings.language)
      setForcedAlign(settings.forced_alignment)
      setMumbleMode(settings.preset === 'extreme_mumble')
    }
    // only on first settings load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings !== null])

  useEffect(() => {
    if (!project) return
    if (hydrated.current !== project.id) {
      hydrated.current = project.id
      setName(project.name)
      setTitle(project.title)
      setArtist(project.artist)
      setLyrics(project.lyrics)
      setSaveState('saved')
      setShowSyncOpts(false)
    }
  }, [project])

  const scheduleSave = useCallback((patch: Record<string, unknown>) => {
    setSaveState('dirty')
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(async () => {
      setSaveState('saving')
      await patchProject(patch, { silent: true })
      setSaveState('saved')
    }, 650)
  }, [patchProject])

  // Autosave project meta when it differs (also after opening a project)
  useEffect(() => {
    if (!project) return
    const patch: Record<string, unknown> = {}
    if (name !== project.name) patch.name = name
    if (title !== project.title) patch.title = title
    if (artist !== project.artist) patch.artist = artist
    if (lyrics !== project.lyrics) patch.lyrics = lyrics
    if (Object.keys(patch).length === 0) return
    scheduleSave(patch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, title, artist, lyrics])

  // Flush pending save on unmount/project switch
  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    }
  }, [])

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/20 to-blue-500/20 text-accent-soft">
          <Sparkles className="h-7 w-7" />
        </div>
        <div>
          <p className="text-sm font-medium text-zinc-200">No project open</p>
          <p className="mt-1 text-xs text-zinc-500">Create a new project or open one from your library.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-primary" onClick={() => void newProject()}>
            New Project
          </button>
          <button className="btn-ghost" onClick={() => setView('projects')}>
            <FolderOpen className="h-4 w-4" /> Projects
          </button>
        </div>
      </div>
    )
  }

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return
    const okExt = /\.(mp3|wav|flac|m4a|ogg|aac|opus|aiff?|wma|webm)$/i.test(file.name)
    if (!okExt) {
      toast('Unsupported file. Use MP3, WAV, FLAC, M4A or OGG.', 'error')
      return
    }
    if (file.size > 600 * 1024 * 1024) {
      toast('File is larger than 600 MB.', 'error')
      return
    }
    setUploading(true)
    setUploadPct(0)
    setUploadName(file.name)
    try {
      await uploadAudio(project.id, file, setUploadPct)
      toast('Audio uploaded', 'success')
      await openProject(project.id)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Upload failed', 'error')
    } finally {
      setUploading(false)
    }
  }

  const syncing = job && jobKind === 'sync' && (job.status === 'running' || job.status === 'queued')
  const lines = lyrics.split('\n').filter((l) => l.trim())
  const wordCount = lines.reduce((a, l) => a + l.trim().split(/\s+/).length, 0)
  const res = project.result
  const canSync = project.has_audio && lyrics.trim().length > 0 && !syncing

  const runSync = () => {
    if (mumbleMode) {
      // Extreme Mumble Rap Mode: the server preset picks model, separation, two alignment
      // models and phoneme timing. Only language and GPU choice come from this panel.
      void startSync({ preset: 'extreme_mumble', language, use_gpu: useGpu })
      return
    }
    const overrides: Record<string, unknown> = {
      whisper_model: model,
      use_gpu: useGpu,
      vocal_separation: separation,
      language,
      forced_alignment: forcedAlign,
      preset: 'standard',
    }
    if (model !== 'auto' && settings) overrides.quality = settings.quality
    void startSync(overrides)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-5">
        {/* Project information */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="panel-title">Project</h2>
            <span className="flex items-center gap-1 text-[10px] text-zinc-500">
              {saveState === 'saved' ? (
                <>
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Saved
                </>
              ) : saveState === 'saving' ? (
                <>
                  <Spinner className="h-3 w-3" /> Saving
                </>
              ) : (
                'Editing…'
              )}
            </span>
          </div>
          <input
            className="input !text-[15px] !font-semibold"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name"
            aria-label="Project name"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song title" aria-label="Song title" />
            <input className="input" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" aria-label="Artist" />
          </div>
        </section>

        {/* Audio upload */}
        <section className="space-y-2.5">
          <h2 className="panel-title">Audio</h2>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              void handleFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          {uploading ? (
            <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-4">
              <div className="flex items-center gap-2 text-sm text-zinc-200">
                <Spinner className="h-4 w-4 text-accent-soft" />
                <span className="min-w-0 flex-1 truncate">{uploadName}</span>
                <span className="font-mono text-xs text-accent-soft">{uploadPct}%</span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500 transition-all" style={{ width: `${uploadPct}%` }} />
              </div>
            </div>
          ) : project.has_audio ? (
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                void handleFile(e.dataTransfer.files?.[0])
              }}
              className={`group flex items-center gap-3 rounded-2xl border p-3.5 transition ${
                dragOver ? 'border-accent/60 bg-accent/10' : 'border-white/[0.07] bg-white/[0.03]'
              }`}
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft">
                <Music2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-100" title={project.audio_original_name || ''}>
                  {project.audio_original_name || project.audio_file}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {fmtTime(project.duration || 0)} · {fmtBytes(project.audio_size || 0)}
                </p>
              </div>
              <button
                className="rounded-lg p-2 text-zinc-400 transition hover:bg-white/10 hover:text-white"
                title="Replace audio"
                onClick={() => fileInput.current?.click()}
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                void handleFile(e.dataTransfer.files?.[0])
              }}
              className={`flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed px-4 py-7 text-center transition ${
                dragOver ? 'border-accent/70 bg-accent/10' : 'border-white/[0.12] bg-white/[0.02] hover:border-accent/40 hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft">
                <UploadCloud className="h-5 w-5" />
              </span>
              <span className="text-sm font-medium text-zinc-200">Drop audio here or click to upload</span>
              <span className="text-[11px] text-zinc-500">MP3 · WAV · FLAC · M4A · OGG — up to 600 MB</span>
            </button>
          )}
        </section>

        {/* Lyrics */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="panel-title">Lyrics</h2>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-zinc-500">
                {pluralize(lines.length, 'line')} · {pluralize(wordCount, 'word')}
              </span>
              <button
                type="button"
                className="btn-ghost !px-2 !py-1 text-[11px]"
                onClick={() => setSearchOpen(true)}
                title="Search for the lyrics on LRCLIB and Genius"
              >
                <Search className="h-3.5 w-3.5" /> Find lyrics
              </button>
            </div>
          </div>
          <textarea
            className="input min-h-[190px] resize-y !leading-relaxed"
            value={lyrics}
            onChange={(e) => setLyrics(e.target.value)}
            placeholder={'Paste your plain lyrics here…\n\n[Verse 1]\nFirst line of the song\nSecond line of the song\n\n[Chorus]\n…'}
            spellCheck={false}
          />
          <p className="text-[11px] leading-relaxed text-zinc-500">
            Your lyrics stay exactly as written. Section headers like <span className="text-zinc-400">[Chorus]</span> are optional.
          </p>
        </section>

        {/* Extreme Mumble Rap Mode */}
        <section
          className={`relative overflow-hidden rounded-2xl border p-3.5 transition ${
            mumbleMode
              ? 'border-fuchsia-500/40 bg-gradient-to-br from-fuchsia-500/[0.14] via-violet-500/[0.08] to-amber-500/[0.06]'
              : 'border-white/[0.06] bg-white/[0.02]'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                mumbleMode ? 'bg-fuchsia-500/25 text-fuchsia-200' : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              <Flame className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <Toggle
                checked={mumbleMode}
                onChange={setMumbleMode}
                label="Extreme Mumble Rap Mode"
                description="For slurred, autotuned or whispered rap. Separates vocals, uses Whisper medium, aligns the whole song with two audio models, aligns ad-libs separately and adds phoneme timing. Slower, accuracy first."
              />
            </div>
          </div>
        </section>

        {/* Sync settings */}
        <section className="space-y-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3.5">
          <button className="flex w-full items-center justify-between" onClick={() => setShowSyncOpts((v) => !v)}>
            <span className="panel-title">Synchronization settings</span>
            <span className="text-[11px] text-zinc-500">{showSyncOpts ? 'Hide' : 'Show'}</span>
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <span className="chip border border-white/[0.06] bg-white/[0.03] text-zinc-400">
              <Wand2 className="h-3 w-3" /> {health?.gpu.cuda && useGpu ? 'GPU' : 'CPU'}
            </span>
            <span className="chip border border-white/[0.06] bg-white/[0.03] text-zinc-400">
              <AudioLines className="h-3 w-3" /> {forcedAlign ? 'Word alignment' : 'Basic timing'}
            </span>
          </div>
          <AnimatePresence initial={false}>
            {showSyncOpts && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="space-y-3.5 pt-1">
                  <Field label="AI model">
                    <Select value={model} onChange={setModel} options={MODELS} />
                  </Field>
                  <Field label="Language">
                    <Select value={language} onChange={setLanguage} options={LANGUAGES} />
                  </Field>
                  <Toggle
                    checked={useGpu && Boolean(health?.gpu.cuda)}
                    onChange={(v) => setUseGpu(v)}
                    disabled={!health?.gpu.cuda}
                    label="GPU acceleration"
                    description={
                      health?.gpu.cuda
                        ? `${health.gpu.device_name} · CUDA`
                        : health === null
                          ? 'Checking GPU…'
                          : 'No CUDA GPU found — CPU will be used'
                    }
                  />
                  <Toggle
                    checked={separation}
                    onChange={setSeparation}
                    disabled={!health?.demucs}
                    label="Vocal separation"
                    description={health?.demucs ? 'Demucs isolates vocals first. Slower, better on dense mixes and rap.' : 'Demucs is not installed. Run setup.bat.'}
                  />
                  <Toggle
                    checked={forcedAlign}
                    onChange={setForcedAlign}
                    label="Forced word alignment"
                    description="wav2vec2 refines every word boundary from the audio."
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Result actions */}
        {res && res.lines?.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="panel-title">Synchronized result</h2>
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3.5 text-xs text-zinc-400">
              <div className="flex flex-wrap gap-1.5">
                <span className="chip border border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                  {Math.round((res.meta.coverage ?? 0) * 100)}% words aligned
                </span>
                {res.meta.low_confidence_lines ? (
                  <span className="chip border border-amber-500/20 bg-amber-500/10 text-amber-300">
                    {pluralize(res.meta.low_confidence_lines, 'line')} to review
                  </span>
                ) : (
                  <span className="chip border border-white/10 bg-white/[0.04] text-zinc-400">No low-confidence lines</span>
                )}
                {res.meta.forced_alignment ? (
                  <span className="chip border border-violet-500/20 bg-violet-500/10 text-violet-300">Forced aligned</span>
                ) : (
                  <span className="chip border border-white/10 bg-white/[0.04] text-zinc-400">Transcript timing</span>
                )}
                {res.meta.cached && <span className="chip border border-sky-500/20 bg-sky-500/10 text-sky-300">Cached</span>}
                {res.meta.preset === 'extreme_mumble' && (
                  <span className="chip border border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-200">
                    <Flame className="h-3 w-3" /> Mumble rap mode
                  </span>
                )}
              </div>
              {res.meta.quality && <QualityReport quality={res.meta.quality} refinement={res.meta.refinement} />}
              <div className="mt-3 grid grid-cols-3 gap-2">
                <button className="btn-ghost !px-2 !py-2 text-xs" onClick={onOpenEditor}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </button>
                <button className="btn-ghost !px-2 !py-2 text-xs" onClick={onOpenExport}>
                  <FileText className="h-3.5 w-3.5" /> Export
                </button>
                <button className="btn-ghost !px-2 !py-2 text-xs" onClick={onOpenVideo}>
                  <Film className="h-3.5 w-3.5" /> Video
                </button>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Sticky Auto Sync footer */}
      <div className="shrink-0 space-y-2 border-t border-white/[0.06] bg-ink-950/60 px-4 py-4 backdrop-blur-xl sm:px-5">
        <motion.button
          whileHover={canSync ? { scale: 1.015 } : undefined}
          whileTap={canSync ? { scale: 0.985 } : undefined}
          disabled={!canSync}
          onClick={runSync}
          className="group relative flex w-full items-center justify-center gap-2.5 overflow-hidden rounded-2xl bg-gradient-to-r from-violet-500 via-purple-500 to-blue-500 px-5 py-4 text-[15px] font-semibold text-white shadow-glow transition-shadow hover:shadow-[0_0_60px_-8px_rgba(139,92,246,0.85)] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
        >
          <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
          {syncing ? (
            <>
              <Spinner className="h-5 w-5" /> Synchronizing…
            </>
          ) : (
            <>
              <Sparkles className="h-5 w-5" /> Auto Sync Lyrics
            </>
          )}
        </motion.button>
        {!project.has_audio ? (
          <p className="text-center text-[11px] text-zinc-500">Upload an audio file to start.</p>
        ) : !lyrics.trim() ? (
          <p className="text-center text-[11px] text-zinc-500">Paste the lyrics to start.</p>
        ) : (
          <p className="text-center text-[11px] text-zinc-500">
            Fully automatic — no tapping, no manual timing needed.
          </p>
        )}
        {job && jobKind === 'sync' && job.status === 'error' && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-200">
            <X className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{job.error}</span>
          </div>
        )}
        <button
          className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1 text-[11px] text-zinc-500 transition hover:text-zinc-300"
          onClick={() => setView('projects')}
        >
          <ListMusic className="h-3.5 w-3.5" /> All projects
        </button>
      </div>
            <LyricsSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        initialTitle={title}
        initialArtist={artist}
        onUse={(text, meta) => {
          setLyrics(text)
          if (!title.trim() && meta.title) setTitle(meta.title)
          if (!artist.trim() && meta.artist) setArtist(meta.artist)
        }}
      />
    </div>
  )

}

function QualityReport({ quality, refinement }: { quality?: QualityReportData; refinement?: RefinementInfo | null }) {
  if (!quality) return null
  const pct = Math.round((quality.overall_confidence ?? 0) * 100)
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-white/[0.06] bg-black/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-zinc-300">Alignment quality report</span>
        <span className="font-mono text-[11px] text-zinc-400">overall {pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-400 transition-all"
          style={{ width: `${Math.max(3, Math.min(100, pct))}%` }}
        />
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[10px] text-zinc-400">
        <span><span className="font-semibold text-emerald-300">{quality.high_sections}</span> high-confidence</span>
        <span><span className="font-semibold text-sky-300">{quality.medium_sections}</span> medium-confidence</span>
        <span><span className="font-semibold text-amber-300">{quality.low_sections}</span> low-confidence</span>
        <span><span className="font-semibold text-rose-300">{quality.unmatched_words}</span> unmatched words</span>
      </div>
      {quality.missing_vocal_sections?.length > 0 && (
        <div className="text-[10px] leading-relaxed text-zinc-400">
          <span className="font-medium text-zinc-300">Vocal activity without timed lyrics:</span>{' '}
          {quality.missing_vocal_sections.slice(0, 4).map((g, i) => (
            <span key={i} className="font-mono text-zinc-400">{i > 0 ? ', ' : ''}{fmtTime(g.start)}–{fmtTime(g.end)}</span>
          ))}
        </div>
      )}
      {quality.suspect_sections?.length > 0 && (
        <details className="text-[10px] text-zinc-400">
          <summary className="cursor-pointer select-none text-zinc-400 hover:text-zinc-200">
            Sections to check: {quality.suspect_sections.length}
          </summary>
          <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto pr-1">
            {quality.suspect_sections.slice(0, 8).map((s, i) => (
              <li key={i} className="rounded-lg bg-white/[0.03] px-2 py-1">
                <span className="font-mono text-zinc-300">L{s.line} · {fmtTime(s.start)}–{fmtTime(s.end)}</span>
                <span className="block truncate text-zinc-500">{s.text}</span>
                <span className="block text-amber-300/80">{s.reasons.join('; ')}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {refinement && (refinement.checked ?? 0) > 0 && (
        <p className="text-[10px] leading-relaxed text-zinc-500">
          Second-pass alignment model checked {refinement.checked} hard section{refinement.checked === 1 ? '' : 's'} and improved {refinement.improved}.
        </p>
      )}
      {quality.note && <p className="text-[10px] leading-relaxed text-zinc-600">{quality.note}</p>}
    </div>
  )
}
