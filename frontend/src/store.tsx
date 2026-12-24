import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api, ApiError } from './api'
import type { HealthInfo, JobInfo, Project, Settings, SyncResult } from './types'

export type View = 'studio' | 'projects' | 'settings'
export type ToastKind = 'success' | 'error' | 'info'
export interface Toast {
  id: number
  message: string
  kind: ToastKind
}

interface StudioContextValue {
  view: View
  setView: (v: View) => void
  health: HealthInfo | null
  settings: Settings | null
  updateSettings: (patch: Partial<Settings>) => void
  projects: Project[]
  refreshProjects: () => Promise<void>
  project: Project | null
  projectLoading: boolean
  openProject: (id: string) => Promise<void>
  newProject: () => Promise<void>
  closeProject: () => void
  patchProject: (patch: Record<string, unknown>, opts?: { silent?: boolean }) => Promise<void>
  saveResult: (result: SyncResult, editor?: Record<string, unknown>) => Promise<void>
  toasts: Toast[]
  toast: (message: string, kind?: ToastKind) => void
  dismissToast: (id: number) => void
  job: JobInfo | null
  jobKind: 'sync' | 'video' | null
  startSync: (overrides?: Record<string, unknown>) => Promise<void>
  cancelJob: () => Promise<void>
  clearJob: () => void
  startVideo: (opts: Record<string, unknown>) => Promise<void>
  resumeJob: (job: JobInfo) => void
}

const Ctx = createContext<StudioContextValue | null>(null)

