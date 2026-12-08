import type Lenis from 'lenis'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { soundEngine } from '../audio/soundEngine'

export interface OpeningSequenceProps {
  introComplete: boolean
  introRunId: number
  lenisRef: React.RefObject<Lenis | null>
  scrollSurgeRef: React.RefObject<number>
  featureSwapRef?: React.RefObject<number>
  plungeRef?: React.RefObject<number>
  onIntroCompleteChange: (complete: boolean) => void
  children: ReactNode
}

const QUESTION_LINE_1 = 'What if you knew why it broke —'
const QUESTION_LINE_2 = 'before it broke?'

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

/**
 * Computes GPU-composited clip-path: inset(...) from normalized scroll progress p (0 -> 1).
 * - p = 0: Closed seed dead-center (inset(50% 49.9% 50% 49.9% round 12px))
 * - p = 0 -> 0.25: Vertical slit incision dead-center (inset(8% 48.5% 8% 48.5% round 16px))
 * - p = 0.25 -> 0.65: Rapid horizontal expansion preserving sleek 8% top/bottom Chart Paper framing
 * - p = 0.65 -> 0.85: Smooth peel of top/bottom margins & radius to full-bleed inset(0% 0% 0% 0% round 0px)
 */
function computeRiftClip(p: number): string {
  if (p <= 0.0001) {
    return 'inset(50% 49.9% 50% 49.9% round 12px)'
  }

  // Phase 1: 0.0 -> 0.25 (Vertical slit incision)
  if (p < 0.25) {
    const t = p / 0.25
    const tE = t * t * (3 - 2 * t)
    const vInset = 50 - tE * (50 - 8) // 50% -> 8%
    const hInset = 49.9 - tE * (49.9 - 48.5) // 49.9% -> 48.5%
    const radius = 12 + tE * 4 // 12px -> 16px
    return `inset(${vInset.toFixed(2)}% ${hInset.toFixed(2)}% ${vInset.toFixed(2)}% ${hInset.toFixed(2)}% round ${radius.toFixed(1)}px)`
  }

  // Phase 2a: 0.25 -> 0.65 (Horizontal portal sweep with sleek MetaLab top/bottom framing)
  if (p < 0.65) {
    const t = (p - 0.25) / 0.4
    const tE = t * (2 - t)
    const vInset = 8.0
    const hInset = 48.5 - tE * (48.5 - 4.0) // 48.5% -> 4.0%
    const radius = 16 - tE * 4 // 16px -> 12px
    return `inset(${vInset.toFixed(2)}% ${hInset.toFixed(2)}% ${vInset.toFixed(2)}% ${hInset.toFixed(2)}% round ${radius.toFixed(1)}px)`
  }

  // Phase 2b: 0.65 -> 0.85 (Peel top/bottom margins & corners smoothly to full-bleed)
  if (p < 0.85) {
    const t = (p - 0.65) / 0.2
    const tE = t * t * (3 - 2 * t)
    const vInset = 8.0 * (1 - tE) // 8% -> 0%
    const hInset = 4.0 * (1 - tE) // 4% -> 0%
    const radius = 12.0 * (1 - tE) // 12px -> 0px
    return `inset(${vInset.toFixed(2)}% ${hInset.toFixed(2)}% ${vInset.toFixed(2)}% ${hInset.toFixed(2)}% round ${radius.toFixed(1)}px)`
  }

  return 'inset(0% 0% 0% 0% round 0px)'
}

