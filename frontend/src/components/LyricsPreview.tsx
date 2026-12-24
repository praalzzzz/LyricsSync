import { motion } from 'framer-motion'
import { Maximize2, Minimize2, MousePointerClick, Sparkles } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { engine } from '../audioEngine'
import { clamp } from '../lib/format'
import { useStudio } from '../store'
import type { LyricLine, PreviewStyle, Settings, Word } from '../types'
import { Segmented } from './ui'

const FONT_STACKS: Record<string, string> = {
  Inter: "'Inter', 'Segoe UI', system-ui, sans-serif",
  'Segoe UI': "'Segoe UI', system-ui, sans-serif",
  'Segoe UI Semibold': "'Segoe UI Semibold', 'Segoe UI', system-ui, sans-serif",
  'Segoe UI Black': "'Segoe UI Black', 'Segoe UI', system-ui, sans-serif",
  Arial: 'Arial, Helvetica, sans-serif',
  'Arial Bold': "'Arial Bold', Arial, sans-serif",
  Georgia: 'Georgia, serif',
  'Georgia Italic': "Georgia, 'Times New Roman', serif",
  Impact: 'Impact, Haettenschweiler, sans-serif',
  'Trebuchet MS': "'Trebuchet MS', sans-serif",
  Verdana: 'Verdana, Geneva, sans-serif',
  Consolas: 'Consolas, monospace',
  Bahnschrift: "Bahnschrift, 'Segoe UI', sans-serif",
}

function hexToRgba(hex: string, alpha: number): string {
  let c = (hex || '#a78bfa').replace('#', '')
  if (c.length === 3) c = c.split('').map((x) => x + x).join('')
  const n = parseInt(c, 16)
  if (isNaN(n)) return `rgba(167,139,250,${alpha})`
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}

function findActiveLine(lines: LyricLine[], t: number): number {
  if (!lines.length) return -1
  if (t < lines[0].start - 0.15) return -1
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].start <= t + 0.06) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

interface LineProps {
  line: LyricLine
  index: number
  active: boolean
  distance: number
  time: number
  style: PreviewStyle
  settings: Settings
  registerRef: (index: number, el: HTMLButtonElement | null) => void
  onSeek: (line: LyricLine) => void
}

