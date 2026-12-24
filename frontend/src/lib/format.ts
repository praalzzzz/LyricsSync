export function fmtTime(sec: number, showMs = false): string {
  if (!isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  const base = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
  if (!showMs) return base
  const cs = Math.floor((sec - Math.floor(sec)) * 100)
  return `${base}.${String(cs).padStart(2, '0')}`
}

export function fmtBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function fmtDate(tsSeconds: number): string {
  if (!tsSeconds) return '—'
  const d = new Date(tsSeconds * 1000)
  const now = new Date()
  const diff = (now.getTime() - d.getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

export function round3(v: number) {
  return Math.round(v * 1000) / 1000
}

export function pluralize(n: number, word: string, plural?: string) {
  return `${n} ${n === 1 ? word : plural || word + 's'}`
}

/** Confidence → colour classes for review highlighting */
export function confidenceTone(c: number | undefined): { label: string; cls: string } {
  if (c === undefined) return { label: '—', cls: 'text-zinc-400 bg-white/5' }
  if (c >= 0.8) return { label: `${Math.round(c * 100)}%`, cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' }
  if (c >= 0.55) return { label: `${Math.round(c * 100)}%`, cls: 'text-sky-300 bg-sky-500/10 border-sky-500/20' }
  if (c >= 0.35) return { label: `${Math.round(c * 100)}%`, cls: 'text-amber-300 bg-amber-500/10 border-amber-500/20' }
  return { label: `${Math.round(c * 100)}%`, cls: 'text-rose-300 bg-rose-500/10 border-rose-500/20' }
}
