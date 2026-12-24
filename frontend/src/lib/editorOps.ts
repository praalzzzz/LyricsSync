import type { LyricLine, SyncResult, Word } from '../types'
import { clamp, round3 } from './format'

export function cloneResult(result: SyncResult): SyncResult {
  return JSON.parse(JSON.stringify(result)) as SyncResult
}

function normLine(line: LyricLine): LyricLine {
  const words = [...(line.words || [])].sort((a, b) => a.start - b.start)
  const start = words.length ? Math.min(...words.map((w) => w.start), line.start) : line.start
  const end = words.length ? Math.max(...words.map((w) => w.end), line.end) : line.end
  return {
    ...line,
    words,
    start: round3(Math.max(0, isFinite(line.start) ? line.start : start)),
    end: round3(Math.max(line.start + 0.01, isFinite(line.end) ? line.end : end)),
  }
}

export function fixAll(lines: LyricLine[], duration: number): LyricLine[] {
  let last = 0
  return lines.map((ln) => {
    const words = (ln.words || []).map((w) => {
      let s = clamp(round3(w.start), 0, duration)
      let e = clamp(round3(w.end), 0, duration)
      if (s < last) s = last
      if (e < s + 0.01) e = Math.min(duration, s + 0.01)
      last = e
      return { ...w, start: round3(s), end: round3(e) }
    })
    if (!words.length) {
      const s = clamp(round3(ln.start), 0, duration)
      let e = clamp(round3(ln.end), 0, duration)
      if (e < s + 0.01) e = Math.min(duration, s + 0.01)
      return { ...ln, start: round3(Math.max(s, Math.min(last, s))), end: round3(Math.max(e, s + 0.01)) }
    }
    return {
      ...ln,
      words,
      start: round3(Math.min(...words.map((w) => w.start))),
      end: round3(Math.max(...words.map((w) => w.end))),
    }
  })
}

export function shiftAll(result: SyncResult, delta: number): SyncResult {
  const duration = result.duration || 0
  const lines = result.lines.map((ln) => {
    const words = (ln.words || []).map((w) => ({
      ...w,
      start: round3(clamp(w.start + delta, 0, duration)),
      end: round3(clamp(w.end + delta, 0, duration)),
    }))
    return {
      ...ln,
      start: round3(clamp(ln.start + delta, 0, duration)),
      end: round3(clamp(ln.end + delta, 0, duration)),
      words,
    }
  })
  return { ...result, lines: fixAll(lines, duration) }
}

export function shiftLine(result: SyncResult, index: number, delta: number): SyncResult {
  const duration = result.duration || 0
  const lines = result.lines.map((ln, i) => {
    if (i !== index) return ln
    return {
      ...ln,
      start: round3(clamp(ln.start + delta, 0, duration)),
      end: round3(clamp(ln.end + delta, 0, duration)),
      words: (ln.words || []).map((w) => ({
        ...w,
        start: round3(clamp(w.start + delta, 0, duration)),
        end: round3(clamp(w.end + delta, 0, duration)),
      })),
    }
  })
  return { ...result, lines: fixAll(lines, duration) }
}

export function updateWordTime(result: SyncResult, lineIndex: number, wordIndex: number, field: 'start' | 'end', value: number): SyncResult {
  const duration = result.duration || 0
  const lines = result.lines.map((ln, i) => {
    if (i !== lineIndex) return ln
    const words = ln.words.map((w, wi) => {
      if (wi !== wordIndex) return w
      const v = clamp(round3(value), 0, duration)
      if (field === 'start') {
        return { ...w, start: v, end: Math.max(v + 0.01, w.end) }
      }
      return { ...w, start: Math.min(w.start, v - 0.01 < 0 ? w.start : w.start), end: Math.max(w.start + 0.01, v) }
    })
    const nw = words[wordIndex]
    const start = field === 'start' ? Math.min(ln.start, nw.start) : ln.start
    const end = field === 'end' ? Math.max(ln.end, nw.end) : ln.end
    return { ...ln, words, start, end }
  })
  return { ...result, lines }
}