const LineView = memo(function LineView({ line, index, active, distance, time, style, settings, registerRef, onSeek }: LineProps) {
  const intensity = clamp(settings.animation_intensity ?? 1, 0, 2)
  const transitionMs = Math.round(420 * intensity)
  const inactiveOpacity = active ? 1 : distance === 1 ? 0.4 : distance === 2 ? 0.22 : 0.12
  const inactiveBlur = style === 'cinematic' && !active ? Math.min(2.4, 0.6 + distance * 0.4) : 0
  const activeScale = active ? 1 : 0.94
  const isKaraoke = style === 'karaoke'
  const glow = clamp(settings.glow ?? 0.6, 0, 1.5) * (style === 'minimal' ? 0 : 1)
  const hi = settings.highlight_color || '#a78bfa'
  const text = settings.text_color || '#f4f4f5'

  const lineWords = line.words?.length ? line.words : [{ text: line.text, start: line.start, end: line.end, confidence: 1 }]

  return (
    <button
      ref={(el) => registerRef(index, el)}
      type="button"
      onClick={() => onSeek(line)}
      className="group block w-full cursor-pointer select-none px-4 py-2 text-left outline-none sm:px-8"
      style={{
        textAlign: settings.text_align || 'center',
        opacity: active ? 1 : inactiveOpacity,
        filter: inactiveBlur ? `blur(${inactiveBlur}px)` : undefined,
        transform: `scale(${activeScale})`,
        transformOrigin: settings.text_align === 'left' ? 'left center' : settings.text_align === 'right' ? 'right center' : 'center center',
        transition: intensity > 0 ? `opacity ${transitionMs}ms ease, transform ${transitionMs}ms cubic-bezier(.2,.7,.2,1), filter ${transitionMs}ms ease` : 'none',
        lineHeight: settings.line_spacing || 1.5,
      }}
    >
      {line.section && active && (
        <span
          className="mb-1.5 block text-[0.42em] font-semibold uppercase tracking-[0.22em] text-violet-300/70"
          style={{ textAlign: settings.text_align || 'center' }}
        >
          {line.section}
        </span>
      )}
      <span
        className="inline"
        style={{
          fontSize: active ? '1em' : style === 'cinematic' ? '0.92em' : '0.86em',
          fontWeight: active ? (style === 'minimal' ? 600 : 700) : 600,
          letterSpacing: style === 'cinematic' ? '-0.01em' : '-0.005em',
          transition: intensity > 0 ? `font-size ${transitionMs}ms ease` : 'none',
        }}
      >
        {lineWords.map((w: Word, wi: number) => {
          const ws = w.start
          const we = Math.max(w.end, ws + 0.01)
          const past = active && time >= we
          const current = active && time >= ws && time < we
          const progress = !active ? 0 : past ? 1 : current ? clamp((time - ws) / (we - ws), 0, 1) : 0
          const key = `${index}-${wi}`

          if (!active) {
            const upcoming = time < ws
            return (
              <span key={key} style={{ color: text, opacity: upcoming ? 1 : 0.92 }}>
                {w.text}{' '}
              </span>
            )
          }

          if (isKaraoke) {
            const p = Math.round(progress * 1000) / 10
            const fillStyle: CSSProperties =
              progress <= 0
                ? { color: text, opacity: 0.62 }
                : progress >= 1
                  ? { color: hi }
                  : {
                      backgroundImage: `linear-gradient(90deg, ${hi} 0%, ${hi} ${p}%, ${text} ${p}%, ${text} 100%)`,
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      color: 'transparent',
                      WebkitTextFillColor: 'transparent',
                      opacity: 0.95,
                    }
            return (
              <span key={key} style={fillStyle}>
                {w.text}{' '}
              </span>
            )
          }

          // Spicy / Minimal / Cinematic
          let color = text
          let opacity = 0.62
          let textShadow: string | undefined
          let scale = 1
          let className = ''
          if (past) {
            color = hi
            opacity = style === 'minimal' ? 0.72 : 0.95
            if (glow > 0.02 && style !== 'minimal') textShadow = `0 0 ${10 * glow}px ${hexToRgba(hi, 0.45 * glow)}`
          } else if (current) {
            color = style === 'minimal' ? '#ffffff' : hi
            opacity = 1
            scale = style === 'cinematic' ? 1.08 : style === 'minimal' ? 1.02 : 1.05
            if (glow > 0.02) {
              textShadow = `0 0 ${16 * glow}px ${hexToRgba(hi, 0.85)}, 0 0 ${38 * glow}px ${hexToRgba(hi, 0.45)}`
              if (style === 'spicy') className = 'lyric-word-active'
            }
          }
          return (
            <span
              key={key}
              className={`inline-block ${className}`}
              style={{
                color,
                opacity,
                textShadow,
                transform: `scale(${scale})`,
                transition: intensity > 0 ? `color 120ms linear, opacity 160ms linear, transform 180ms ease, text-shadow 200ms ease` : 'none',
                willChange: current ? 'transform, text-shadow' : undefined,
              }}
            >
              {w.text}{' '}
            </span>
          )
        })}
      </span>
    </button>
  )
})

const STYLE_OPTIONS: { value: PreviewStyle; label: string }[] = [
  { value: 'spicy', label: 'Spicy' },
  { value: 'karaoke', label: 'Karaoke' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'cinematic', label: 'Cinematic' },
]

