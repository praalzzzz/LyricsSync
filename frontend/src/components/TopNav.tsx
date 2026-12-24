import { motion } from 'framer-motion'
import { FolderOpen, Plus, Settings as SettingsIcon, Sparkles, Upload, AudioWaveform } from 'lucide-react'
import { useStudio } from '../store'

export default function TopNav({ onOpenExport }: { onOpenExport?: () => void }) {
  const { view, setView, project, newProject, toast, health } = useStudio()

  const handleNew = async () => {
    await newProject()
  }

  return (
    <header className="relative z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-ink-950/70 px-4 backdrop-blur-xl sm:px-6">
      <button
        onClick={() => setView(project ? 'studio' : 'projects')}
        className="group flex items-center gap-3 text-left"
      >
        <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-purple-500 to-blue-500 shadow-glow transition group-hover:shadow-[0_0_30px_-4px_rgba(139,92,246,0.8)]">
          <AudioWaveform className="h-5 w-5 text-white" />
        </span>
        <span className="leading-tight">
          <span className="block text-[15px] font-bold tracking-tight text-white">
            Lumina <span className="gradient-text">Sync</span>
          </span>
          <span className="hidden text-[10px] font-medium uppercase tracking-[0.2em] text-zinc-500 sm:block">
            Lyrics Synchronization Studio
          </span>
        </span>
      </button>

      <nav className="flex items-center gap-1 sm:gap-1.5">
        <NavButton active={view === 'studio'} onClick={() => (project ? setView('studio') : void newProject())} icon={<Sparkles className="h-4 w-4" />} label="Studio" />
        <button
          onClick={() => void handleNew()}
          className="btn-ghost !px-3 !py-2 text-xs sm:text-sm"
          title="New Project"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">New Project</span>
        </button>
        <NavButton active={view === 'projects'} onClick={() => setView('projects')} icon={<FolderOpen className="h-4 w-4" />} label="Projects" />
        <button
          onClick={() => {
            onOpenExport?.()
          }}
          className="btn-ghost !px-3 !py-2 text-xs sm:text-sm"
          title="Export"
        >
          <Upload className="h-4 w-4" />
          <span className="hidden sm:inline">Export</span>
        </button>
        <NavButton active={view === 'settings'} onClick={() => setView('settings')} icon={<SettingsIcon className="h-4 w-4" />} label="Settings" />
      </nav>

      <div className="hidden items-center gap-2 lg:flex">
        {health && (
          <span
            className={`chip border ${
              health.gpu.cuda
                ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                : 'border-white/10 bg-white/[0.04] text-zinc-400'
            }`}
            title={health.gpu.cuda ? `${health.gpu.device_name} • CUDA ready` : 'CPU mode'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${health.gpu.cuda ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
            {health.gpu.cuda ? 'GPU ready' : 'CPU mode'}
          </span>
        )}
      </div>
    </header>
  )
}

function NavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`relative flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors sm:text-sm ${
        active ? 'text-white' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
      }`}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-xl border border-accent/30 bg-gradient-to-r from-violet-500/20 to-blue-500/15"
          transition={{ type: 'spring', stiffness: 500, damping: 35 }}
        />
      )}
      <span className="relative">{icon}</span>
      <span className="relative hidden md:inline">{label}</span>
    </motion.button>
  )
}
