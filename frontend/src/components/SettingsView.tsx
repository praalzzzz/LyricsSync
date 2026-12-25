import { motion } from 'framer-motion'
import {
  BrainCircuit,
  Check,
  Cpu,
  Database,
  Download,
  Eye,
  FileOutput,
  HardDrive,
  Info,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { fmtBytes } from '../lib/format'
import { useStudio } from '../store'
import type { StorageInfo } from '../types'
import { ColorField, ConflictChip, Field, Segmented, Select, Spinner, Toggle } from './ui'

const MODELS = [
  { value: 'auto', label: 'Auto (from processing quality)' },
  { value: 'tiny', label: 'Whisper Tiny — fastest, lowest accuracy' },
  { value: 'base', label: 'Whisper Base — fast' },
  { value: 'small', label: 'Whisper Small — recommended default' },
  { value: 'medium', label: 'Whisper Medium — high accuracy' },
  { value: 'large-v3', label: 'Whisper Large v3 — best accuracy (needs ~10 GB VRAM)' },
  { value: 'large-v3-turbo', label: 'Whisper Large v3 Turbo — fast + accurate' },
]

const ALIGN_MODELS = [
  { value: 'facebook/wav2vec2-base-960h', label: 'wav2vec2-base-960h — English, fast (≈360 MB)' },
  { value: 'facebook/wav2vec2-large-960h-lv60-self', label: 'wav2vec2-large-960h-lv60-self — English, more accurate (≈1.2 GB)' },
  { value: 'jonatasgrosman/wav2vec2-large-xlsr-53-english', label: 'xlsr-53-english — English, robust to accents (≈1.2 GB)' },
]

const LANGUAGES = [
  { value: 'en', label: 'English' }, { value: 'auto', label: 'Auto-detect' }, { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' }, { value: 'de', label: 'German' }, { value: 'it', label: 'Italian' },
  { value: 'pt', label: 'Portuguese' }, { value: 'pl', label: 'Polish' }, { value: 'nl', label: 'Dutch' },
  { value: 'sv', label: 'Swedish' }, { value: 'ru', label: 'Russian' }, { value: 'uk', label: 'Ukrainian' },
  { value: 'ja', label: 'Japanese' }, { value: 'ko', label: 'Korean' }, { value: 'zh', label: 'Chinese' },
  { value: 'hi', label: 'Hindi' }, { value: 'ar', label: 'Arabic' }, { value: 'tr', label: 'Turkish' },
]

const PRESETS = [
  { value: 'standard', label: 'Standard — balanced, faster' },
  { value: 'extreme_mumble', label: 'Extreme Mumble Rap Mode — accuracy first, slower' },
]

const REFINE_MODELS = [
  { value: '', label: 'Off — no second pass' },
  { value: 'facebook/wav2vec2-large-960h-lv60-self', label: 'wav2vec2-large-960h-lv60-self — English, strong second opinion (≈1.2 GB)' },
  { value: 'facebook/wav2vec2-base-960h', label: 'wav2vec2-base-960h — fast (≈360 MB)' },
  { value: 'jonatasgrosman/wav2vec2-large-xlsr-53-english', label: 'xlsr-53-english — robust to accents (≈1.2 GB)' },
]

const SEPARATE_MODELS = [
  { value: 'htdemucs', label: 'htdemucs — fast, good vocal isolation' },
  { value: 'htdemucs_ft', label: 'htdemucs_ft — fine-tuned, cleaner vocals, about 4× slower' },
]

const QUALITY = [
  { value: 'fast', label: 'Fast — Whisper Base' },
  { value: 'balanced', label: 'Balanced — Whisper Small' },
  { value: 'high', label: 'High — Whisper Medium' },
  { value: 'best', label: 'Best — Whisper Large v3' },
]

const FONTS = ['Inter', 'Segoe UI', 'Segoe UI Semibold', 'Segoe UI Black', 'Arial', 'Arial Bold', 'Georgia', 'Georgia Italic', 'Impact', 'Trebuchet MS', 'Verdana', 'Consolas', 'Bahnschrift']

const FORMATS = [
  { value: 'ttml', label: 'TTML — word-by-word (Spicy Lyrics / Apple Music)' },
  { value: 'lrc', label: 'LRC — line synced' },
  { value: 'elrc', label: 'Enhanced LRC — word synced' },
  { value: 'json', label: 'JSON — full timing data' },
  { value: 'srt', label: 'SRT subtitles' },
  { value: 'vtt', label: 'WebVTT' },
  { value: 'txt', label: 'Plain text' },
]

const STYLES = [
  { value: 'spicy', label: 'Spicy' }, { value: 'karaoke', label: 'Karaoke' }, { value: 'minimal', label: 'Minimal' }, { value: 'cinematic', label: 'Cinematic' },
]

export default function SettingsView() {
  const { settings, updateSettings, health, toast } = useStudio()
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [clearing, setClearing] = useState<string | null>(null)

  const loadStorage = useCallback(() => {
    api.getStorage().then(setStorage).catch(() => {})
  }, [])

  useEffect(() => {
    loadStorage()
  }, [loadStorage])

  if (!settings) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
        <Spinner className="mr-2 h-4 w-4" /> Loading settings…
      </div>
    )
  }

  const clear = async (what: string, label: string) => {
    setClearing(what)
    try {
      const res = await api.clearStorage(what)
      toast(`${label}: freed ${fmtBytes(res.freed)}`, 'success')
      loadStorage()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Cleanup failed', 'error')
    } finally {
      setClearing(null)
    }
  }

  const autoModel = { fast: 'base', balanced: 'small', high: 'medium', best: 'large-v3' }[settings.quality] || 'small'
  const modelValue = settings.whisper_model === 'small' && settings.quality === 'balanced' ? 'auto' : settings.whisper_model

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Studio <span className="gradient-text">settings</span>
            </h1>
            <p className="mt-1.5 text-sm text-zinc-400">Sensible defaults are ready. Change anything here and it saves automatically.</p>
          </div>
          <span className="chip border border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
            <Check className="h-3 w-3" /> Saved automatically
          </span>
        </div>

        <div className="mt-7 grid gap-5 lg:grid-cols-2">
          {/* AI & processing */}
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4 rounded-3xl border border-white/[0.07] bg-white/[0.03] p-5">
            <header className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft"><BrainCircuit className="h-4.5 w-4.5" /></span>
              <div>
                <h2 className="text-sm font-semibold text-white">AI & processing</h2>
                <p className="text-[11px] text-zinc-500">Local models only — nothing leaves your computer.</p>
              </div>
            </header>

            <Field
              label="Processing preset"
              hint="Extreme Mumble Rap Mode overrides the model, separation and alignment settings below for extremely slurred, autotuned or whispered rap."
            >
              <Select value={settings.preset || 'standard'} onChange={(v) => updateSettings({ preset: v })} options={PRESETS} />
            </Field>

            <Field label="AI model (Whisper for vocals + word timing)" hint={`Auto uses Whisper "${autoModel}" for the current quality setting.`}>
              <Select value={modelValue} onChange={(v) => updateSettings({ whisper_model: v })} options={MODELS} />
            </Field>

            <Field label="Processing quality" hint="Controls the Auto model choice. Forced alignment accuracy stays the same.">
              <Select value={settings.quality} onChange={(v) => updateSettings({ quality: v, whisper_model: 'auto' })} options={QUALITY} />
            </Field>

            <Field label="Alignment language">
              <Select value={settings.language} onChange={(v) => updateSettings({ language: v })} options={LANGUAGES} />
            </Field>

            <Toggle
              checked={settings.use_gpu && Boolean(health?.gpu.cuda)}
              disabled={!health?.gpu.cuda}
              onChange={(v) => updateSettings({ use_gpu: v })}
              label="GPU acceleration"
              description={
                health?.gpu.cuda
                  ? `${health.gpu.device_name} · ${health.gpu.vram_gb} GB VRAM · CUDA via PyTorch`
                  : health
                    ? 'No CUDA GPU detected — Intel/CPU fallback is used automatically'
                    : 'Checking hardware…'
              }
            />

            <Toggle
              checked={settings.vocal_separation}
              disabled={!health?.demucs}
              onChange={(v) => updateSettings({ vocal_separation: v })}
              label="Vocal separation (Demucs)"
              description={health?.demucs ? 'Separates vocals from the instrumental before transcription. Helps on dense mixes, rap and heavy production. Adds processing time.' : 'Demucs is not installed. Run setup.bat to install it.'}
            />

            <div className="space-y-2.5 rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
              <Toggle
                checked={settings.forced_alignment}
                onChange={(v) => updateSettings({ forced_alignment: v })}
                label="Forced word alignment (wav2vec2)"
                description="Refines each word boundary against the audio with a CTC phoneme model. Strongly recommended."
              />
              <Field label="Alignment model">
                <Select value={settings.align_model} onChange={(v) => updateSettings({ align_model: v })} options={ALIGN_MODELS} disabled={!settings.forced_alignment} />
              </Field>
              <Field
                label="Second-pass alignment model (hard sections)"
                hint="Suspicious lines are re-aligned with this model and the better result is kept. One extra pass."
              >
                <Select value={settings.refine_model || ''} onChange={(v) => updateSettings({ refine_model: v })} options={REFINE_MODELS} disabled={!settings.forced_alignment} />
              </Field>
              <Toggle
                checked={Boolean(settings.phonemes)}
                onChange={(v) => updateSettings({ phonemes: v })}
                label="Phoneme timing per word"
                description="Adds estimated phoneme start/end times (CMU dictionary or letter-to-sound fallback) to each aligned word, for example in JSON export."
              />
            </div>

            <Field label="Vocal separation model" hint="Used when Vocal separation is on.">
              <Select value={settings.separate_model || 'htdemucs'} onChange={(v) => updateSettings({ separate_model: v })} options={SEPARATE_MODELS} disabled={!health?.demucs} />
            </Field>

            <Field label={`Low-confidence threshold — ${Math.round(settings.low_confidence_threshold * 100)}%`} hint="Lines below this confidence are flagged for optional review.">
              <input type="range" min={0.2} max={0.9} step={0.05} value={settings.low_confidence_threshold} onChange={(e) => updateSettings({ low_confidence_threshold: parseFloat(e.target.value) })} className="w-full" />
            </Field>

            <div className="flex flex-wrap gap-1.5">
              <ConflictChip ok={Boolean(health?.ffmpeg)} label={health?.ffmpeg ? 'FFmpeg ready' : 'FFmpeg missing'} />
              <ConflictChip ok={Boolean(health?.gpu.cuda)} label={health?.gpu.cuda ? 'CUDA ready' : 'CPU fallback'} />
              <ConflictChip ok={Boolean(health?.demucs)} label={health?.demucs ? 'Demucs ready' : 'Demucs missing'} />
              <ConflictChip ok={Boolean(health?.gpu.ctranslate2)} label={health?.gpu.ctranslate2 ? 'CTranslate2 ready' : 'CTranslate2 missing'} />
            </div>
          </motion.section>

          {/* Defaults & preview */}
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="space-y-4 rounded-3xl border border-white/[0.07] bg-white/[0.03] p-5">
            <header className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft"><Eye className="h-4.5 w-4.5" /></span>
              <div>
                <h2 className="text-sm font-semibold text-white">Exports & lyrics preview</h2>
                <p className="text-[11px] text-zinc-500">Defaults for new exports and the live preview style.</p>
              </div>
            </header>

            <Field label="Default export format">
              <Select value={settings.default_export} onChange={(v) => updateSettings({ default_export: v })} options={FORMATS} />
            </Field>

            <Field label="Default lyrics animation">
              <Segmented value={settings.default_style} onChange={(v) => updateSettings({ default_style: v })} options={STYLES} />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Font family">
                <Select value={settings.font_family} onChange={(v) => updateSettings({ font_family: v })} options={FONTS.map((f) => ({ value: f, label: f }))} />
              </Field>
              <Field label="Text alignment">
                <Segmented value={settings.text_align} onChange={(v) => updateSettings({ text_align: v })} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
              </Field>
            </div>

            <Field label={`Font size — ${settings.font_size}px`}>
              <input type="range" min={24} max={96} step={2} value={settings.font_size} onChange={(e) => updateSettings({ font_size: parseInt(e.target.value, 10) })} className="w-full" />
            </Field>
            <Field label={`Line spacing — ${settings.line_spacing.toFixed(2)}`}>
              <input type="range" min={1.1} max={2.4} step={0.05} value={settings.line_spacing} onChange={(e) => updateSettings({ line_spacing: parseFloat(e.target.value) })} className="w-full" />
            </Field>
            <Field label={`Animation intensity — ${Math.round(settings.animation_intensity * 100)}%`}>
              <input type="range" min={0} max={2} step={0.1} value={settings.animation_intensity} onChange={(e) => updateSettings({ animation_intensity: parseFloat(e.target.value) })} className="w-full" />
            </Field>
            <Field label={`Glow intensity — ${Math.round(settings.glow * 100)}%`}>
              <input type="range" min={0} max={1.5} step={0.05} value={settings.glow} onChange={(e) => updateSettings({ glow: parseFloat(e.target.value) })} className="w-full" />
            </Field>
            <div className="grid gap-2 sm:grid-cols-2">
              <ColorField label="Text color" value={settings.text_color} onChange={(v) => updateSettings({ text_color: v })} />
              <ColorField label="Highlight color" value={settings.highlight_color} onChange={(v) => updateSettings({ highlight_color: v })} />
            </div>
            <Field label="Preview background">
              <Segmented
                value={settings.preview_bg}
                onChange={(v) => updateSettings({ preview_bg: v })}
                options={[{ value: 'aurora', label: 'Aurora' }, { value: 'violet', label: 'Violet' }, { value: 'mono', label: 'Mono' }]}
              />
            </Field>
          </motion.section>

          {/* Storage */}
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="space-y-4 rounded-3xl border border-white/[0.07] bg-white/[0.03] p-5 lg:col-span-2">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft"><HardDrive className="h-4.5 w-4.5" /></span>
                <div>
                  <h2 className="text-sm font-semibold text-white">Storage management</h2>
                  <p className="text-[11px] text-zinc-500">Local data folder — projects, audio, cached alignments and renders.</p>
                </div>
              </div>
              <button className="btn-ghost !py-2 !text-xs" onClick={loadStorage}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </header>

            {storage && (
              <>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Stat label="Total data" value={fmtBytes(storage.total)} icon={<Database className="h-4 w-4" />} />
                  <Stat label="Projects" value={String(storage.project_count)} icon={<Sparkles className="h-4 w-4" />} />
                  <Stat label="Alignment cache" value={fmtBytes(storage.cache)} icon={<Zap className="h-4 w-4" />} />
                  <Stat label="Database" value={fmtBytes(storage.db_size)} icon={<Database className="h-4 w-4" />} />
                </div>
                <p className="break-all rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-2.5 font-mono text-[11px] text-zinc-400">{storage.data_dir}</p>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <CleanButton label="Clear alignment cache" hint="Forces fresh AI processing next time" busy={clearing === 'cache'} onClick={() => void clear('cache', 'Cache')} />
                  <CleanButton label="Delete all video renders" hint="Frees the most space" busy={clearing === 'renders'} onClick={() => void clear('renders', 'Renders')} />
                  <CleanButton label="Delete separated vocals" hint="Demucs stems can be recreated" busy={clearing === 'separated'} onClick={() => void clear('separated', 'Separated stems')} />
                  <CleanButton label="Delete temp analysis WAVs" hint="Recreated on the next sync" busy={clearing === 'temp'} onClick={() => void clear('temp', 'Temp files')} />
                </div>

                {storage.projects.length > 0 && (
                  <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-zinc-500">
                        <tr>
                          <th className="px-3.5 py-2.5 font-medium">Project</th>
                          <th className="px-3.5 py-2.5 font-medium">Status</th>
                          <th className="px-3.5 py-2.5 text-right font-medium">Audio</th>
                          <th className="px-3.5 py-2.5 text-right font-medium">Renders</th>
                          <th className="px-3.5 py-2.5 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {storage.projects.map((p) => (
                          <tr key={p.id} className="text-zinc-300">
                            <td className="max-w-[240px] truncate px-3.5 py-2.5 font-medium text-zinc-200">{p.name}</td>
                            <td className="px-3.5 py-2.5 text-zinc-500">{p.status}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-400">{fmtBytes(p.audio_size)}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-400">{fmtBytes(p.renders_size)}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-zinc-300">{fmtBytes(p.size)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </motion.section>

          {/* Privacy + integrations */}
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="space-y-3 rounded-3xl border border-white/[0.07] bg-white/[0.03] p-5 lg:col-span-2">
            <header className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500/20 to-blue-500/20 text-emerald-300"><ShieldCheck className="h-4.5 w-4.5" /></span>
              <div>
                <h2 className="text-sm font-semibold text-white">Privacy & external services</h2>
                <p className="text-[11px] text-zinc-500">How your audio and lyrics are handled.</p>
              </div>
            </header>
            <div className="grid gap-3 text-xs leading-relaxed text-zinc-400 sm:grid-cols-2">
              <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <p>
                  <span className="font-medium text-zinc-200">Local by default.</span> Audio, lyrics, alignment and video rendering run on your computer. Nothing is uploaded to a third
                  party. The only network access is the one-time download of open-source AI models (Whisper and wav2vec2) from Hugging Face.
                </p>
              </div>
              <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                <p>
                  <span className="font-medium text-zinc-200">No Spicy Lyrics API key needed.</span> Spicy Lyrics has a developer API for existing community syncs, but its terms do not
                  allow exporting API data. This studio does its own alignment instead and exports Spicy-compatible TTML from your lyrics and audio. No external API keys are stored.
                </p>
              </div>
              <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
                <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-accent-soft" />
                <p>
                  <span className="font-medium text-zinc-200">Model cache.</span> Whisper and wav2vec2 models live in your Hugging Face cache folder and are reused on every run. The
                  first synchronization downloads the selected models.
                </p>
              </div>
              <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
                <FileOutput className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <p>
                  <span className="font-medium text-zinc-200">Delete anytime.</span> Deleting a project in the Projects view removes its database row, audio, analysis files, cached
                  results and rendered videos from disk.
                </p>
              </div>
            </div>
          </motion.section>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-black/20 p-3.5">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
        {icon} {label}
      </div>
      <div className="mt-1.5 text-lg font-semibold text-zinc-100">{value}</div>
    </div>
  )
}

function CleanButton({ label, hint, busy, onClick }: { label: string; hint: string; busy: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className="group flex items-start gap-2.5 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5 text-left transition hover:border-rose-500/30 hover:bg-rose-500/[0.05] disabled:opacity-50"
    >
      <span className="mt-0.5 text-zinc-500 transition group-hover:text-rose-300">{busy ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}</span>
      <span>
        <span className="block text-xs font-medium text-zinc-200">{label}</span>
        <span className="mt-0.5 block text-[10px] leading-relaxed text-zinc-500">{hint}</span>
      </span>
    </button>
  )
}