export default function LyricsPreview({
  style,
  onStyleChange,
  fullscreen,
  onToggleFullscreen,
}: {
  style: PreviewStyle
  onStyleChange: (s: PreviewStyle) => void
  fullscreen: boolean
  onToggleFullscreen: () => void
}) {
  const { project, settings } = useStudio()
  const result = project?.result || null
  const lines = useMemo(() => result?.lines || [], [result])
  const [activeIdx, setActiveIdx] = useState(-1)
  const [time, setTime] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const userScrolling = useRef(false)
  const scrollTimeout = useRef<number | null>(null)

  const registerRef = useCallback((index: number, el: HTMLButtonElement | null) => {
    if (el) lineRefs.current.set(index, el)
    else lineRefs.current.delete(index)
  }, [])

  // Reset when the result changes
  useEffect(() => {
    lineRefs.current.clear()
    setActiveIdx(-1)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [result])

  // Single clock loop driven by the real audio clock
  useEffect(() => {
    let raf = 0
    let lastIdx = -2
    let lastTime = -1
    const loop = () => {
      const t = engine.getTime()
      const idx = findActiveLine(lines, t)
      if (idx !== lastIdx) {
        lastIdx = idx
        setActiveIdx(idx)
      }
      if (Math.abs(t - lastTime) > 0.006) {
        lastTime = t
        setTime(t)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [lines])

  // Auto-scroll the active line to the focal point
  useEffect(() => {
    if (activeIdx < 0) return
    const cont = scrollRef.current
    const el = lineRefs.current.get(activeIdx)
    if (!cont || !el) return
    const contRect = cont.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const focal = cont.clientHeight * (fullscreen ? 0.46 : 0.42)
    const target = cont.scrollTop + (elRect.top - contRect.top) - focal + elRect.height / 2
    cont.scrollTo({ top: Math.max(0, target), behavior: 'smooth' })
  }, [activeIdx, fullscreen])

  const onSeek = useCallback((line: LyricLine) => {
    engine.seek(line.start)
    setActiveIdx(findActiveLine(lines, line.start))
  }, [lines])

  // Pause auto-scroll briefly while user scrolls manually
  const onScroll = () => {
    userScrolling.current = true
    if (scrollTimeout.current) window.clearTimeout(scrollTimeout.current)
    scrollTimeout.current = window.setTimeout(() => {
      userScrolling.current = false
    }, 2500)
  }

  const s: Settings = settings || ({} as Settings)
  const intensity = clamp(s.animation_intensity ?? 1, 0, 2)
  const fs = fullscreen
  const bg = s.preview_bg || 'aurora'
  const rootStyle: CSSProperties = {
    fontFamily: FONT_STACKS[s.font_family || 'Inter'] || FONT_STACKS.Inter,
    fontSize: `${s.font_size ?? 44}px`,
    ['--lyric-hi' as string]: s.highlight_color || '#a78bfa',
    ['--lyric-glow' as string]: hexToRgba(s.highlight_color || '#a78bfa', 0.55),
    color: s.text_color || '#f4f4f5',
  }

  const activeLine = activeIdx >= 0 ? lines[activeIdx] : null

  return (
    <div
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/[0.06] ${
        fs ? 'fixed inset-0 z-[70] rounded-none border-0' : ''
      }`}
      style={rootStyle}
    >
      {/* Background layers */}
      {style === 'cinematic' ? (
        <div className="cinematic-aurora absolute inset-0" />
      ) : (
        <div className="absolute inset-0 bg-[#07070d]" />
      )}
      {bg === 'aurora' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute -left-[15%] top-[-20%] h-[70%] w-[60%] rounded-full bg-violet-600/[0.16] blur-[110px]"
            style={{ animation: intensity > 0 ? `aurora ${16 / Math.max(0.25, intensity)}s ease-in-out infinite` : undefined }}
          />
          <div
            className="absolute -right-[10%] bottom-[-25%] h-[75%] w-[55%] rounded-full bg-blue-600/[0.14] blur-[120px]"
            style={{ animation: intensity > 0 ? `aurora ${20 / Math.max(0.25, intensity)}s ease-in-out infinite reverse` : undefined }}
          />
        </div>
      )}
      {bg === 'violet' && <div className="absolute inset-0 bg-gradient-to-br from-violet-950/50 via-[#0a0714] to-blue-950/30" />}
      {bg === 'mono' && <div className="absolute inset-0 bg-[#050507]" />}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,rgba(0,0,0,0.55)_100%)]" />

      {/* Toolbar */}
      <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-3 py-3 sm:px-4">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-500">
          <Sparkles className="h-3.5 w-3.5 text-accent-soft" />
          <span className="hidden sm:inline">Lyrics preview</span>
        </div>
        <div className="flex items-center gap-2">
          <Segmented value={style} onChange={onStyleChange} options={STYLE_OPTIONS} size="sm" />
          <button
            onClick={onToggleFullscreen}
            className="rounded-xl border border-white/[0.07] bg-white/[0.04] p-2 text-zinc-300 transition hover:border-accent/40 hover:text-white"
            title={fs ? 'Exit fullscreen (Esc)' : 'Fullscreen preview'}
          >
            {fs ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Lyrics */}
      {result && lines.length > 0 ? (
        <>
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="relative z-10 min-h-0 flex-1 overflow-y-auto py-[18vh] no-scrollbar"
            style={{ scrollBehavior: 'auto' }}
          >
            <div className="mx-auto w-full max-w-5xl">
              {lines.map((ln, i) => {
                const active = i === activeIdx
                return (
                  <LineView
                    key={ln.id || i}
                    line={ln}
                    index={i}
                    active={active}
                    distance={Math.abs(i - activeIdx)}
                    time={active ? time : 0}
                    style={style}
                    settings={s}
                    registerRef={registerRef}
                    onSeek={onSeek}
                  />
                )
              })}
            </div>
          </div>
          {/* Bottom fade */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-24 bg-gradient-to-t from-black/60 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 top-[52px] z-10 h-10 bg-gradient-to-b from-black/30 to-transparent" />
          {!engine.playing && activeLine && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2">
              <span className="chip border border-white/10 bg-black/50 text-zinc-400 backdrop-blur-md">
                <MousePointerClick className="h-3 w-3" /> Click any line to jump there
              </span>
            </div>
          )}
        </>
      ) : (
        <EmptyState hasResult={Boolean(result)} />
      )}
    </div>
  )
}

function EmptyState({ hasResult }: { hasResult: boolean }) {
  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-[8vh] text-center">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="max-w-md"
      >
        <div className="relative mx-auto mb-6 flex h-20 w-20 items-center justify-center">
          <div className="absolute inset-0 rounded-[28px] bg-gradient-to-br from-violet-500/30 to-blue-500/20 blur-xl" />
          <div className="relative flex h-20 w-20 items-center justify-center rounded-[28px] border border-white/10 bg-white/[0.04] backdrop-blur-xl">
            <svg viewBox="0 0 64 64" className="h-9 w-9" fill="none">
              <defs>
                <linearGradient id="es-g" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#a78bfa" />
                  <stop offset="1" stopColor="#60a5fa" />
                </linearGradient>
              </defs>
              <path d="M14 40V24M23 46V18M32 36V28M41 44V20M50 38V26" stroke="url(#es-g)" strokeWidth="4.5" strokeLinecap="round" />
            </svg>
          </div>
        </div>
        <h2 className="text-xl font-semibold tracking-tight text-white sm:text-2xl" style={{ fontFamily: undefined, fontSize: 22 }}>
          {hasResult ? 'No lyric lines in this result' : 'Your synchronized lyrics will appear here'}
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-zinc-400" style={{ fontSize: 14 }}>
          {hasResult
            ? 'Paste the full lyrics in the left panel and run Auto Sync again.'
            : 'Upload a song, paste plain lyrics, then press Auto Sync. Every word gets its own real timestamp from the audio.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-[11px] text-zinc-500" style={{ fontSize: 11 }}>
          {['Vocal detection', 'Whisper transcription', 'Forced word alignment', 'Word-by-word timing'].map((t) => (
            <span key={t} className="chip border border-white/[0.07] bg-white/[0.03]">
              {t}
            </span>
          ))}
        </div>
      </motion.div>
    </div>
  )
}
