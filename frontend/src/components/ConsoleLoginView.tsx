import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from '../audio/soundEngine'
import { CausalMetamorphosisCanvas } from './CausalMetamorphosisCanvas'

export interface ConsoleLoginViewProps {
  open: boolean
  instantClose?: boolean
  onClose: () => void
  onVerifiedEnter?: (
    docName: string,
    origin: { x: number; y: number }
  ) => void
}

type AuthStep = 'google' | 'verify' | 'ready'
type VerifyStatus = 'idle' | 'verifying' | 'verified' | 'error'

interface SelectedDoc {
  name: string
  sizeBytes: number
  mime: string
}

const ACCEPTED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'] as const
const MAX_FILE_BYTES = 25 * 1024 * 1024

const VERIFY_STAGES = [
  { id: '01', label: 'Structural Triage', engine: 'Apache Tika · PDFBox' },
  { id: '02', label: 'Optical Extraction', engine: 'RapidOCR' },
  { id: '03', label: 'Statutory Audit', engine: 'PostgreSQL GST' },
] as const

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function easeOutCubic(t: number): number {
  const x = clamp(0, t, 1)
  return 1 - Math.pow(1 - x, 3)
}

function easeInOutSine(t: number): number {
  const x = clamp(0, t, 1)
  return -(Math.cos(Math.PI * x) - 1) / 2
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isSupportedDocument(file: File): boolean {
  const lower = file.name.toLowerCase()
  const extOk = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
  const mimeOk =
    file.type === 'application/pdf' ||
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp'
  return extOk || mimeOk
}

export function ConsoleLoginView({
  open,
  instantClose = false,
  onClose,
  onVerifiedEnter,
}: ConsoleLoginViewProps) {
  const [rendered, setRendered] = useState(open)
  const [prevOpen, setPrevOpen] = useState(open)
  const [contentVisible, setContentVisible] = useState(false)
  const [step, setStep] = useState<AuthStep>('google')
  const [selectedDoc, setSelectedDoc] = useState<SelectedDoc | null>(null)
  const [verifyStatus, setVerifyStatus] = useState<VerifyStatus>('idle')
  const [activeVerifyStage, setActiveVerifyStage] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [soundOn, setSoundOn] = useState(soundEngine.isEnabled())

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setRendered(true)
      setContentVisible(false)
      setStep('google')
      setSelectedDoc(null)
      setVerifyStatus('idle')
      setActiveVerifyStage(0)
      setUploadError(null)
    } else if (instantClose) {
      setRendered(false)
    }
  }

  const containerRef = useRef<HTMLDivElement | null>(null)
  const stageRevealRef = useRef<HTMLDivElement | null>(null)
  const headerRef = useRef<HTMLElement | null>(null)
  const footerRef = useRef<HTMLElement | null>(null)
  const cursorDotRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // WebGL2 Blown-Glass Liquid Droplet Metamorphosis state (matches CausalIntelligenceSection)
  const phaseRef = useRef(0)
  const textBackdropRef = useRef(0)
  const tiltRef = useRef({ x: 0, y: 0 })
  const targetTiltRef = useRef({ x: 0, y: 0 })
  const animRafRef = useRef(0)
  const verifyTimersRef = useRef<number[]>([])
  const closingRef = useRef(false)
  const renderedRef = useRef(open)

  const clearVerifyTimers = useCallback(() => {
    for (const id of verifyTimersRef.current) {
      window.clearTimeout(id)
    }
    verifyTimersRef.current = []
  }, [])

  useEffect(() => {
    return soundEngine.subscribe((enabled) => {
      setSoundOn(enabled)
    })
  }, [])

  // Clean up verification timers on unmount
  useEffect(() => {
    return () => {
      clearVerifyTimers()
    }
  }, [clearVerifyTimers])

  // Hide FloatingPillNav via existing CSS rule when login portal is open
  useEffect(() => {
    if (rendered) {
      document.body.classList.add('argus-overlay-open')
    } else {
      document.body.classList.remove('argus-overlay-open')
    }
    return () => {
      document.body.classList.remove('argus-overlay-open')
    }
  }, [rendered])

  const handleClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    clearVerifyTimers()
    setContentVisible(false)
    onClose()
  }, [clearVerifyTimers, onClose])

  // Escape key returns to landing page
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, handleClose])

  // 4-Beat Liquid Droplet Metamorphosis Choreography (matches CausalIntelligenceSection)
  useEffect(() => {
    cancelAnimationFrame(animRafRef.current)

    if (open) {
      closingRef.current = false
      renderedRef.current = true
      phaseRef.current = 0
      textBackdropRef.current = 0

      if (containerRef.current) {
        containerRef.current.style.opacity = '0'
      }
      if (stageRevealRef.current) {
        stageRevealRef.current.style.opacity = '0'
        stageRevealRef.current.style.transform = 'translate3d(0, 28px, 0)'
      }
      if (headerRef.current) {
        headerRef.current.style.opacity = '0'
      }
      if (footerRef.current) {
        footerRef.current.style.opacity = '0'
      }

      const startTs = performance.now()
      const durationMs = 2250
      let prevPhase = 0
      let lockThumpPlayed = false
      let fracturePlayed = false
      let revealed = false

      const stepOpen = (now: number) => {
        const rawT = clamp(0, (now - startTs) / durationMs, 1)

        if (containerRef.current) {
          const bgAlpha = easeOutCubic(rawT / 0.14)
          containerRef.current.style.opacity = bgAlpha.toFixed(4)
        }

        const p = easeInOutSine(rawT)
        const deltaP = p - prevPhase
        prevPhase = p
        phaseRef.current = p

        textBackdropRef.current = easeOutCubic((p - 0.78) / 0.22)

        soundEngine.updateCausalEntrySound(p, deltaP)
        if (p >= 0.22 && !lockThumpPlayed) {
          lockThumpPlayed = true
          soundEngine.playCausalLockThump()
        }

        soundEngine.updateCondenseSound(p, deltaP)

        if (p >= 0.58 && !fracturePlayed) {
          fracturePlayed = true
          soundEngine.playDispersionFracture()
        }

        const tReveal = easeOutCubic((p - 0.78) / 0.18)
        const ty = (1 - tReveal) * 28
        if (stageRevealRef.current) {
          stageRevealRef.current.style.opacity = tReveal.toFixed(4)
          stageRevealRef.current.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0)`
        }
        if (headerRef.current) {
          headerRef.current.style.opacity = tReveal.toFixed(4)
        }
        if (footerRef.current) {
          footerRef.current.style.opacity = tReveal.toFixed(4)
        }

        if (tReveal > 0.05 && !revealed) {
          revealed = true
          setContentVisible(true)
        }

        if (rawT < 1) {
          animRafRef.current = requestAnimationFrame(stepOpen)
        } else {
          phaseRef.current = 1
          textBackdropRef.current = 1
          soundEngine.updateCausalEntrySound(0, 0)
          soundEngine.updateCondenseSound(0, 0)
          setContentVisible(true)
        }
      }

      animRafRef.current = requestAnimationFrame(stepOpen)
    } else if (renderedRef.current) {
      if (instantClose) {
        renderedRef.current = false
        closingRef.current = false
        return
      }
      const startTs = performance.now()
      const durationMs = 1050
      const startPhase = phaseRef.current > 0.05 ? phaseRef.current : 1
      let prevPhase = startPhase

      const stepClose = (now: number) => {
        const rawT = clamp(0, (now - startTs) / durationMs, 1)
        const p = startPhase * (1 - easeInOutSine(rawT))
        const deltaP = p - prevPhase
        prevPhase = p

        phaseRef.current = p
        textBackdropRef.current = easeOutCubic((p - 0.78) / 0.22)

        soundEngine.updateCondenseSound(p, deltaP)
        soundEngine.updateCausalEntrySound(p, deltaP)

        const tReveal = easeOutCubic((p - 0.78) / 0.18)
        const ty = (1 - tReveal) * 28
        if (stageRevealRef.current) {
          stageRevealRef.current.style.opacity = tReveal.toFixed(4)
          stageRevealRef.current.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0)`
        }
        if (headerRef.current) {
          headerRef.current.style.opacity = tReveal.toFixed(4)
        }
        if (footerRef.current) {
          footerRef.current.style.opacity = tReveal.toFixed(4)
        }

        if (containerRef.current) {
          const exitAlpha =
            rawT > 0.78 ? 1 - easeOutCubic((rawT - 0.78) / 0.22) : 1
          containerRef.current.style.opacity = exitAlpha.toFixed(4)
        }

        if (rawT < 1) {
          animRafRef.current = requestAnimationFrame(stepClose)
        } else {
          soundEngine.updateCausalEntrySound(0, 0)
          soundEngine.updateCondenseSound(0, 0)
          renderedRef.current = false
          setRendered(false)
          closingRef.current = false
        }
      }

      animRafRef.current = requestAnimationFrame(stepClose)
    }

    return () => {
      cancelAnimationFrame(animRafRef.current)
      soundEngine.updateCausalEntrySound(0, 0)
      soundEngine.updateCondenseSound(0, 0)
    }
  }, [open, instantClose])

  // Smooth inertial pointer tilt for WebGL glass and Rescue Vermilion pinpoint dot
  useEffect(() => {
    if (!rendered) return

    let rafId = 0
    let prevTs = performance.now()

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      const nx = clamp(-1, (e.clientX / w) * 2 - 1, 1)
      const ny = clamp(-1, (e.clientY / h) * 2 - 1, 1)
      targetTiltRef.current.x = nx
      targetTiltRef.current.y = ny

      const el = e.target instanceof Element ? e.target : null
      const overChrome = Boolean(el?.closest('[data-chrome-zone="true"]'))

      if (containerRef.current) {
        containerRef.current.style.cursor =
          overChrome || !open ? 'default' : 'none'
      }
      if (cursorDotRef.current) {
        if (overChrome || !open) {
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
  }, [rendered, open])

  const handleGoogleContinue = () => {
    soundEngine.playPortalShift(true)
    clearVerifyTimers()
    setStep('verify')
    setUploadError(null)
  }

  const handleFileSelect = (file: File | undefined) => {
    if (!file) return
    clearVerifyTimers()
    setUploadError(null)

    if (!isSupportedDocument(file)) {
      setSelectedDoc(null)
      setVerifyStatus('error')
      setUploadError('Unsupported format — upload PDF, PNG, JPG, or WEBP.')
      return
    }

    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      setSelectedDoc(null)
      setVerifyStatus('error')
      setUploadError('File must be non-empty and under 25 MB.')
      return
    }

    soundEngine.playHoverTick(1)
    setSelectedDoc({
      name: file.name,
      sizeBytes: file.size,
      mime: file.type || 'application/pdf',
    })
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
  }

  const handleVerifyDocument = () => {
    if (!selectedDoc || verifyStatus === 'verifying') return
    clearVerifyTimers()
    setUploadError(null)
    setVerifyStatus('verifying')
    setActiveVerifyStage(0)
    soundEngine.playHoverTick(0)

    const t1 = window.setTimeout(() => {
      setActiveVerifyStage(1)
      soundEngine.playHoverTick(1)
    }, 520)

    const t2 = window.setTimeout(() => {
      setActiveVerifyStage(2)
      soundEngine.playHoverTick(2)
    }, 1080)

    const t3 = window.setTimeout(() => {
      setVerifyStatus('verified')
      soundEngine.playLockPing()
    }, 1680)

    verifyTimersRef.current = [t1, t2, t3]
  }

  const handleResetDocument = () => {
    clearVerifyTimers()
    setSelectedDoc(null)
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
    setUploadError(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleBackToGoogle = () => {
    clearVerifyTimers()
    soundEngine.playPortalShift(false)
    setStep('google')
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
    setUploadError(null)
  }

  const handleLaunchConsole = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (onVerifiedEnter) {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      let ox = 0.5
      let oy = 0.5
      if (e.clientX > 0 || e.clientY > 0) {
        ox = clamp(0, e.clientX / w, 1)
        oy = clamp(0, e.clientY / h, 1)
      } else {
        const rect = e.currentTarget.getBoundingClientRect()
        ox = clamp(0, (rect.left + rect.width * 0.5) / w, 1)
        oy = clamp(0, (rect.top + rect.height * 0.5) / h, 1)
      }
      onVerifiedEnter(selectedDoc?.name ?? 'Verified Entity', { x: ox, y: oy })
      return
    }
    soundEngine.playLockPing()
    setStep('ready')
  }

  if (!rendered) return null

  const progressSegmentsFilled =
    verifyStatus === 'verified'
      ? 16
      : verifyStatus === 'verifying'
        ? (activeVerifyStage + 1) * 5
        : 0

  const stepIndex = step === 'google' ? 0 : step === 'verify' ? 1 : 2

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label="ARGUS Console Sign In"
      style={{ opacity: 0 }}
      className="fixed inset-0 z-[70] select-none bg-[#070F18] text-[#E8EEF2] flex flex-col justify-between overflow-hidden will-change-opacity"
    >
      {/* 3D Blown-Glass Liquid Droplet Metamorphosis WebGL2 Surface */}
      <div className="absolute inset-0 pointer-events-none">
        <CausalMetamorphosisCanvas
          phaseRef={phaseRef}
          textBackdropRef={textBackdropRef}
          tiltRef={tiltRef}
          paused={!rendered}
        />
      </div>

      {/* Crisp 7px Rescue Vermilion Optical Pinpoint Dot */}
      <div
        ref={cursorDotRef}
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 z-40 h-[7px] w-[7px] rounded-full bg-[#FF4200] opacity-0 transition-opacity duration-150 will-change-transform"
      />

      {/* Top Navigation Rail (matches Hero header) */}
      <header
        ref={headerRef}
        style={{ opacity: 0 }}
        className={`relative z-30 h-16 px-6 md:px-10 flex items-center justify-between will-change-opacity ${
          contentVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <button
          type="button"
          data-chrome-zone="true"
          onClick={handleClose}
          className="inline-flex items-baseline font-display font-bold tracking-[-0.02em] text-[19px] text-[#E8EEF2] cursor-pointer"
        >
          ARGUS<span className="text-[#FF4200]">.</span>
        </button>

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
            onClick={handleClose}
            className="h-9 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#070F18]/55 backdrop-blur-md text-[12px] font-medium text-[#E8EEF2] hover:border-[#1442FF] hover:bg-[#1442FF] transition-all duration-300 cursor-pointer"
          >
            ← Return
          </button>
        </div>
      </header>

      {/* Centerpiece Minimal Floating Stage (emerges as droplets disperse outward) */}
      <main className="relative z-20 flex-1 flex items-center justify-center px-6">
        <div
          ref={stageRevealRef}
          style={{ opacity: 0, transform: 'translate3d(0, 28px, 0)' }}
          className={`w-full max-w-[520px] overflow-hidden will-change-[transform,opacity] ${
            contentVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div
            className="flex items-center transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
            style={{ transform: `translate3d(-${stepIndex * 100}%, 0, 0)` }}
          >
            {/* Slide 0: Google Sign In */}
            <div
              aria-hidden={step !== 'google'}
              inert={step !== 'google'}
              className={`w-full shrink-0 px-2 flex flex-col items-center text-center transition-opacity duration-400 ${
                step === 'google'
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] uppercase text-[#7AA7FF]/80">
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full bg-[#FF4200] argus-pulse-dot"
                  aria-hidden="true"
                />
                <span>Console Access</span>
              </div>

              <h1 className="mt-5 font-display font-bold tracking-[-0.035em] text-[clamp(3rem,6.5vw,4.5rem)] leading-none text-[#E8EEF2]">
                ARGUS<span className="text-[#FF4200]">.</span>
              </h1>

              <p className="mt-3.5 font-sans text-[14.5px] font-medium text-[#E8EEF2]/58 max-w-[300px] leading-[1.5]">
                Autonomous supply-chain risk &amp; causal intelligence.
              </p>

              <div className="mt-8 w-full max-w-[310px]">
                <button
                  type="button"
                  data-chrome-zone="true"
                  onPointerEnter={() => soundEngine.playHoverTick(1)}
                  onClick={handleGoogleContinue}
                  className="group w-full h-12 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#ECE9E1] hover:bg-[#1442FF] hover:border-[#1442FF] text-[#070F18] hover:text-[#F4F7FA] font-sans text-[13.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-3 shadow-[0_12px_30px_rgba(0,0,0,0.35)] transition-all duration-300 cursor-pointer"
                >
                  <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 24 24"
                      className="w-3.5 h-3.5"
                      aria-hidden="true"
                    >
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                  </span>
                  <span>Continue with Google</span>
                  <span className="text-[13px] opacity-65 group-hover:translate-x-0.5 group-hover:opacity-100 transition-all duration-200">
                    →
                  </span>
                </button>
              </div>
            </div>

            {/* Slide 1: Document Verification */}
            <div
              aria-hidden={step !== 'verify'}
              inert={step !== 'verify'}
              className={`w-full shrink-0 px-2 flex flex-col items-center text-center transition-opacity duration-400 ${
                step === 'verify'
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] uppercase text-[#7AA7FF]/80">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full argus-pulse-dot ${
                    verifyStatus === 'verified'
                      ? 'bg-[#4ADE80]'
                      : 'bg-[#FF4200]'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {verifyStatus === 'verified'
                    ? 'Statutory Clearance Confirmed'
                    : 'Document Verification'}
                </span>
              </div>

              <h1 className="mt-4 font-display font-bold tracking-[-0.03em] text-[clamp(2.2rem,4.8vw,3.1rem)] leading-none text-[#E8EEF2]">
                Verify Entity<span className="text-[#FF4200]">.</span>
              </h1>

              <p className="mt-3 font-sans text-[13.5px] font-medium text-[#E8EEF2]/68 max-w-[440px] leading-[1.55]">
                Drop your GST registration, incorporation filing, or trade
                certificate. Argus parses multi-format records and validates
                entity details automatically.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {[
                  'GST Registration',
                  'Incorporation Filing',
                  'Trade Certificate',
                ].map((docLabel) => (
                  <span
                    key={docLabel}
                    className="px-2.5 py-1 rounded-full border border-[#E8EEF2]/12 bg-[#070F18]/45 font-mono text-[10px] tracking-[0.06em] text-[#7AA7FF]/85"
                  >
                    {docLabel}
                  </span>
                ))}
              </div>

              {/* Minimal Architectural Dropzone (no opaque card container) */}
              <div className="mt-5 w-full max-w-[460px]">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                  aria-label="Upload verification document"
                  className="sr-only"
                  onChange={(e) => handleFileSelect(e.target.files?.[0])}
                />

                <div
                  role="button"
                  tabIndex={0}
                  data-chrome-zone="true"
                  onClick={() => {
                    if (verifyStatus !== 'verifying') {
                      fileInputRef.current?.click()
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      (e.key === 'Enter' || e.key === ' ') &&
                      verifyStatus !== 'verifying'
                    ) {
                      e.preventDefault()
                      fileInputRef.current?.click()
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (!isDragging) {
                      setIsDragging(true)
                      soundEngine.playHoverTick(0)
                    }
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setIsDragging(false)
                    if (verifyStatus !== 'verifying') {
                      handleFileSelect(e.dataTransfer.files?.[0])
                    }
                  }}
                  className={`relative w-full rounded-lg border border-dashed px-6 py-7 transition-all duration-300 cursor-pointer ${
                    isDragging
                      ? 'border-[#1442FF] bg-[#1442FF]/12'
                      : verifyStatus === 'verified'
                        ? 'border-[#4ADE80]/45 bg-[#4ADE80]/[0.05]'
                        : uploadError
                          ? 'border-[#FF4200]/65 bg-[#FF4200]/[0.06]'
                          : 'border-[#E8EEF2]/22 hover:border-[#7AA7FF]/65 bg-transparent'
                  }`}
                >
                  {/* Delicate Electric Cobalt Corner Registration Ticks */}
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 left-2.5 w-2.5 h-2.5 border-t border-l border-[#7AA7FF]/60 pointer-events-none"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 right-2.5 w-2.5 h-2.5 border-t border-r border-[#7AA7FF]/60 pointer-events-none"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-2.5 left-2.5 w-2.5 h-2.5 border-b border-l border-[#7AA7FF]/60 pointer-events-none"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-2.5 right-2.5 w-2.5 h-2.5 border-b border-r border-[#7AA7FF]/60 pointer-events-none"
                  />

                  {!selectedDoc ? (
                    <div className="flex flex-col items-center gap-2.5">
                      <div className="w-9 h-9 rounded-full border border-[#E8EEF2]/18 flex items-center justify-center text-[#7AA7FF]">
                        <svg
                          viewBox="0 0 20 20"
                          className="w-4 h-4"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M10 13V4m0 0L6.5 7.5M10 4l3.5 3.5" />
                          <path d="M4 13.5v1.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1.5" />
                        </svg>
                      </div>
                      <span className="font-sans text-[13.5px] font-medium text-[#E8EEF2]/88">
                        Drop required document or{' '}
                        <span className="text-[#7AA7FF] underline underline-offset-4">
                          browse
                        </span>
                      </span>
                      <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#E8EEF2]/42">
                        PDF · PNG · JPG · MAX 25 MB
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <span className="font-sans text-[13.5px] font-semibold text-[#E8EEF2] max-w-full truncate">
                        {selectedDoc.name}
                      </span>
                      <span className="font-mono text-[10.5px] tracking-[0.08em] text-[#7AA7FF]">
                        {selectedDoc.mime} · {formatBytes(selectedDoc.sizeBytes)}
                      </span>
                      {verifyStatus === 'idle' && (
                        <span className="mt-1 font-sans text-[11.5px] text-[#E8EEF2]/45">
                          Click to replace file
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {uploadError && (
                  <p className="mt-2.5 font-mono text-[11px] text-[#FF4200]">
                    {uploadError}
                  </p>
                )}

                {/* Live 3-Stage DocVerify Readout while verifying or verified */}
                {(verifyStatus === 'verifying' ||
                  verifyStatus === 'verified') && (
                  <div className="mt-5 w-full space-y-3 text-left">
                    {/* Segmented Cobalt Hairline Progress Bar */}
                    <div className="flex gap-1 h-1.5">
                      {Array.from({ length: 16 }).map((_, i) => (
                        <div
                          key={i}
                          className={`flex-1 rounded-[1px] transition-colors duration-200 ${
                            i < progressSegmentsFilled
                              ? verifyStatus === 'verified'
                                ? 'bg-[#4ADE80]'
                                : 'bg-[#1442FF]'
                              : 'bg-white/10'
                          }`}
                        />
                      ))}
                    </div>

                    <div className="divide-y divide-white/10 border-y border-white/10">
                      {VERIFY_STAGES.map((stage, idx) => {
                        const done =
                          verifyStatus === 'verified' || idx < activeVerifyStage
                        const active =
                          verifyStatus === 'verifying' &&
                          idx === activeVerifyStage
                        return (
                          <div
                            key={stage.id}
                            className="py-2 flex items-center justify-between gap-3"
                          >
                            <span className="flex items-center gap-2.5 font-sans text-[12.5px]">
                              <span
                                className={`w-1.5 h-1.5 rounded-full transition-colors ${
                                  done
                                    ? 'bg-[#4ADE80]'
                                    : active
                                      ? 'bg-[#1442FF] argus-pulse-dot'
                                      : 'bg-white/20'
                                }`}
                              />
                              <span
                                className={
                                  done || active
                                    ? 'text-[#E8EEF2]'
                                    : 'text-[#E8EEF2]/45'
                                }
                              >
                                {stage.label}
                              </span>
                            </span>
                            <span className="font-mono text-[10px] tracking-[0.06em] text-[#7AA7FF]/80">
                              {done ? 'Cleared' : stage.engine}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Primary Action Controls */}
                <div
                  data-chrome-zone="true"
                  className="mt-6 w-full flex flex-col items-center gap-3"
                >
                  {verifyStatus !== 'verified' ? (
                    <button
                      type="button"
                      disabled={!selectedDoc || verifyStatus === 'verifying'}
                      onPointerEnter={() => {
                        if (selectedDoc && verifyStatus !== 'verifying') {
                          soundEngine.playHoverTick(1)
                        }
                      }}
                      onClick={handleVerifyDocument}
                      className={`group w-full max-w-[310px] h-12 px-5 rounded-full border font-sans text-[13.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-2.5 transition-all duration-300 ${
                        !selectedDoc || verifyStatus === 'verifying'
                          ? 'border-[#E8EEF2]/12 bg-white/[0.05] text-[#E8EEF2]/38 cursor-not-allowed'
                          : 'border-[#E8EEF2]/20 bg-[#ECE9E1] hover:bg-[#1442FF] hover:border-[#1442FF] text-[#070F18] hover:text-[#F4F7FA] shadow-[0_12px_30px_rgba(0,0,0,0.35)] cursor-pointer'
                      }`}
                    >
                      <span>
                        {verifyStatus === 'verifying'
                          ? 'Verifying Document…'
                          : 'Verify Document'}
                      </span>
                      {verifyStatus !== 'verifying' && (
                        <span className="text-[13px] opacity-65 group-hover:translate-x-0.5 group-hover:opacity-100 transition-all duration-200">
                          →
                        </span>
                      )}
                    </button>
                  ) : (
                    <div className="w-full flex flex-col items-center gap-3">
                      <button
                        type="button"
                        onPointerEnter={() => soundEngine.playHoverTick(1)}
                        onClick={handleLaunchConsole}
                        className="group w-full max-w-[310px] h-12 px-5 rounded-full border border-[#1442FF] bg-[#1442FF] hover:bg-[#ECE9E1] hover:border-[#ECE9E1] text-[#F4F7FA] hover:text-[#070F18] font-sans text-[13.5px] font-semibold tracking-[-0.01em] flex items-center justify-center gap-2.5 shadow-[0_12px_30px_rgba(20,66,255,0.35)] transition-all duration-300 cursor-pointer"
                      >
                        <span>Enter Console</span>
                        <span className="text-[13px] group-hover:translate-x-0.5 transition-transform duration-200">
                          ↗
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleResetDocument}
                        className="font-sans text-[12px] text-[#E8EEF2]/45 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                      >
                        Upload another document
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleBackToGoogle}
                    className="font-sans text-[12px] text-[#E8EEF2]/45 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                  >
                    ← Back to Google sign in
                  </button>
                </div>
              </div>
            </div>

            {/* Slide 2: Verified & Ready */}
            <div
              aria-hidden={step !== 'ready'}
              inert={step !== 'ready'}
              className={`w-full shrink-0 px-2 flex flex-col items-center text-center transition-opacity duration-400 ${
                step === 'ready'
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] uppercase text-[#4ADE80]">
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full bg-[#4ADE80] argus-pulse-dot"
                  aria-hidden="true"
                />
                <span>Entity Verified</span>
              </div>

              <h1 className="mt-5 font-display font-bold tracking-[-0.035em] text-[clamp(2.6rem,5.8vw,4rem)] leading-none text-[#E8EEF2]">
                ARGUS<span className="text-[#FF4200]">.</span>
              </h1>

              <p className="mt-3.5 font-sans text-[14px] font-medium text-[#E8EEF2]/65 max-w-[340px] leading-[1.5]">
                {selectedDoc?.name} cleared statutory audit. Console session
                ready.
              </p>

              <div
                data-chrome-zone="true"
                className="mt-7 flex items-center gap-4"
              >
                <button
                  type="button"
                  onClick={handleClose}
                  className="h-11 px-6 rounded-full border border-[#E8EEF2]/20 bg-[#ECE9E1] hover:bg-[#1442FF] hover:border-[#1442FF] text-[#070F18] hover:text-[#F4F7FA] font-sans text-[13px] font-semibold transition-all duration-300 cursor-pointer"
                >
                  Return to Landing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleResetDocument()
                    setStep('verify')
                  }}
                  className="font-sans text-[12px] text-[#E8EEF2]/50 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                >
                  Verify another
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Minimal Bottom Editorial Rail (matches Hero footer) */}
      <footer
        ref={footerRef}
        style={{ opacity: 0 }}
        className="relative z-20 h-14 px-6 md:px-10 border-t border-[#E8EEF2]/10 flex items-center justify-between font-sans text-[12.5px] text-[#E8EEF2]/45 will-change-opacity"
      >
        <span>Argus Causal Systems</span>
        <span className="font-mono text-[10.5px] tracking-[0.14em] uppercase">
          ESC to return
        </span>
      </footer>
    </div>
  )
}
