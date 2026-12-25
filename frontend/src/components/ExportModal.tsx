import { AlertTriangle, Check, CheckCircle2, Clipboard, Download, FileCode2, FileJson, FileText, Info, Loader2, Subtitles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, copyText, downloadText } from '../api'
import { fmtBytes } from '../lib/format'
import { useStudio } from '../store'
import type { ExportFormat, ExportResult } from '../types'
import { Modal, Spinner, Toggle } from './ui'

const FORMAT_ICONS: Record<string, React.ReactNode> = {
  lrc: <FileText className="h-4 w-4" />,
  elrc: <FileText className="h-4 w-4" />,
  ttml: <Subtitles className="h-4 w-4" />,
  'ttml-line': <Subtitles className="h-4 w-4" />,
  json: <FileJson className="h-4 w-4" />,
  srt: <FileCode2 className="h-4 w-4" />,
  vtt: <FileCode2 className="h-4 w-4" />,
  txt: <FileText className="h-4 w-4" />,
}

const FORMAT_NOTES: Record<string, string> = {
  lrc: 'Line-by-line timestamps with [mm:ss.xx] tags. Works in most players and car systems.',
  elrc: 'Enhanced LRC with a timestamp before every word inside the line. Word timing preserved.',
  ttml: 'Word-by-word Apple Music / Spicy Lyrics TTML structure (itunes:timing="Word", timed <span> words). Valid XML.',
  'ttml-line': 'Same TTML structure with line-level timing only (itunes:timing="Line").',
  json: 'Complete structured data: lines, words, confidence scores and metadata.',
  srt: 'SubRip subtitles with line-level cues.',
  vtt: 'WebVTT subtitles with cues and inline word timestamps.',
  txt: 'Plain text lyrics without timing.',
}

