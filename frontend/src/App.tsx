import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import ProjectsView from './components/ProjectsView'
import SettingsView from './components/SettingsView'
import TopNav from './components/TopNav'
import { Toasts } from './components/ui'
import Workspace from './components/Workspace'
import { StudioProvider, useStudio } from './store'

function Shell() {
  const { view, project, setView, toast } = useStudio()
  const [exportOpen, setExportOpen] = useState(false)

  // Keep the studio mounted (hidden) so audio playback continues while browsing other views
  const openExportFromNav = () => {
    if (!project) {
      toast('Open or create a project first', 'info')
      setView('projects')
      return
    }
    if (!project.result) {
      toast('Run Auto Sync before exporting', 'info')
      setView('studio')
      return
    }
    setView('studio')
    window.setTimeout(() => setExportOpen(true), 60)
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-ink-950">
      {/* Ambient background */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-violet-700/[0.12] blur-[130px]" />
        <div className="absolute -right-40 top-1/3 h-[460px] w-[460px] rounded-full bg-blue-700/[0.09] blur-[130px]" />
        <div className="absolute bottom-[-200px] left-1/3 h-[420px] w-[420px] rounded-full bg-fuchsia-700/[0.06] blur-[130px]" />
        <div
          className="absolute inset-0 opacity-[0.035]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '64px 64px',
            maskImage: 'radial-gradient(ellipse at top, black, transparent 70%)',
            WebkitMaskImage: 'radial-gradient(ellipse at top, black, transparent 70%)',
          }}
        />
      </div>

      <TopNav onOpenExport={openExportFromNav} />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className={view === 'studio' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <Workspace exportOpen={exportOpen} onExportOpenChange={setExportOpen} />
        </div>
        <AnimatePresence mode="wait">
          {view === 'projects' && (
            <motion.div
              key="projects"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22 }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <ProjectsView />
            </motion.div>
          )}
          {view === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22 }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <SettingsView />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Toasts />
    </div>
  )
}

export default function App() {
  return (
    <StudioProvider>
      <Shell />
    </StudioProvider>
  )
}
