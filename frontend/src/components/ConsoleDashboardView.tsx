import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from '../audio/soundEngine'
import { CausalMetamorphosisCanvas } from './CausalMetamorphosisCanvas'

export interface ConsoleDashboardViewProps {
  open: boolean
  verifiedDocName?: string
  onExit: () => void
}

type AnalysisMode = 'idle' | 'risk' | 'causal'

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function computeDeterministicScore(query: string, mode: AnalysisMode): number {
  const clean = query.trim().toLowerCase()
  if (!clean) {
    return mode === 'causal' ? 68 : 74
  }
  let hash = 0
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) % 1000
  }
  const base = 24 + (hash % 68) // 24 .. 91
  return mode === 'causal' ? clamp(18, base - 6, 94) : base
}

function getRiskTier(score: number): {
  label: string
  dotClass: string
  barClass: string
  textClass: string
} {
  if (score >= 70) {
    return {
      label: 'High Exposure',
      dotClass: 'bg-[#FF4200]',
      barClass: 'bg-[#FF4200]',
      textClass: 'text-[#FF4200]',
    }
  }
  if (score >= 42) {
    return {
      label: 'Moderate Exposure',
      dotClass: 'bg-[#7AA7FF]',
      barClass: 'bg-[#1442FF]',
      textClass: 'text-[#7AA7FF]',
    }
  }
  return {
    label: 'Low Exposure',
    dotClass: 'bg-[#4ADE80]',
    barClass: 'bg-[#4ADE80]',
    textClass: 'text-[#4ADE80]',
  }
}