export function OpeningSequence({
  introComplete: _introComplete,
  introRunId,
  lenisRef: _lenisRef,
  scrollSurgeRef,
  featureSwapRef,
  plungeRef,
  onIntroCompleteChange,
  children,
}: OpeningSequenceProps) {
  const runwayRef = useRef<HTMLDivElement | null>(null)
  const stickyStageRef = useRef<HTMLDivElement | null>(null)
  const riftWrapperRef = useRef<HTMLDivElement | null>(null)
  const heroInnerRef = useRef<HTMLDivElement | null>(null)
  const line1Ref = useRef<HTMLSpanElement | null>(null)
  const line1TextRef = useRef<HTMLSpanElement | null>(null)
  const cursor1Ref = useRef<HTMLSpanElement | null>(null)
  const line2Ref = useRef<HTMLSpanElement | null>(null)
  const line2TextRef = useRef<HTMLSpanElement | null>(null)
  const cursor2Ref = useRef<HTMLSpanElement | null>(null)
  const scrollCueRef = useRef<HTMLDivElement | null>(null)
  const soundPillRef = useRef<HTMLButtonElement | null>(null)

  const [soundEnabled, setSoundEnabled] = useState(soundEngine.isEnabled())
  const [localTypeRunId, setLocalTypeRunId] = useState(0)

  const currentPRef = useRef(0)
  const typingFinishedRef = useRef(false)

  const onIntroCompleteChangeRef = useRef(onIntroCompleteChange)
  useEffect(() => {
    onIntroCompleteChangeRef.current = onIntroCompleteChange
  }, [onIntroCompleteChange])

  // Subscribe to sound toggle state
  useEffect(() => {
    return soundEngine.subscribe((enabled) => {
      setSoundEnabled(enabled)
    })
  }, [])

  // Synchronous Sound Pill Toggle + Immediate Replay if near top (p < 0.2)
  const handleToggleSound = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    const nowEnabled = soundEngine.toggleSound()
    if (nowEnabled && currentPRef.current < 0.2) {
      setLocalTypeRunId((prev) => prev + 1)
    }
  }, [])

  // Silent gesture unlock if user clicks or taps anywhere on the stage
  const handleUserGesture = useCallback(() => {
    if (!soundEngine.isEnabled()) {
      soundEngine.enableSound(false)
    }
  }, [])

  const completeTypewriterImmediately = useCallback(() => {
    if (typingFinishedRef.current) return
    typingFinishedRef.current = true
    if (line1TextRef.current) line1TextRef.current.textContent = QUESTION_LINE_1
    if (line2TextRef.current) line2TextRef.current.textContent = QUESTION_LINE_2
    if (cursor1Ref.current) cursor1Ref.current.style.display = 'none'
    if (cursor2Ref.current) {
      cursor2Ref.current.style.display = 'inline-block'
      cursor2Ref.current.classList.add('animate-pulse')
    }
  }, [])

  /**
   * STAGE A: LIVING TYPEWRITER ENGINE
   * Types character-by-character with organic human cadence (38–82ms letter, ~110ms space, ~380ms em-dash).
   */
  useEffect(() => {
    let cancelled = false
    let timerId = 0
    let fontTimeoutId = 0

    typingFinishedRef.current = false

    if (line1TextRef.current) line1TextRef.current.textContent = ''
    if (line2TextRef.current) line2TextRef.current.textContent = ''
    if (cursor1Ref.current) {
      cursor1Ref.current.style.display = 'inline-block'
      cursor1Ref.current.classList.remove('animate-pulse')
    }
    if (cursor2Ref.current) {
      cursor2Ref.current.style.display = 'none'
      cursor2Ref.current.classList.remove('animate-pulse')
    }
    if (scrollCueRef.current) {
      scrollCueRef.current.style.opacity = '0'
    }

    const fullText1 = QUESTION_LINE_1
    const fullText2 = QUESTION_LINE_2
    let charIndex = 0

    const typeNextChar = () => {
      if (cancelled) return

      // If user already scrolled past threshold while typing, finish text cleanly
      if (currentPRef.current > 0.04) {
        completeTypewriterImmediately()
        return
      }

      charIndex++

      if (charIndex <= fullText1.length) {
        const char = fullText1[charIndex - 1]
        if (line1TextRef.current) {
          line1TextRef.current.textContent = fullText1.slice(0, charIndex)
        }

        const isEmDash = char === '—'
        const isSpaceOrPunct = char === ' ' || char === ',' || char === '.' || isEmDash
        soundEngine.playKeystroke(isSpaceOrPunct)

        let delay = Math.floor(38 + Math.random() * 44)
        if (char === ' ') delay = 110
        if (isEmDash) delay = 380

        timerId = window.setTimeout(typeNextChar, delay)
      } else if (charIndex === fullText1.length + 1) {
        if (cursor1Ref.current) cursor1Ref.current.style.display = 'none'
        if (cursor2Ref.current) cursor2Ref.current.style.display = 'inline-block'
        timerId = window.setTimeout(typeNextChar, 140)
      } else {
        const l2Index = charIndex - fullText1.length - 1
        const char = fullText2[l2Index - 1]
        if (line2TextRef.current) {
          line2TextRef.current.textContent = fullText2.slice(0, l2Index)
        }

        const isSpaceOrPunct = char === ' ' || char === '?' || char === '.'
        soundEngine.playKeystroke(isSpaceOrPunct)

        if (l2Index < fullText2.length) {
          let delay = Math.floor(38 + Math.random() * 44)
          if (char === ' ') delay = 110
          timerId = window.setTimeout(typeNextChar, delay)
        } else {
          typingFinishedRef.current = true
          if (cursor2Ref.current) {
            cursor2Ref.current.classList.add('animate-pulse')
          }
          if (scrollCueRef.current && currentPRef.current <= 0.04) {
            scrollCueRef.current.style.opacity = '1'
          }
        }
      }
    }

    const startTyping = async () => {
      await Promise.race([
        document.fonts.load('600 36px "Clash Display"'),
        new Promise<void>((resolve) => {
          fontTimeoutId = window.setTimeout(resolve, 400)
        }),
      ])

      if (cancelled) return
      timerId = window.setTimeout(typeNextChar, 220)
    }

    void startTyping()

    return () => {
      cancelled = true
      if (timerId) window.clearTimeout(timerId)
      if (fontTimeoutId) window.clearTimeout(fontTimeoutId)
    }
  }, [introRunId, localTypeRunId, completeTypewriterImmediately])

  /**
   * STAGE B: BULLETPROOF rAF DOM-MEASURED SCROLL LOOP
   * Reads runwayEl.getBoundingClientRect() directly every frame — immune to Lenis event misses
   * and zero React per-frame useState re-renders.
   */
  useEffect(() => {
    let cancelled = false
    let rafId = 0
    let smoothP = 0
    let prevRiftP = 0
    let prevSwap = 0
    let prevPlunge = 0
    let prevTs = performance.now()
    let hasCrossedLock = false
    let lockPingPlayed = false
    let swapAboveHalf = false

    const tick = (now: number) => {
      if (cancelled) return

      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now

      const runwayEl = runwayRef.current
      if (runwayEl) {
        const rect = runwayEl.getBoundingClientRect()
        const maxScroll = Math.max(1, runwayEl.offsetHeight - window.innerHeight)
        const rawP = clamp(0, -rect.top / maxScroll, 1)

        // Smooth p gently for high-FPS scrubbing, snapping cleanly at rest
        const rate = 1 - Math.exp(-32 * dt)
        smoothP += (rawP - smoothP) * rate
        if (Math.abs(rawP - smoothP) < 0.0004) smoothP = rawP

        const p = smoothP
        currentPRef.current = p

        // Phase A (0.00 -> 0.26): Normalized Optical Rift reveal progress
        const riftP = clamp(0, p / 0.26, 1)
        const deltaRiftP = riftP - prevRiftP
        const velocityRift = deltaRiftP / dt
        prevRiftP = riftP

        // Phase B (0.26 -> 0.48): Interactive ARGUS. Hold Zone (featureSwap = 0, plunge = 0)
        // Phase C (0.48 -> 0.74): Live Aperture + Baseline Masked Swap (ARGUS. -> Features. settles at p = 0.64)
        const swap = clamp(0, (p - 0.48) / 0.16, 1)
        const deltaSwap = swap - prevSwap
        const velocitySwap = deltaSwap / dt
        prevSwap = swap

        if (featureSwapRef) {
          featureSwapRef.current = swap
        }

        // Phase D (0.74 -> 1.00): The Aperture Plunge into DocVerify.
        const plunge = clamp(0, (p - 0.74) / 0.26, 1)
        const deltaPlunge = plunge - prevPlunge
        const velocityPlunge = deltaPlunge / dt
        prevPlunge = plunge

        if (plungeRef) {
          plungeRef.current = plunge
        }

        // Feed kinetic surge momentum into 3D blown-glass WebGL shader
        if (scrollSurgeRef) {
          if (riftP < 0.92) {
            scrollSurgeRef.current = Math.min(2.5, Math.abs(velocityRift) * 0.65)
          } else if (plunge > 0.001) {
            scrollSurgeRef.current = Math.min(
              2.8,
              Math.abs(velocityPlunge) * 0.95 + plunge * 0.75
            )
          } else if (swap > 0.001 && swap < 0.999) {
            scrollSurgeRef.current = Math.min(1.4, Math.abs(velocitySwap) * 0.35)
          } else {
            scrollSurgeRef.current = 0
          }
        }

        // Audible scroll-scrubbed optical sweep (Phase A), mask swap cue (Phase C), & turbine plunge (Phase D)
        soundEngine.updateScrollSound(riftP, deltaRiftP)
        soundEngine.updatePlungeSound(plunge, deltaPlunge)

        // Whisper-clean damped swap cue once crossing swap ~ 0.50 with directional hysteresis [0.45..0.52]
        if (!swapAboveHalf && swap >= 0.52) {
          swapAboveHalf = true
          soundEngine.playMaskSwapCue()
        } else if (swapAboveHalf && swap <= 0.45) {
          swapAboveHalf = false
          soundEngine.playMaskSwapCue()
        }

        // Deep glass lock ping when entering full-bleed ARGUS.
        if (riftP >= 0.9 && !lockPingPlayed && deltaRiftP > 0) {
          lockPingPlayed = true
          soundEngine.playLockPing()
        } else if (riftP < 0.78) {
          lockPingPlayed = false
        }

        // Ensure question finishes if scrolled early
        if (riftP > 0.04 && !typingFinishedRef.current) {
          completeTypewriterImmediately()
        }

        // 1. Fade out scroll cue (riftP = 0 -> 0.10)
        if (scrollCueRef.current && typingFinishedRef.current) {
          const cueOpacity = clamp(0, 1 - riftP * 10, 1)
          scrollCueRef.current.style.opacity = cueOpacity.toFixed(3)
        }

        // 2. Fade out sound pill cleanly before Hero navbar enters (riftP = 0.72 -> 0.88)
        if (soundPillRef.current) {
          const pillOp = clamp(0, 1 - (riftP - 0.72) / 0.15, 1)
          soundPillRef.current.style.opacity = pillOp.toFixed(3)
          soundPillRef.current.style.pointerEvents = pillOp > 0.1 ? 'auto' : 'none'
        }

        // 3. Question Fracture & Split Outward (riftP = 0.0 -> 0.25)
        const splitT = clamp(0, riftP / 0.25, 1)
        const splitEase = splitT * splitT * (3 - 2 * splitT)

        if (line1Ref.current) {
          const tx = -splitEase * 140
          const ty = -splitEase * 48
          const sc = 1 - splitEase * 0.08
          const op = 1 - splitEase
          line1Ref.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`
          line1Ref.current.style.opacity = op.toFixed(3)
        }

        if (line2Ref.current) {
          const tx = splitEase * 140
          const ty = splitEase * 48
          const sc = 1 - splitEase * 0.08
          const op = 1 - splitEase
          line2Ref.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`
          line2Ref.current.style.opacity = op.toFixed(3)
        }

        // 4. Portal Clip-Path & Counter-Scale Dive (riftP >= 0.92 clears to 1:1 sharpness)
        if (riftWrapperRef.current) {
          if (riftP >= 0.92) {
            riftWrapperRef.current.style.clipPath = 'none'
          } else {
            riftWrapperRef.current.style.clipPath = computeRiftClip(riftP)
          }
        }

        if (heroInnerRef.current) {
          if (riftP >= 0.92) {
            heroInnerRef.current.style.transform = 'none'
          } else {
            const diveT = clamp(0, (riftP - 0.08) / (0.85 - 0.08), 1)
            const scale = 1.16 - diveT * 0.16
            heroInnerRef.current.style.transform = `scale(${scale.toFixed(4)})`
          }
        }

        // 5. Activate Hero UI & Cobalt Cursor (riftP >= 0.92)
        if (riftP >= 0.92 && !hasCrossedLock) {
          hasCrossedLock = true
          onIntroCompleteChangeRef.current(true)
        } else if (riftP < 0.85 && hasCrossedLock) {
          hasCrossedLock = false
          onIntroCompleteChangeRef.current(false)
        }
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [scrollSurgeRef, featureSwapRef, plungeRef, completeTypewriterImmediately])

  return (
    <div
      ref={runwayRef}
      onPointerDown={handleUserGesture}
      onKeyDown={handleUserGesture}
      className="relative w-full h-[480vh] bg-[#070F18]"
    >
      {/* Inner Sticky Stage (ZERO overflow:hidden on ancestors above this element!) */}
      <div
        ref={stickyStageRef}
        className="sticky top-0 w-full h-[100svh] overflow-hidden bg-[#ECE9E1] select-none"
      >
        {/* Top-Right Sound Toggle Pill */}
        <button
          ref={soundPillRef}
          type="button"
          onClick={handleToggleSound}
          aria-label={soundEnabled ? 'Mute procedural audio' : 'Unmute procedural audio'}
          className="absolute top-6 right-6 md:top-8 md:right-10 z-40 h-8 px-3.5 rounded-full border border-[#070F18]/15 bg-[#ECE9E1]/85 backdrop-blur-md text-[10.5px] font-mono tracking-[0.2em] text-[#070F18] flex items-center gap-2 hover:border-[#FF4200] transition-colors cursor-pointer"
        >
          {!soundEnabled && (
            <span
              className="inline-block h-1.5 w-1.5 rounded-full bg-[#FF4200] argus-pulse-dot"
              aria-hidden="true"
            />
          )}
          <span>{soundEnabled ? 'SOUND: ON' : 'SOUND: OFF'}</span>
        </button>

        {/* STAGE A: Centered Monumental Typewriter Question on Chart Paper (#ECE9E1) */}
        <div className="absolute inset-0 flex flex-col items-center justify-center px-6 md:px-12 pointer-events-none z-10">
          <div className="max-w-[960px] w-full flex flex-col items-center justify-center font-display font-semibold text-[clamp(1.75rem,4.2vw,3.85rem)] tracking-[-0.03em] leading-[1.14] text-[#070F18] text-center">
            <span
              ref={line1Ref}
              className="inline-block will-change-[transform,opacity]"
            >
              <span ref={line1TextRef} />
              <span
                ref={cursor1Ref}
                aria-hidden="true"
                className="inline-block w-[2.5px] md:w-[3px] h-[0.88em] bg-[#FF4200] ml-1.5 align-middle"
              />
            </span>
            <span
              ref={line2Ref}
              className="inline-block mt-1 md:mt-2 will-change-[transform,opacity]"
            >
              <span ref={line2TextRef} />
              <span
                ref={cursor2Ref}
                aria-hidden="true"
                style={{ display: 'none' }}
                className="inline-block w-[2.5px] md:w-[3px] h-[0.88em] bg-[#FF4200] ml-1.5 align-middle"
              />
            </span>
          </div>

          <div
            ref={scrollCueRef}
            className="mt-8 md:mt-10 flex flex-col items-center gap-1.5 font-mono text-[11px] tracking-[0.24em] lowercase text-[#070F18]/55 opacity-0 transition-opacity duration-300"
          >
            <span className="inline-block animate-bounce">
              scroll to find out ↓
            </span>
          </div>
        </div>

        {/* STAGE B: Optical Rift Scroll-Scrubbed Portal into ARGUS. */}
        <div
          ref={riftWrapperRef}
          style={{ clipPath: 'inset(50% 49.9% 50% 49.9% round 12px)' }}
          className="absolute inset-0 h-full w-full will-change-[clip-path] z-20 pointer-events-auto"
        >
          <div
            ref={heroInnerRef}
            style={{ transform: 'scale(1.16)' }}
            className="h-full w-full will-change-transform"
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}