export default function ExportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, settings, toast } = useStudio()
  const [formats, setFormats] = useState<ExportFormat[]>([])
  const [format, setFormat] = useState(settings?.default_export || 'ttml')
  const [result, setResult] = useState<ExportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [includeAdlibs, setIncludeAdlibs] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const reqId = useRef(0)

  useEffect(() => {
    if (settings?.default_export) setFormat(settings.default_export)
  }, [settings?.default_export])

  useEffect(() => {
    if (!open) return
    api
      .exportFormats()
      .then((f) => setFormats(f))
      .catch(() => {
        setFormats(
          [
            { id: 'lrc', label: 'LRC (line synced)', ext: 'lrc', mime: 'text/plain', timed: true, word_timing: false },
            { id: 'elrc', label: 'Enhanced LRC (word synced)', ext: 'lrc', mime: 'text/plain', timed: true, word_timing: true },
            { id: 'ttml', label: 'TTML (Spicy Lyrics / Apple Music word timing)', ext: 'ttml', mime: 'application/ttml+xml', timed: true, word_timing: true },
            { id: 'ttml-line', label: 'TTML (line timing)', ext: 'ttml', mime: 'application/ttml+xml', timed: true, word_timing: false },
            { id: 'json', label: 'JSON (full timing data)', ext: 'json', mime: 'application/json', timed: true, word_timing: true },
            { id: 'srt', label: 'SRT subtitles (line synced)', ext: 'srt', mime: 'application/x-subrip', timed: true, word_timing: false },
            { id: 'vtt', label: 'WebVTT', ext: 'vtt', mime: 'text/vtt', timed: true, word_timing: true },
            { id: 'txt', label: 'Plain text', ext: 'txt', mime: 'text/plain', timed: false, word_timing: false },
          ],
        )
      })
  }, [open])

  // Generate preview when format or result changes
  useEffect(() => {
    if (!open || !project?.result) return
    const id = ++reqId.current
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.exportLyrics(format, project.result!, includeAdlibs)
        if (id === reqId.current) {
          setResult(res)
          setLoading(false)
        }
      } catch (e) {
        if (id === reqId.current) {
          setResult(null)
          setError(e instanceof Error ? e.message : 'Export failed')
          setLoading(false)
        }
      }
    }, 150)
    return () => window.clearTimeout(timer)
  }, [open, format, project?.result, includeAdlibs])

  const current = useMemo(() => formats.find((f) => f.id === format), [formats, format])
  const previewText = useMemo(() => {
    if (!result) return ''
    const max = 6000
    return result.content.length > max ? result.content.slice(0, max) + `\n… (${result.content.length - max} more characters)` : result.content
  }, [result])

  const canExport = Boolean(result && result.valid && !loading)

  const doDownload = () => {
    if (!result || !result.valid) return
    downloadText(result.filename, result.content, result.mime)
    toast(`Downloaded ${result.filename}`, 'success')
  }

  const doCopy = async () => {
    if (!result || !result.valid) return
    const ok = await copyText(result.content)
    toast(ok ? 'Copied to clipboard' : 'Could not access the clipboard', ok ? 'success' : 'error')
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export synchronized lyrics"
      subtitle={project?.result ? `${project.result.lines.length} lines · word timing is kept wherever the format supports it` : 'Run Auto Sync first'}
      icon={<Download className="h-5 w-5" />}
      size="xl"
      footer={
        <>
          <span className="mr-auto hidden text-[11px] text-zinc-500 sm:block">
            {result ? `${result.filename} · ${fmtBytes(new Blob([result.content]).size)}` : ''}
          </span>
          <button className="btn-ghost" onClick={() => void doCopy()} disabled={!canExport}>
            <Clipboard className="h-4 w-4" /> Copy
          </button>
          <button className="btn-primary" onClick={doDownload} disabled={!canExport}>
            <Download className="h-4 w-4" /> Download {current ? `.${current.ext}` : ''}
          </button>
        </>
      }
    >
      {!project?.result ? (
        <div className="py-10 text-center text-sm text-zinc-400">
          Synchronize the lyrics first, then export them in any format.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
          {/* Format list */}
          <div className="space-y-1.5">
            {formats.map((f) => (
              <button
                key={f.id}
                onClick={() => setFormat(f.id)}
                className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                  format === f.id
                    ? 'border-accent/40 bg-accent/[0.1] text-white'
                    : 'border-white/[0.06] bg-white/[0.02] text-zinc-300 hover:border-white/[0.14] hover:bg-white/[0.04]'
                }`}
              >
                <span className={`mt-0.5 ${format === f.id ? 'text-accent-soft' : 'text-zinc-500'}`}>{FORMAT_ICONS[f.id] || <FileText className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                    {f.label}
                    {f.word_timing && (
                      <span className="chip border border-violet-500/25 bg-violet-500/10 !px-1.5 !py-0 !text-[9px] text-violet-300">word</span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">{FORMAT_NOTES[f.id] || ''}</span>
                </span>
              </button>
            ))}
          </div>

          {/* Preview + validation */}
          <div className="min-w-0 space-y-3">
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <Toggle
                checked={includeAdlibs}
                onChange={setIncludeAdlibs}
                label="Include ad-libs / background vocals"
                description={'Parenthetical words like (Yeah) are marked as background vocals (TTML ttm:role="x-bg"). Turn off to export the main lyrics only. JSON always keeps everything.'}
              />
            </div>
            {/* Validation */}
            <div>
              {loading ? (
                <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-xs text-zinc-400">
                  <Spinner className="h-3.5 w-3.5" /> Building export preview…
                </div>
              ) : error ? (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
                </div>
              ) : result ? (
                <div className="space-y-1.5">
                  <div
                    className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                      result.errors.length
                        ? 'border-rose-500/25 bg-rose-500/10 text-rose-200'
                        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
                    }`}
                  >
                    {result.errors.length ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                    {result.errors.length
                      ? `Cannot export: ${result.errors.length} validation problem${result.errors.length > 1 ? 's' : ''}`
                      : 'Validation passed — timing data is valid and ready to export'}
                  </div>
                  {result.errors.map((e, i) => (
                    <p key={i} className="flex items-start gap-2 rounded-lg bg-rose-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-rose-200">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {e}
                    </p>
                  ))}
                  {result.warnings.map((w, i) => (
                    <p key={i} className="flex items-start gap-2 rounded-lg bg-amber-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                      <Info className="mt-0.5 h-3 w-3 shrink-0" /> {w}
                    </p>
                  ))}
                  {!result.supports_word_timing && (
                    <p className="flex items-start gap-2 rounded-lg bg-sky-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-sky-200">
                      <Info className="mt-0.5 h-3 w-3 shrink-0" /> This format stores line timing only. Choose TTML, Enhanced LRC or JSON to keep word-by-word timing.
                    </p>
                  )}
                </div>
              ) : null}
            </div>

            {/* Preview */}
            <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-black/40">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2">
                <span className="flex items-center gap-2 text-[11px] font-medium text-zinc-400">
                  {FORMAT_ICONS[format]} Export preview
                </span>
                <span className="font-mono text-[10px] text-zinc-600">{current ? `${result?.filename || ''}` : ''}</span>
              </div>
              <pre className="max-h-[44vh] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[11px] leading-relaxed text-zinc-300">
                {loading && !result ? 'Generating…' : previewText || 'Nothing to preview'}
              </pre>
            </div>
            {format.startsWith('ttml') && (
              <p className="text-[11px] leading-relaxed text-zinc-500">
                TTML export follows the format documented by Spicy Lyrics / Apple Music: <span className="font-mono text-zinc-400">itunes:timing="Word"</span>, metadata agents,
                a <span className="font-mono text-zinc-400">&lt;p&gt;</span> per line with <span className="font-mono text-zinc-400">itunes:key</span> and timed{' '}
                <span className="font-mono text-zinc-400">&lt;span&gt;</span> words. Converted files keep all word timestamps. Spicy Lyrics compatibility was not tested in the Spotify
                extension itself here — test the file in the Lyrics Manager upload before submitting.
              </p>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
