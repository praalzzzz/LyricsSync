import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  Redo2,
  Save,
  Scissors,
  Search,
  SplitSquareVertical,
  Undo2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { engine } from '../audioEngine'
import { confidenceTone, fmtTime, pluralize } from '../lib/format'
import {
  cloneResult,
  fixAll,
  lineText,
  mergeWithNext,
  setLineText,
  shiftAll,
  shiftLine,
  splitLine,
  updateLineTime,
  updateWordText,
  updateWordTime,
} from '../lib/editorOps'
import { useStudio } from '../store'
import type { SyncResult } from '../types'
import { Modal, Spinner, Toggle } from './ui'

export default function EditorModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, saveResult, toast } = useStudio()
  const [result, setResult] = useState<SyncResult | null>(null)
  const [undoStack, setUndoStack] = useState<SyncResult[]>([])
  const [redoStack, setRedoStack] = useState<SyncResult[]>([])
  const [selected, setSelected] = useState(0)
  const [search, setSearch] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved')
  const [lineTextDraft, setLineTextDraft] = useState('')
  const saveTimer = useRef<number | null>(null)
  const playTimer = useRef<number | null>(null)
  const dirtyRef = useRef(false)
  const resultRef = useRef<SyncResult | null>(null)
  resultRef.current = result
  const hydratedOpen = useRef(false)

  // Hydrate on open
  useEffect(() => {
    if (open && !hydratedOpen.current) {
      hydratedOpen.current = true
      const src = project?.result ? cloneResult(project.result) : null
      setResult(src)
      setUndoStack([])
      setRedoStack([])
      setSelected(0)
      setSearch('')
      setSaveState('saved')
      dirtyRef.current = false
    }
    if (!open) {
      hydratedOpen.current = false
      if (playTimer.current) window.clearTimeout(playTimer.current)
    }
  }, [open, project])

  useEffect(() => {
    if (result) setLineTextDraft(lineText(result.lines[selected] || ({} as never)) || '')
  }, [selected, result === null])

  const flushSave = useCallback(async () => {
    if (!dirtyRef.current || !resultRef.current) return
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    dirtyRef.current = false
    setSaveState('saving')
    await saveResult(resultRef.current, { selectedLine: selected })
    setSaveState('saved')
  }, [saveResult, selected])

  // Autosave debounce
  const scheduleSave = useCallback(() => {
    dirtyRef.current = true
    setSaveState('dirty')
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void flushSave(), 900)
  }, [flushSave])

  const apply = useCallback((updater: (r: SyncResult) => SyncResult, pushUndo = true) => {
    setResult((prev) => {
      if (!prev) return prev
      const next = updater(prev)
      if (next === prev) return prev
      if (pushUndo) {
        setUndoStack((s) => [...s.slice(-49), JSON.parse(JSON.stringify(prev)) as SyncResult])
        setRedoStack([])
      }
      return next
    })
    scheduleSave()
  }, [scheduleSave])

  const undo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack
      const prev = stack[stack.length - 1]
      setResult((cur) => {
        if (cur) setRedoStack((r) => [...r.slice(-49), JSON.parse(JSON.stringify(cur)) as SyncResult])
        return prev
      })
      scheduleSave()
      return stack.slice(0, -1)
    })
  }, [scheduleSave])

  const redo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack
      const next = stack[stack.length - 1]
      setResult((cur) => {
        if (cur) setUndoStack((u) => [...u.slice(-49), JSON.parse(JSON.stringify(cur)) as SyncResult])
        return next
      })
      scheduleSave()
      return stack.slice(0, -1)
    })
  }, [scheduleSave])

  // Keyboard shortcuts inside editor
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void flushSave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, undo, redo, flushSave])

  // Flush when modal closes
  const handleClose = () => {
    if (dirtyRef.current) {
      dirtyRef.current = false
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      if (resultRef.current) void saveResult(resultRef.current, { selectedLine: selected })
    }
    onClose()
  }

  const playRange = (start: number, end: number) => {
    const rate = engine.getRate() || 1
    const from = Math.max(0, start - 0.15)
    engine.seek(from, true)
    if (playTimer.current) window.clearTimeout(playTimer.current)
    const ms = ((end - from + 0.35) / rate) * 1000
    playTimer.current = window.setTimeout(() => {
      if (engine.playing) engine.pause()
    }, Math.max(300, ms))
  }

  const lines = result?.lines || []
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lines
      .map((ln, i) => ({ ln, i }))
      .filter(({ ln }) => {
        if (lowOnly && !ln.review) return false
        if (!q) return true
        return (ln.text || '').toLowerCase().includes(q) || (ln.section || '').toLowerCase().includes(q)
      })
  }, [lines, search, lowOnly])

  const sel = Math.min(selected, Math.max(0, lines.length - 1))
  const line = lines[sel]
  const reviewCount = lines.filter((l) => l.review).length

  const selectLine = (i: number) => {
    setSelected(i)
    const ln = lines[i]
    if (ln) engine.seek(Math.max(0, ln.start - 0.1))
  }

  const tonemap = confidenceTone(line?.confidence)

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Lyrics timing editor"
      subtitle={result ? `${pluralize(lines.length, 'line')} · ${pluralize(lines.reduce((a, l) => a + l.words.length, 0), 'word')} · ${reviewCount} to review` : 'No synchronized lyrics yet'}
      icon={<SplitSquareVertical className="h-5 w-5" />}
      size="xl"
      footer={
        <>
          <span className="mr-auto flex items-center gap-1.5 text-xs text-zinc-500">
            {saveState === 'saved' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" /> All changes saved
              </>
            ) : saveState === 'saving' ? (
              <>
                <Spinner className="h-3.5 w-3.5" /> Saving…
              </>
            ) : (
              'Unsaved changes…'
            )}
          </span>
          <button className="btn-ghost" onClick={() => void flushSave()} disabled={saveState === 'saved'}>
            <Save className="h-4 w-4" /> Save now
          </button>
          <button className="btn-primary" onClick={handleClose}>
            Done
          </button>
        </>
      }
    >
      {!result || !lines.length ? (
        <div className="py-10 text-center text-sm text-zinc-400">
          Run <span className="font-medium text-zinc-200">Auto Sync Lyrics</span> first. The editor is optional and only for small refinements.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.03] p-1">
              <button className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-30" onClick={undo} disabled={!undoStack.length} title="Undo (Ctrl+Z)">
                <Undo2 className="h-3.5 w-3.5" /> Undo
              </button>
              <button className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-30" onClick={redo} disabled={!redoStack.length} title="Redo (Ctrl+Y)">
                <Redo2 className="h-3.5 w-3.5" /> Redo
              </button>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.03] p-1">
              <span className="px-2 text-[11px] font-medium text-zinc-500">Shift all</span>
              {[-1, -0.5, -0.1, 0.1, 0.5, 1].map((d) => (
                <button
                  key={d}
                  className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
                  onClick={() => apply((r) => shiftAll(r, d))}
                >
                  {d > 0 ? `+${d}` : d}s
                </button>
              ))}
            </div>
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input className="input !py-2 !pl-9 !text-xs" placeholder="Search lyrics…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Toggle checked={lowOnly} onChange={setLowOnly} label="Low confidence only" />
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
            {/* Line list */}
            <div className="max-h-[52vh] space-y-1.5 overflow-y-auto rounded-2xl border border-white/[0.06] bg-black/20 p-2">
              {filtered.length === 0 && <p className="p-4 text-center text-xs text-zinc-500">No lines match this filter.</p>}
              {filtered.map(({ ln, i }) => {
                const active = i === sel
                return (
                  <button
                    key={ln.id || i}
                    onClick={() => selectLine(i)}
                    className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                      active ? 'bg-accent/[0.12] ring-1 ring-accent/30' : 'hover:bg-white/[0.04]'
                    } ${ln.review ? 'border-l-2 border-amber-400/70' : 'border-l-2 border-transparent'}`}
                  >
                    <span className="mt-0.5 w-7 shrink-0 text-right font-mono text-[10px] text-zinc-500">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] leading-snug text-zinc-100">{ln.text}</span>
                      <span className="mt-1 flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                        {fmtTime(ln.start, true)} → {fmtTime(ln.end, true)}
                        {ln.review && (
                          <span className="flex items-center gap-1 font-sans font-medium text-amber-300">
                            <AlertTriangle className="h-3 w-3" /> review
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Detail editor */}
            {line && (
              <div className="max-h-[52vh] space-y-4 overflow-y-auto rounded-2xl border border-white/[0.06] bg-black/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-300">Line {sel + 1}</span>
                    {line.section && <span className="chip border border-violet-500/20 bg-violet-500/10 text-violet-300">{line.section}</span>}
                    <span className={`chip border ${tonemap.cls}`}>Confidence {tonemap.label}</span>
                    {line.review && (
                      <span className="chip border border-amber-500/25 bg-amber-500/10 text-amber-300">
                        <AlertTriangle className="h-3 w-3" /> Review
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button className="btn-ghost !px-2.5 !py-1.5 !text-xs" onClick={() => playRange(line.start, line.end)}>
                      <Play className="h-3.5 w-3.5" /> Replay line
                    </button>
                    <button
                      className="btn-ghost !px-2.5 !py-1.5 !text-xs"
                      disabled={sel === 0}
                      title="Merge with previous line"
                      onClick={() => {
                        apply((r) => mergeWithNext(r, sel - 1))
                        setSelected(Math.max(0, sel - 1))
                      }}
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" /> Merge ↑
                    </button>
                    <button
                      className="btn-ghost !px-2.5 !py-1.5 !text-xs"
                      disabled={sel >= lines.length - 1}
                      title="Merge with next line"
                      onClick={() => apply((r) => mergeWithNext(r, sel))}
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" /> Merge ↓
                    </button>
                  </div>
                </div>

                {/* Whole-line text */}
                <div>
                  <div className="mb-1.5 text-xs font-medium text-zinc-400">Line text</div>
                  <textarea
                    className="input min-h-[58px] resize-y !py-2 !text-[13px]"
                    value={lineTextDraft}
                    onChange={(e) => setLineTextDraft(e.target.value)}
                    onBlur={() => {
                      if (lineTextDraft.trim() && lineTextDraft.trim() !== lineText(line)) {
                        apply((r) => setLineText(r, sel, lineTextDraft))
                      }
                    }}
                  />
                  <p className="mt-1 text-[10px] text-zinc-500">Press Tab or click away to apply. If the word count changes, times are redistributed across the line.</p>
                </div>

                {/* Line start / end */}
                <div className="grid grid-cols-2 gap-2.5">
                  <NumField
                    label="Line start (s)"
                    value={line.start}
                    onChange={(v) => apply((r) => updateLineTime(r, sel, 'start', v))}
                    onPlay={() => playRange(line.start, Math.min(line.end, line.start + 1.5))}
                  />
                  <NumField
                    label="Line end (s)"
                    value={line.end}
                    onChange={(v) => apply((r) => updateLineTime(r, sel, 'end', v))}
                    onPlay={() => playRange(Math.max(line.start, line.end - 1.5), line.end)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-zinc-500">Shift line</span>
                  {[-0.5, -0.1, -0.05, 0.05, 0.1, 0.5].map((d) => (
                    <button
                      key={d}
                      className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 transition hover:border-accent/40 hover:text-white"
                      onClick={() => apply((r) => shiftLine(r, sel, d))}
                    >
                      {d > 0 ? `+${d}` : d}s
                    </button>
                  ))}
                </div>

                {/* Words */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-400">Words ({line.words.length})</span>
                    <span className="text-[10px] text-zinc-500">Click a word to edit. Use scissors to split the line before it.</span>
                  </div>
                  <div className="space-y-1.5">
                    {line.words.map((w, wi) => {
                      const tone = confidenceTone(w.confidence)
                      return (
                        <div key={wi} className={`rounded-xl border p-2 transition ${w.confidence < 0.45 ? 'border-amber-500/20 bg-amber-500/[0.04]' : 'border-white/[0.06] bg-white/[0.02]'}`}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              className="input min-w-[90px] flex-1 !px-2.5 !py-1.5 !text-xs"
                              value={w.text}
                              onChange={(e) => apply((r) => updateWordText(r, sel, wi, e.target.value), false)}
                            />
                            <label className="flex items-center gap-1 text-[10px] text-zinc-500">
                              <span>Start</span>
                              <input
                                type="number"
                                step={0.01}
                                className="input w-[76px] !px-2 !py-1.5 !text-[11px] font-mono"
                                value={w.start}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value)
                                  if (!isNaN(v)) apply((r) => updateWordTime(r, sel, wi, 'start', v))
                                }}
                              />
                            </label>
                            <label className="flex items-center gap-1 text-[10px] text-zinc-500">
                              <span>End</span>
                              <input
                                type="number"
                                step={0.01}
                                className="input w-[76px] !px-2 !py-1.5 !text-[11px] font-mono"
                                value={w.end}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value)
                                  if (!isNaN(v)) apply((r) => updateWordTime(r, sel, wi, 'end', v))
                                }}
                              />
                            </label>
                            <button
                              className="rounded-lg border border-white/[0.07] p-1.5 text-zinc-300 transition hover:border-accent/40 hover:text-white"
                              title="Replay this word"
                              onClick={() => playRange(w.start, w.end)}
                            >
                              <Play className="h-3 w-3" />
                            </button>
                            <button
                              className="rounded-lg border border-white/[0.07] p-1.5 text-zinc-300 transition hover:border-accent/40 hover:text-white disabled:opacity-30"
                              title="Split line before this word"
                              disabled={wi === 0}
                              onClick={() => apply((r) => splitLine(r, sel, wi))}
                            >
                              <Scissors className="h-3 w-3" />
                            </button>
                            <span className={`chip border !px-1.5 !py-0.5 !text-[10px] ${tone.cls}`}>{tone.label}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 pl-0.5 text-[10px] text-zinc-600">
                            <span className="font-mono">{(w.end - w.start).toFixed(2)}s</span>
                            {w.source && <span>· {w.source}</span>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

function NumField({ label, value, onChange, onPlay }: { label: string; value: number; onChange: (v: number) => void; onPlay: () => void }) {
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium text-zinc-400">{label}</div>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          step={0.01}
          className="input !py-2 font-mono !text-xs"
          value={value}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (!isNaN(v)) onChange(v)
          }}
        />
        <button className="rounded-xl border border-white/[0.07] p-2.5 text-zinc-300 transition hover:border-accent/40 hover:text-white" onClick={onPlay} title="Replay around this point">
          <Play className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
