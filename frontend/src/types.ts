export interface Phoneme {
  phone: string
  start: number
  end: number
}

export interface Word {
  text: string
  start: number
  end: number
  confidence: number
  source?: string
  review?: boolean
  background?: boolean
  in_instrumental?: boolean
  phonemes?: Phoneme[]
  phoneme_source?: string
}

export interface QualityReport {
  overall_confidence: number
  high_sections: number
  medium_sections: number
  low_sections: number
  unmatched_words: number
  suspect_sections: { line: number; start: number; end: number; text: string; reasons: string[] }[]
  missing_vocal_sections: { start: number; end: number; duration: number }[]
  note?: string
}

export interface RefinementInfo {
  model?: string | null
  checked?: number
  improved?: number
  note?: string | null
}

export interface LyricLine {
  id?: string
  start: number
  end: number
  text: string
  words: Word[]
  section?: string | null
  confidence?: number
  review?: boolean
}

export interface ResultMeta {
  matched_words?: number
  total_words?: number
  coverage?: number
  transcript_words?: number
  low_confidence_lines?: number
  unaligned_lines?: number
  low_confidence_threshold?: number
  pass?: string
  cached?: boolean
  forced_alignment?: boolean
  forced_alignment_note?: string
  forced_aligned_lines?: number
  forced_aligned_words?: number
  align_model?: string
  alignment_mode?: string
  preset?: string
  mumble_mode?: boolean
  phonemes?: boolean
  refinement?: RefinementInfo | null
  quality?: QualityReport
  realign_note?: string
  whisper_model?: string
  device?: string
  separation?: boolean
  transcribe_language?: string
  elapsed_sec?: number
  vocal_segments?: number
  [key: string]: unknown
}

export interface RenderInfo {
  file: string
  url: string
  width: number
  height: number
  fps: number
  duration: number
  size: number
  mtime?: number
}

export interface SyncResult {
  title: string
  artist: string
  language: string
  duration: number
  lines: LyricLine[]
  meta: ResultMeta
  renders?: RenderInfo[]
}

export interface Project {
  id: string
  name: string
  title: string
  artist: string
  lyrics: string
  audio_file: string | null
  audio_original_name: string | null
  audio_hash: string | null
  audio_size: number
  duration: number
  status: 'draft' | 'ready' | 'syncing' | 'synced' | 'error' | string
  error: string | null
  has_audio: boolean
  has_result: boolean
  result?: SyncResult | null
  editor?: Record<string, unknown> | null
  created_at: number
  updated_at: number
  active_job?: JobInfo | null
  line_count?: number
  word_count?: number
  review_count?: number
}

export interface JobInfo {
  id: string
  type: string
  project_id: string
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  stage: string
  stage_label: string
  progress: number | null
  message: string
  stages_done: string[]
  result: unknown
  error: string | null
  created_at: number
  updated_at: number
}

export interface Settings {
  whisper_model: string
  use_gpu: boolean
  vocal_separation: boolean
  language: string
  quality: string
  forced_alignment: boolean
  align_model: string
  preset: string
  refine_model: string
  refine_passes: number
  phonemes: boolean
  separate_model: string
  default_export: string
  default_style: string
  animation_intensity: number
  font_family: string
  font_size: number
  text_color: string
  highlight_color: string
  line_spacing: number
  text_align: 'left' | 'center' | 'right'
  glow: number
  preview_bg: string
  low_confidence_threshold: number
  hf_endpoint: string
}

export interface ExportFormat {
  id: string
  label: string
  ext: string
  mime: string
  timed: boolean
  word_timing: boolean
}

export interface ExportResult {
  format: string
  label: string
  filename: string
  mime: string
  content: string
  valid: boolean
  errors: string[]
  warnings: string[]
  supports_word_timing: boolean
}

export interface HealthInfo {
  ok: boolean
  ffmpeg: boolean
  gpu: { torch: boolean; cuda: boolean; device_name: string | null; vram_gb: number | null; ctranslate2: boolean; demucs: boolean; ffmpeg: boolean }
  demucs: boolean
  stages: Record<string, string>
  version: string
}

export interface StorageInfo {
  data_dir: string
  total: number
  cache: number
  db_size: number
  project_count: number
  projects: {
    id: string
    name: string
    status: string
    size: number
    audio_size: number
    renders_size: number
    separated_size: number
    has_result: boolean
  }[]
}

export interface LyricsSearchItem {
  source: 'lrclib' | 'genius'
  id: string
  title: string
  artist: string
  album?: string
  duration?: number | null
  has_synced?: boolean
  instrumental?: boolean
  thumbnail?: string
  url?: string
}

export interface LyricsSearchResponse {
  query: string
  results: LyricsSearchItem[]
  errors: Record<string, string>
}

export interface LyricsFetchResult {
  source: string
  id: string
  title: string
  artist: string
  lyrics: string
  synced_lyrics?: string | null
  url?: string
}

export type PreviewStyle = 'spicy' | 'karaoke' | 'minimal' | 'cinematic'
