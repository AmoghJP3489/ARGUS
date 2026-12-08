import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from '../audio/soundEngine'

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

/**
 * Exact continuous cubic-bezier(0.65, 0, 0.35, 1) curve for weighted 180° flip.
 */
function cubicBezier065(t: number): number {
  const x = clamp(0, t, 1)
  if (x <= 0) return 0
  if (x >= 1) return 1
  let s = x
  for (let i = 0; i < 6; i++) {
    const currentX = ((1.9 * s - 2.85) * s + 1.95) * s
    const err = currentX - x
    if (Math.abs(err) < 1e-5) break
    const slope = (5.7 * s - 5.7) * s + 1.95
    if (Math.abs(slope) < 1e-5) break
    s = clamp(0, s - err / slope, 1)
  }
  return s * s * (3 - 2 * s)
}

interface StageSpec {
  id: '01' | '02' | '03'
  name: string
  tag: string
  spec: string
  metricLabel: string
  metricValue: string
  segmentsFilled: number
  highlightKeys: readonly ('gstin' | 'mime' | 'registry' | 'latency')[]
}

const PIPELINE_STAGES: readonly StageSpec[] = [
  {
    id: '01',
    name: 'Structural Triage',
    tag: 'Apache Tika · PDFBox',
    spec: 'Byte-level MIME check & native vector layer extraction.',
    metricLabel: 'MIME Integrity',
    metricValue: '100%',
    segmentsFilled: 16,
    highlightKeys: ['mime', 'latency'],
  },
  {
    id: '02',
    name: 'Optical Extraction',
    tag: 'RapidOCR',
    spec: 'Layout-aware OCR isolating GSTIN, HSN & stamped totals.',
    metricLabel: 'OCR Field Confidence',
    metricValue: '99.4%',
    segmentsFilled: 15,
    highlightKeys: ['gstin', 'latency'],
  },
  {
    id: '03',
    name: 'Statutory Audit',
    tag: 'PostgreSQL GST',
    spec: 'Indexed live check for active registration & entity parity.',
    metricLabel: 'Aggregate Verification Score',
    metricValue: '99.4%',
    segmentsFilled: 16,
    highlightKeys: ['gstin', 'registry'],
  },
]

const TELEMETRY_ROWS = [
  { key: 'gstin', label: 'GSTIN', value: '29AABCK4821M1Z5' },
  { key: 'mime', label: 'MIME', value: 'application/pdf' },
  { key: 'registry', label: 'Registry', value: 'Active · Matched' },
  { key: 'latency', label: 'Latency', value: '142 ms' },
] as const

