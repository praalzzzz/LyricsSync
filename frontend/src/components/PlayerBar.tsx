import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, Gauge } from 'lucide-react'
import { api } from '../api'
import { engine } from '../audioEngine'
import { fmtTime } from '../lib/format'
import { useStudio } from '../store'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

export default function PlayerBar() {
  const { project } = useStudio()
  const containerRef = useRef<HTMLDivElement>(null)
  const [tick, setTick] = useState(0)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [, force] = useState(0)

  const audioUrl = project?.has_audio && project.id ? api.audioUrl(project.id, project.audio_hash) : ''

  // (Re)load audio when project or audio changes
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    if (!audioUrl) {
      engine.unload()
      setTime(0)
      setDuration(0)
      return
    }
    engine.load(audioUrl, el)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioUrl])

  // Subscribe to engine state changes
  useEffect(() => engine.subscribe(() => force((n) => n + 1)), [])

  // Clock ticker for the time readout
  useEffect(() => {
    let raf = 0
    let last = 0
    const loop = (ts: number) => {
      if (ts - last > 66) {
        last = ts
        const t = engine.getTime()
        setTime((prev) => (Math.abs(prev - t) > 0.01 ? t : prev))
        const d = engine.getDuration()
        setDuration((prev) => (Math.abs(prev - d) > 0.01 ? d : prev))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  const ready = engine.ready
  const playing = engine.playing
  const loading = engine.loading
  const rate = engine.getRate()
  const volume = engine.getVolume()
  const dur = duration || project?.duration || 0
  const pct = dur > 0 ? Math.min(100, (time / dur) * 100) : 0

  const cycleRate = () => {
    const idx = RATES.indexOf(rate)
    engine.setRate(RATES[(idx + 1) % RATES.length])
  }

  return (
    <div className="relative z-20 shrink-0 border-t border-white/[0.06] bg-ink-950/80 px-3 pb-3 pt-2 backdrop-blur-2xl sm:px-5">
      <div className="mx-auto max-w-[1700px]">
        {/* Waveform */}
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.06] bg-white/[0.025]">
          {project?.has_audio ? (
            <>
              <div ref={containerRef} className="wavesurfer h-[76px] w-full px-2 pt-2" />
              {(!ready || loading) && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-zinc-500">
                  {engine.error ? (
                    <span className="text-rose-300">{engine.error}</span>
                  ) : (
                    <>
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-soft" />
                      {loading ? 'Decoding audio waveform…' : 'Loading waveform…'}
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex h-[76px] items-center justify-center gap-2 text-xs text-zinc-600">
              <span className="flex items-end gap-[3px]">
                {[10, 20, 14, 26, 18, 9, 22, 12, 16].map((h, i) => (
                  <span key={i} className="w-[3px] rounded-full bg-white/10" style={{ height: h }} />
                ))}
              </span>
              Upload audio to see the waveform
            </div>
          )}
          {/* Thin progress line under waveform for extra clarity */}
          {project?.has_audio && (
            <div className="h-[2px] w-full bg-white/[0.04]">
              <div className="h-full bg-gradient-to-r from-violet-500 to-blue-400 transition-[width] duration-100" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-1.5">
            <button
              className="rounded-xl p-2 text-zinc-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
              disabled={!ready}
              onClick={() => engine.seek(engine.getTime() - 5)}
              title="Back 5 seconds (←)"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <motion.button
              whileTap={{ scale: 0.92 }}
              disabled={!ready}
              onClick={() => void engine.toggle()}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow transition hover:shadow-[0_0_36px_-4px_rgba(139,92,246,0.9)] disabled:opacity-40"
              title={playing ? 'Pause (Space)' : 'Play (Space)'}
            >
              {playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
            </motion.button>
            <button
              className="rounded-xl p-2 text-zinc-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
              disabled={!ready}
              onClick={() => engine.seek(engine.getTime() + 5)}
              title="Forward 5 seconds (→)"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          <div className="flex min-w-[128px] items-center gap-1 font-mono text-xs tabular-nums">
            <span className="text-zinc-100">{fmtTime(time)}</span>
            <span className="text-zinc-600">/</span>
            <span className="text-zinc-500">{fmtTime(dur)}</span>
          </div>

          <div className="ml-auto flex items-center gap-3">
            <div className="hidden items-center gap-2 sm:flex">
              <button
                className="rounded-lg p-1.5 text-zinc-400 transition hover:text-white"
                onClick={() => engine.setVolume(volume > 0 ? 0 : 1)}
                title={volume > 0 ? 'Mute' : 'Unmute'}
              >
                {volume > 0 ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => engine.setVolume(parseFloat(e.target.value))}
                className="w-24"
                aria-label="Volume"
              />
            </div>
            <button
              onClick={cycleRate}
              className="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-accent/40 hover:text-white"
              title="Playback speed"
            >
              <Gauge className="h-3.5 w-3.5 text-accent-soft" />
              {rate === 1 ? '1×' : `${rate}×`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
