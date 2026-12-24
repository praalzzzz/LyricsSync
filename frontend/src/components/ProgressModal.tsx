import { AlertTriangle, Check, Film, RefreshCw, Sparkles, X } from 'lucide-react'
import { useStudio } from '../store'
import { Modal, Spinner } from './ui'

const SYNC_STAGES: { keys: string[]; label: string; optional?: string }[] = [
  { keys: ['analyzing'], label: 'Analyzing audio' },
  { keys: ['separating'], label: 'Separating vocals', optional: 'separating' },
  { keys: ['transcribing'], label: 'Detecting vocal segments & transcribing' },
  { keys: ['detecting'], label: 'Reading vocal structure' },
  { keys: ['aligning'], label: 'Aligning lyrics' },
  { keys: ['refining'], label: 'Generating word timestamps', optional: 'refining' },
  { keys: ['finalizing'], label: 'Finalizing synchronization' },
  { keys: ['complete'], label: 'Complete' },
]

function stageState(stageKey: string, job: { stage: string; status: string; stages_done: string[] }): 'done' | 'active' | 'pending' | 'error' {
  if (job.status === 'done') return 'done'
  const order = SYNC_STAGES.findIndex((s) => s.keys.includes(stageKey))
  const cur = SYNC_STAGES.findIndex((s) => s.keys.includes(job.stage))
  if (job.stages_done.includes(stageKey) || (order >= 0 && cur >= 0 && order < cur)) return 'done'
  if (stageKey === job.stage) return job.status === 'error' ? 'error' : 'active'
  return 'pending'
}

export default function ProgressModal() {
  const { job, jobKind, clearJob, cancelJob, startSync, project } = useStudio()
  if (!job || !project) return null
  const isVideo = jobKind === 'video'
  const running = job.status === 'running' || job.status === 'queued'
  const failed = job.status === 'error'
  const cancelled = job.status === 'cancelled'
  const done = job.status === 'done'
  if (!isVideo && cancelled) return null
  if (failed && !isVideo) {
    // Inline error also appears in the left panel; modal shows retry/close
  }

  const stages = (() => {
    if (isVideo) return []
    const sepOn = Boolean(job.stages_done?.includes('separating') || job.stage === 'separating' || (job.message || '').toLowerCase().includes('demucs'))
    const refineOn = Boolean(job.stages_done?.includes('refining') || job.stage === 'refining' || job.stages_done?.includes('complete'))
    return SYNC_STAGES.filter((s) => {
      if (s.optional === 'separating' && !sepOn) return false
      if (s.optional === 'refining') {
        const meta = project?.result?.meta
        // hide the forced-alignment stage if it was skipped (shown as done only when it actually ran)
        if (done && meta && meta.forced_alignment === false) return false
        if (!done && !refineOn) return false
      }
      return true
    })
  })()

  const pct = job.progress
  const indeterminate = pct === null || pct === undefined

  return (
    <Modal
      open
      onClose={() => {
        if (!running) clearJob()
      }}
      closeOnBackdrop={!running}
      title={isVideo ? (done ? 'Video ready' : failed ? 'Video render failed' : 'Rendering lyrics video') : done ? 'Synchronization complete' : failed ? 'Synchronization failed' : 'Synchronizing lyrics'}
      subtitle={isVideo ? `${project.title || project.name}` : `${project.title || project.name}${project.artist ? ' — ' + project.artist : ''}`}
      icon={isVideo ? <Film className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
      size="md"
      footer={
        running ? (
          <button className="btn-danger" onClick={() => void cancelJob()}>
            <X className="h-4 w-4" /> Cancel
          </button>
        ) : failed ? (
          <>
            <button className="btn-ghost" onClick={clearJob}>
              Close
            </button>
            {!isVideo && (
              <button className="btn-primary" onClick={() => void startSync()}>
                <RefreshCw className="h-4 w-4" /> Retry
              </button>
            )}
          </>
        ) : (
          <button className="btn-primary" onClick={clearJob}>
            {isVideo ? 'Done' : 'View lyrics'}
          </button>
        )
      }
    >
      <div className="space-y-5">
        {/* Progress bar */}
        <div>
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 font-medium text-zinc-200">
              {running && <Spinner className="h-3.5 w-3.5 text-accent-soft" />}
              {done ? 'Complete' : failed ? 'Stopped' : job.stage_label || job.stage}
            </span>
            <span className="font-mono text-zinc-400">{done ? '100%' : !indeterminate ? `${Math.round(pct as number)}%` : 'working…'}</span>
          </div>
          <div className="relative h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
            {indeterminate && running ? (
              <div className="absolute inset-y-0 w-1/3 animate-shimmer rounded-full bg-gradient-to-r from-violet-500/60 via-purple-400 to-blue-400/70" />
            ) : (
              <div
                className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                  failed ? 'bg-rose-500' : 'bg-gradient-to-r from-violet-500 via-purple-500 to-blue-500'
                }`}
                style={{ width: `${done ? 100 : failed ? Math.max(4, (pct as number) || 0) : Math.max(2, (pct as number) || 0)}%` }}
              />
            )}
          </div>
          {job.message && <p className="mt-2.5 text-xs leading-relaxed text-zinc-400">{job.message}</p>}
        </div>

        {/* Error */}
        {(failed || cancelled) && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/25 bg-rose-500/[0.08] p-3.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="min-w-0">
              <p className="font-medium">{cancelled ? 'Job cancelled' : 'Something went wrong'}</p>
              <p className="mt-1 break-words text-xs leading-relaxed text-rose-200/80">
                {cancelled ? 'No changes were saved. You can start again at any time.' : job.error || 'Unknown error'}
              </p>
            </div>
          </div>
        )}

        {/* Stage list */}
        {!isVideo && (
          <ol className="space-y-1">
            {stages.map((st) => {
              const state = stageState(st.keys[0], job)
              return (
                <li
                  key={st.keys[0]}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${
                    state === 'active'
                      ? 'bg-accent/[0.08] text-white'
                      : state === 'done'
                        ? 'text-zinc-300'
                        : state === 'error'
                          ? 'bg-rose-500/10 text-rose-200'
                          : 'text-zinc-600'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                      state === 'done'
                        ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                        : state === 'active'
                          ? 'border-accent/50 bg-accent/20 text-accent-soft'
                          : state === 'error'
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : 'border-white/10 text-zinc-600'
                    }`}
                  >
                    {state === 'done' ? <Check className="h-3 w-3" /> : state === 'active' ? <Spinner className="h-3 w-3" /> : state === 'error' ? <X className="h-3 w-3" /> : '•'}
                  </span>
                  <span className="flex-1">{st.label}</span>
                  {state === 'active' && pct !== null && pct !== undefined && (
                    <span className="font-mono text-[11px] text-accent-soft">{Math.round(pct)}%</span>
                  )}
                </li>
              )
            })}
          </ol>
        )}

        {isVideo && running && (
          <p className="text-xs leading-relaxed text-zinc-500">
            Frames are rendered locally with the same timestamps as the preview and encoded with FFmpeg. Keep this window open — rendering runs in the background.
          </p>
        )}

        {!isVideo && running && (
          <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-500">
            All processing happens locally on your computer. The first run downloads the selected Whisper model and the wav2vec2 alignment model; later runs reuse them.
          </p>
        )}
      </div>
    </Modal>
  )
}
