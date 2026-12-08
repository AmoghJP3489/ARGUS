import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  clearAuthToken,
  fetchRiskNews,
  getAuthToken,
  getCurrentSupplier,
  getRiskAnalysis,
  getRiskQueries,
  type LocationPoint,
  type NewsDocumentItem,
  type RiskLevel,
  type RiskResponseItem,
  simulateCausalSwitch,
  type SimulateSwitchResponse,
  updateSupplierProfile,
} from '../api/argusClient'
import { soundEngine } from '../audio/soundEngine'
import { CausalMetamorphosisCanvas } from './CausalMetamorphosisCanvas'
import { type ChamberConfig, HydrostaticRack } from './HydrostaticRack'

export interface ConsoleDashboardViewProps {
  open: boolean
  verifiedDocName?: string
  onExit: () => void
  onLogout?: () => void
}

type ViewMode = 'risk' | 'causal'

interface TargetMeta {
  title: string
  code: string
  source: string
  confidence: string
  latencyMs: number
}

interface LeverState {
  shock: number
  reroute: number
  customs: number
  buffer: number
}

const BASELINE_LEVERS: LeverState = {
  shock: 68,
  reroute: 15,
  customs: 40,
  buffer: 2,
}

const DEFAULT_TARGET: TargetMeta = {
  title: 'Nhava Sheva → Rotterdam',
  code: 'INNSA → NLRTM',
  source: 'Multi-Wire Scan',
  confidence: '0.91',
  latencyMs: 412,
}

const DEFAULT_BUYER: LocationPoint = {
  name: 'Buyer Hub',
  city: 'Mumbai',
  state: 'Maharashtra',
  lat: 19.076,
  lon: 72.8777,
}

const DEFAULT_SUPPLIER_A: LocationPoint = {
  name: 'Supplier A',
  city: 'Pune',
  state: 'Maharashtra',
  lat: 18.5204,
  lon: 73.8567,
}

const DEFAULT_SUPPLIER_B: LocationPoint = {
  name: 'Supplier B',
  city: 'Chennai',
  state: 'Tamil Nadu',
  lat: 13.0827,
  lon: 80.2707,
}

const INDIAN_CITIES: Array<{
  city: string
  state: string
  lat: number
  lon: number
}> = [
  { city: 'Mumbai', state: 'Maharashtra', lat: 19.076, lon: 72.8777 },
  { city: 'Pune', state: 'Maharashtra', lat: 18.5204, lon: 73.8567 },
  { city: 'Chennai', state: 'Tamil Nadu', lat: 13.0827, lon: 80.2707 },
  { city: 'Bengaluru', state: 'Karnataka', lat: 12.9716, lon: 77.5946 },
  { city: 'Delhi', state: 'Delhi', lat: 28.6139, lon: 77.209 },
  { city: 'Hyderabad', state: 'Telangana', lat: 17.385, lon: 78.4867 },
  { city: 'Ahmedabad', state: 'Gujarat', lat: 23.0225, lon: 72.5714 },
  { city: 'Kolkata', state: 'West Bengal', lat: 22.5726, lon: 88.3639 },
  { city: 'Surat', state: 'Gujarat', lat: 21.1702, lon: 72.8311 },
  { city: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lon: 75.7873 },
  { city: 'Nashik', state: 'Maharashtra', lat: 19.9975, lon: 73.7898 },
  { city: 'Kochi', state: 'Kerala', lat: 9.9312, lon: 76.2673 },
  { city: 'Visakhapatnam', state: 'Andhra Pradesh', lat: 17.6868, lon: 83.2185 },
  { city: 'Coimbatore', state: 'Tamil Nadu', lat: 11.0168, lon: 76.9558 },
  { city: 'Ludhiana', state: 'Punjab', lat: 30.901, lon: 75.8573 },
  { city: 'Kodagu', state: 'Karnataka', lat: 12.4244, lon: 75.7382 },
]

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function formatVerifiedDocName(raw?: string): string {
  const clean = (raw || '').trim()
  if (!clean) return '0FD1…8E9.JPG'
  if (clean.length <= 16) return clean
  const dotIdx = clean.lastIndexOf('.')
  if (dotIdx > 0 && clean.length - dotIdx <= 6) {
    const ext = clean.slice(dotIdx)
    const tailLen = Math.max(3, 8 - ext.length)
    const headLen = Math.max(4, 15 - tailLen - ext.length)
    return `${clean.slice(0, headLen)}…${clean.slice(dotIdx - tailLen, dotIdx)}${ext}`
  }
  return `${clean.slice(0, 7)}…${clean.slice(-6)}`
}

function getExposureBadge(
  score: number,
  riskLevel?: RiskLevel | null
): {
  label: string
  className: string
} {
  if (riskLevel === 'CRITICAL' || riskLevel === 'HIGH' || (!riskLevel && score >= 70)) {
    return {
      label: riskLevel === 'CRITICAL' ? 'Critical Exposure' : 'High Exposure',
      className:
        'bg-[#FF4200]/12 border border-[#FF4200]/28 text-[#FF6B3D]',
    }
  }
  if (riskLevel === 'MEDIUM' || (!riskLevel && score >= 40)) {
    return {
      label: 'Moderate Exposure',
      className:
        'bg-[#1442FF]/14 border border-[#7AA7FF]/28 text-[#9BB8FF]',
    }
  }
  return {
    label: 'Low Exposure',
    className:
      'bg-[#E8EEF2]/[0.06] border border-[#E8EEF2]/18 text-[#C6F6D5]',
  }
}

function getVernierTickColor(tickPct: number): string {
  if (tickPct <= 35) {
    return '#1442FF'
  }
  if (tickPct <= 60) {
    const t = (tickPct - 35) / 25
    const r = Math.round(20 + (123 - 20) * t)
    const g = Math.round(66 + (150 - 66) * t)
    const b = Math.round(255 + (200 - 255) * t)
    return `rgb(${r}, ${g}, ${b})`
  }
  const t = (tickPct - 60) / 40
  const r = Math.round(160 + (255 - 160) * t)
  const g = Math.round(135 + (66 - 135) * t)
  const b = Math.round(165 + (0 - 165) * t)
  return `rgb(${r}, ${g}, ${b})`
}

type StageStatus = 'idle' | 'loading' | 'done' | 'error'

interface PipelineStageState {
  status: StageStatus
  elapsedMs: number
  error: string | null
}

