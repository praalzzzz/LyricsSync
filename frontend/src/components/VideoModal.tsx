import { Download, Film, Image as ImageIcon, Loader2, Trash2, UploadCloud, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { fmtBytes, fmtDate } from '../lib/format'
import { useStudio } from '../store'
import type { RenderInfo } from '../types'
import { ColorField, Field, Modal, Segmented, Select, Spinner, Toggle } from './ui'

const FALLBACK_FONTS = ['Segoe UI', 'Segoe UI Semibold', 'Segoe UI Black', 'Arial', 'Arial Bold', 'Georgia', 'Georgia Italic', 'Impact', 'Trebuchet MS', 'Verdana', 'Consolas', 'Bahnschrift']

export default function VideoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, job, jobKind, startVideo, cancelJob, clearJob, toast, settings } = useStudio()
  const [fonts, setFonts] = useState<string[]>(FALLBACK_FONTS)
  const [resolution, setResolution] = useState('1080p')
  const [fps, setFps] = useState('30')
  const [aspect, setAspect] = useState('16:9')
  const [style, setStyle] = useState<string>(settings?.default_style || 'spicy')
  const [bgType, setBgType] = useState<'gradient' | 'color' | 'image' | 'video'>('gradient')
  const [bgColor1, setBgColor1] = useState('#0b0614')
  const [bgColor2, setBgColor2] = useState('#101a3a')
  const [bgImage, setBgImage] = useState<string | null>(null)
  const [bgVideo, setBgVideo] = useState<string | null>(null)
  const [assetUploading, setAssetUploading] = useState<'image' | 'video' | null>(null)
  const [assetPct, setAssetPct] = useState(0)
  const [fontFamily, setFontFamily] = useState('Segoe UI')
  const [fontSize, setFontSize] = useState(64)
  const [textColor, setTextColor] = useState('#ffffff')
  const [highlightColor, setHighlightColor] = useState(settings?.highlight_color || '#a78bfa')
  const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('center')
  const [glow, setGlow] = useState(0.6)
  const [includeAudio, setIncludeAudio] = useState(true)
  const [renders, setRenders] = useState<RenderInfo[]>([])
  const imgInput = useRef<HTMLInputElement>(null)
  const vidInput = useRef<HTMLInputElement>(null)
  const wasRunning = useRef(false)

  useEffect(() => {
    if (!open) return
    api.videoFonts().then((r) => setFonts(r.fonts)).catch(() => {})
    if (project) api.listRenders(project.id).then(setRenders).catch(() => {})
    clearJob()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const activeJob = job && jobKind === 'video' ? job : null
  const running = activeJob && (activeJob.status === 'running' || activeJob.status === 'queued')

  // Refresh renders when a render finishes
  useEffect(() => {
    if (activeJob?.status === 'done' && wasRunning.current) {
      wasRunning.current = false
      if (project) {
        api.listRenders(project.id).then(setRenders).catch(() => {})
      }
    }
    if (running) wasRunning.current = true
  }, [activeJob?.status, running, project])

  const uploadAsset = async (kind: 'image' | 'video', file: File | undefined) => {
    if (!file) return
    setAssetUploading(kind)
    setAssetPct(0)
    try {
      const res = await api.uploadVideoAsset(kind, file, setAssetPct)
      if (kind === 'image') setBgImage(res.name)
      else setBgVideo(res.name)
      toast(`${kind === 'image' ? 'Background image' : 'Background video'} ready`, 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Upload failed', 'error')
    } finally {
      setAssetUploading(null)
    }
  }

  const start = () => {
    void startVideo({
      resolution, fps: parseInt(fps, 10), aspect, style, bg_type: bgType, bg_color1: bgColor1, bg_color2: bgColor2,
      bg_image: bgImage, bg_video: bgVideo, font_family: fontFamily, font_size: fontSize, text_color: textColor,
      highlight_color: highlightColor, text_align: textAlign, glow, include_audio: includeAudio,
    })
  }

  const deleteRender = async (name: string) => {
    if (!project) return
    try {
      await api.deleteRender(project.id, name)
      setRenders((r) => r.filter((x) => x.file !== name))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Delete failed', 'error')
    }
  }

  const dims = aspect === '9:16' ? (resolution === '4k' ? '2160×3840' : '1080×1920') : aspect === '1:1' ? (resolution === '4k' ? '2160×2160' : '1080×1080') : resolution === '4k' ? '3840×2160' : '1920×1080'

  return (
    <Modal
      open={open}
      onClose={() => {
        clearJob()
        onClose()
      }}
      title="Render lyrics video"
      subtitle="Optional — uses the exact same timestamps as the live preview"
      icon={<Film className="h-5 w-5" />}
      size="lg"
      footer={
        <>
          {activeJob?.status === 'done' && typeof activeJob.result === 'object' && activeJob.result && (
            <a className="btn-ghost" href={(activeJob.result as { url: string }).url} download>
              <Download className="h-4 w-4" /> Download video
            </a>
          )}
          {running ? (
            <button className="btn-danger" onClick={() => void cancelJob()}>
              <X className="h-4 w-4" /> Cancel render
            </button>
          ) : (
            <button className="btn-primary" onClick={start} disabled={!project?.result}>
              <Film className="h-4 w-4" /> {activeJob?.status === 'done' ? 'Render another' : 'Start render'}
            </button>
          )}
        </>
      }
    >
      {!project?.result ? (
        <div className="py-10 text-center text-sm text-zinc-400">Synchronize the lyrics first, then render a video here.</div>
      ) : (
        <div className="space-y-5">
          {/* Job progress */}
          {activeJob && (
            <div
              className={`rounded-2xl border p-4 ${
                activeJob.status === 'error'
                  ? 'border-rose-500/25 bg-rose-500/[0.07]'
                  : activeJob.status === 'done'
                    ? 'border-emerald-500/25 bg-emerald-500/[0.07]'
                    : 'border-accent/25 bg-accent/[0.06]'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-zinc-100">
                  {running && <Spinner className="h-3.5 w-3.5 text-accent-soft" />}
                  {activeJob.status === 'done' ? 'Video ready' : activeJob.status === 'error' ? 'Render failed' : activeJob.status === 'cancelled' ? 'Render cancelled' : 'Rendering video'}
                </span>
                <span className="font-mono text-zinc-400">
                  {typeof activeJob.progress === 'number' && running ? `${Math.round(activeJob.progress)}%` : ''}
                </span>
              </div>
              {running && (
                <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500 transition-[width] duration-500" style={{ width: `${activeJob.progress ?? 0}%` }} />
                </div>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">
                {activeJob.status === 'error' ? activeJob.error : activeJob.message}
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Resolution">
              <Segmented value={resolution} onChange={setResolution} options={[{ value: '1080p', label: '1080p' }, { value: '4k', label: '4K' }]} />
            </Field>
            <Field label="Frame rate">
              <Segmented value={fps} onChange={setFps} options={[{ value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }]} />
            </Field>
            <Field label="Aspect ratio" hint={`Output size: ${dims}`}>
              <Segmented value={aspect} onChange={setAspect} options={[{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }]} />
            </Field>
            <Field label="Lyrics style">
              <Segmented value={style} onChange={setStyle} options={[{ value: 'spicy', label: 'Spicy' }, { value: 'karaoke', label: 'Karaoke' }, { value: 'minimal', label: 'Minimal' }, { value: 'cinematic', label: 'Cinematic' }]} />
            </Field>
          </div>

          <Field label="Background">
            <div className="space-y-3">
              <Segmented
                value={bgType}
                onChange={(v) => setBgType(v)}
                options={[
                  { value: 'gradient', label: 'Animated gradient' },
                  { value: 'color', label: 'Solid color' },
                  { value: 'image', label: 'Image' },
                  { value: 'video', label: 'Video' },
                ]}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <ColorField label="Background color 1" value={bgColor1} onChange={setBgColor1} />
                {bgType !== 'color' && <ColorField label="Background color 2" value={bgColor2} onChange={setBgColor2} />}
              </div>
              {bgType === 'image' && (
                <div className="flex items-center gap-2">
                  <input ref={imgInput} type="file" accept=".png,.jpg,.jpeg,.webp,.bmp" className="hidden" onChange={(e) => void uploadAsset('image', e.target.files?.[0])} />
                  <button className="btn-ghost !py-2 !text-xs" onClick={() => imgInput.current?.click()} disabled={assetUploading !== null}>
                    {assetUploading === 'image' ? <Spinner className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                    {assetUploading === 'image' ? `Uploading ${assetPct}%` : 'Upload background image'}
                  </button>
                  {bgImage && <span className="truncate text-[11px] text-emerald-300">✓ {bgImage}</span>}
                </div>
              )}
              {bgType === 'video' && (
                <div className="flex items-center gap-2">
                  <input ref={vidInput} type="file" accept=".mp4,.webm,.mov,.mkv" className="hidden" onChange={(e) => void uploadAsset('video', e.target.files?.[0])} />
                  <button className="btn-ghost !py-2 !text-xs" onClick={() => vidInput.current?.click()} disabled={assetUploading !== null}>
                    {assetUploading === 'video' ? <Spinner className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5" />}
                    {assetUploading === 'video' ? `Uploading ${assetPct}%` : 'Upload background video'}
                  </button>
                  {bgVideo && <span className="truncate text-[11px] text-emerald-300">✓ {bgVideo}</span>}
                </div>
              )}
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Font">
              <Select value={fontFamily} onChange={setFontFamily} options={fonts.map((f) => ({ value: f, label: f }))} />
            </Field>
            <Field label={`Font size — ${fontSize}px`}>
              <input type="range" min={36} max={120} step={2} value={fontSize} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} className="w-full" />
            </Field>
            <ColorField label="Text color" value={textColor} onChange={setTextColor} />
            <ColorField label="Highlight color" value={highlightColor} onChange={setHighlightColor} />
            <Field label="Alignment">
              <Segmented value={textAlign} onChange={(v) => setTextAlign(v)} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
            </Field>
            <Field label={`Glow — ${Math.round(glow * 100)}%`}>
              <input type="range" min={0} max={1.5} step={0.05} value={glow} onChange={(e) => setGlow(parseFloat(e.target.value))} className="w-full" />
            </Field>
          </div>

          <Toggle checked={includeAudio} onChange={setIncludeAudio} label="Include original audio" description="Encode the uploaded song as AAC audio in the MP4." />

          <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-500">
            Rendering is done frame by frame on your CPU with Pillow and encoded with FFmpeg (H.264 + AAC). A 1080p 30 fps render takes several minutes for a full song; 4K 60 fps is
            much slower. The render uses the current saved project timestamps — save edits in the editor first.
          </p>

          {/* Existing renders */}
          {renders.length > 0 && (
            <div>
              <h3 className="panel-title mb-2">Rendered videos</h3>
              <div className="space-y-1.5">
                {renders.map((r) => (
                  <div key={r.file} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                    <Film className="h-4 w-4 shrink-0 text-accent-soft" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-zinc-200">{r.width}×{r.height} · {r.fps} fps</p>
                      <p className="text-[10px] text-zinc-500">{fmtDate(r.mtime || 0)} · {fmtBytes(r.size)}</p>
                    </div>
                    <a href={r.url} target="_blank" rel="noreferrer" className="btn-ghost !px-2.5 !py-1.5 !text-xs">
                      Open
                    </a>
                    <a href={r.url} download className="btn-ghost !px-2.5 !py-1.5 !text-xs">
                      <Download className="h-3.5 w-3.5" />
                    </a>
                    <button className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-rose-500/10 hover:text-rose-300" onClick={() => void deleteRender(r.file)} title="Delete render">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