export function ConsoleDashboardView({
  open,
  verifiedDocName,
  onExit,
}: ConsoleDashboardViewProps) {
  const [query, setQuery] = useState('')
  const [activeMode, setActiveMode] = useState<AnalysisMode>('idle')
  const [targetScore, setTargetScore] = useState(74)
  const [displayScore, setDisplayScore] = useState(74)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [activeTargetLabel, setActiveTargetLabel] = useState(
    'Nhava Sheva (INNSA) → Rotterdam (NLRTM)'
  )
  const [soundOn, setSoundOn] = useState(soundEngine.isEnabled())

  const containerRef = useRef<HTMLDivElement | null>(null)
  const cursorDotRef = useRef<HTMLDivElement | null>(null)
  const phaseRef = useRef(0.96)
  const textBackdropRef = useRef(0.86)
  const tiltRef = useRef({ x: 0, y: 0 })
  const targetTiltRef = useRef({ x: 0, y: 0 })
  const analyzeTimerRef = useRef<number | null>(null)
  const scoreRafRef = useRef(0)
  const displayScoreRef = useRef(74)

  useEffect(() => {
    return soundEngine.subscribe((enabled) => {
      setSoundOn(enabled)
    })
  }, [])

  // Hide FloatingPillNav via existing CSS rule when console is open
  useEffect(() => {
    if (open) {
      document.body.classList.add('argus-overlay-open')
    }
    return () => {
      document.body.classList.remove('argus-overlay-open')
    }
  }, [open])

  // Escape key exits console
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        soundEngine.playPortalShift(false)
        onExit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onExit])

  // Clean up timer on unmount
  useEffect(() => {
    return () => {
      if (analyzeTimerRef.current !== null) {
        window.clearTimeout(analyzeTimerRef.current)
      }
      cancelAnimationFrame(scoreRafRef.current)
    }
  }, [])

  // Smooth tabular risk score tween
  useEffect(() => {
    cancelAnimationFrame(scoreRafRef.current)
    const startVal = displayScoreRef.current
    if (startVal === targetScore) return

    const startTs = performance.now()
    const duration = 520

    const tick = (now: number) => {
      const t = clamp(0, (now - startTs) / duration, 1)
      const eased = 1 - Math.pow(1 - t, 3)
      const nextVal = Math.round(startVal + (targetScore - startVal) * eased)
      displayScoreRef.current = nextVal
      setDisplayScore(nextVal)
      if (t < 1) {
        scoreRafRef.current = requestAnimationFrame(tick)
      }
    }

    scoreRafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(scoreRafRef.current)
  }, [targetScore])

  // Ambient WebGL2 glass pointer tilt & Rescue Vermilion pinpoint dot
  useEffect(() => {
    if (!open) return

    let rafId = 0
    let prevTs = performance.now()

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      targetTiltRef.current.x = clamp(-1, (e.clientX / w) * 2 - 1, 1)
      targetTiltRef.current.y = clamp(-1, (e.clientY / h) * 2 - 1, 1)

      const el = e.target instanceof Element ? e.target : null
      const overChrome = Boolean(el?.closest('[data-chrome-zone="true"]'))

      if (containerRef.current) {
        containerRef.current.style.cursor = overChrome ? 'default' : 'none'
      }
      if (cursorDotRef.current) {
        if (overChrome) {
          cursorDotRef.current.style.opacity = '0'
        } else {
          cursorDotRef.current.style.opacity = '1'
          cursorDotRef.current.style.transform = `translate3d(${e.clientX - 3.5}px, ${e.clientY - 3.5}px, 0)`
        }
      }
    }

    const onPointerLeave = () => {
      targetTiltRef.current.x = 0
      targetTiltRef.current.y = 0
      if (cursorDotRef.current) {
        cursorDotRef.current.style.opacity = '0'
      }
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now
      const rate = 1 - Math.exp(-7.5 * dt)
      tiltRef.current.x += (targetTiltRef.current.x - tiltRef.current.x) * rate
      tiltRef.current.y += (targetTiltRef.current.y - tiltRef.current.y) * rate
      rafId = requestAnimationFrame(tick)
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('mouseleave', onPointerLeave)
    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', onPointerLeave)
    }
  }, [open])

  const runAction = useCallback(
    (mode: 'risk' | 'causal') => {
      if (analyzeTimerRef.current !== null) {
        window.clearTimeout(analyzeTimerRef.current)
      }
      soundEngine.playPortalShift(true)
      setActiveMode(mode)
      setIsAnalyzing(true)
      const trimmed = query.trim()
      if (trimmed) {
        setActiveTargetLabel(trimmed)
      }

      analyzeTimerRef.current = window.setTimeout(() => {
        setTargetScore(computeDeterministicScore(trimmed, mode))
        setIsAnalyzing(false)
        soundEngine.playLockPing()
      }, 420)
    },
    [query]
  )

  if (!open) return null

  const tier = getRiskTier(displayScore)
  const filledSegments = Math.round((displayScore / 100) * 16)

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="ARGUS Console Dashboard"
      className="fixed inset-0 z-[75] select-none bg-[#070F18] text-[#E8EEF2] flex flex-col justify-between overflow-y-auto"
    >
      {/* Subtle Ambient Blown-Glass Peripheral Surface */}
      <div className="fixed inset-0 pointer-events-none">
        <CausalMetamorphosisCanvas
          phaseRef={phaseRef}
          textBackdropRef={textBackdropRef}
          tiltRef={tiltRef}
          paused={!open}
        />
      </div>

      {/* Crisp 7px Rescue Vermilion Optical Pinpoint Dot */}
      <div
        ref={cursorDotRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 z-40 h-[7px] w-[7px] rounded-full bg-[#FF4200] opacity-0 transition-opacity duration-150 will-change-transform"
      />

      {/* Top Navigation Rail */}
      <header className="relative z-30 h-16 shrink-0 px-6 md:px-10 flex items-center justify-between border-b border-white/[0.06]">
        <div className="flex items-center gap-4">
          <button
            type="button"
            data-chrome-zone="true"
            onClick={() => {
              soundEngine.playPortalShift(false)
              onExit()
            }}
            className="inline-flex items-baseline font-display font-bold tracking-[-0.02em] text-[19px] text-[#E8EEF2] cursor-pointer"
          >
            ARGUS<span className="text-[#FF4200]">.</span>
          </button>

          <span className="hidden sm:inline-flex items-center gap-2 px-3 py-1 rounded-full border border-white/10 bg-[#0A1320]/70 font-mono text-[10px] tracking-[0.14em] uppercase text-[#E8EEF2]/70">
            <span
              className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]"
              aria-hidden="true"
            />
            <span>{verifiedDocName || 'Console Active'}</span>
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            data-chrome-zone="true"
            onClick={() => soundEngine.toggleSound()}
            aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
            className="relative w-9 h-9 rounded-full border border-[#E8EEF2]/18 bg-[#070F18]/55 backdrop-blur-md hover:border-[#FF4200] flex items-center justify-center transition-colors cursor-pointer"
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
                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#FF4200]"
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            data-chrome-zone="true"
            onPointerEnter={() => soundEngine.playHoverTick(0)}
            onClick={() => {
              soundEngine.playPortalShift(false)
              onExit()
            }}
            className="h-9 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#070F18]/55 backdrop-blur-md text-[12px] font-medium text-[#E8EEF2] hover:border-[#1442FF] hover:bg-[#1442FF] transition-all duration-300 cursor-pointer"
          >
            ← Exit Console
          </button>
        </div>
      </header>

      {/* Spacious Uncramped Console Workspace */}
      <main className="relative z-20 flex-1 flex items-center justify-center px-6 md:px-14 py-12 md:py-16">
        <div className="w-full max-w-[960px] flex flex-col gap-12 md:gap-16 animate-stage-reveal">
          {/* 1. Search Bar + Analyze Risk / Causal Analysis Buttons */}
          <section aria-label="Entity Search and Analysis" className="space-y-6">
            <div className="inline-flex items-center gap-2 font-mono text-[10.5px] tracking-[0.2em] uppercase text-[#7AA7FF]/80">
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-[#FF4200] argus-pulse-dot"
                aria-hidden="true"
              />
              <span>Intelligence Console</span>
            </div>

            <form
              data-chrome-zone="true"
              onSubmit={(e) => {
                e.preventDefault()
                runAction('risk')
              }}
              className="space-y-5"
            >
              {/* Spacious Search Bar with Colored Gradient Border */}
              <div className="p-[1.5px] rounded-full bg-gradient-to-r from-[#1442FF] via-[#7AA7FF] to-[#FF4200]/85 shadow-[0_0_26px_rgba(20,66,255,0.28)] transition-shadow duration-300 focus-within:shadow-[0_0_36px_rgba(20,66,255,0.52)]">
                <div className="relative flex items-center w-full h-14 md:h-16 rounded-full bg-[#0A1320]/94 backdrop-blur-xl px-6">
                  <svg
                    viewBox="0 0 20 20"
                    className="w-4.5 h-4.5 text-[#7AA7FF]/85 shrink-0 mr-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="9" cy="9" r="6" />
                    <path d="M13.5 13.5L17 17" />
                  </svg>

                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search supplier, GSTIN, port corridor, or consignment…"
                    aria-label="Search supplier, GSTIN, port corridor, or consignment"
                    className="w-full bg-transparent text-[#E8EEF2] placeholder:text-[#E8EEF2]/38 font-sans text-[14.5px] md:text-[15.5px] focus:outline-none"
                  />

                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="ml-3 font-mono text-[11px] text-[#E8EEF2]/45 hover:text-[#E8EEF2] transition-colors cursor-pointer shrink-0"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Generously Spaced Action Buttons */}
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <button
                  type="button"
                  onPointerEnter={() => soundEngine.playHoverTick(0)}
                  onClick={() => runAction('risk')}
                  className={`h-12 px-7 rounded-full border font-sans text-[13.5px] font-semibold tracking-[-0.01em] inline-flex items-center gap-2.5 transition-all duration-300 cursor-pointer ${
                    activeMode === 'risk'
                      ? 'border-[#1442FF] bg-[#1442FF] text-[#F4F7FA] shadow-[0_12px_30px_rgba(20,66,255,0.35)]'
                      : 'border-[#E8EEF2]/20 bg-[#ECE9E1] hover:bg-[#1442FF] hover:border-[#1442FF] text-[#070F18] hover:text-[#F4F7FA] shadow-[0_12px_30px_rgba(0,0,0,0.35)]'
                  }`}
                >
                  <span>Analyze Risk</span>
                  <span className="text-[13px]">↗</span>
                </button>

                <button
                  type="button"
                  onPointerEnter={() => soundEngine.playHoverTick(1)}
                  onClick={() => runAction('causal')}
                  className={`h-12 px-7 rounded-full border font-sans text-[13.5px] font-semibold tracking-[-0.01em] inline-flex items-center gap-2.5 transition-all duration-300 cursor-pointer ${
                    activeMode === 'causal'
                      ? 'border-[#7AA7FF] bg-[#1442FF]/22 text-[#E8EEF2] shadow-[0_12px_30px_rgba(20,66,255,0.24)]'
                      : 'border-[#E8EEF2]/20 bg-[#0A1320]/70 hover:border-[#7AA7FF] hover:bg-[#1442FF]/15 text-[#E8EEF2]'
                  }`}
                >
                  <span>Causal Analysis</span>
                  <span className="text-[13px] text-[#7AA7FF]">→</span>
                </button>
              </div>
            </form>
          </section>

          {/* 2. Spacious Risk Score Display */}
          <section
            aria-label="Risk Score"
            className="border-t border-white/10 pt-10 md:pt-12 grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-12 items-end"
          >
            <div className="md:col-span-5 space-y-3">
              <div className="font-sans text-[13px] font-medium text-[#E8EEF2]/50">
                {activeMode === 'causal'
                  ? 'Causal Exposure Index'
                  : 'Aggregate Risk Score'}
              </div>

              <div className="flex items-baseline gap-3">
                <span className="font-display font-semibold text-[clamp(4rem,7.5vw,6.25rem)] leading-none tracking-[-0.04em] text-[#E8EEF2] tabular-nums">
                  {displayScore}
                </span>
                <span className="font-mono text-[14px] text-[#E8EEF2]/40">
                  / 100
                </span>
              </div>

              <div className="inline-flex items-center gap-2.5 pt-1">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isAnalyzing ? 'bg-[#1442FF] argus-pulse-dot' : tier.dotClass
                  }`}
                  aria-hidden="true"
                />
                <span
                  className={`font-mono text-[11px] tracking-[0.12em] uppercase ${
                    isAnalyzing ? 'text-[#7AA7FF]' : tier.textClass
                  }`}
                >
                  {isAnalyzing ? 'Computing Signal…' : tier.label}
                </span>
              </div>
            </div>

            <div className="md:col-span-7 space-y-5 md:pb-2">
              <div className="flex items-center justify-between gap-4 font-mono text-[11px] text-[#E8EEF2]/50">
                <span className="truncate">Target · {activeTargetLabel}</span>
                <span className="shrink-0 text-[#7AA7FF]">
                  {activeMode === 'causal'
                    ? 'DML Counterfactual'
                    : activeMode === 'risk'
                      ? 'Multi-Wire Risk Scan'
                      : 'Baseline Telemetry'}
                </span>
              </div>

              {/* Wide Segmented Telemetry Bar */}
              <div className="flex gap-1.5 h-2">
                {Array.from({ length: 16 }).map((_, i) => (
                  <div
                    key={i}
                    className={`flex-1 rounded-[2px] transition-colors duration-300 ${
                      i < filledSegments ? tier.barClass : 'bg-white/10'
                    }`}
                  />
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Minimal Bottom Rail */}
      <footer className="relative z-20 h-14 shrink-0 px-6 md:px-10 border-t border-[#E8EEF2]/10 flex items-center justify-between font-sans text-[12.5px] text-[#E8EEF2]/45">
        <span>Argus Causal Systems</span>
        <span className="font-mono text-[10.5px] tracking-[0.14em] uppercase">
          ESC to exit
        </span>
      </footer>
    </div>
  )
}