const IDLE_STAGE: PipelineStageState = {
  status: 'idle',
  elapsedMs: 0,
  error: null,
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

export function ConsoleDashboardView({
  open,
  verifiedDocName,
  onExit,
  onLogout,
}: ConsoleDashboardViewProps) {
  const [query, setQuery] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('risk')
  const [targetScore, setTargetScore] = useState(74)
  const [displayScore, setDisplayScore] = useState(74)
  const [supplierRiskLevel, setSupplierRiskLevel] = useState<RiskLevel | null>(
    null
  )
  const [riskError, setRiskError] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [targetMeta, setTargetMeta] = useState<TargetMeta>(DEFAULT_TARGET)
  const [levers, setLevers] = useState<LeverState>(BASELINE_LEVERS)
  const [soundOn, setSoundOn] = useState(soundEngine.isEnabled())

  // Causal simulator backend inputs & response
  const [buyerPoint, setBuyerPoint] = useState<LocationPoint>(DEFAULT_BUYER)
  const [supplierAPoint, setSupplierAPoint] =
    useState<LocationPoint>(DEFAULT_SUPPLIER_A)
  const [supplierBPoint, setSupplierBPoint] =
    useState<LocationPoint>(DEFAULT_SUPPLIER_B)
  const [cargoWeightKg, setCargoWeightKg] = useState<number>(12000)
  const [isQ4Peak, setIsQ4Peak] = useState<boolean>(false)
  const [weatherMode, setWeatherMode] = useState<'LIVE' | 'MANUAL'>('LIVE')
  const [originRain3dMm, setOriginRain3dMm] = useState<number>(0)
  const [destRain3dMm, setDestRain3dMm] = useState<number>(0)
  const [causalResult, setCausalResult] =
    useState<SimulateSwitchResponse | null>(null)
  const [causalLoading, setCausalLoading] = useState<boolean>(false)
  const [causalError, setCausalError] = useState<string | null>(null)
  const causalRunIdRef = useRef(0)

  // Supplier goods & location profile form
  const [goodsInput, setGoodsInput] = useState('')
  const [addressInput, setAddressInput] = useState('')
  const [savedGoods, setSavedGoods] = useState('')
  const [savedAddress, setSavedAddress] = useState('')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileSaved, setProfileSaved] = useState(false)

  // Staged news & risk pipeline state
  const [queryStage, setQueryStage] = useState<PipelineStageState>(IDLE_STAGE)
  const [newsStage, setNewsStage] = useState<PipelineStageState>(IDLE_STAGE)
  const [riskStage, setRiskStage] = useState<PipelineStageState>(IDLE_STAGE)
  const [searchQueries, setSearchQueries] = useState<string[]>([])
  const [newsArticles, setNewsArticles] = useState<NewsDocumentItem[]>([])
  const [riskAssessments, setRiskAssessments] = useState<RiskResponseItem[]>([])
  const analyzeRunIdRef = useRef(0)

  const commandBarRef = useRef<HTMLDivElement | null>(null)
  const profilePanelRef = useRef<HTMLElement | null>(null)
  const goodsInputRef = useRef<HTMLInputElement | null>(null)
  const phaseRef = useRef(0.96)
  const textBackdropRef = useRef(0.86)
  const tiltRef = useRef({ x: 0, y: 0 })
  const targetTiltRef = useRef({ x: 0, y: 0 })
  const scoreRafRef = useRef(0)
  const displayScoreRef = useRef(74)

  // Hydrate initial supplier risk score/level & goods/location from /api/supplier/me when console opens
  useEffect(() => {
    if (!open || !getAuthToken()) return
    let cancelled = false
    getCurrentSupplier()
      .then((supplier) => {
        if (cancelled) return
        if (typeof supplier.riskScore === 'number') {
          setTargetScore(supplier.riskScore)
        }
        setSupplierRiskLevel(supplier.riskLevel ?? null)
        const nextGoods = supplier.goods ?? ''
        const nextAddress = supplier.address ?? ''
        setGoodsInput(nextGoods)
        setAddressInput(nextAddress)
        setSavedGoods(nextGoods)
        setSavedAddress(nextAddress)
        setProfileError(null)
        setProfileSaved(false)
        setTargetMeta((prev) => ({
          ...prev,
          title: supplier.name || prev.title,
          code: supplier.gstin || supplier.cin || supplier.email || prev.code,
          source: `Status: ${supplier.verificationStatus}`,
        }))
      })
      .catch(() => {
        // Keep default display if token is absent/expired until user runs Analyze
      })
    return () => {
      cancelled = true
    }
  }, [open])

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

  // Clean up rAF on unmount
  useEffect(() => {
    return () => {
      cancelAnimationFrame(scoreRafRef.current)
    }
  }, [])

  // Smooth tabular risk score tween
  useEffect(() => {
    cancelAnimationFrame(scoreRafRef.current)
    const startVal = displayScoreRef.current
    if (startVal === targetScore) return

    const startTs = performance.now()
    const duration = 560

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

  // Subtle ambient WebGL2 glass pointer tilt (preserves native cursor across instrument UI)
  useEffect(() => {
    if (!open) return

    let rafId = 0
    let prevTs = performance.now()

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      targetTiltRef.current.x = clamp(-1, (e.clientX / w) * 2 - 1, 1)
      targetTiltRef.current.y = clamp(-1, (e.clientY / h) * 2 - 1, 1)
    }

    const onPointerLeave = () => {
      targetTiltRef.current.x = 0
      targetTiltRef.current.y = 0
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

  const handleCommandBarPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const el = commandBarRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      el.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`)
      el.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`)
    },
    []
  )

  const runCausalSimulation = useCallback(
    async (overrides?: {
      isQ4Peak?: boolean
      weatherMode?: 'LIVE' | 'MANUAL'
      originRain3dMm?: number
      destRain3dMm?: number
    }) => {
      const runId = ++causalRunIdRef.current
      const activeWeatherMode = overrides?.weatherMode ?? weatherMode
      setCausalLoading(true)
      setCausalError(null)
      try {
        const res = await simulateCausalSwitch({
          buyer: buyerPoint,
          supplierA: supplierAPoint,
          supplierB: supplierBPoint,
          cargoWeightKg: Math.max(0.01, Number(cargoWeightKg) || 0.01),
          isQ4Peak: overrides?.isQ4Peak ?? isQ4Peak,
          weatherMode: activeWeatherMode,
          ...(activeWeatherMode === 'MANUAL'
            ? {
                originRain3dMm: Math.max(
                  0,
                  Number(overrides?.originRain3dMm ?? originRain3dMm) || 0
                ),
                destRain3dMm: Math.max(
                  0,
                  Number(overrides?.destRain3dMm ?? destRain3dMm) || 0
                ),
              }
            : {}),
        })
        if (causalRunIdRef.current !== runId) return
        setCausalResult(res)
        soundEngine.playLockPing()
      } catch (err) {
        if (causalRunIdRef.current !== runId) return
        setCausalError(
          err instanceof Error ? err.message : 'Causal simulation failed.'
        )
      } finally {
        if (causalRunIdRef.current === runId) {
          setCausalLoading(false)
        }
      }
    },
    [
      buyerPoint,
      supplierAPoint,
      supplierBPoint,
      cargoWeightKg,
      isQ4Peak,
      weatherMode,
      originRain3dMm,
      destRain3dMm,
    ]
  )

  useEffect(() => {
    if (!open || viewMode !== 'causal') return
    const timerId = window.setTimeout(() => {
      void runCausalSimulation()
    }, 350)
    return () => window.clearTimeout(timerId)
  }, [open, viewMode, runCausalSimulation])

  const handleAnalyzeSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      const runId = ++analyzeRunIdRef.current
      soundEngine.playPortalShift(true)
      setIsAnalyzing(true)
      setRiskError(null)
      setSearchQueries([])
      setNewsArticles([])
      setRiskAssessments([])
      setQueryStage({ status: 'loading', elapsedMs: 0, error: null })
      setNewsStage(IDLE_STAGE)
      setRiskStage(IDLE_STAGE)

      const parsedId = Number(query.trim())
      const supplierIdParam =
        query.trim() !== '' && Number.isInteger(parsedId) && parsedId > 0
          ? parsedId
          : undefined

      const runTimedStage = async <T,>(
        setStage: React.Dispatch<React.SetStateAction<PipelineStageState>>,
        fn: () => Promise<T>
      ): Promise<T | null> => {
        const started = performance.now()
        setStage({ status: 'loading', elapsedMs: 0, error: null })
        const timerId = window.setInterval(() => {
          if (analyzeRunIdRef.current !== runId) return
          setStage({
            status: 'loading',
            elapsedMs: Math.round(performance.now() - started),
            error: null,
          })
        }, 250)
        try {
          const result = await fn()
          window.clearInterval(timerId)
          if (analyzeRunIdRef.current !== runId) return null
          setStage({
            status: 'done',
            elapsedMs: Math.round(performance.now() - started),
            error: null,
          })
          return result
        } catch (err) {
          window.clearInterval(timerId)
          if (analyzeRunIdRef.current !== runId) return null
          const message =
            err instanceof Error ? err.message : 'Request failed.'
          setStage({
            status: 'error',
            elapsedMs: Math.round(performance.now() - started),
            error: message,
          })
          setRiskError(message)
          return null
        }
      }

      const overallStart = performance.now()

      try {
        // Stage 1: GET /api/query (up to 5 minutes)
        const queryPayload = await runTimedStage(setQueryStage, () =>
          getRiskQueries(supplierIdParam, 300_000)
        )
        if (!queryPayload || analyzeRunIdRef.current !== runId) return
        setSearchQueries(
          (queryPayload.queries ?? []).map((item) => item.query).filter(Boolean)
        )

        // Stage 2: GET /api/async (up to 5 minutes)
        const articles = await runTimedStage(setNewsStage, () =>
          fetchRiskNews(supplierIdParam, 300_000)
        )
        if (!articles || analyzeRunIdRef.current !== runId) return
        setNewsArticles(articles)

        // Stage 3: GET /api/risk (up to 10 minutes)
        const riskItems = await runTimedStage(setRiskStage, () =>
          getRiskAnalysis(supplierIdParam, 600_000)
        )
        if (!riskItems || analyzeRunIdRef.current !== runId) return
        setRiskAssessments(riskItems)

        const latencyMs = Math.round(performance.now() - overallStart)
        const supplier = await getCurrentSupplier().catch(() => null)
        if (analyzeRunIdRef.current !== runId) return

        if (riskItems.length > 0) {
          const avgFromItems = Math.round(
            riskItems.reduce((sum, item) => sum + item.riskScore, 0) /
              riskItems.length
          )
          const nextScore =
            typeof supplier?.riskScore === 'number'
              ? supplier.riskScore
              : avgFromItems
          setTargetScore(clamp(0, nextScore, 100))
          setSupplierRiskLevel(supplier?.riskLevel ?? null)
        }

        setTargetMeta({
          title:
            supplier?.name ||
            riskItems[0]?.articleTitle ||
            query.trim() ||
            DEFAULT_TARGET.title,
          code:
            supplier?.gstin ||
            supplier?.cin ||
            supplier?.email ||
            DEFAULT_TARGET.code,
          source: `${riskItems.length} Signal${riskItems.length === 1 ? '' : 's'} · /api/risk`,
          confidence:
            riskItems[0]?.riskLevel || supplier?.riskLevel || 'LIVE',
          latencyMs,
        })
        setLevers(BASELINE_LEVERS)
        soundEngine.playLockPing()
      } finally {
        if (analyzeRunIdRef.current === runId) {
          setIsAnalyzing(false)
        }
      }
    },
    [query]
  )

  const handleSwitchMode = useCallback(
    (nextMode: ViewMode) => {
      if (nextMode === viewMode) return
      soundEngine.playHoverTick(nextMode === 'risk' ? 0 : 1)
      setViewMode(nextMode)
    },
    [viewMode]
  )

  const chambers = useMemo<ChamberConfig[]>(
    () => [
      {
        id: 'shock',
        label: 'Port Congestion',
        value: levers.shock,
        baseline: BASELINE_LEVERS.shock,
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        isShockLever: true,
        onChange: (shock) => setLevers((prev) => ({ ...prev, shock })),
      },
      {
        id: 'reroute',
        label: 'Corridor Reroute',
        value: levers.reroute,
        baseline: BASELINE_LEVERS.reroute,
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        onChange: (reroute) => setLevers((prev) => ({ ...prev, reroute })),
      },
      {
        id: 'customs',
        label: 'Customs Clearance',
        value: levers.customs,
        baseline: BASELINE_LEVERS.customs,
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        onChange: (customs) => setLevers((prev) => ({ ...prev, customs })),
      },
      {
        id: 'buffer',
        label: 'Dispatch Buffer',
        value: levers.buffer,
        baseline: BASELINE_LEVERS.buffer,
        min: 0,
        max: 14,
        step: 1,
        unit: 'd',
        onChange: (buffer) => setLevers((prev) => ({ ...prev, buffer })),
      },
    ],
    [levers]
  )

  if (!open) return null

  const formattedDoc = formatVerifiedDocName(verifiedDocName)
  const exposure = getExposureBadge(displayScore, supplierRiskLevel)
  const needleLeftPct = clamp(0, displayScore, 100)
  const causalDelta = causalResult?.transitDaysDelta ?? 0
  const microVernierActive = causalResult
    ? Math.round(clamp(0, (5 + causalDelta) / 10, 1) * 12)
    : Math.round((displayScore / 100) * 12)

  return (
    <div
      role="region"
      aria-label="ARGUS Console Dashboard"
      data-lenis-prevent
      className="fixed inset-0 z-[75] select-none bg-[#070F18] text-[#E8EEF2] flex flex-col justify-between overflow-y-auto overscroll-contain"
    >
      {/* Subtle Ambient Blown-Glass Peripheral Surface (Preserved Untouched) */}
      <div className="fixed inset-0 pointer-events-none">
        <CausalMetamorphosisCanvas
          phaseRef={phaseRef}
          textBackdropRef={textBackdropRef}
          tiltRef={tiltRef}
          paused={!open}
        />
      </div>

      {/* 1. Clean Institutional Top Bar */}
      <header className="px-6 md:px-8 py-6 flex items-center justify-between relative z-20 shrink-0">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              soundEngine.playPortalShift(false)
              onExit()
            }}
            className="inline-flex items-baseline font-display font-bold tracking-[-0.02em] text-[19px] text-[#E8EEF2] cursor-pointer"
          >
            ARGUS<span className="text-[#FF4200]">.</span>
          </button>

          <div className="hidden sm:flex bg-[#0B1421]/75 border border-[#E8EEF2]/10 rounded-full px-3.5 py-1.5 items-center gap-2 text-[12px] backdrop-blur-md">
            <svg
              viewBox="0 0 14 14"
              className="w-3 h-3 text-[#E8EEF2]/60 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M7 1.5L11.5 3.3v3.4c0 2.9-1.9 5.1-4.5 5.8-2.6-.7-4.5-2.9-4.5-5.8V3.3L7 1.5z" />
              <path d="M5 7.1l1.4 1.4 2.7-2.8" />
            </svg>
            <span className="font-sans text-[#E8EEF2]/50">Verified</span>
            <span className="font-mono text-[#E8EEF2]/80">{formattedDoc}</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => soundEngine.toggleSound()}
            aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
            className="w-9 h-9 rounded-full bg-[#0B1421]/70 border border-[#E8EEF2]/10 hover:border-[#E8EEF2]/25 text-[#E8EEF2]/70 hover:text-[#E8EEF2] flex items-center justify-center transition-colors cursor-pointer backdrop-blur-md"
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
          </button>

          <button
            type="button"
            onPointerEnter={() => soundEngine.playHoverTick(0)}
            onClick={() => {
              clearAuthToken()
              setQuery('')
              setTargetScore(74)
              setSupplierRiskLevel(null)
              setTargetMeta(DEFAULT_TARGET)
              setRiskError(null)
              setCausalResult(null)
              setCausalError(null)
              setGoodsInput('')
              setAddressInput('')
              setSavedGoods('')
              setSavedAddress('')
              setProfileError(null)
              setProfileSaved(false)
              analyzeRunIdRef.current += 1
              setQueryStage(IDLE_STAGE)
              setNewsStage(IDLE_STAGE)
              setRiskStage(IDLE_STAGE)
              setSearchQueries([])
              setNewsArticles([])
              setRiskAssessments([])
              soundEngine.playPortalShift(false)
              if (onLogout) {
                onLogout()
              } else {
                onExit()
              }
            }}
            className="h-9 px-4 rounded-full bg-[#0B1421]/70 border border-[#E8EEF2]/10 hover:border-[#E8EEF2]/25 text-[13px] font-medium text-[#E8EEF2]/80 hover:text-[#E8EEF2] transition-colors cursor-pointer backdrop-blur-md"
          >
            Log out
          </button>

          <button
            type="button"
            onPointerEnter={() => soundEngine.playHoverTick(0)}
            onClick={() => {
              soundEngine.playPortalShift(false)
              onExit()
            }}
            className="h-9 px-4 rounded-full bg-[#0B1421]/70 border border-[#E8EEF2]/10 hover:border-[#E8EEF2]/25 text-[13px] font-medium text-[#E8EEF2]/80 hover:text-[#E8EEF2] transition-colors cursor-pointer backdrop-blur-md"
          >
            ← Exit Console
          </button>
        </div>
      </header>

      {/* Main Centered Instrument Stage */}
      <main className="relative z-20 flex-1 flex flex-col justify-start px-6 md:px-10 py-6">
        {/* 2. Optical Cursor-Tracking Glass Search Bar */}
        <section
          aria-label="Entity Search and Analysis"
          className="max-w-[780px] w-full mx-auto"
        >
          <div className="font-sans text-[13px] text-[#E8EEF2]/45 mb-3 pl-1">
            Intelligence Console
          </div>

          <form onSubmit={handleAnalyzeSubmit}>
            <div
              ref={commandBarRef}
              onPointerMove={handleCommandBarPointerMove}
              className="relative rounded-full group"
            >
              {/* Layer 1: Deep Subsurface Atmospheric Cobalt Aura */}
              <div
                aria-hidden="true"
                style={{
                  background:
                    'radial-gradient(ellipse 65% 80% at 50% 55%, rgba(20, 66, 255, 0.16), transparent 72%)',
                }}
                className="pointer-events-none absolute -inset-x-6 -inset-y-3 -z-10 rounded-full opacity-55 group-focus-within:opacity-100 transition-opacity duration-500"
              />

              {/* Layer 2a: Base Architectural 1px Optical Rim */}
              <div
                aria-hidden="true"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(232,238,242,0.18) 0%, rgba(232,238,242,0.06) 100%)',
                  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  WebkitMask:
                    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  maskComposite: 'exclude',
                  WebkitMaskComposite: 'xor',
                }}
                className="pointer-events-none absolute inset-0 rounded-full p-[1px]"
              />

              {/* Layer 2b: Cursor-Tracking Specular 1px Optical Rim */}
              <div
                aria-hidden="true"
                style={{
                  background:
                    'radial-gradient(240px circle at var(--mx, 50%) var(--my, 50%), rgba(232, 238, 242, 0.72), rgba(20, 66, 255, 0.55) 38%, transparent 72%)',
                  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  WebkitMask:
                    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  maskComposite: 'exclude',
                  WebkitMaskComposite: 'xor',
                }}
                className="pointer-events-none absolute inset-0 rounded-full p-[1px] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-300"
              />

              {/* Layer 3: Focus Top-Edge Specular Beam */}
              <div
                aria-hidden="true"
                style={{
                  background:
                    'linear-gradient(90deg, transparent, rgba(232,238,242,0.75) 50%, transparent)',
                  boxShadow: '0 0 18px 1px rgba(20,66,255,0.45)',
                }}
                className={`pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[1px] w-[42%] transition-opacity duration-300 z-20 ${
                  isAnalyzing
                    ? 'opacity-100'
                    : 'opacity-25 group-focus-within:opacity-100'
                }`}
              />

              {/* Layer 4: Recessed Smoked Obsidian Interior */}
              <div className="relative flex items-center h-[58px] pl-5 pr-2 rounded-full bg-[#08101C]/82 backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(232,238,242,0.08),0_20px_50px_rgba(0,0,0,0.55)] overflow-hidden">
                <div
                  aria-hidden="true"
                  style={{
                    background:
                      'radial-gradient(280px circle at var(--mx, 50%) var(--my, 50%), rgba(232,238,242,0.045), transparent 65%)',
                  }}
                  className="pointer-events-none absolute inset-0 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                />

                <svg
                  viewBox="0 0 20 20"
                  className="w-4 h-4 text-[#E8EEF2]/40 group-focus-within:text-[#E8EEF2]/80 transition-colors shrink-0 relative z-10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="9" cy="9" r="6" />
                  <path d="M13.5 13.5L17 17" />
                </svg>

                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search supplier, GSTIN, port corridor, or consignment…"
                  aria-label="Search supplier, GSTIN, port corridor, or consignment"
                  className="flex-1 min-w-0 bg-transparent px-3.5 text-[15px] text-[#E8EEF2] placeholder:text-[#E8EEF2]/32 focus:outline-none relative z-10"
                />

                <button
                  type="submit"
                  disabled={isAnalyzing}
                  className="h-[42px] px-5 rounded-full bg-[#ECE9E1] hover:bg-white text-[#070F18] text-[13.5px] font-medium flex items-center gap-2 transition-all duration-200 shadow-[0_4px_18px_rgba(0,0,0,0.35)] active:scale-[0.98] cursor-pointer shrink-0 relative z-10 disabled:opacity-90"
                >
                  {isAnalyzing ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="w-3.5 h-3.5 rounded-full border-[1.5px] border-[#070F18]/25 border-t-[#070F18] animate-spin"
                      />
                      <span>Scanning…</span>
                    </>
                  ) : (
                    <>
                      <span>Analyze</span>
                      <span className="text-[13px] opacity-75">↗</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

          {/* Hardware Mode Switcher */}
          <div className="mt-5 flex items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Console Analysis Mode"
              className="relative inline-grid grid-cols-2 items-center p-1 rounded-full bg-[#09121F]/80 border border-[#E8EEF2]/10 backdrop-blur-xl"
            >
              <span
                aria-hidden="true"
                className={`absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#E8EEF2]/[0.09] border border-[#E8EEF2]/15 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none ${
                  viewMode === 'causal' ? 'translate-x-full' : 'translate-x-0'
                }`}
              />

              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'risk'}
                onClick={() => handleSwitchMode('risk')}
                className={`relative z-10 h-8 px-4 rounded-full font-sans text-[12.5px] font-medium transition-colors duration-200 cursor-pointer whitespace-nowrap ${
                  viewMode === 'risk'
                    ? 'text-[#E8EEF2]'
                    : 'text-[#E8EEF2]/48 hover:text-[#E8EEF2]/80'
                }`}
              >
                Risk Score
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'causal'}
                onClick={() => handleSwitchMode('causal')}
                className={`relative z-10 h-8 px-4 rounded-full font-sans text-[12.5px] font-medium transition-colors duration-200 cursor-pointer whitespace-nowrap ${
                  viewMode === 'causal'
                    ? 'text-[#E8EEF2]'
                    : 'text-[#E8EEF2]/48 hover:text-[#E8EEF2]/80'
                }`}
              >
                Causal Analysis
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-2 text-[12px] text-[#E8EEF2]/45">
              <span className="font-sans">Active target</span>
              <span className="font-mono text-[#E8EEF2]/75">
                {targetMeta.code}
              </span>
            </div>
          </div>
        </section>

        {/* 3 & 4. Recessed Obsidian Instrument Deck */}
        <section
          aria-label={
            viewMode === 'risk'
              ? 'Aggregate Risk Instrument'
              : 'Counterfactual Causal Simulator'
          }
          className="max-w-[780px] w-full mx-auto mt-7 rounded-2xl bg-[#09121F]/72 backdrop-blur-2xl border border-[#E8EEF2]/[0.09] shadow-[inset_0_1px_0_rgba(232,238,242,0.07),0_28px_70px_rgba(0,0,0,0.45)] p-7 md:p-9"
        >
          {viewMode === 'risk' ? (
            <div key="risk-panel" className="animate-risk-stage">
              {/* Top Instrument Row */}
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div>
                  <div className="font-sans text-[13px] text-[#E8EEF2]/48 mb-2">
                    Aggregate Risk Score
                  </div>

                  <div className="flex items-baseline gap-2.5">
                    <span className="font-display font-bold text-[clamp(3.6rem,6vw,4.75rem)] leading-none tracking-[-0.03em] text-[#E8EEF2] tabular-nums">
                      {displayScore}
                    </span>
                    <span className="font-mono text-[15px] text-[#E8EEF2]/32">
                      / 100
                    </span>
                  </div>

                  <div className="mt-3">
                    <span
                      className={`inline-flex items-center px-3 py-1 rounded-full font-sans text-[12px] font-medium ${
                        isAnalyzing
                          ? 'bg-[#1442FF]/15 border border-[#1442FF]/35 text-[#8FB0FF]'
                          : exposure.className
                      }`}
                    >
                      {isAnalyzing ? 'Computing Signal…' : exposure.label}
                    </span>
                  </div>
                </div>

                <div className="text-left md:text-right space-y-1.5">
                  <div className="font-sans text-[15px] font-medium text-[#E8EEF2]/90">
                    {targetMeta.title}
                  </div>
                  <div className="font-mono text-[12px] text-[#E8EEF2]/45">
                    {targetMeta.code} · {targetMeta.source}
                  </div>
                  <div className="font-mono text-[11.5px] text-[#E8EEF2]/35">
                    Signal {targetMeta.confidence} · Latency{' '}
                    {targetMeta.latencyMs}ms
                  </div>
                  {riskError && (
                    <div className="font-mono text-[11px] text-[#FF4200]">
                      {riskError}
                    </div>
                  )}
                </div>
              </div>

              {/* 50-Tick Swiss Vernier Telemetry Scale */}
              <div className="mt-8 pt-6 border-t border-[#E8EEF2]/[0.07]">
                <div
                  aria-label={`Risk gauge at ${displayScore} out of 100`}
                  className="flex items-end justify-between h-9 relative"
                >
                  {Array.from({ length: 50 }).map((_, i) => {
                    const tickPct = (i / 49) * 100
                    const isActive = tickPct <= displayScore
                    const isMajor =
                      i === 0 ||
                      i === 10 ||
                      i === 20 ||
                      i === 30 ||
                      i === 40 ||
                      i === 49
                    const isMid = i % 5 === 0
                    const heightClass = isMajor
                      ? 'h-7'
                      : isMid
                        ? 'h-5'
                        : 'h-4'

                    return (
                      <span
                        key={i}
                        style={
                          isActive
                            ? { backgroundColor: getVernierTickColor(tickPct) }
                            : undefined
                        }
                        className={`w-[2px] rounded-full transition-colors duration-300 ${heightClass} ${
                          isActive ? 'opacity-95' : 'bg-[#E8EEF2]/12'
                        }`}
                      />
                    )
                  })}

                  {/* Precision Needle Indicator */}
                  <div
                    aria-hidden="true"
                    style={{ left: `${needleLeftPct}%` }}
                    className="absolute bottom-0 -translate-x-1/2 h-9 flex flex-col items-center justify-start transition-[left] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none"
                  >
                    <span className="w-[4px] h-[4px] rounded-full bg-[#E8EEF2] shrink-0" />
                    <span
                      style={{
                        boxShadow: '0 0 12px rgba(255,66,0,0.5)',
                      }}
                      className="w-[2px] flex-1 bg-[#FF4200] rounded-b-full"
                    />
                  </div>
                </div>

                <div className="flex justify-between mt-2.5 text-[11px] font-mono tabular-nums text-[#E8EEF2]/30">
                  <span>0</span>
                  <span>25</span>
                  <span>50</span>
                  <span>75</span>
                  <span>100</span>
                </div>
              </div>

              {(!savedGoods.trim() || !savedAddress.trim()) && (
                <div className="mt-5 rounded-xl border border-[#FF4200]/28 bg-[#FF4200]/[0.07] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="font-sans text-[12.5px] text-[#E8EEF2]/85">
                    News search quality needs your goods and location.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      profilePanelRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'nearest',
                      })
                      goodsInputRef.current?.focus()
                    }}
                    className="font-mono text-[11.5px] text-[#7AA7FF] hover:text-[#E8EEF2] underline underline-offset-4 transition-colors cursor-pointer self-start sm:self-auto shrink-0"
                  >
                    Set goods &amp; location ↓
                  </button>
                </div>
              )}

              {/* Staged News & Risk Pipeline Panels */}
              {(queryStage.status !== 'idle' ||
                newsStage.status !== 'idle' ||
                riskStage.status !== 'idle') && (
                <div className="mt-6 pt-5 border-t border-[#E8EEF2]/[0.07] space-y-3.5">
                  {/* Panel 1: Search queries */}
                  <div className="rounded-xl bg-[#0B1421]/65 border border-[#E8EEF2]/[0.08] p-4">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-sans text-[12.5px] font-medium text-[#E8EEF2]/85">
                        Search queries
                      </span>
                      <span className="font-mono text-[11px] text-[#E8EEF2]/45 tabular-nums">
                        {queryStage.status === 'loading'
                          ? `Generating… ${formatElapsed(queryStage.elapsedMs)}`
                          : queryStage.status === 'done'
                            ? `${searchQueries.length} queries · ${formatElapsed(queryStage.elapsedMs)}`
                            : queryStage.status === 'error'
                              ? `Failed · ${formatElapsed(queryStage.elapsedMs)}`
                              : 'Waiting'}
                      </span>
                    </div>
                    {queryStage.error ? (
                      <p className="font-mono text-[11.5px] text-[#FF4200]">
                        {queryStage.error}
                      </p>
                    ) : searchQueries.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {searchQueries.map((q, idx) => (
                          <span
                            key={idx}
                            className="px-2.5 py-1 rounded-full bg-[#070F18]/75 border border-[#E8EEF2]/10 font-mono text-[11px] text-[#9BB8FF]"
                          >
                            {q}
                          </span>
                        ))}
                      </div>
                    ) : queryStage.status === 'loading' ? (
                      <p className="font-sans text-[12px] text-[#E8EEF2]/45">
                        Generating supply-chain search queries…
                      </p>
                    ) : null}
                  </div>

                  {/* Panel 2: News found */}
                  <div className="rounded-xl bg-[#0B1421]/65 border border-[#E8EEF2]/[0.08] p-4">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-sans text-[12.5px] font-medium text-[#E8EEF2]/85">
                        News found
                      </span>
                      <span className="font-mono text-[11px] text-[#E8EEF2]/45 tabular-nums">
                        {newsStage.status === 'loading'
                          ? `Fetching… ${formatElapsed(newsStage.elapsedMs)}`
                          : newsStage.status === 'done'
                            ? `${newsArticles.length} article${newsArticles.length === 1 ? '' : 's'} · ${formatElapsed(newsStage.elapsedMs)}`
                            : newsStage.status === 'error'
                              ? `Failed · ${formatElapsed(newsStage.elapsedMs)}`
                              : 'Queued'}
                      </span>
                    </div>
                    {newsStage.error ? (
                      <p className="font-mono text-[11.5px] text-[#FF4200]">
                        {newsStage.error}
                      </p>
                    ) : newsStage.status === 'done' ? (
                      <div className="space-y-2">
                        {newsArticles.length < 5 && (
                          <p className="font-mono text-[11px] text-[#FF6B3D]">
                            Coverage is low ({newsArticles.length} recent article
                            {newsArticles.length === 1 ? '' : 's'} found).
                          </p>
                        )}
                        {newsArticles.length > 0 && (
                          <ul className="divide-y divide-[#E8EEF2]/[0.07] max-h-48 overflow-y-auto pr-1">
                            {newsArticles.map((article, idx) => {
                              const headline = (article.text || '')
                                .split('\n')[0]
                                .trim()
                              const pubDate = String(
                                article.metadata?.['Published date'] ?? ''
                              )
                              return (
                                <li
                                  key={article.id ?? idx}
                                  className="py-1.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 text-[12px]"
                                >
                                  <span className="font-sans text-[#E8EEF2]/82">
                                    {headline || 'Untitled article'}
                                  </span>
                                  {pubDate && (
                                    <span className="font-mono text-[10.5px] text-[#E8EEF2]/40 shrink-0">
                                      {pubDate}
                                    </span>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </div>
                    ) : newsStage.status === 'loading' ? (
                      <p className="font-sans text-[12px] text-[#E8EEF2]/45">
                        Fetching &amp; deduplicating recent news articles…
                      </p>
                    ) : null}
                  </div>

                  {/* Panel 3: Risk assessment */}
                  <div className="rounded-xl bg-[#0B1421]/65 border border-[#E8EEF2]/[0.08] p-4">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-sans text-[12.5px] font-medium text-[#E8EEF2]/85">
                        Risk assessment
                      </span>
                      <span className="font-mono text-[11px] text-[#E8EEF2]/45 tabular-nums">
                        {riskStage.status === 'loading'
                          ? `Scoring… ${formatElapsed(riskStage.elapsedMs)}`
                          : riskStage.status === 'done'
                            ? `${riskAssessments.length} scored · ${formatElapsed(riskStage.elapsedMs)}`
                            : riskStage.status === 'error'
                              ? `Failed · ${formatElapsed(riskStage.elapsedMs)}`
                              : 'Queued'}
                      </span>
                    </div>
                    {riskStage.error ? (
                      <p className="font-mono text-[11.5px] text-[#FF4200]">
                        {riskStage.error}
                      </p>
                    ) : riskStage.status === 'done' ? (
                      riskAssessments.length === 0 ? (
                        <p className="font-sans text-[12.5px] text-[#E8EEF2]/60">
                          No news from the last 30 days
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-[11.5px] font-mono text-[#E8EEF2]/65 pb-1 border-b border-[#E8EEF2]/[0.07]">
                            <span>Supplier overall</span>
                            <span>
                              {targetScore} / 100 · {supplierRiskLevel ?? 'LIVE'}
                            </span>
                          </div>
                          <ul className="space-y-2">
                            {riskAssessments.map((item, idx) => (
                              <li
                                key={idx}
                                className="rounded-lg bg-[#070F18]/65 border border-[#E8EEF2]/[0.06] px-3 py-2 space-y-1"
                              >
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="font-sans text-[12.5px] font-medium text-[#E8EEF2]/90">
                                    {item.articleTitle}
                                  </span>
                                  <span
                                    className={`font-mono text-[11px] shrink-0 ${
                                      item.riskScore >= 70
                                        ? 'text-[#FF6B3D]'
                                        : item.riskScore >= 40
                                          ? 'text-[#9BB8FF]'
                                          : 'text-[#4ADE80]'
                                    }`}
                                  >
                                    {item.riskLevel} · {item.riskScore}/100
                                  </span>
                                </div>
                                <p className="font-sans text-[11.5px] text-[#E8EEF2]/55 leading-relaxed">
                                  {item.reason}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
                    ) : riskStage.status === 'loading' ? (
                      <p className="font-sans text-[12px] text-[#E8EEF2]/45">
                        Scoring deduplicated articles with risk model…
                      </p>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Bottom Action Bridge */}
              <div className="mt-6 pt-5 border-t border-[#E8EEF2]/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="font-sans text-[13px] text-[#E8EEF2]/50">
                  Simulate operational interventions to quantify delay
                  reduction.
                </span>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('causal')}
                  className="text-[13px] font-medium text-[#E8EEF2]/85 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
                >
                  <span>Open Causal Analysis</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          ) : (
            <div key="causal-panel" className="animate-risk-stage">
              {/* Top Scenario Preset Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-6 border-b border-[#E8EEF2]/[0.07]">
                <div className="flex items-center gap-2.5">
                  <span className="font-sans text-[13px] text-[#E8EEF2]/48">
                    Counterfactual Simulator
                  </span>
                  <span className="font-mono text-[11px] text-[#E8EEF2]/50 px-2.5 py-0.5 rounded-full bg-[#E8EEF2]/[0.05] border border-[#E8EEF2]/[0.08]">
                    {causalResult?.modelVersion || 'Linear DML'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playHoverTick(0)
                      setLevers(BASELINE_LEVERS)
                      setIsQ4Peak(false)
                      void runCausalSimulation({ isQ4Peak: false })
                    }}
                    className="bg-[#0B1421]/80 hover:bg-[#E8EEF2]/[0.08] border border-[#E8EEF2]/10 rounded-full px-3 py-1 text-[12px] text-[#E8EEF2]/65 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                  >
                    Baseline
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playHoverTick(1)
                      setLevers({
                        shock: 94,
                        reroute: 10,
                        customs: 32,
                        buffer: 1,
                      })
                      setIsQ4Peak(true)
                      void runCausalSimulation({ isQ4Peak: true })
                    }}
                    className="bg-[#0B1421]/80 hover:bg-[#E8EEF2]/[0.08] border border-[#E8EEF2]/10 rounded-full px-3 py-1 text-[12px] text-[#E8EEF2]/65 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                  >
                    Q4 Peak Shock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playHoverTick(2)
                      setLevers({
                        shock: 68,
                        reroute: 88,
                        customs: 92,
                        buffer: 10,
                      })
                      void runCausalSimulation()
                    }}
                    className="bg-[#0B1421]/80 hover:bg-[#E8EEF2]/[0.08] border border-[#E8EEF2]/10 rounded-full px-3 py-1 text-[12px] text-[#E8EEF2]/65 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                  >
                    {causalLoading ? 'Simulating…' : 'Run Switch'}
                  </button>
                </div>
              </div>

              {/* Compact Backend Corridor & Cargo Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 py-4 border-b border-[#E8EEF2]/[0.06] text-[11.5px]">
                {(
                  [
                    {
                      label: 'Buyer',
                      point: buyerPoint,
                      setPoint: setBuyerPoint,
                    },
                    {
                      label: 'Supplier A',
                      point: supplierAPoint,
                      setPoint: setSupplierAPoint,
                    },
                    {
                      label: 'Supplier B',
                      point: supplierBPoint,
                      setPoint: setSupplierBPoint,
                    },
                  ] as const
                ).map(({ label, point, setPoint }) => (
                  <div
                    key={label}
                    className="rounded-lg bg-[#0B1421]/65 border border-[#E8EEF2]/[0.08] px-2.5 py-2 space-y-1.5"
                  >
                    <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#7AA7FF]/80">
                      {label}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={
                          INDIAN_CITIES.some(
                            (c) =>
                              c.city === point.city &&
                              c.state === point.state &&
                              Math.abs(c.lat - point.lat) < 0.001 &&
                              Math.abs(c.lon - point.lon) < 0.001
                          )
                            ? point.city
                            : '__custom__'
                        }
                        onChange={(e) => {
                          const selected = INDIAN_CITIES.find(
                            (c) => c.city === e.target.value
                          )
                          if (!selected) return
                          setPoint((prev) => ({
                            ...prev,
                            city: selected.city,
                            state: selected.state,
                            lat: selected.lat,
                            lon: selected.lon,
                          }))
                        }}
                        aria-label={`${label} city`}
                        className="w-full rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      >
                        {INDIAN_CITIES.map((c) => (
                          <option key={c.city} value={c.city}>
                            {c.city}
                          </option>
                        ))}
                        <option value="__custom__">Custom</option>
                      </select>
                      <input
                        type="text"
                        value={point.state}
                        onChange={(e) =>
                          setPoint((prev) => ({
                            ...prev,
                            state: e.target.value,
                          }))
                        }
                        placeholder="State"
                        aria-label={`${label} state`}
                        className="w-full rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      />
                      <input
                        type="number"
                        step="0.0001"
                        value={point.lat}
                        onChange={(e) =>
                          setPoint((prev) => ({
                            ...prev,
                            lat: Number(e.target.value) || 0,
                          }))
                        }
                        placeholder="Lat"
                        aria-label={`${label} latitude`}
                        className="w-full rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      />
                      <input
                        type="number"
                        step="0.0001"
                        value={point.lon}
                        onChange={(e) =>
                          setPoint((prev) => ({
                            ...prev,
                            lon: Number(e.target.value) || 0,
                          }))
                        }
                        placeholder="Lon"
                        aria-label={`${label} longitude`}
                        className="w-full rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      />
                    </div>
                  </div>
                ))}

                <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-[11.5px] text-[#E8EEF2]/65">
                      <span>Cargo (kg)</span>
                      <input
                        type="number"
                        min="0.01"
                        step="100"
                        value={cargoWeightKg}
                        onChange={(e) =>
                          setCargoWeightKg(Number(e.target.value) || 0)
                        }
                        className="w-24 rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      />
                    </label>

                    <label className="inline-flex items-center gap-2 text-[11.5px] text-[#E8EEF2]/65 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isQ4Peak}
                        onChange={(e) => setIsQ4Peak(e.target.checked)}
                        className="accent-[#1442FF] cursor-pointer"
                      />
                      <span>Q4 Peak</span>
                    </label>

                    <label className="flex items-center gap-2 text-[11.5px] text-[#E8EEF2]/65">
                      <span>Weather</span>
                      <select
                        value={weatherMode}
                        onChange={(e) =>
                          setWeatherMode(
                            e.target.value === 'MANUAL' ? 'MANUAL' : 'LIVE'
                          )
                        }
                        aria-label="Weather mode"
                        className="rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                      >
                        <option value="LIVE">LIVE</option>
                        <option value="MANUAL">MANUAL</option>
                      </select>
                    </label>

                    {weatherMode === 'MANUAL' && (
                      <>
                        <label className="flex items-center gap-1.5 text-[11.5px] text-[#E8EEF2]/65">
                          <span>Origin rain (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="5"
                            value={originRain3dMm}
                            onChange={(e) =>
                              setOriginRain3dMm(
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            aria-label="Origin 3-day rain (mm)"
                            className="w-16 rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[11.5px] text-[#E8EEF2]/65">
                          <span>Dest rain (mm)</span>
                          <input
                            type="number"
                            min="0"
                            step="5"
                            value={destRain3dMm}
                            onChange={(e) =>
                              setDestRain3dMm(
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            aria-label="Destination 3-day rain (mm)"
                            className="w-16 rounded bg-[#070F18]/75 border border-[#E8EEF2]/10 px-2 py-1 font-mono text-[11px] text-[#E8EEF2] focus:outline-none focus:border-[#1442FF]"
                          />
                        </label>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={causalLoading}
                    onClick={() => void runCausalSimulation()}
                    className="h-7 px-3.5 rounded-full bg-[#ECE9E1] hover:bg-white text-[#070F18] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {causalLoading ? 'Simulating…' : 'Simulate Switch ↗'}
                  </button>
                </div>
              </div>

              {/* Main 2-Column Hardware Layout */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pt-6">
                {/* Left Column: Live Counterfactual Verdict */}
                <div className="md:col-span-5 flex flex-col justify-between md:border-r md:border-[#E8EEF2]/[0.07] md:pr-7">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-sans text-[12.5px] text-[#E8EEF2]/48">
                        Transit Days Delta
                      </span>
                      {causalLoading && (
                        <span className="font-mono text-[11px] text-[#8FB0FF]">
                          Simulating…
                        </span>
                      )}
                    </div>
                    <div
                      className={`font-display font-bold text-[clamp(2.8rem,4.5vw,3.6rem)] leading-none tracking-[-0.03em] text-[#E8EEF2] tabular-nums mt-1.5 transition-opacity ${
                        causalLoading ? 'opacity-60' : ''
                      }`}
                    >
                      {causalResult
                        ? `${causalDelta >= 0 ? '+' : ''}${causalDelta.toFixed(2)}d`
                        : causalLoading
                          ? '…'
                          : '0.00d'}
                    </div>

                    <div className="mt-3 inline-flex items-center gap-2 font-mono text-[12.5px] tabular-nums">
                      {causalError ? (
                        <span className="text-[#FF4200]">{causalError}</span>
                      ) : causalResult ? (
                        causalDelta < -0.05 ? (
                          <span className="text-[#8FB0FF]">
                            {causalDelta.toFixed(2)} days saved
                          </span>
                        ) : causalDelta > 0.05 ? (
                          <span className="text-[#FF6B3D]">
                            +{causalDelta.toFixed(2)} days added
                          </span>
                        ) : (
                          <span className="text-[#E8EEF2]/50">
                            0.00 days vs Supplier A
                          </span>
                        )
                      ) : (
                        <span className="text-[#E8EEF2]/50">
                          Awaiting simulation
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Secondary Readouts */}
                  <div className="mt-6 pt-5 border-t border-[#E8EEF2]/[0.07] space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-sans text-[12px] text-[#E8EEF2]/48 whitespace-nowrap">
                        Statistical Significance
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <div
                          aria-hidden="true"
                          className="flex items-end gap-[1.5px] h-3 shrink-0"
                        >
                          {Array.from({ length: 12 }).map((_, idx) => (
                            <span
                              key={idx}
                              className={`w-[1.5px] h-2.5 rounded-full transition-colors ${
                                idx < microVernierActive
                                  ? causalDelta > 0
                                    ? 'bg-[#FF4200]'
                                    : 'bg-[#1442FF]'
                                  : 'bg-[#E8EEF2]/15'
                              }`}
                            />
                          ))}
                        </div>
                        <span className="font-mono text-[12.5px] tabular-nums text-[#E8EEF2]/90 whitespace-nowrap shrink-0">
                          {causalResult
                            ? causalResult.isStatisticallySignificant
                              ? 'Significant (95%)'
                              : 'Not Significant'
                            : '—'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="font-sans text-[12px] text-[#E8EEF2]/48">
                        95% Confidence Band
                      </span>
                      <span className="font-mono text-[12.5px] text-[#E8EEF2]/65 tabular-nums">
                        {causalResult
                          ? `[${causalResult.ci95Lower >= 0 ? '+' : ''}${causalResult.ci95Lower.toFixed(2)}d, ${causalResult.ci95Upper >= 0 ? '+' : ''}${causalResult.ci95Upper.toFixed(2)}d]`
                          : '[—, —]'}
                      </span>
                    </div>

                    <div className="pt-1 font-sans text-[12px] leading-relaxed text-[#E8EEF2]/52">
                      {causalResult?.recommendation ||
                        'Run a switch simulation to retrieve the causal recommendation.'}
                    </div>
                  </div>
                </div>

                {/* Right Column: 3D Raytraced Borosilicate Hydrostatic Rack */}
                <div className="md:col-span-7 flex flex-col justify-center gap-2">
                  <div className="font-mono text-[10.5px] text-[#E8EEF2]/40">
                    Illustrative sliders (not used by the model)
                  </div>
                  <HydrostaticRack chambers={chambers} />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 5. Supplier Goods & Location Profile Panel */}
        <section
          id="supplier-profile-panel"
          ref={profilePanelRef}
          aria-label="Your goods and location"
          className="max-w-[780px] w-full mx-auto mt-5 rounded-2xl bg-[#09121F]/72 backdrop-blur-2xl border border-[#E8EEF2]/[0.09] shadow-[inset_0_1px_0_rgba(232,238,242,0.07),0_20px_50px_rgba(0,0,0,0.4)] px-7 py-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
            <div>
              <h2 className="font-sans text-[13.5px] font-medium text-[#E8EEF2]/90">
                Your goods and location
              </h2>
              <p className="font-sans text-[12px] text-[#E8EEF2]/45">
                Used to generate targeted supply-chain news queries during risk analysis.
              </p>
            </div>
            {profileSaved && (
              <span className="font-mono text-[11px] text-[#4ADE80]">
                Saved
              </span>
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault()
              setProfileError(null)
              setProfileSaved(false)
              const trimmedGoods = goodsInput.trim()
              const trimmedAddress = addressInput.trim()
              if (!trimmedGoods) {
                setProfileError('Goods must not be blank.')
                return
              }
              if (trimmedGoods.length > 200 || trimmedAddress.length > 200) {
                setProfileError('Goods and location must each be 200 characters or fewer.')
                return
              }
              setProfileSaving(true)
              try {
                const updated = await updateSupplierProfile({
                  goods: trimmedGoods,
                  address: trimmedAddress,
                })
                const nextGoods = updated.goods ?? ''
                const nextAddress = updated.address ?? ''
                setGoodsInput(nextGoods)
                setAddressInput(nextAddress)
                setSavedGoods(nextGoods)
                setSavedAddress(nextAddress)
                setProfileSaved(true)
                soundEngine.playLockPing()
              } catch (err) {
                setProfileError(
                  err instanceof Error ? err.message : 'Failed to save profile.'
                )
              } finally {
                setProfileSaving(false)
              }
            }}
            className="flex flex-col sm:flex-row sm:items-end gap-3"
          >
            <label className="w-full sm:flex-1 sm:min-w-0 block">
              <span className="block font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#E8EEF2]/50 mb-1.5">
                Goods
              </span>
              <input
                ref={goodsInputRef}
                type="text"
                maxLength={200}
                value={goodsInput}
                onChange={(e) => {
                  setGoodsInput(e.target.value)
                  setProfileSaved(false)
                }}
                placeholder="e.g. coffee beans"
                className="w-full h-10 rounded-lg bg-[#070F18]/80 border border-[#E8EEF2]/14 px-3 text-[13px] text-[#E8EEF2] placeholder:text-[#E8EEF2]/30 focus:outline-none focus:border-[#1442FF]"
              />
            </label>

            <label className="w-full sm:flex-1 sm:min-w-0 block">
              <span className="block font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#E8EEF2]/50 mb-1.5">
                Location
              </span>
              <input
                type="text"
                maxLength={200}
                value={addressInput}
                onChange={(e) => {
                  setAddressInput(e.target.value)
                  setProfileSaved(false)
                }}
                placeholder="e.g. Kodagu, Karnataka"
                className="w-full h-10 rounded-lg bg-[#070F18]/80 border border-[#E8EEF2]/14 px-3 text-[13px] text-[#E8EEF2] placeholder:text-[#E8EEF2]/30 focus:outline-none focus:border-[#1442FF]"
              />
            </label>

            <div className="w-full sm:w-auto sm:shrink-0">
              <button
                type="submit"
                disabled={profileSaving}
                className="w-full sm:w-auto h-10 px-6 rounded-full bg-[#ECE9E1] hover:bg-white text-[#070F18] text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {profileSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>

          {profileError && (
            <p className="mt-2.5 font-mono text-[11px] text-[#FF4200]">
              {profileError}
            </p>
          )}
        </section>
      </main>

      {/* 1. Clean Bottom Footer */}
      <footer className="px-6 md:px-8 py-5 flex items-center justify-between text-[12px] text-[#E8EEF2]/35 relative z-20 shrink-0">
        <span className="font-sans">Argus Causal Systems</span>
        <span className="font-sans">Esc to exit</span>
      </footer>
    </div>
  )
}
