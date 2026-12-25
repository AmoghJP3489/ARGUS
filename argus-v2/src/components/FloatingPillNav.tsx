import type Lenis from 'lenis'
import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from '../audio/soundEngine'

export interface FloatingPillNavProps {
  lenisRef: React.RefObject<Lenis | null>
}

type SectionKey = '01' | '02' | '03'

function formatUtcClock(): string {
  const now = new Date()
  const hh = String(now.getUTCHours()).padStart(2, '0')
  const mm = String(now.getUTCMinutes()).padStart(2, '0')
  const ss = String(now.getUTCSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss} UTC`
}

export function FloatingPillNav({ lenisRef }: FloatingPillNavProps) {
  const [visible, setVisible] = useState(false)
  const [activeSection, setActiveSection] = useState<SectionKey>('02')
  const [clockText, setClockText] = useState<string>(() => formatUtcClock())
  const [soundOn, setSoundOn] = useState<boolean>(soundEngine.isEnabled())

  const progressBarRef = useRef<HTMLDivElement | null>(null)
  const visibleRef = useRef(false)
  const activeSectionRef = useRef<SectionKey>('02')

  // Subscribe to global soundEngine state
  useEffect(() => {
    return soundEngine.subscribe((enabled) => {
      setSoundOn(enabled)
    })
  }, [])

  // Live 1Hz UTC clock
  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(formatUtcClock())
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  // Locked 60fps scroll progress line + section threshold tracking (zero per-frame React state)
  useEffect(() => {
    let cancelled = false
    let rafId = 0

    const tick = () => {
      if (cancelled) return

      const scrollY = window.scrollY || document.documentElement.scrollTop || 0
      const vh = window.innerHeight || 800
      const docHeight = Math.max(
        1,
        document.documentElement.scrollHeight - vh
      )
      const totalProgress = Math.min(1, Math.max(0, scrollY / docHeight))

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${totalProgress.toFixed(4)})`
      }

      const act02 = document.getElementById('act-02')
      const act03 = document.getElementById('act-03')

      const act02Top = act02 ? act02.getBoundingClientRect().top : vh * 2
      const act03Top = act03 ? act03.getBoundingClientRect().top : vh * 3

      // Reveal floating pill only once user scrolls past Act 01 hero into Act 02
      const shouldShow = act02Top <= vh * 0.55
      if (shouldShow !== visibleRef.current) {
        visibleRef.current = shouldShow
        setVisible(shouldShow)
      }

      const nextSection: SectionKey =
        act03Top <= vh * 0.45 ? '03' : act02Top <= vh * 0.5 ? '02' : '01'

      if (nextSection !== activeSectionRef.current) {
        activeSectionRef.current = nextSection
        setActiveSection(nextSection)
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [])

  const handleJump = useCallback(
    (target: SectionKey) => {
      const lenis = lenisRef.current
      if (target === '01') {
        const heroLockedY = Math.round((window.innerHeight || 800) * 1.4)
        if (lenis) {
          lenis.scrollTo(heroLockedY, { duration: 1.1 })
        } else {
          window.scrollTo({ top: heroLockedY, behavior: 'smooth' })
        }
        return
      }

      const el = document.getElementById(target === '02' ? 'act-02' : 'act-03')
      if (!el) return
      if (lenis) {
        lenis.scrollTo(el, { duration: 1.1 })
      } else {
        el.scrollIntoView({ behavior: 'smooth' })
      }
    },
    [lenisRef]
  )

  const handleToggleSound = useCallback(() => {
    soundEngine.toggleSound()
  }, [])

  return (
    <nav
      aria-label="Primary section navigation"
      className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] max-w-[660px] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        visible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 -translate-y-6 pointer-events-none'
      }`}
    >
      <div className="relative overflow-hidden rounded-full h-11 px-3.5 md:px-4 flex items-center justify-between gap-2 md:gap-4 backdrop-blur-xl border bg-[#070F18]/78 border-[#E8EEF2]/16 text-[#E8EEF2] shadow-[0_18px_44px_rgba(0,0,0,0.48)]">
        {/* Left: Section Jump Pills */}
        <div className="flex items-center gap-0.5 md:gap-1">
          {(
            [
              { key: '01', label: 'Hero' },
              { key: '02', label: 'Engine' },
              { key: '03', label: 'Thesis' },
            ] as const
          ).map((item) => {
            const isActive = activeSection === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleJump(item.key)}
                className={`px-2.5 md:px-3 h-7 rounded-full font-sans text-[12.5px] font-medium tracking-normal transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#E8EEF2] text-[#070F18]'
                    : 'text-[#E8EEF2]/60 hover:text-[#E8EEF2]'
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        {/* Center: ARGUS. Wordmark */}
        <button
          type="button"
          onClick={() => handleJump('01')}
          className="hidden sm:inline-flex items-baseline font-display font-bold tracking-[-0.02em] text-[15px] cursor-pointer shrink-0"
        >
          <span>ARGUS</span>
          <span className="text-[#FF4200]">.</span>
        </button>

        {/* Right: Live UTC Clock + Sound Toggle */}
        <div className="flex items-center gap-2 md:gap-2.5 shrink-0">
          <span className="hidden md:inline font-mono text-[10px] tracking-[0.12em] text-[#E8EEF2]/60 tabular-nums">
            {clockText}
          </span>

          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
            title={soundOn ? 'Sound ON' : 'Sound OFF'}
            className="relative w-7 h-7 rounded-full border border-[#E8EEF2]/18 hover:border-[#FF4200] flex items-center justify-center transition-colors cursor-pointer"
          >
            <svg
              viewBox="0 0 16 16"
              className="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2.5 6.2v3.6h2.4l3.3 2.7V3.5L4.9 6.2H2.5z" />
              {soundOn ? (
                <path d="M10.8 5.3a3.6 3.6 0 0 1 0 5.4M12.8 3.7a6 6 0 0 1 0 8.6" />
              ) : (
                <path d="M10.8 6l3 4m0-4l-3 4" />
              )}
            </svg>
            {!soundOn && (
              <span
                className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[#FF4200]"
                aria-hidden="true"
              />
            )}
          </button>
        </div>

        {/* Razor-Thin 1.5px Electric Cobalt (#1442FF) Scroll Progress Line */}
        <div
          ref={progressBarRef}
          aria-hidden="true"
          style={{ transform: 'scaleX(0)' }}
          className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-[#1442FF] origin-left will-change-transform"
        />
      </div>
    </nav>
  )
}