export function DocVerifyMonolithSection() {
  const [isFlipped, setIsFlipped] = useState(false)
  const [activeStageIndex, setActiveStageIndex] = useState(2) // Stage 03 selected by default

  const runwayRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLElement | null>(null)
  const titleGroupRef = useRef<HTMLDivElement | null>(null)
  const subtitleRef = useRef<HTMLParagraphElement | null>(null)
  const scrollCueRef = useRef<HTMLDivElement | null>(null)

  // 3 isolated GPU transform layers (zero transform fighting)
  const scrollLayerRef = useRef<HTMLDivElement | null>(null)
  const tiltLayerRef = useRef<HTMLDivElement | null>(null)
  const flipLayerRef = useRef<HTMLDivElement | null>(null)

  const floorShadowRef = useRef<HTMLDivElement | null>(null)
  const sheenFrontRef = useRef<HTMLDivElement | null>(null)
  const sheenBackRef = useRef<HTMLDivElement | null>(null)

  const isFlippedRef = useRef(false)
  const interactiveEnabledRef = useRef(false)

  const flipAnimRef = useRef<{
    active: boolean
    startTs: number
    duration: number
    fromProgress: number
    toProgress: number
    currentProgress: number
  }>({
    active: false,
    startTs: 0,
    duration: 780,
    fromProgress: 0,
    toProgress: 0,
    currentProgress: 0,
  })

  const pointerTargetRef = useRef<{
    x: number
    y: number
    nx: number
    ny: number
  }>({
    x: 0,
    y: 0,
    nx: 0.5,
    ny: 0.5,
  })

  const triggerFlip = useCallback((nextToBack?: boolean) => {
    const anim = flipAnimRef.current
    const targetBack = nextToBack !== undefined ? nextToBack : !isFlippedRef.current
    if (targetBack === isFlippedRef.current && !anim.active) return

    isFlippedRef.current = targetBack
    setIsFlipped(targetBack)

    const toP = targetBack ? 1 : 0
    const dist = Math.abs(toP - anim.currentProgress)

    anim.active = true
    anim.startTs = performance.now()
    anim.fromProgress = anim.currentProgress
    anim.toProgress = toP
    // Proportional duration on mid-flip reversal so partial swings stay snappy and fluid
    anim.duration = Math.max(240, Math.round(780 * dist))

    soundEngine.playMonolithFlip(targetBack)
  }, [])

  const handleStageSelect = useCallback(
    (index: number) => {
      if (index !== activeStageIndex) {
        setActiveStageIndex(index)
        soundEngine.playHoverTick(index)
      }
    },
    [activeStageIndex]
  )

  // ESC returns from back face to front face
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFlippedRef.current) {
        triggerFlip(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [triggerFlip])

  // Pointer inertial tilt tracking (direct ref mutations, zero React state updates)
  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const nx = clamp(0, (e.clientX - rect.left) / Math.max(1, rect.width), 1)
    const ny = clamp(0, (e.clientY - rect.top) / Math.max(1, rect.height), 1)

    pointerTargetRef.current.x = (0.5 - ny) * 13 // rotateX: ±6.5deg
    pointerTargetRef.current.y = (nx - 0.5) * 13 // rotateY: ±6.5deg
    pointerTargetRef.current.nx = nx
    pointerTargetRef.current.ny = ny
  }, [])

  const handlePointerLeave = useCallback(() => {
    pointerTargetRef.current.x = 0
    pointerTargetRef.current.y = 0
    pointerTargetRef.current.nx = 0.5
    pointerTargetRef.current.ny = 0.5
  }, [])

  /**
   * Unified 60/120fps rAF Loop:
   * - Beat 1 & 2 scroll choreography on Outer Scroll Layer (`scrollLayerRef`)
   * - Weighted damped cursor tilt on Middle Tilt Layer (`tiltLayerRef`)
   * - Uninterrupted continuous 0° <-> 180° flip + Math.sin(rad) depth arc on Inner Flip Layer (`flipLayerRef`)
   */
  useEffect(() => {
    let cancelled = false
    let rafId = 0
    let prevTs = performance.now()

    let tiltX = 0
    let tiltY = 0
    let sheenX = 0.5
    let sheenY = 0.5
    let smoothP = 0
    let arrivalSoundPlayed = false

    const tick = (now: number) => {
      if (cancelled) return
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now

      const runwayEl = runwayRef.current
      let entryTiltX = 0

      if (runwayEl) {
        const rect = runwayEl.getBoundingClientRect()
        const maxScroll = Math.max(1, runwayEl.offsetHeight - window.innerHeight)
        const rawP = clamp(0, -rect.top / maxScroll, 1)

        const scrubRate = 1 - Math.exp(-32 * dt)
        smoothP += (rawP - smoothP) * scrubRate
        if (Math.abs(rawP - smoothP) < 0.0004) smoothP = rawP

        const p = smoothP

        // Scroll cue fades out rapidly across p = 0 -> 0.15
        if (scrollCueRef.current) {
          const cueOp = clamp(0, 1 - p / 0.15, 1)
          scrollCueRef.current.style.opacity = cueOp.toFixed(3)
        }

        // Beat 2 factor (p = 0.42 -> 0.92)
        const beat2 = clamp(0, (p - 0.42) / 0.5, 1)
        const ease2 = beat2 * beat2 * (3 - 2 * beat2)

        // Title recedes smoothly upward into atmospheric architectural watermark
        if (titleGroupRef.current) {
          const titleY = -26 * ease2
          const titleScale = 1.0 - 0.48 * ease2
          const titleOp = 1.0 - 0.84 * ease2
          titleGroupRef.current.style.transform = `translate3d(0, ${titleY.toFixed(2)}vh, 0) scale(${titleScale.toFixed(4)})`
          titleGroupRef.current.style.opacity = titleOp.toFixed(3)
        }

        if (subtitleRef.current) {
          const subOp = clamp(0, 1 - beat2 / 0.34, 1)
          subtitleRef.current.style.opacity = subOp.toFixed(3)
        }

        // OUTER SCROLL LAYER: handles ONLY Beat 2 vertical scroll ascent
        if (scrollLayerRef.current) {
          const tyVh = beat2 <= 0.001 ? 100 : 100 * (1 - ease2)
          const scaleArr = 0.88 + 0.12 * ease2
          const opArr = beat2 <= 0.01 ? 0 : clamp(0, (beat2 - 0.04) / 0.38, 1)

          scrollLayerRef.current.style.transform = `translate3d(0, ${tyVh.toFixed(2)}vh, 0) scale(${scaleArr.toFixed(4)})`
          scrollLayerRef.current.style.opacity = opArr >= 0.999 ? '1' : opArr.toFixed(3)
        }

        entryTiltX = 14 * (1 - ease2)

        // Interaction unlocked cleanly once p >= 0.72
        const canInteract = p >= 0.72
        interactiveEnabledRef.current = canInteract
        if (flipLayerRef.current) {
          flipLayerRef.current.style.pointerEvents = canInteract ? 'auto' : 'none'
        }

        // Unflip cleanly if scrolled back up to Beat 1
        if (p < 0.38 && isFlippedRef.current) {
          triggerFlip(false)
        }

        // Subtle pneumatic lock cue on monolith arrival settle
        if (beat2 >= 0.96 && !arrivalSoundPlayed) {
          arrivalSoundPlayed = true
          soundEngine.playMonolithArrive()
        } else if (p < 0.3) {
          arrivalSoundPlayed = false
        }
      }

      // INNER FLIP LAYER: single uninterrupted continuous rAF curve (zero stops/pauses)
      const anim = flipAnimRef.current
      let flipProgress = anim.currentProgress

      if (anim.active) {
        const u = clamp(0, (now - anim.startTs) / anim.duration, 1)
        const eased = cubicBezier065(u)
        flipProgress = anim.fromProgress + (anim.toProgress - anim.fromProgress) * eased
        anim.currentProgress = flipProgress

        if (u >= 1) {
          anim.active = false
          anim.currentProgress = anim.toProgress
          flipProgress = anim.toProgress
        }
      }

      const deg = flipProgress * 180
      const rad = flipProgress * Math.PI
      const arc = Math.sin(rad)
      const zDepth = -115 * arc
      const flipScale = 1 - 0.055 * arc

      if (flipLayerRef.current) {
        flipLayerRef.current.style.transform = `translateZ(${zDepth.toFixed(1)}px) rotateY(${deg.toFixed(2)}deg) scale(${flipScale.toFixed(4)})`
      }

      // MIDDLE TILT LAYER: handles ONLY damped cursor tilt (+ arrival pitch settle)
      // Smoothly damp tilt targets toward 0deg while flipping so spin stays razor-clean on-axis
      const lerpRate = 1 - Math.pow(1 - 0.06, dt * 60)
      const pointerGain = interactiveEnabledRef.current && !anim.active ? 1 : 0
      const targetX = pointerTargetRef.current.x * pointerGain
      const targetY = pointerTargetRef.current.y * pointerGain
      tiltX += (targetX - tiltX) * lerpRate
      tiltY += (targetY - tiltY) * lerpRate

      sheenX += (pointerTargetRef.current.nx - sheenX) * lerpRate
      sheenY += (pointerTargetRef.current.ny - sheenY) * lerpRate

      if (tiltLayerRef.current) {
        const finalTiltX = tiltX + entryTiltX
        tiltLayerRef.current.style.transform = `rotateX(${finalTiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)`
      }

      // Dynamic floor shadow compression continuously locked to Math.sin(rad) arc
      if (floorShadowRef.current) {
        const shadowScaleX = 1 - 0.35 * arc
        const shadowScaleY = 1 - 0.18 * arc
        const shadowOp = 0.78 - 0.32 * arc
        floorShadowRef.current.style.transform = `scale3d(${shadowScaleX.toFixed(3)}, ${shadowScaleY.toFixed(3)}, 1)`
        floorShadowRef.current.style.opacity = shadowOp.toFixed(3)
      }

      // Subtle diagonal moving specular sheen across active face
      const sxOffset = (sheenX - 0.5) * 32
      const syOffset = (sheenY - 0.5) * 24
      if (sheenFrontRef.current) {
        sheenFrontRef.current.style.transform = `translate3d(${sxOffset.toFixed(1)}%, ${syOffset.toFixed(1)}%, 0)`
      }
      if (sheenBackRef.current) {
        sheenBackRef.current.style.transform = `translate3d(${(-sxOffset).toFixed(1)}%, ${syOffset.toFixed(1)}%, 0)`
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [triggerFlip])

  const activeStage = PIPELINE_STAGES[activeStageIndex]

  return (
    <div
      ref={runwayRef}
      id="act-02"
      data-theme="abyssal"
      className="relative w-full h-[210vh] bg-[#070F18] text-[#E8EEF2] select-none"
    >
      {/* Sticky Full-Viewport Stage (ZERO overflow:hidden on ancestors!) */}
      <section
        ref={stageRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="sticky top-0 w-full h-[100svh] bg-[#070F18] overflow-hidden flex flex-col items-center justify-center px-6 md:px-12"
      >
        {/* ================================================================= */}
        {/* BEAT 1: MONUMENTAL DOCVERIFY. TITLE CURTAIN & ARCHITECTURAL WATERMARK */}
        {/* ================================================================= */}
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 pt-16 pointer-events-none">
          <div
            ref={titleGroupRef}
            className="flex flex-col items-center text-center will-change-[transform,opacity]"
          >
            <span className="font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
              Document Verification
            </span>

            <h2 className="mt-3 font-display font-semibold text-[clamp(4rem,9vw,8.2rem)] tracking-[-0.035em] leading-[0.92] text-[#E8EEF2]">
              DocVerify<span className="text-[#FF4200]">.</span>
            </h2>
          </div>

          <p
            ref={subtitleRef}
            className="mt-6 font-sans text-[17px] md:text-[19px] text-[#E8EEF2]/78 max-w-[560px] text-center leading-[1.5] will-change-opacity"
          >
            Every bill of lading and tax invoice is parsed, optically read, and verified against live GST records before cargo moves.
          </p>

          <div
            ref={scrollCueRef}
            className="mt-10 font-sans text-[12.5px] tracking-normal text-[#E8EEF2]/45 will-change-opacity"
          >
            Scroll to inspect ↓
          </div>
        </div>

        {/* ================================================================= */}
        {/* BEAT 2: 3 ISOLATED TRANSFORM LAYERS (SCROLL -> TILT -> FLIP)      */}
        {/* ================================================================= */}
        {/* 1. OUTER SCROLL LAYER: handles ONLY Beat 2 vertical scroll ascent */}
        <div
          ref={scrollLayerRef}
          className="relative z-20 w-full flex flex-col items-center justify-center mt-14 md:mt-10 will-change-[transform,opacity]"
          style={{
            transform: 'translate3d(0, 100vh, 0) scale(0.88)',
            opacity: 0,
          }}
        >
          {/* Perspective Box */}
          <div
            className="relative w-[min(90vw,940px)] h-[760px] sm:h-[680px] md:h-[555px]"
            style={{ perspective: '2200px' }}
          >
            {/* 2. MIDDLE TILT LAYER: handles ONLY damped cursor tilt */}
            <div
              ref={tiltLayerRef}
              className="relative w-full h-full will-change-transform"
              style={{ transformStyle: 'preserve-3d' }}
            >
              {/* 3. INNER FLIP LAYER: handles ONLY continuous 0° <-> 180° flip + depth arc */}
              <div
                ref={flipLayerRef}
                role="button"
                tabIndex={0}
                aria-pressed={isFlipped}
                aria-label="DocVerify verification plate — click to flip 180 degrees to inspect signal schematic"
                onClick={() => triggerFlip()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    triggerFlip()
                  }
                }}
                className="relative w-full h-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1442FF] rounded-lg"
                style={{
                  transformStyle: 'preserve-3d',
                  willChange: 'transform',
                  pointerEvents: 'none',
                }}
              >
            {/* MACHINED 16px BRUSHED DARK-TITANIUM 3D SIDE EDGE PLANES */}
            <div
              aria-hidden="true"
              className="absolute top-1 bottom-1 -right-[8px] w-[16px] pointer-events-none"
              style={{
                transform: 'rotateY(90deg)',
                background:
                  'linear-gradient(180deg, #162336 0%, #587296 24%, #101A28 50%, #445C7E 76%, #142032 100%)',
                boxShadow: 'inset 0 0 4px rgba(255,255,255,0.22)',
              }}
            />
            <div
              aria-hidden="true"
              className="absolute top-1 bottom-1 -left-[8px] w-[16px] pointer-events-none"
              style={{
                transform: 'rotateY(-90deg)',
                background:
                  'linear-gradient(180deg, #162336 0%, #4E678A 26%, #0D1622 52%, #3D5475 78%, #142032 100%)',
                boxShadow: 'inset 0 0 4px rgba(255,255,255,0.18)',
              }}
            />
            <div
              aria-hidden="true"
              className="absolute left-1 right-1 -top-[8px] h-[16px] pointer-events-none"
              style={{
                transform: 'rotateX(90deg)',
                background:
                  'linear-gradient(90deg, #162336 0%, #5B769C 32%, #131F30 55%, #496285 82%, #142032 100%)',
                boxShadow: 'inset 0 0 4px rgba(255,255,255,0.24)',
              }}
            />
            <div
              aria-hidden="true"
              className="absolute left-1 right-1 -bottom-[8px] h-[16px] pointer-events-none"
              style={{
                transform: 'rotateX(-90deg)',
                background:
                  'linear-gradient(90deg, #0D1622 0%, #2C3F5A 35%, #09101A 65%, #233349 100%)',
              }}
            />

            {/* ============================================================= */}
            {/* FRONT FACE: CHART PAPER (#ECE9E1) VERIFICATION PLATE          */}
            {/* ============================================================= */}
            <div
              className={`group absolute inset-0 bg-[#ECE9E1] text-[#070F18] rounded-lg border border-[#070F18]/20 shadow-[0_0_0_1px_rgba(122,167,255,0.15)] p-7 md:p-11 flex flex-col justify-between overflow-hidden ${
                isFlipped ? 'pointer-events-none' : ''
              }`}
              style={{
                transform: 'rotateY(0deg) translateZ(8px)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            >
              {/* Moving Diagonal Specular Sheen */}
              <div
                ref={sheenFrontRef}
                aria-hidden="true"
                className="absolute -inset-24 pointer-events-none will-change-transform"
                style={{
                  background:
                    'radial-gradient(circle at 50% 45%, rgba(255, 255, 255, 0.34) 0%, rgba(255, 255, 255, 0.08) 32%, transparent 62%)',
                }}
              />

              {/* Delicate Electric Cobalt Corner Registration Ticks */}
              <span
                aria-hidden="true"
                className="absolute top-3.5 left-3.5 w-3 h-3 border-t border-l border-[#1442FF]/65 pointer-events-none"
              />
              <span
                aria-hidden="true"
                className="absolute top-3.5 right-3.5 w-3 h-3 border-t border-r border-[#1442FF]/65 pointer-events-none"
              />
              <span
                aria-hidden="true"
                className="absolute bottom-3.5 left-3.5 w-3 h-3 border-b border-l border-[#1442FF]/65 pointer-events-none"
              />
              <span
                aria-hidden="true"
                className="absolute bottom-3.5 right-3.5 w-3 h-3 border-b border-r border-[#1442FF]/65 pointer-events-none"
              />

              {/* Front Top Bar */}
              <div className="relative z-10 flex items-center justify-between gap-4 border-b border-[#070F18]/12 pb-4">
                <span className="font-sans text-[12.5px] font-medium text-[#070F18]/65">
                  Consignment <span className="font-mono text-[11.5px]">INNSA-9042</span>
                </span>

                <span className="px-3 py-1 rounded-sm bg-[#1442FF] text-[#F4F7FA] font-sans text-[11px] font-semibold tracking-normal">
                  Verified
                </span>
              </div>

              {/* Front Centerpiece Entity Header */}
              <div className="relative z-10 my-auto py-4">
                <h3 className="font-display font-semibold text-[clamp(2rem,3.8vw,3.4rem)] tracking-[-0.03em] leading-[1.02] text-[#070F18]">
                  Kaveri Precision Logistics
                </h3>
                <p className="font-sans text-[14px] md:text-[15px] text-[#070F18]/65 mt-2.5 max-w-[540px]">
                  Automated trade document authentication &amp; statutory entity validation.
                </p>

                {/* Precision 4-Cell Statutory Telemetry Grid */}
                <div className="mt-7 border-y border-[#070F18]/14 grid grid-cols-1 sm:grid-cols-2">
                  <div className="py-4 sm:pr-6 border-b border-[#070F18]/12 sm:border-r">
                    <div className="font-sans text-[11.5px] font-medium text-[#070F18]/50">
                      GSTIN
                    </div>
                    <div className="font-mono font-bold text-[15px] text-[#1442FF] tracking-[0.05em] mt-1">
                      29AABCK4821M1Z5
                    </div>
                  </div>

                  <div className="py-4 sm:pl-6 border-b border-[#070F18]/12">
                    <div className="font-sans text-[11.5px] font-medium text-[#070F18]/50">
                      Corridor
                    </div>
                    <div className="font-mono font-medium text-[13.5px] text-[#070F18] mt-1">
                      NHAVA SHEVA (INNSA) → ROTTERDAM (NLRTM)
                    </div>
                  </div>

                  <div className="py-4 sm:pr-6 border-b sm:border-b-0 border-[#070F18]/12 sm:border-r">
                    <div className="font-sans text-[11.5px] font-medium text-[#070F18]/50">
                      Declared Value · HSN
                    </div>
                    <div className="font-mono font-medium text-[14px] text-[#070F18] mt-1">
                      ₹48,20,000 · HSN 8481.80
                    </div>
                  </div>

                  <div className="py-4 sm:pl-6">
                    <div className="font-sans text-[11.5px] font-medium text-[#070F18]/50">
                      Verification
                    </div>
                    <div className="font-sans font-medium text-[13.5px] text-[#070F18] mt-1">
                      <span className="font-mono">99.4%</span> OCR confidence · Registry active
                    </div>
                  </div>
                </div>
              </div>

              {/* Front Bottom Action Rail */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 pt-2">
                <span className="font-mono text-[10.5px] tracking-[0.08em] text-[#070F18]/50">
                  Apache Tika · PDFBox · RapidOCR · PostgreSQL GST
                </span>

                <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#070F18] group-hover:bg-[#1442FF] text-[#ECE9E1] font-sans text-[12px] font-medium tracking-normal transition-colors duration-200">
                  <span>Inspect engine</span>
                  <span className="text-[12px]">↻</span>
                </span>
              </div>
            </div>

            {/* ============================================================= */}
            {/* BACK FACE: ASYMMETRIC HARDWARE SCHEMATIC & LIVE AUDIT READOUT */}
            {/* ============================================================= */}
            <div
              className={`absolute inset-0 bg-[#0A1320] text-[#E8EEF2] rounded-lg border border-white/12 shadow-[0_0_0_1px_rgba(122,167,255,0.18)] p-6 md:p-9 flex flex-col justify-between overflow-hidden ${
                !isFlipped ? 'pointer-events-none' : ''
              }`}
              style={{
                transform: 'rotateY(180deg) translateZ(8px)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            >
              {/* Moving Specular Titanium Sheen */}
              <div
                ref={sheenBackRef}
                aria-hidden="true"
                className="absolute -inset-24 pointer-events-none will-change-transform"
                style={{
                  background:
                    'radial-gradient(circle at 50% 45%, rgba(122, 167, 255, 0.14) 0%, rgba(255, 255, 255, 0.04) 32%, transparent 64%)',
                }}
              />

              {/* Blueprint Corner Crosshair Marks */}
              <span
                aria-hidden="true"
                className="absolute top-3 left-3.5 text-[#7AA7FF]/55 font-mono text-[11px] pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute top-3 right-3.5 text-[#7AA7FF]/55 font-mono text-[11px] pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute bottom-3 left-3.5 text-[#7AA7FF]/55 font-mono text-[11px] pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute bottom-3 right-3.5 text-[#7AA7FF]/55 font-mono text-[11px] pointer-events-none"
              >
                +
              </span>

              {/* Top Utility Bar (Clicking flips cleanly back to front) */}
              <div className="relative z-10 flex items-center justify-between gap-4 border-b border-white/10 pb-4">
                <span className="font-sans text-[13px] font-medium text-[#E8EEF2]/80">
                  Architecture
                </span>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerFlip(false)
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.08] border border-white/20 hover:border-[#E8EEF2] text-[#E8EEF2] font-sans text-[12px] font-medium tracking-normal transition-colors duration-200 cursor-pointer"
                >
                  <span>Back to document ↺</span>
                  <span className="opacity-50 font-mono text-[10px]">ESC</span>
                </button>
              </div>

              {/* Asymmetric 12-Col Hardware Schematic + Live Telemetry Readout (Zero Scrollbars!) */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="relative z-10 flex-1 py-4 md:py-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-stretch cursor-default overflow-hidden"
              >
                {/* LEFT ZONE (col-span-7): Interactive Stepped Signal Schematic */}
                <div className="md:col-span-7 relative flex flex-col justify-between py-1">
                  {/* Continuous Vertical Electric Cobalt Bus Line */}
                  <div
                    aria-hidden="true"
                    className="absolute left-[11px] top-6 bottom-6 w-[1px] bg-[#1442FF]/55 pointer-events-none"
                  />

                  <div className="space-y-3 my-auto">
                    {PIPELINE_STAGES.map((stage, idx) => {
                      const isActive = idx === activeStageIndex
                      return (
                        <div
                          key={stage.id}
                          role="button"
                          tabIndex={0}
                          onMouseEnter={() => handleStageSelect(idx)}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleStageSelect(idx)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              e.stopPropagation()
                              handleStageSelect(idx)
                            }
                          }}
                          className={`relative pl-8 pr-4 py-3 rounded-r-md transition-colors duration-200 cursor-pointer border-l-2 ${
                            isActive
                              ? 'bg-white/[0.04] border-[#1442FF]'
                              : 'border-transparent hover:bg-white/[0.02]'
                          }`}
                        >
                          {/* Hardware Bus Node Dot */}
                          <span
                            aria-hidden="true"
                            className={`absolute left-[6px] top-[17px] w-[11px] h-[11px] rounded-full border transition-colors duration-200 flex items-center justify-center ${
                              isActive
                                ? 'bg-[#1442FF] border-[#7AA7FF]'
                                : 'bg-[#0A1320] border-[#1442FF]/65'
                            }`}
                          >
                            {isActive && (
                              <span className="w-[4px] h-[4px] rounded-full bg-[#E8EEF2]" />
                            )}
                          </span>

                          <div className="flex items-center justify-between gap-2">
                            <span className="font-sans text-[13.5px] font-semibold text-[#E8EEF2]">
                              {stage.name}
                            </span>
                            <span className="font-mono text-[10.5px] text-[#7AA7FF] shrink-0">
                              {stage.tag}
                            </span>
                          </div>

                          <p className="font-sans text-[13px] text-[#E8EEF2]/68 leading-[1.45] mt-1 truncate">
                            {stage.spec}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* RIGHT ZONE (col-span-5): Machined Live Audit Instrument Panel */}
                <div className="md:col-span-5 md:border-l border-white/10 md:pl-7 flex flex-col justify-between gap-4">
                  {/* 1. Hero Confidence Metric */}
                  <div className="space-y-2">
                    <div className="font-sans text-[12px] font-medium text-[#E8EEF2]/50">
                      {activeStage.metricLabel}
                    </div>

                    <div className="font-display font-semibold text-[clamp(2.4rem,3.6vw,3.4rem)] leading-none tracking-[-0.03em] text-[#E8EEF2] tabular-nums">
                      {activeStage.metricValue}
                    </div>

                    {/* Segmented Cobalt Hairline Progress Bar */}
                    <div className="flex gap-1 h-1.5 pt-1">
                      {Array.from({ length: 16 }).map((_, i) => (
                        <div
                          key={i}
                          className={`flex-1 rounded-[1px] transition-colors duration-200 ${
                            i < activeStage.segmentsFilled
                              ? 'bg-[#1442FF]'
                              : 'bg-white/10'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* 2. Aligned Key-Value Telemetry Stack */}
                  <div className="border-t border-white/10 divide-y divide-white/10 font-mono text-[11.5px]">
                    {TELEMETRY_ROWS.map((row) => {
                      const highlighted = activeStage.highlightKeys.includes(row.key)
                      return (
                        <div
                          key={row.key}
                          className={`py-2 px-1.5 flex items-center justify-between gap-2 transition-colors duration-200 ${
                            highlighted ? 'bg-white/[0.04]' : ''
                          }`}
                        >
                          <span className="text-[#E8EEF2]/45 flex items-center gap-2 shrink-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full transition-colors duration-200 ${
                                highlighted ? 'bg-[#7AA7FF]' : 'bg-white/15'
                              }`}
                            />
                            {row.label}
                          </span>
                          <span
                            className={`truncate font-medium ${
                              highlighted ? 'text-[#7AA7FF]' : 'text-[#E8EEF2]'
                            }`}
                          >
                            {row.value}
                          </span>
                        </div>
                      )
                    })}
                  </div>

                  {/* 3. Status Strip */}
                  <div className="bg-[#070F18] border border-white/10 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3">
                    <span className="font-sans text-[12px] text-[#E8EEF2]/55">
                      Status
                    </span>
                    <span className="inline-flex items-center gap-2 font-sans text-[12.5px] font-medium text-[#E8EEF2]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]" />
                      <span>Cleared</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
              </div>
            </div>
          </div>

          {/* Dynamic Radial Floor Shadow */}
          <div
            ref={floorShadowRef}
            aria-hidden="true"
            className="w-[min(80vw,820px)] h-11 rounded-full bg-black/80 blur-2xl mt-9 pointer-events-none will-change-[transform,opacity]"
          />
        </div>
      </section>
    </div>
  )
}
