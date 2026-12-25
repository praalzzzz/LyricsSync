import type {
  ExportFormat,
  ExportResult,
  HealthInfo,
  JobInfo,
  LyricsFetchResult,
  LyricsSearchResponse,
  Project,
  Settings,
  StorageInfo,
  SyncResult,
} from './types'

const API = '/api'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) }
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  let res: Response
  try {
    res = await fetch(`${API}${path}`, { ...options, headers })
  } catch {
    throw new ApiError('Cannot reach the local backend. Make sure the server is running (start.bat).', 0)
  }
  if (!res.ok) {
    let detail = res.statusText
    try {
      const data = await res.json()
      if (data && typeof data.detail === 'string') detail = data.detail
      else if (data && data.detail) detail = JSON.stringify(data.detail)
    } catch {
      /* ignore */
    }
    throw new ApiError(detail || `Request failed (${res.status})`, res.status)
  }
  return (await res.json()) as T
}

export const api = {
  health: () => request<HealthInfo>('/health'),
  listProjects: () => request<Project[]>('/projects'),
  createProject: (body: { name?: string; title?: string; artist?: string; lyrics?: string }) =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify(body) }),
  getProject: (id: string) => request<Project>(`/projects/${id}`),
  patchProject: (id: string, body: Record<string, unknown>) =>
    request<Project>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  audioUrl: (id: string, hash?: string | null) => `${API}/projects/${id}/audio${hash ? `?v=${hash}` : ''}`,
  startSync: (id: string, body: Record<string, unknown> = {}) =>
    request<{ job_id: string; existing: boolean }>(`/projects/${id}/sync`, { method: 'POST', body: JSON.stringify(body) }),
  getJob: (jobId: string) => request<JobInfo>(`/jobs/${jobId}`),
  cancelJob: (jobId: string) => request<{ ok: boolean; status: string }>(`/jobs/${jobId}/cancel`, { method: 'POST' }),
  activeJob: (id: string) => request<{ job: JobInfo | null }>(`/projects/${id}/jobs/active`),
  exportFormats: () => request<ExportFormat[]>('/export/formats'),
  exportLyrics: (format: string, result: SyncResult, includeAdlibs = true) =>
    request<ExportResult>('/export', { method: 'POST', body: JSON.stringify({ format, result, include_adlibs: includeAdlibs }) }),
  realignSection: (id: string, startLine: number, endLine: number) =>
    request<{ result: SyncResult; note: string | null }>(`/projects/${id}/realign`, {
      method: 'POST',
      body: JSON.stringify({ start_line: startLine, end_line: endLine }),
    }),
  bundleUrl: (id: string) => `${API}/projects/${id}/bundle`,
  importBundle: (bundle: unknown) =>
    request<Project>('/projects/import', { method: 'POST', body: JSON.stringify(bundle) }),
  getSettings: () => request<Settings>('/settings'),
  putSettings: (updates: Partial<Settings>) =>
    request<Settings>('/settings', { method: 'PUT', body: JSON.stringify(updates) }),
  getStorage: () => request<StorageInfo>('/storage'),
  clearStorage: (what: string) => request<{ ok: boolean; freed: number }>('/storage/clear', { method: 'POST', body: JSON.stringify({ what }) }),
  videoFonts: () => request<{ fonts: string[] }>('/video/fonts'),
  uploadVideoAsset: (kind: 'image' | 'video', file: File, onProgress?: (pct: number) => void) =>
    uploadWithProgress<{ name: string; size: number; kind: string }>(`${API}/video/assets`, (form) => {
      form.append('kind', kind)
      form.append('file', file)
    }, onProgress),
  startVideo: (id: string, body: Record<string, unknown>) =>
    request<{ job_id: string; existing: boolean }>(`/projects/${id}/video`, { method: 'POST', body: JSON.stringify(body) }),
  searchLyrics: (params: { q?: string; title?: string; artist?: string }) => {
    const sp = new URLSearchParams()
    if (params.q) sp.set('q', params.q)
    if (params.title) sp.set('title', params.title)
    if (params.artist) sp.set('artist', params.artist)
    return request<LyricsSearchResponse>(`/lyrics/search?${sp.toString()}`)
  },
  fetchLyrics: (params: { source: string; id?: string; url?: string }) => {
    const sp = new URLSearchParams({ source: params.source })
    if (params.id) sp.set('id', params.id)
    if (params.url) sp.set('url', params.url)
    return request<LyricsFetchResult>(`/lyrics/fetch?${sp.toString()}`)
  },
  listRenders: (id: string) => request<import('./types').RenderInfo[]>(`/projects/${id}/renders`),
  deleteRender: (id: string, name: string) => request<{ ok: boolean }>(`/projects/${id}/renders/${encodeURIComponent(name)}`, { method: 'DELETE' }),
}

function uploadWithProgress<T>(
  url: string,
  buildForm: (form: FormData) => void,
  onProgress?: (pct: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T)
        } catch {
          reject(new ApiError('Invalid server response', xhr.status))
        }
      } else {
        let msg = `Upload failed (${xhr.status})`
        try {
          const d = JSON.parse(xhr.responseText)
          if (d?.detail) msg = typeof d.detail === 'string' ? d.detail : JSON.stringify(d.detail)
        } catch {
          /* ignore */
        }
        reject(new ApiError(msg, xhr.status))
      }
    }
    xhr.onerror = () => reject(new ApiError('Upload failed. Is the backend running?', 0))
    const form = new FormData()
    buildForm(form)
    xhr.send(form)
  })
}

export function uploadAudio(projectId: string, file: File, onProgress?: (pct: number) => void): Promise<Project> {
  return uploadWithProgress<Project>(`${API}/projects/${projectId}/audio`, (form) => form.append('file', file), onProgress)
}

export function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadJson(filename: string, data: unknown) {
  downloadText(filename, JSON.stringify(data, null, 2), 'application/json')
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}
