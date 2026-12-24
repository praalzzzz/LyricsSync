import { motion } from 'framer-motion'
import {
  AlertTriangle,
  AudioLines,
  Check,
  Clock,
  Download,
  FileJson,
  FolderOpen,
  Music2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { api, downloadJson } from '../api'
import { fmtDate, fmtTime, pluralize } from '../lib/format'
import { useStudio } from '../store'
import type { Project } from '../types'
import { Spinner } from './ui'

const STATUS_META: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  synced: { label: 'Synced', cls: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300', icon: <Check className="h-3 w-3" /> },
  syncing: { label: 'Syncing', cls: 'border-violet-500/25 bg-violet-500/10 text-violet-300', icon: <Spinner className="h-3 w-3" /> },
  ready: { label: 'Ready to sync', cls: 'border-sky-500/25 bg-sky-500/10 text-sky-300', icon: <Music2 className="h-3 w-3" /> },
  draft: { label: 'Draft', cls: 'border-white/10 bg-white/[0.04] text-zinc-400', icon: <Clock className="h-3 w-3" /> },
  error: { label: 'Error', cls: 'border-rose-500/25 bg-rose-500/10 text-rose-300', icon: <AlertTriangle className="h-3 w-3" /> },
}

export default function ProjectsView() {
  const { projects, refreshProjects, openProject, newProject, toast, projectLoading } = useStudio()
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter((p) => `${p.name} ${p.title} ${p.artist}`.toLowerCase().includes(q))
  }, [projects, query])

  const handleNew = async () => {
    setCreating(true)
    try {
      await newProject()
    } finally {
      setCreating(false)
    }
  }

  const startRename = (p: Project) => {
    setRenaming(p.id)
    setRenameValue(p.name)
    setConfirmDelete(null)
  }

  const commitRename = async (p: Project) => {
    const name = renameValue.trim()
    setRenaming(null)
    if (!name || name === p.name) return
    try {
      await api.patchProject(p.id, { name })
      await refreshProjects()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Rename failed', 'error')
    }
  }

  const remove = async (p: Project) => {
    if (confirmDelete !== p.id) {
      setConfirmDelete(p.id)
      return
    }
    setConfirmDelete(null)
    try {
      await api.deleteProject(p.id)
      toast(`Deleted "${p.name}" including its files`, 'success')
      await refreshProjects()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Delete failed', 'error')
    }
  }

  const exportBundle = async (p: Project) => {
    try {
      const res = await fetch(api.bundleUrl(p.id))
      if (!res.ok) throw new Error('Could not build project file')
      const data = await res.json()
      const safe = (p.name || 'project').replace(/[^\w\- ]+/g, '').trim() || 'project'
      downloadJson(`${safe}.luminasync.json`, data)
      toast('Project file exported (audio is re-uploaded after import)', 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Export failed', 'error')
    }
  }

  const importBundle = async (file: File | undefined) => {
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const data = JSON.parse(text)
      const p = await api.importBundle(data)
      await refreshProjects()
      toast(`Imported "${p.name}"`, 'success')
      await openProject(p.id)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Invalid project file', 'error')
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Your <span className="gradient-text">projects</span>
            </h1>
            <p className="mt-1.5 text-sm text-zinc-400">Every song stays on this computer. Reopen a project to keep editing or resume a sync.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input className="input !w-56 !py-2.5 !pl-9" placeholder="Search projects…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={(e) => { void importBundle(e.target.files?.[0]); e.target.value = '' }} />
            <button className="btn-ghost" onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />} Import
            </button>
            <button className="btn-primary" onClick={() => void handleNew()} disabled={creating}>
              {creating ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />} New Project
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="mt-10 flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
            <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-accent-soft">
              <FolderOpen className="h-7 w-7" />
            </div>
            <h2 className="text-lg font-semibold text-white">{projects.length ? 'No projects match your search' : 'No projects yet'}</h2>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-400">
              {projects.length ? 'Try a different name, title or artist.' : 'Create a project, upload a song and paste lyrics. Lumina Sync finds every word automatically.'}
            </p>
            {!projects.length && (
              <button className="btn-primary mt-6" onClick={() => void handleNew()}>
                <Wand2 className="h-4 w-4" /> Create your first project
              </button>
            )}
          </div>
        ) : (
          <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((p, i) => {
              const meta = STATUS_META[p.status] || STATUS_META.draft
              return (
                <motion.div
                  key={p.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(0.25, i * 0.035) }}
                  className="group relative flex flex-col overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.03] p-5 transition hover:border-accent/30 hover:bg-white/[0.045] hover:shadow-glow"
                >
                  <div className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-violet-600/10 blur-3xl transition group-hover:bg-violet-600/20" />
                  <div className="flex items-start justify-between gap-2">
                    <span className={`chip border ${meta.cls}`}>
                      {meta.icon} {meta.label}
                    </span>
                    <span className="text-[11px] text-zinc-500">{fmtDate(p.updated_at)}</span>
                  </div>

                  <div className="mt-3.5 min-w-0">
                    {renaming === p.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          autoFocus
                          className="input !py-1.5 !text-sm"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitRename(p)
                            if (e.key === 'Escape') setRenaming(null)
                          }}
                          onBlur={() => void commitRename(p)}
                        />
                        <button className="rounded-lg p-1.5 text-emerald-300 hover:bg-white/10" onMouseDown={(e) => e.preventDefault()} onClick={() => void commitRename(p)}>
                          <Check className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <h3 className="truncate text-[15px] font-semibold text-white" title={p.name}>{p.name}</h3>
                    )}
                    <p className="mt-0.5 truncate text-xs text-zinc-400">
                      {p.title || p.artist ? [p.title, p.artist].filter(Boolean).join(' — ') : 'No song details yet'}
                    </p>
                  </div>

                  {/* Mini stats */}
                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-white/[0.05] bg-black/20 p-2.5 text-center">
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">{p.has_result ? p.line_count ?? 0 : '—'}</div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">Lines</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">{p.has_result ? p.word_count ?? 0 : '—'}</div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">Words</div>
                    </div>
                    <div>
                      <div className={`text-sm font-semibold ${p.has_result && p.review_count ? 'text-amber-300' : 'text-zinc-100'}`}>
                        {p.has_result ? p.review_count ?? 0 : '—'}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">Review</div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                    <span className="flex items-center gap-1">
                      <AudioLines className="h-3 w-3" /> {p.has_audio ? fmtTime(p.duration || 0) : 'No audio'}
                    </span>
                    {p.audio_original_name && <span className="max-w-[140px] truncate">{p.audio_original_name}</span>}
                    {!p.has_result && p.lyrics?.trim() && <span>· {pluralize(p.lyrics.split('\n').filter((l) => l.trim()).length, 'lyric line')} pasted</span>}
                  </div>

                  <div className="mt-4 flex flex-1 items-end gap-1.5">
                    <button className="btn-primary flex-1 !py-2.5 !text-xs" onClick={() => void openProject(p.id)} disabled={projectLoading}>
                      <FolderOpen className="h-3.5 w-3.5" /> Open
                    </button>
                    <button className="btn-ghost !px-2.5 !py-2.5" title="Rename" onClick={() => startRename(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button className="btn-ghost !px-2.5 !py-2.5" title="Export project file" onClick={() => void exportBundle(p)}>
                      <FileJson className="h-3.5 w-3.5" />
                    </button>
                    <button
                      className={`${confirmDelete === p.id ? 'btn-danger' : 'btn-ghost'} !px-2.5 !py-2.5`}
                      title={confirmDelete === p.id ? 'Click again to delete permanently' : 'Delete project'}
                      onClick={() => void remove(p)}
                      onBlur={() => setConfirmDelete((c) => (c === p.id ? null : c))}
                    >
                      {confirmDelete === p.id ? <span className="text-[11px]">Delete?</span> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  {confirmDelete === p.id && (
                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-rose-300">
                      <AlertTriangle className="h-3 w-3" /> This also deletes the audio and renders on disk.
                    </p>
                  )}
                </motion.div>
              )
            })}
          </div>
        )}

        <p className="mt-8 flex items-center gap-2 text-[11px] text-zinc-600">
          <Download className="h-3 w-3" /> Tip: export a project file to back up lyrics and timings. Audio stays local and can be re-uploaded after import.
        </p>
      </div>
    </div>
  )
}
