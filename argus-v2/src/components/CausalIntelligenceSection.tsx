import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { soundEngine } from '../audio/soundEngine'
import { CausalMetamorphosisCanvas } from './CausalMetamorphosisCanvas'

interface EditorialStep {
  index: string
  heading: string
  prose: string
}

const EDITORIAL_STEPS: readonly EditorialStep[] = [
  {
    index: 'Orthogonalize',
    heading: 'Strip out the noise',
    prose:
      'Cross-fitted nuisance models first learn how routine confounders—monsoon weather, seasonal demand spikes, and baseline port traffic—predict both transit delays and disruption events. Subtracting those baselines removes spurious correlation before causal estimation even starts.',
  },
  {
    index: 'Isolate',
    heading: 'Measure the true shock',
    prose:
      'What remains are pure residuals: the unexpected supplier disruption and the unexplained arrival delay. Regressing those residuals isolates the unbiased causal elasticity of a specific vendor event—quantifying exact delay days rather than vague risk scores.',
  },
  {
    index: 'Simulate',
    heading: 'Answer the counterfactual',
    prose:
      'Because the relationship is causal rather than correlative, Argus can simulate interventions before cargo stalls—comparing the true ETA impact of holding a congested corridor against rerouting through an alternate port with calibrated 95% confidence bounds.',
  },
]

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function easeOutCubic(t: number): number {
  const x = clamp(0, t, 1)
  return 1 - Math.pow(1 - x, 3)
}

function EditorialReveal({
  children,
  className = '',
  delayMs = 0,
}: {
  children: ReactNode
  className?: string
  delayMs?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true)
            observer.disconnect()
            break
          }
        }
      },
      { threshold: 0.16, rootMargin: '0px 0px -8% 0px' }
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translate3d(0, 0, 0)' : 'translate3d(0, 22px, 0)',
        transitionProperty: 'opacity, transform',
        transitionDuration: '650ms',
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
        transitionDelay: `${delayMs}ms`,
      }}
    >
      {children}
    </div>
  )
}