export function updateWordText(result: SyncResult, lineIndex: number, wordIndex: number, text: string): SyncResult {
  const lines = result.lines.map((ln, i) => {
    if (i !== lineIndex) return ln
    const words = ln.words.map((w, wi) => (wi === wordIndex ? { ...w, text } : w))
    return { ...ln, words, text: words.map((w) => w.text).join(' ') }
  })
  return { ...result, lines }
}

export function updateLineTime(result: SyncResult, lineIndex: number, field: 'start' | 'end', value: number): SyncResult {
  const duration = result.duration || 0
  const lines = result.lines.map((ln, i) => {
    if (i !== lineIndex) return ln
    const v = clamp(round3(value), 0, duration)
    if (field === 'start') return { ...ln, start: v, end: Math.max(v + 0.01, ln.end) } as LyricLine
    return { ...ln, start: ln.start, end: Math.max(ln.start + 0.01, v) } as LyricLine
  })
  return { ...result, lines }
}

export function splitLine(result: SyncResult, lineIndex: number, wordIndex: number): SyncResult {
  const ln = result.lines[lineIndex]
  if (!ln || wordIndex <= 0 || wordIndex >= ln.words.length) return result
  const a: LyricLine = {
    ...ln,
    words: ln.words.slice(0, wordIndex).map((w) => ({ ...w })),
    text: ln.words.slice(0, wordIndex).map((w) => w.text).join(' '),
  }
  a.start = a.words[0].start
  a.end = a.words[a.words.length - 1].end
  const b: LyricLine = {
    ...ln,
    words: ln.words.slice(wordIndex).map((w) => ({ ...w })),
    text: ln.words.slice(wordIndex).map((w) => w.text).join(' '),
    section: null,
    review: false,
  }
  b.start = b.words[0].start
  b.end = b.words[b.words.length - 1].end
  const lines = [...result.lines]
  lines.splice(lineIndex, 1, a, b)
  return { ...result, lines: reindex(lines) }
}

export function mergeWithNext(result: SyncResult, lineIndex: number): SyncResult {
  const a = result.lines[lineIndex]
  const b = result.lines[lineIndex + 1]
  if (!a || !b) return result
  const merged: LyricLine = {
    ...a,
    words: [...a.words, ...b.words],
    text: `${a.text} ${b.text}`.trim(),
    end: Math.max(a.end, b.end),
    review: Boolean(a.review || b.review),
    confidence: ((a.confidence ?? 1) + (b.confidence ?? 1)) / 2,
  }
  const lines = [...result.lines]
  lines.splice(lineIndex, 2, merged)
  return { ...result, lines: reindex(lines) }
}

export function setLineText(result: SyncResult, lineIndex: number, text: string): SyncResult {
  const ln = result.lines[lineIndex]
  if (!ln) return result
  const toks = text.trim().split(/\s+/).filter(Boolean)
  if (!toks.length) return result
  let words: Word[]
  if (toks.length === ln.words.length) {
    words = ln.words.map((w, i) => ({ ...w, text: toks[i] }))
  } else {
    const start = ln.words.length ? Math.min(ln.start, ln.words[0].start) : ln.start
    const end = ln.words.length ? Math.max(ln.end, ln.words[ln.words.length - 1].end) : ln.end
    const span = Math.max(0.1, end - start)
    const weights = toks.map((t) => Math.max(1, t.length))
    const total = weights.reduce((a, b) => a + b, 0)
    let cur = start
    words = toks.map((t, i) => {
      const dur = (span * weights[i]) / total
      const w: Word = { text: t, start: round3(cur), end: round3(cur + dur), confidence: 0.5, source: 'manual' }
      cur += dur
      return w
    })
  }
  const lines = result.lines.map((l, i) => (i === lineIndex ? { ...l, words, text: toks.join(' ') } : l))
  return { ...result, lines }
}

export function reindex(lines: LyricLine[]): LyricLine[] {
  return lines.map((ln, i) => ({ ...ln, id: `L${i + 1}` }))
}

export function lineText(line: LyricLine): string {
  return line.words?.length ? line.words.map((w) => w.text).join(' ') : line.text
}

export function wordDuration(w: Word): number {
  return Math.max(0, w.end - w.start)
}
