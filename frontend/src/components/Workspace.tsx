import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { engine } from '../audioEngine'
import { useStudio } from '../store'
import type { PreviewStyle } from '../types'
import EditorModal from './EditorModal'
import ExportModal from './ExportModal'
import LeftPanel from './LeftPanel'
import LyricsPreview from './LyricsPreview'
import PlayerBar from './PlayerBar'
import ProgressModal from './ProgressModal'
import VideoModal from './VideoModal'

export default function Workspace({
  exportOpen,
  onExportOpenChange,
}: {
  exportOpen: boolean
  onExportOpenChange: (v: boolean) => void
}) {
  const { project, settings, updateSettings, job, jobKind } = useStudio()
  const [editorOpen, setEditorOpen] = useState(false)
  const setExportOpen = onExportOpenChange
  const [videoOpen, setVideoOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [mobilePanel, setMobilePanel] = useState<'setup' | 'lyrics'>('lyrics')

  const style = (settings?.default_style as PreviewStyle) || 'spicy'
  const setStyle = (s: PreviewStyle) => updateSettings({ default_style: s })

  // Fullscreen state sync with the browser
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      setFullscreen((v) => !v)
    }
  }

  // Keyboard shortcuts: Space = play/pause, arrows = seek, F = fullscreen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const tag = el?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable) return
      if (e.code === 'Space' && !(el instanceof HTMLButtonElement)) {
        e.preventDefault()
        void engine.toggle()
      } else if (e.key === 'ArrowLeft') {
        engine.seek(engine.getTime() - 5)
      } else if (e.key === 'ArrowRight') {
        engine.seek(engine.getTime() + 5)
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) {
        void toggleFullscreen()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Close modals when project changes
  useEffect(() => {
    setEditorOpen(false)
    onExportOpenChange(false)
    setVideoOpen(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id])

  const syncModalVisible = Boolean(job && jobKind === 'sync' && project)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Mobile tabs */}
      <div className="flex shrink-0 gap-1 border-b border-white/[0.06] bg-ink-950/50 p-2 lg:hidden">
        <button
          className={`flex-1 rounded-xl px-3 py-2 text-xs font-medium transition ${mobilePanel === 'setup' ? 'bg-white/[0.08] text-white' : 'text-zinc-400'}`}
          onClick={() => setMobilePanel('setup')}
        >
          Setup & Lyrics Input
        </button>
        <button
          className={`flex-1 rounded-xl px-3 py-2 text-xs font-medium transition ${mobilePanel === 'lyrics' ? 'bg-white/[0.08] text-white' : 'text-zinc-400'}`}
          onClick={() => setMobilePanel('lyrics')}
        >
          Lyrics Preview
        </button>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT PANEL */}
        <aside
          className={`w-full shrink-0 border-r border-white/[0.06] bg-ink-900/50 lg:flex lg:w-[372px] xl:w-[400px] ${
            mobilePanel === 'setup' ? 'flex' : 'hidden lg:flex'
          }`}
          style={{ maxHeight: '100%' }}
        >
          <div className="min-h-0 w-full">
            <LeftPanel onOpenExport={() => setExportOpen(true)} onOpenEditor={() => setEditorOpen(true)} onOpenVideo={() => setVideoOpen(true)} />
          </div>
        </aside>

        {/* CENTER + BOTTOM */}
        <main className={`min-w-0 flex-1 flex-col lg:flex ${mobilePanel === 'lyrics' ? 'flex' : 'hidden lg:flex'}`}>
          <div className="flex min-h-0 flex-1 flex-col p-2.5 sm:p-3.5">
            <LyricsPreview style={style} onStyleChange={setStyle} fullscreen={fullscreen} onToggleFullscreen={() => void toggleFullscreen()} />
          </div>
          <PlayerBar />
        </main>
      </div>

      <AnimatePresence>
        {syncModalVisible && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <ProgressModal />
          </motion.div>
        )}
      </AnimatePresence>

      {project && <EditorModal open={editorOpen} onClose={() => setEditorOpen(false)} />}
      {project && <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />}
      {project && <VideoModal open={videoOpen} onClose={() => setVideoOpen(false)} />}
    </div>
  )
}