export function CausalIntelligenceSection() {
  const sectionRef = useRef<HTMLElement>(null)
  const zoneARef = useRef<HTMLDivElement>(null)
  const titleBlockRef = useRef<HTMLDivElement>(null)
  const scrollCueRef = useRef<HTMLDivElement>(null)

  const phaseRef = useRef(0)
  const textBackdropRef = useRef(0)
  const targetTiltRef = useRef({ x: 0, y: 0 })
  const currentTiltRef = useRef({ x: 0, y: 0 })
  const lockThumpPlayedRef = useRef(false)
  const fracturePlayedRef = useRef(false)

  useLayoutEffect(() => {
    if (titleBlockRef.current) {
      titleBlockRef.current.style.opacity = '0'
      titleBlockRef.current.style.transform = 'translate3d(0, 28px, 0)'
      titleBlockRef.current.style.visibility = 'hidden'
    }
  }, [])

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      targetTiltRef.current.x = clamp(-1, (e.clientX / window.innerWidth) * 2 - 1, 1)
      targetTiltRef.current.y = clamp(-1, (e.clientY / window.innerHeight) * 2 - 1, 1)
    }

    const onPointerLeave = () => {
      targetTiltRef.current.x = 0
      targetTiltRef.current.y = 0
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('mouseleave', onPointerLeave)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', onPointerLeave)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let rafId = 0
    let prevTs = performance.now()
    let smoothP = 0

    const tick = (now: number) => {
      if (cancelled) return
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now

      const zoneA = zoneARef.current
      if (zoneA) {
        const rect = zoneA.getBoundingClientRect()
        const maxScroll = Math.max(1, zoneA.offsetHeight - window.innerHeight)
        const rawP = clamp(0, -rect.top / maxScroll, 1)

        const scrubRate = 1 - Math.exp(-28 * dt)
        const prevP = smoothP
        smoothP += (rawP - smoothP) * scrubRate
        if (Math.abs(rawP - smoothP) < 0.0004) smoothP = rawP

        phaseRef.current = smoothP

        // Gently restrain glass reflections as title & editorial text appear
        textBackdropRef.current = easeOutCubic((smoothP - 0.78) / 0.22)

        // Audio Sync 1: Reverse Aperture Pull-Back Turbine (0.01 -> 0.24) + magnetic lock thump (~0.22)
        const deltaP = smoothP - prevP
        soundEngine.updateCausalEntrySound(smoothP, deltaP)
        if (smoothP >= 0.22 && !lockThumpPlayedRef.current) {
          lockThumpPlayedRef.current = true
          soundEngine.playCausalLockThump()
        } else if (smoothP < 0.12 && lockThumpPlayedRef.current) {
          lockThumpPlayedRef.current = false
        }

        // Audio Sync 2: Gravitational Condensation Hum (0.24 -> 0.54)
        soundEngine.updateCondenseSound(smoothP, deltaP)

        // Audio Sync 3: Pressurized Cryo-Glass Fracture (>= 0.58, strict hysteresis reset < 0.42)
        if (smoothP >= 0.58 && !fracturePlayedRef.current) {
          fracturePlayedRef.current = true
          soundEngine.playDispersionFracture()
        } else if (smoothP < 0.42 && fracturePlayedRef.current) {
          fracturePlayedRef.current = false
        }

        // Whisper-quiet scroll cue fades away immediately once Zone A scrolling starts
        const cueEl = scrollCueRef.current
        if (cueEl) {
          const cueAlpha = clamp(0, 1 - smoothP / 0.06, 1)
          cueEl.style.opacity = cueAlpha.toFixed(4)
          cueEl.style.visibility = cueAlpha <= 0.001 ? 'hidden' : 'visible'
        }

        // Title block reveals across p = 0.78 -> 0.96 right as bubbles disperse outward
        const titleEl = titleBlockRef.current
        if (titleEl) {
          const tReveal = easeOutCubic((smoothP - 0.78) / 0.18)
          const ty = (1 - tReveal) * 28
          titleEl.style.opacity = tReveal.toFixed(4)
          titleEl.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0)`
          titleEl.style.visibility = tReveal <= 0.001 ? 'hidden' : 'visible'
        }
      }

      // Damped ambient cursor parallax for blown-glass metamorphosis canvas
      const tiltLerp = 1 - Math.exp(-7.5 * dt)
      currentTiltRef.current.x +=
        (targetTiltRef.current.x - currentTiltRef.current.x) * tiltLerp
      currentTiltRef.current.y +=
        (targetTiltRef.current.y - currentTiltRef.current.y) * tiltLerp

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      soundEngine.updateCausalEntrySound(0, 0)
      soundEngine.updateCondenseSound(0, 0)
    }
  }, [])

  return (
    <section
      id="causal-intelligence"
      data-theme="abyssal"
      ref={sectionRef}
      className="relative z-10 w-full bg-[#070F18] text-[#E8EEF2]"
    >
      {/* Unified Sticky 3D Blown-Glass Metamorphosis Background Spanning Zone A + Zone B */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
      >
        <div className="sticky top-0 h-[100svh] w-full overflow-hidden bg-[#070F18]">
          <CausalMetamorphosisCanvas
            phaseRef={phaseRef}
            textBackdropRef={textBackdropRef}
            tiltRef={currentTiltRef}
          />
        </div>
      </div>

      {/* ================= ZONE A: SILENT SCULPTURAL MORPH & TITLE REVEAL (300vh) ================= */}
      <div ref={zoneARef} className="relative z-10 h-[300vh] w-full">
        <div className="sticky top-0 flex h-[100svh] w-full flex-col items-center justify-center overflow-hidden px-6 pt-16 text-center">
          <div
            ref={titleBlockRef}
            className="pointer-events-none flex flex-col items-center will-change-[transform,opacity]"
          >
            <div className="mb-4 font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
              Double Machine Learning
            </div>
            <h2 className="font-display text-[clamp(3.8rem,8.8vw,8.2rem)] font-semibold leading-[0.95] tracking-[-0.035em] text-[#E8EEF2]">
              Causal Intelligence<span className="text-[#FF4200]">.</span>
            </h2>
            <p className="mt-5 max-w-[540px] font-sans text-[18px] leading-relaxed text-[#E8EEF2]/72 md:text-[20px]">
              Proof over probability.
            </p>
          </div>

          <div
            ref={scrollCueRef}
            className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 font-sans text-[12.5px] tracking-normal text-[#E8EEF2]/45"
          >
            Scroll to continue ↓
          </div>
        </div>
      </div>

      {/* ================= ZONE B: PURE EDITORIAL EXPLANATION (ZERO CARDS / BOXES) ================= */}
      <div className="relative z-10 mx-auto max-w-5xl px-6 py-28 md:px-14 md:py-40">
        {/* 1. Core Thesis Statement */}
        <EditorialReveal>
          <div className="mb-6 font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
            Beyond correlation
          </div>
          <p className="font-sans text-[clamp(1.65rem,3.1vw,2.75rem)] font-normal leading-[1.24] tracking-[-0.015em] text-[#E8EEF2]">
            Traditional supply-chain alerts fire whenever two numbers move together—blaming a
            port delay on weather, seasonal congestion, or noisy headlines that had nothing to do
            with it. Argus uses Double Machine Learning to strip away every confounding factor
            and prove what actually broke your corridor.
          </p>
        </EditorialReveal>

        {/* 2. Three Asymmetric Hairline Editorial Rows */}
        <div className="mt-20 md:mt-28">
          {EDITORIAL_STEPS.map((step, idx) => (
            <EditorialReveal key={step.index} delayMs={idx * 60}>
              <div className="grid grid-cols-1 items-baseline gap-6 border-t border-white/10 py-12 md:grid-cols-12 md:py-16">
                <div className="md:col-span-4">
                  <div className="font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
                    {step.index}
                  </div>
                  <h3 className="mt-2.5 font-display text-[clamp(1.55rem,2.4vw,2.15rem)] font-medium leading-[1.12] tracking-[-0.02em] text-[#E8EEF2]">
                    {step.heading}
                  </h3>
                </div>

                <div className="md:col-span-8">
                  <p className="max-w-[58ch] font-sans text-[16.5px] leading-[1.65] text-[#E8EEF2]/75 md:text-[18px]">
                    {step.prose}
                  </p>
                </div>
              </div>
            </EditorialReveal>
          ))}
        </div>

        {/* 3. Quiet Sculptural Mathematical Signature */}
        <EditorialReveal>
          <div className="border-t border-white/10 pb-12 pt-20 text-center">
            <div className="font-display text-[clamp(2rem,4.5vw,3.8rem)] font-medium tracking-[0.04em] text-[#E8EEF2]">
              Ỹ = θ · T̃ + ε
            </div>
            <div className="mt-4 font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
              EconML Linear DML · Cross-fitted nuisance models
            </div>
          </div>
        </EditorialReveal>
      </div>
    </section>
  )
}
