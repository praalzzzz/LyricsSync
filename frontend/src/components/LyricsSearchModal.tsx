import { AlertTriangle, Music2, Search, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { fmtTime } from '../lib/format'
import { useStudio } from '../store'
import type { LyricsFetchResult, LyricsSearchItem } from '../types'
import { Modal, Spinner } from './ui'

type Filter = 'all' | 'lrclib' | 'genius'

const SOURCE_LABEL: Record<string, string> = { lrclib: 'LRCLIB', genius: 'Genius' }

export default function LyricsSearchModal({
  open,
  onClose,
  initialTitle,
  initialArtist,
  onUse,
}: {
  open: boolean
  onClose: () => void
  initialTitle: string
  initialArtist: string
  onUse: (lyrics: string, meta: { title: string; artist: string }) => void
}) {
  const { toast } = useStudio()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LyricsSearchItem[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [usingKey, setUsingKey] = useState<string | null>(null)
  const reqId = useRef(0)
  const openedFor = useRef<string | null>(null)

  const runSearch = useCallback(async (q: string) => {
    const text = q.trim()
    if (!text) return
    const id = ++reqId.current
    setSearching(true)
    setSearched(true)
    setErrors({})
    try {
      const res = await api.searchLyrics({ q: text })
      if (id !== reqId.current) return
      setResults(res.results)
      setErrors(res.errors || {})
    } catch (e) {
      if (id !== reqId.current) return
      setResults([])
      setErrors({ all: e instanceof Error ? e.message : 'Search failed' })
    } finally {
      if (id === reqId.current) setSearching(false)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      openedFor.current = null
      return
    }
    const preset = [initialTitle, initialArtist].filter((s) => s && s.trim()).join(' ').trim()
    const key = `${initialTitle}|${initialArtist}`
    if (openedFor.current !== key) {
      openedFor.current = key
      setQuery(preset)
      setResults([])
      setErrors({})
      setSearched(false)
      setFilter('all')
      if (preset) void runSearch(preset)
    }
  }, [open, initialTitle, initialArtist, runSearch])

  const useItem = async (item: LyricsSearchItem) => {
    const key = `${item.source}:${item.id || item.url}`
    setUsingKey(key)
    try {
      const res: LyricsFetchResult = await api.fetchLyrics({
        source: item.source,
        id: item.id || undefined,
        url: item.url || undefined,
      })
      onUse(res.lyrics, { title: res.title || item.title, artist: res.artist || item.artist })
      toast(`Lyrics loaded from ${SOURCE_LABEL[item.source] || item.source}`, 'success')
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not load the lyrics', 'error')
    } finally {
      setUsingKey(null)
    }
  }

  const counts = {
    all: results.length,
    lrclib: results.filter((r) => r.source === 'lrclib').length,
    genius: results.filter((r) => r.source === 'genius').length,
  }
  const visible = filter === 'all' ? results : results.filter((r) => r.source === filter)
  const sourceErrors = Object.entries(errors).filter(([k]) => k !== 'all')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Search lyrics"
      subtitle="Find plain lyrics on LRCLIB and Genius, then paste them into the project."
      icon={<Search className="h-5 w-5" />}
      size="lg"
    >
      <div className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch(query)
          }}
        >
          <input
            className="input flex-1"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Song title and artist, e.g. Playboi Carti - Magnolia"
            aria-label="Search song title and artist"
            autoFocus
          />
          <button type="submit" className="btn-primary shrink-0 !px-4" disabled={!query.trim() || searching}>
            {searching ? <Spinner className="h-4 w-4" /> : <Search className="h-4 w-4" />}
            Search
          </button>
        </form>

        {errors.all && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errors.all}</span>
          </div>
        )}
        {sourceErrors.length > 0 && (
          <div className="space-y-1.5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200">
            {sourceErrors.map(([src, msg]) => (
              <div key={src} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {SOURCE_LABEL[src] || src} did not answer: {msg}
                </span>
              </div>
            ))}
          </div>
        )}

        {(searched || results.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'lrclib', 'genius'] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  filter === f ? 'bg-accent/20 text-accent-soft' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                }`}
              >
                {f === 'all' ? 'All' : SOURCE_LABEL[f]} ({counts[f]})
              </button>
            ))}
          </div>
        )}

        {searching && results.length === 0 && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-400">
            <Spinner className="h-4 w-4 text-accent-soft" /> Searching LRCLIB and Genius…
          </div>
        )}

        {searched && !searching && results.length === 0 && !errors.all && (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-8 text-center text-sm text-zinc-400">
            No songs found. Try another spelling or only the song title.
          </div>
        )}

        {visible.length > 0 && (
          <ul className="space-y-2">
            {visible.map((item) => {
              const key = `${item.source}:${item.id || item.url}`
              const busy = usingKey === key
              return (
                <li
                  key={key}
                  className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3 transition hover:border-accent/30 hover:bg-white/[0.04]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft">
                    {item.thumbnail ? (
                      <img src={item.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <Music2 className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-100" title={item.title}>
                      {item.title || 'Untitled'}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                      {[item.artist, item.album, item.duration ? fmtTime(item.duration) : ''].filter(Boolean).join(' · ')}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <span
                        className={`chip border px-1.5 py-0.5 text-[10px] ${
                          item.source === 'lrclib'
                            ? 'border-sky-500/20 bg-sky-500/10 text-sky-300'
                            : 'border-amber-500/20 bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        {SOURCE_LABEL[item.source] || item.source}
                      </span>
                      {item.source === 'lrclib' && item.has_synced && (
                        <span className="chip border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          has timed version
                        </span>
                      )}
                      {item.instrumental && (
                        <span className="chip border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-400">
                          instrumental
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    className="btn-ghost shrink-0 !px-3 !py-2 text-xs"
                    disabled={Boolean(usingKey) || item.instrumental}
                    onClick={() => void useItem(item)}
                    title={item.instrumental ? 'This song has no lyrics' : 'Paste these lyrics into the project'}
                  >
                    {busy ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Use lyrics
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        <p className="text-[11px] leading-relaxed text-zinc-500">
          Lyrics come from public LRCLIB and Genius pages. If a result is wrong, edit the pasted text before syncing. Timed
          LRCLIB lyrics are converted to plain lines; timestamps always come from your audio.
        </p>
      </div>
    </Modal>
  )
}
