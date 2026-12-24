import WaveSurfer from 'wavesurfer.js'

type Listener = () => void

/**
 * Single audio engine for the whole app. The HTMLAudioElement clock of WaveSurfer
 * is the source of truth for lyric highlighting, so seeking and speed changes stay
 * perfectly in sync.
 */
class AudioEngine {
  ws: WaveSurfer | null = null
  ready = false
  playing = false
  loading = false
  duration = 0
  currentUrl = ''
  error: string | null = null
  private listeners = new Set<Listener>()
  private rate = 1
  private volume = 1

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    this.listeners.forEach((fn) => fn())
  }

  load(url: string, container: HTMLElement) {
    if (this.ws && this.currentUrl === url) return
    this.destroy()
    this.currentUrl = url
    this.ready = false
    this.playing = false
    this.loading = true
    this.duration = 0
    this.error = null
    this.emit()

    const ws = WaveSurfer.create({
      container,
      url,
      height: 76,
      waveColor: 'rgba(148, 163, 184, 0.34)',
      progressColor: '#8b5cf6',
      cursorColor: 'rgba(167, 139, 250, 0.95)',
      cursorWidth: 2,
      barWidth: 2,
      barGap: 3,
      barRadius: 3,
      normalize: true,
      dragToSeek: true,
      interact: true,
    })
    this.ws = ws
    ws.setPlaybackRate(this.rate, true)
    ws.setVolume(this.volume)
    ws.on('ready', () => {
      this.ready = true
      this.loading = false
      this.duration = ws.getDuration()
      this.emit()
    })
    ws.on('play', () => {
      this.playing = true
      this.emit()
    })
    ws.on('pause', () => {
      this.playing = false
      this.emit()
    })
    ws.on('finish', () => {
      this.playing = false
      this.emit()
    })
    ws.on('error', (err: Error) => {
      this.error = err?.message || 'Could not decode the audio file'
      this.loading = false
      this.ready = false
      this.emit()
    })
  }

  destroy() {
    if (this.ws) {
      try {
        this.ws.destroy()
      } catch {
        /* ignore */
      }
    }
    this.ws = null
    this.ready = false
    this.playing = false
    this.loading = false
    this.emit()
  }

  unload() {
    this.currentUrl = ''
    this.destroy()
    this.duration = 0
  }

  reload(url: string, container: HTMLElement) {
    this.currentUrl = ''
    this.load(url, container)
  }

  async play() {
    if (!this.ws) return
    try {
      await this.ws.play()
    } catch {
      /* blocked by browser until user gesture */
    }
  }

  pause() {
    this.ws?.pause()
  }

  async toggle() {
    if (!this.ws) return
    if (this.playing) this.pause()
    else await this.play()
  }

  seek(t: number, play?: boolean) {
    if (!this.ws) return
    const clamped = Math.max(0, Math.min(Math.max(0.001, this.duration - 0.01), t))
    this.ws.setTime(clamped)
    if (play) void this.play()
  }

  setRate(rate: number) {
    this.rate = rate
    this.ws?.setPlaybackRate(rate, true)
    this.emit()
  }

  getRate() {
    return this.rate
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v))
    this.ws?.setVolume(this.volume)
    this.emit()
  }

  getVolume() {
    return this.volume
  }

  getTime(): number {
    if (!this.ws || !this.ready) return 0
    try {
      return this.ws.getCurrentTime() || 0
    } catch {
      return 0
    }
  }

  getDuration(): number {
    if (!this.ws) return 0
    try {
      return this.ws.getDuration() || this.duration || 0
    } catch {
      return this.duration || 0
    }
  }
}

export const engine = new AudioEngine()