export function useStudio(): StudioContextValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStudio must be used inside StudioProvider')
  return v
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<View>('studio')
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [projectLoading, setProjectLoading] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [job, setJob] = useState<JobInfo | null>(null)
  const [jobKind, setJobKind] = useState<'sync' | 'video' | null>(null)
  const toastId = useRef(1)
  const projectRef = useRef<Project | null>(null)
  projectRef.current = project
  const pollRef = useRef<number | null>(null)

  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = toastId.current++
    setToasts((t) => [...t, { id, message, kind }])
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id))
    }, kind === 'error' ? 7000 : 4000)
  }, [])

  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id))
  }, [])

  const refreshProjects = useCallback(async () => {
    try {
      const list = await api.listProjects()
      setProjects(list)
    } catch (e) {
      // Backend not up yet: retry shortly
      if (e instanceof ApiError && e.status === 0) {
        window.setTimeout(() => void refreshProjects(), 1500)
      }
    }
  }, [])

  const loadSettings = useCallback(async () => {
    try {
      const s = await api.getSettings()
      setSettings(s)
    } catch {
      window.setTimeout(() => void loadSettings(), 1500)
    }
  }, [])

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await api.health())
    } catch {
      window.setTimeout(() => void loadHealth(), 2000)
    }
  }, [])

  useEffect(() => {
    void refreshProjects()
    void loadSettings()
    void loadHealth()
  }, [refreshProjects, loadSettings, loadHealth])

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      if (!prev) return prev
      const next = { ...prev, ...patch }
      api.putSettings(patch).catch((e) => toast(e?.message || 'Could not save settings', 'error'))
      return next
    })
  }, [toast])

  const openProject = useCallback(async (id: string) => {
    setProjectLoading(true)
    try {
      const p = await api.getProject(id)
      setProject(p)
      setView('studio')
      if (p.active_job) {
        setJob(p.active_job)
        setJobKind(p.active_job.type === 'video' ? 'video' : 'sync')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not open project', 'error')
    } finally {
      setProjectLoading(false)
    }
  }, [toast])

  const newProject = useCallback(async () => {
    try {
      const p = await api.createProject({ name: 'Untitled Project' })
      setProject(p)
      setView('studio')
      setJob(null)
      void refreshProjects()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create project', 'error')
    }
  }, [refreshProjects, toast])

  const closeProject = useCallback(() => {
    setProject(null)
    setView('projects')
    void refreshProjects()
  }, [refreshProjects])

  const patchProject = useCallback(async (patch: Record<string, unknown>, opts?: { silent?: boolean }) => {
    const cur = projectRef.current
    if (!cur) return
    setProject((p) => (p ? ({ ...p, ...patch } as Project) : p))
    try {
      const updated = await api.patchProject(cur.id, patch)
      setProject((p) => (p && p.id === cur.id ? { ...p, ...updated } : p))
    } catch (e) {
      if (!opts?.silent) toast(e instanceof Error ? e.message : 'Save failed', 'error')
    }
  }, [toast])

  const saveResult = useCallback(async (result: SyncResult, editor?: Record<string, unknown>) => {
    const cur = projectRef.current
    if (!cur) return
    const body: Record<string, unknown> = { result }
    if (editor !== undefined) body.editor = editor
    setProject((p) => (p ? ({ ...p, result, status: 'synced' } as Project) : p))
    try {
      const updated = await api.patchProject(cur.id, body)
      setProject((p) => (p && p.id === cur.id ? { ...p, ...updated } : p))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save changes', 'error')
    }
  }, [toast])

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const beginPolling = useCallback((jobId: string, kind: 'sync' | 'video') => {
    stopPolling()
    const tick = async () => {
      try {
        const j = await api.getJob(jobId)
        setJob(j)
        if (j.status === 'done') {
          stopPolling()
          if (kind === 'sync') {
            const pid = j.project_id
            try {
              const p = await api.getProject(pid)
              setProject((cur) => (cur && cur.id === pid ? { ...p, active_job: null } : cur))
              const meta = (p.result?.meta || {}) as Record<string, unknown>
              const cached = meta.cached ? ' (from cache)' : ''
              toast(`Lyrics synchronized in ${p.result?.meta?.elapsed_sec ?? '?'} s${cached}`, 'success')
            } catch {
              /* ignore */
            }
            void refreshProjects()
          } else {
            const pid = j.project_id
            try {
              const p = await api.getProject(pid)
              setProject((cur) => (cur && cur.id === pid ? { ...p, active_job: null } : cur))
            } catch {
              /* ignore */
            }
            toast('Video rendered', 'success')
          }
        } else if (j.status === 'error' || j.status === 'cancelled') {
          stopPolling()
          if (j.status === 'error') toast(j.error || 'Job failed', 'error')
          const pid = j.project_id
          try {
            const p = await api.getProject(pid)
            setProject((cur) => (cur && cur.id === pid ? { ...p, active_job: null } : cur))
          } catch {
            /* ignore */
          }
          void refreshProjects()
        }
      } catch {
        /* transient polling error: keep trying */
      }
    }
    void tick()
    pollRef.current = window.setInterval(() => void tick(), 500)
  }, [refreshProjects, stopPolling, toast])

  const resumeJob = useCallback((j: JobInfo) => {
    setJob(j)
    setJobKind(j.type === 'video' ? 'video' : 'sync')
    beginPolling(j.id, j.type === 'video' ? 'video' : 'sync')
  }, [beginPolling])

  useEffect(() => () => stopPolling(), [stopPolling])

  const startSync = useCallback(async (overrides?: Record<string, unknown>) => {
    const cur = projectRef.current
    if (!cur) return
    if (!cur.has_audio) {
      toast('Upload an audio file first', 'error')
      return
    }
    if (!cur.lyrics.trim()) {
      toast('Paste the lyrics first', 'error')
      return
    }
    try {
      const res = await api.startSync(cur.id, overrides || {})
      const j = await api.getJob(res.job_id)
      setJob(j)
      setJobKind('sync')
      setProject((p) => (p ? { ...p, status: 'syncing' } : p))
      beginPolling(res.job_id, 'sync')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not start synchronization', 'error')
    }
  }, [beginPolling, toast])

  const startVideo = useCallback(async (opts: Record<string, unknown>) => {
    const cur = projectRef.current
    if (!cur) return
    try {
      const res = await api.startVideo(cur.id, opts)
      const j = await api.getJob(res.job_id)
      setJob(j)
      setJobKind('video')
      beginPolling(res.job_id, 'video')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not start video render', 'error')
    }
  }, [beginPolling, toast])

  const cancelJob = useCallback(async () => {
    if (!job) return
    try {
      await api.cancelJob(job.id)
      toast('Cancelling job…', 'info')
    } catch {
      /* ignore */
    }
  }, [job, toast])

  const clearJob = useCallback(() => {
    stopPolling()
    setJob(null)
    setJobKind(null)
  }, [stopPolling])

  const value = useMemo<StudioContextValue>(() => ({
    view, setView, health, settings, updateSettings, projects, refreshProjects, project, projectLoading,
    openProject, newProject, closeProject, patchProject, saveResult, toasts, toast, dismissToast,
    job, jobKind, startSync, cancelJob, clearJob, startVideo, resumeJob,
  }), [view, health, settings, updateSettings, projects, refreshProjects, project, projectLoading, openProject,
    newProject, closeProject, patchProject, saveResult, toasts, toast, dismissToast, job, jobKind, startSync,
    cancelJob, clearJob, startVideo, resumeJob])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
