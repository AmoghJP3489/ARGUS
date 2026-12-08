import { useCallback, useEffect, useRef, useState } from 'react'
import {
  clearAuthToken,
  getCurrentSupplier,
  getGoogleOAuthUrl,
  uploadSupplierDoc,
} from '../api/argusClient'
import { soundEngine } from '../audio/soundEngine'
import { CausalMetamorphosisCanvas } from './CausalMetamorphosisCanvas'

export interface ConsoleLoginViewProps {
  open: boolean
  initialStep?: 'google' | 'verify'
  oauthError?: string | null
  instantClose?: boolean
  frozen?: boolean
  onClose: () => void
  onLogout?: () => void
  onVerifiedEnter?: (
    docName: string,
    origin: { x: number; y: number }
  ) => void
}

type AuthStep = 'google' | 'verify' | 'ready'
type VerifyStatus = 'idle' | 'uploading' | 'verifying' | 'verified' | 'failed'

interface EntityRecordRow {
  key: string
  label: string
  value: string
  source: string
}

const DECODE_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const DECODE_STEPS = 14
const DECODE_INTERVAL_MS = 34
const BASE_RECORD_FIELDS = [
  { key: 'name', label: 'Legal name' },
  { key: 'gstin', label: 'Seller GSTIN' },
  { key: 'status', label: 'Registry status' },
  { key: 'state', label: 'State' },
] as const

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i

const PAN_ENTITY_TYPES: Record<string, string> = {
  C: 'Company',
  P: 'Individual / Proprietor',
  H: 'Hindu Undivided Family (HUF)',
  F: 'Partnership Firm',
  A: 'Association of Persons (AOP)',
  T: 'Trust',
  B: 'Body of Individuals (BOI)',
  L: 'Local Authority',
  J: 'Artificial Juridical Person',
  G: 'Government',
}

const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh (New)',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
}

function deriveFromGstin(gstin?: string | null): {
  pan: string
  entityType: string
  state: string
  valid: boolean
} {
  const clean = (gstin ?? '').trim().toUpperCase()
  if (!GSTIN_REGEX.test(clean)) {
    return {
      pan: 'Not available',
      entityType: 'Not available',
      state: 'Not available',
      valid: false,
    }
  }
  const pan = clean.slice(2, 12)
  const entityType = PAN_ENTITY_TYPES[pan[3]] ?? 'Not available'
  const state = GST_STATE_CODES[clean.slice(0, 2)] ?? 'Not available'
  return { pan, entityType, state, valid: true }
}

interface SelectedDoc {
  name: string
  sizeBytes: number
  mime: string
}

const ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.doc',
  '.docx',
] as const
const MAX_FILE_BYTES = 8 * 1024 * 1024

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
    file.type === 'application/msword' ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  return extOk || mimeOk
}

export function ConsoleLoginView({
  open,
  initialStep = 'google',
  oauthError = null,
  instantClose = false,
  frozen = false,
  onClose,
  onLogout,
  onVerifiedEnter,
}: ConsoleLoginViewProps) {
  const [rendered, setRendered] = useState(open)
  const [prevOpen, setPrevOpen] = useState(open)
  const [contentVisible, setContentVisible] = useState(false)
  const [step, setStep] = useState<AuthStep>(initialStep)
  const [selectedDoc, setSelectedDoc] = useState<SelectedDoc | null>(null)
  const [verifyStatus, setVerifyStatus] = useState<VerifyStatus>('idle')
  const [activeVerifyStage, setActiveVerifyStage] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [verifiedName, setVerifiedName] = useState<string | null>(null)
  const [recordRows, setRecordRows] = useState<EntityRecordRow[]>([])
  const [decodedRows, setDecodedRows] = useState<Record<string, string>>({})
  const [resolvedRows, setResolvedRows] = useState<Record<string, boolean>>({})
  const [soundOn, setSoundOn] = useState(soundEngine.isEnabled())

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setRendered(true)
      setContentVisible(false)
      setStep(initialStep)
      setSelectedDoc(null)
      setVerifyStatus('idle')
      setActiveVerifyStage(0)
      setUploadError(null)
      setVerifiedName(null)
      setRecordRows([])
      setDecodedRows({})
      setResolvedRows({})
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
  const decodeTimersRef = useRef<number[]>([])
  const selectedFileRef = useRef<File | null>(null)
  const pollRunIdRef = useRef(0)
  const decodeRunIdRef = useRef(0)
  const closingRef = useRef(false)
  const renderedRef = useRef(open)
  const instantCloseRef = useRef(instantClose)
  const initialStepRef = useRef(initialStep)

  useEffect(() => {
    instantCloseRef.current = instantClose
  }, [instantClose])

  useEffect(() => {
    initialStepRef.current = initialStep
  }, [initialStep])

  const clearDecodeTimers = useCallback(() => {
    decodeRunIdRef.current += 1
    for (const id of decodeTimersRef.current) {
      window.clearTimeout(id)
      window.clearInterval(id)
    }
    decodeTimersRef.current = []
    setVerifiedName(null)
    setRecordRows([])
    setDecodedRows({})
    setResolvedRows({})
  }, [])

  const clearVerifyTimers = useCallback(() => {
    pollRunIdRef.current += 1
    for (const id of verifyTimersRef.current) {
      window.clearTimeout(id)
    }
    verifyTimersRef.current = []
    clearDecodeTimers()
  }, [clearDecodeTimers])

  const startRowDecode = useCallback((rows: EntityRecordRow[]) => {
    const runId = ++decodeRunIdRef.current
    setRecordRows(rows)

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (reducedMotion) {
      const exact: Record<string, string> = {}
      const done: Record<string, boolean> = {}
      for (const r of rows) {
        exact[r.key] = r.value
        done[r.key] = true
      }
      setDecodedRows(exact)
      setResolvedRows(done)
      return
    }

    setDecodedRows({})
    setResolvedRows({})

    rows.forEach((row, rowIdx) => {
      const startTimer = window.setTimeout(() => {
        if (decodeRunIdRef.current !== runId) return
        let stepNum = 0
        const intervalId = window.setInterval(() => {
          if (decodeRunIdRef.current !== runId) {
            window.clearInterval(intervalId)
            return
          }
          stepNum += 1
          if (stepNum >= DECODE_STEPS) {
            window.clearInterval(intervalId)
            setDecodedRows((prev) => ({ ...prev, [row.key]: row.value }))
            setResolvedRows((prev) => ({ ...prev, [row.key]: true }))
            return
          }
          const revealCount = Math.floor(
            (stepNum / DECODE_STEPS) * row.value.length
          )
          let scrambled = ''
          for (let i = 0; i < row.value.length; i++) {
            const ch = row.value[i]
            if (i < revealCount || ch === ' ' || ch === '—' || ch === '-') {
              scrambled += ch
            } else {
              scrambled +=
                DECODE_GLYPHS[Math.floor(Math.random() * DECODE_GLYPHS.length)]
            }
          }
          setDecodedRows((prev) => ({ ...prev, [row.key]: scrambled }))
        }, DECODE_INTERVAL_MS)
        decodeTimersRef.current.push(intervalId)
      }, rowIdx * 110)
      decodeTimersRef.current.push(startTimer)
    })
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
    } else if (!instantCloseRef.current) {
      document.body.classList.remove('argus-overlay-open')
    }
    return () => {
      if (!instantCloseRef.current) {
        document.body.classList.remove('argus-overlay-open')
      }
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
    if (!open || frozen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, frozen, handleClose])

  // 4-Beat Liquid Droplet Metamorphosis Choreography (matches CausalIntelligenceSection)
  useEffect(() => {
    cancelAnimationFrame(animRafRef.current)

    if (open) {
      closingRef.current = false
      renderedRef.current = true
      phaseRef.current = 0
      textBackdropRef.current = 0

      if (containerRef.current) {
        containerRef.current.style.opacity =
          initialStepRef.current === 'verify' ? '1' : '0'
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
          const bgAlpha =
            initialStepRef.current === 'verify' ? 1 : easeOutCubic(rawT / 0.14)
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
      if (instantCloseRef.current) {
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
  }, [open])

  // Smooth inertial pointer tilt for WebGL glass and Rescue Vermilion pinpoint dot
  useEffect(() => {
    if (!rendered || frozen) {
      if (cursorDotRef.current) {
        cursorDotRef.current.style.opacity = '0'
      }
      if (containerRef.current) {
        containerRef.current.style.cursor = 'default'
      }
      return
    }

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
  }, [rendered, open, frozen])

  const handleGoogleContinue = () => {
    soundEngine.playPortalShift(true)
    clearVerifyTimers()
    window.location.assign(getGoogleOAuthUrl())
  }

  const handleFileSelect = (file: File | undefined) => {
    if (!file) return
    clearVerifyTimers()
    setUploadError(null)

    if (!isSupportedDocument(file)) {
      selectedFileRef.current = null
      setSelectedDoc(null)
      setVerifyStatus('failed')
      setUploadError(
        'Unsupported format — upload PDF, JPG, PNG, DOC, or DOCX.'
      )
      return
    }

    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      selectedFileRef.current = null
      setSelectedDoc(null)
      setVerifyStatus('failed')
      setUploadError('File must be non-empty and under 8 MB.')
      return
    }

    soundEngine.playHoverTick(1)
    selectedFileRef.current = file
    setSelectedDoc({
      name: file.name,
      sizeBytes: file.size,
      mime: file.type || 'application/pdf',
    })
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
  }

  const handleVerifyDocument = async () => {
    const file = selectedFileRef.current
    if (
      !selectedDoc ||
      !file ||
      verifyStatus === 'uploading' ||
      verifyStatus === 'verifying'
    )
      return
    clearVerifyTimers()
    const runId = ++pollRunIdRef.current
    setUploadError(null)
    setVerifyStatus('uploading')
    setActiveVerifyStage(0)
    soundEngine.playHoverTick(0)

    try {
      await uploadSupplierDoc(file)
      if (pollRunIdRef.current !== runId) return

      setVerifyStatus('verifying')
      setActiveVerifyStage(1)
      soundEngine.playHoverTick(1)

      const pollStartedAt = Date.now()
      const POLL_TIMEOUT_MS = 60_000

      const pollStatus = async () => {
        if (pollRunIdRef.current !== runId) return
        try {
          const supplier = await getCurrentSupplier()
          if (pollRunIdRef.current !== runId) return

          if (supplier.verificationStatus === 'PENDING') {
            if (Date.now() - pollStartedAt >= POLL_TIMEOUT_MS) {
              setVerifyStatus('failed')
              setUploadError(
                'Verification timed out after 60 seconds. Please upload another document and try again.'
              )
              return
            }
            setActiveVerifyStage(2)
            const timerId = window.setTimeout(pollStatus, 1500)
            verifyTimersRef.current.push(timerId)
            return
          }

          if (supplier.verificationStatus === 'VERIFIED') {
            setActiveVerifyStage(2)
            setVerifyStatus('verified')
            const legalName = supplier.name?.trim() || 'Not available'
            const sellerGstin = supplier.gstin?.trim() || 'Not available'
            const registryStatus = supplier.verificationStatus || 'Not available'
            const backendSource =
              supplier.verificationReason?.trim() || 'Not available'
            const derived = deriveFromGstin(supplier.gstin)

            const rows: EntityRecordRow[] = [
              {
                key: 'name',
                label: 'Legal name',
                value: legalName,
                source: backendSource,
              },
              {
                key: 'gstin',
                label: 'Seller GSTIN',
                value: sellerGstin,
                source: backendSource,
              },
              {
                key: 'status',
                label: 'Registry status',
                value: registryStatus,
                source: backendSource,
              },
              {
                key: 'state',
                label: 'State',
                value: derived.state,
                source:
                  derived.valid && derived.state !== 'Not available'
                    ? 'From GSTIN'
                    : 'Not available',
              },
            ]
            if (supplier.cin?.trim()) {
              rows.push({
                key: 'cin',
                label: 'CIN',
                value: supplier.cin.trim(),
                source: backendSource,
              })
            }

            setVerifiedName(legalName)
            startRowDecode(rows)
            soundEngine.playLockPing()
            return
          }

          setVerifyStatus('failed')
          setUploadError(
            supplier.verificationReason ||
              `Document verification ${supplier.verificationStatus.toLowerCase()}.`
          )
        } catch (err) {
          if (pollRunIdRef.current !== runId) return
          setVerifyStatus('failed')
          setUploadError(
            err instanceof Error ? err.message : 'Failed to poll verification status.'
          )
        }
      }

      const timerId = window.setTimeout(pollStatus, 1000)
      verifyTimersRef.current.push(timerId)
    } catch (err) {
      if (pollRunIdRef.current !== runId) return
      setVerifyStatus('failed')
      setUploadError(
        err instanceof Error ? err.message : 'Document upload failed.'
      )
    }
  }

  const handleResetDocument = () => {
    clearVerifyTimers()
    selectedFileRef.current = null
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
    clearAuthToken()
    soundEngine.playPortalShift(false)
    setStep('google')
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
    setUploadError(null)
  }

  const handleLogoutClick = () => {
    if (closingRef.current) return
    closingRef.current = true
    clearVerifyTimers()
    clearAuthToken()
    selectedFileRef.current = null
    setSelectedDoc(null)
    setVerifyStatus('idle')
    setActiveVerifyStage(0)
    setUploadError(null)
    setContentVisible(false)
    soundEngine.playPortalShift(false)
    if (onLogout) {
      onLogout()
    } else {
      onClose()
    }
  }

  const handleLaunchConsole = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (onVerifiedEnter) {
      let ox = e.clientX
      let oy = e.clientY
      if (ox === 0 && oy === 0) {
        const rect = e.currentTarget.getBoundingClientRect()
        ox = rect.left + rect.width * 0.5
        oy = rect.top + rect.height * 0.5
      }
      onVerifiedEnter(selectedDoc?.name ?? 'Verified Entity', { x: ox, y: oy })
      return
    }
    soundEngine.playLockPing()
    setStep('ready')
  }

  if (!rendered) return null

  const isChecking = verifyStatus === 'uploading' || verifyStatus === 'verifying'
  const allRowsHaveRealValues =
    verifyStatus === 'verified' &&
    recordRows.length > 0 &&
    recordRows.every(
      (r) => r.value.trim() !== '' && r.value.trim() !== 'Not available'
    )
  const recordHeaderLabel =
    verifyStatus === 'verified'
      ? allRowsHaveRealValues
        ? 'Record complete'
        : 'Verified'
      : verifyStatus === 'uploading' || verifyStatus === 'verifying'
        ? 'Checking registry'
        : verifyStatus === 'failed'
          ? 'Failed'
          : 'Awaiting document'
  const verifyFillPct =
    verifyStatus === 'uploading'
      ? 25
      : verifyStatus === 'verifying'
        ? activeVerifyStage === 0
          ? 45
          : activeVerifyStage === 1
            ? 68
            : 88
        : 0

  const stepIndex = step === 'google' ? 0 : step === 'verify' ? 1 : 2

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label="ARGUS Console Sign In"
      inert={frozen || undefined}
      style={{ opacity: 0 }}
      className={`fixed inset-0 z-[70] select-none bg-[#070F18] text-[#E8EEF2] flex flex-col justify-between overflow-hidden will-change-opacity ${
        frozen ? 'pointer-events-none' : ''
      }`}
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

      {/* Crisp 7px Optical Pinpoint Dot (hidden on Verify Entity) */}
      {step !== 'verify' && (
        <div
          ref={cursorDotRef}
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-40 h-[7px] w-[7px] rounded-full bg-[#FF4200] opacity-0 transition-opacity duration-150 will-change-transform"
        />
      )}

      {/* Top Navigation Rail (matches Hero header) */}
      <header
        ref={headerRef}
        style={{ opacity: 0 }}
        className={`relative z-30 h-16 px-6 md:px-10 flex items-center justify-between will-change-opacity ${
          contentVisible && !frozen
            ? 'pointer-events-auto'
            : 'pointer-events-none'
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

          {step !== 'google' && (
            <button
              type="button"
              data-chrome-zone="true"
              onPointerEnter={() => soundEngine.playHoverTick(0)}
              onClick={handleLogoutClick}
              className="h-9 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#070F18]/55 backdrop-blur-md text-[12px] font-medium text-[#E8EEF2] hover:border-[#FF4200] hover:bg-[#FF4200]/15 transition-all duration-300 cursor-pointer"
            >
              Log out
            </button>
          )}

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

      {/* Centerpiece Minimal Floating Stage */}
      <main className="relative z-20 flex-1 min-h-0 flex justify-center px-6 py-2 overflow-y-auto">
        <div
          ref={stageRevealRef}
          style={{ opacity: 0, transform: 'translate3d(0, 28px, 0)' }}
          className={`my-auto w-full ${
            step === 'verify' ? 'max-w-[940px]' : 'max-w-[520px]'
          } overflow-hidden will-change-[transform,opacity] ${
            contentVisible && !frozen
              ? 'pointer-events-auto'
              : 'pointer-events-none'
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
                step === 'google' && !frozen
                  ? 'opacity-100 pointer-events-auto'
                  : step === 'google'
                    ? 'opacity-100 pointer-events-none'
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
                {oauthError && (
                  <p className="mt-3 font-mono text-[11px] text-[#FF4200]">
                    {oauthError}
                  </p>
                )}
              </div>
            </div>

            {/* Slide 1: Document Verification (Split-Pane) */}
            <div
              aria-hidden={step !== 'verify'}
              inert={step !== 'verify'}
              className={`w-full shrink-0 px-2 transition-opacity duration-400 ${
                step === 'verify' && !frozen
                  ? 'opacity-100 pointer-events-auto'
                  : step === 'verify'
                    ? 'opacity-100 pointer-events-none'
                    : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="grid grid-cols-1 min-[820px]:grid-cols-12 gap-5 items-center text-left">
                {/* Left Pane: Centered Heading, Description, Upload Zone, Verify Button, Status Line */}
                <div className="min-[820px]:col-span-5 flex flex-col justify-center items-center text-center">
                  <div className="w-full max-w-[360px]">
                    <div className="font-mono text-[10px] tracking-[0.16em] uppercase text-[#7AA7FF]/80">
                      Document Verification
                    </div>

                    <h1 className="mt-2 font-display font-bold tracking-[-0.02em] text-[clamp(1.9rem,3.6vw,2.5rem)] leading-tight text-[#E8EEF2]">
                      Verify Entity
                    </h1>

                    <p className="mt-2 font-sans text-[13px] font-normal tracking-[0] text-[#E8EEF2]/68 leading-[1.5]">
                      Upload your GST registration, incorporation filing, or trade
                      certificate to verify entity details against the registry.
                    </p>

                    <div className="mt-3.5">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,application/pdf,image/png,image/jpeg,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        aria-label="Upload verification document"
                        className="sr-only"
                        onChange={(e) => handleFileSelect(e.target.files?.[0])}
                      />

                      <div
                        role="button"
                        tabIndex={0}
                        data-chrome-zone="true"
                        onClick={() => {
                          if (!isChecking) {
                            fileInputRef.current?.click()
                          }
                        }}
                        onKeyDown={(e) => {
                          if (
                            (e.key === 'Enter' || e.key === ' ') &&
                            !isChecking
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
                          if (!isChecking) {
                            handleFileSelect(e.dataTransfer.files?.[0])
                          }
                        }}
                        className={`relative overflow-hidden w-full rounded-lg border border-dashed px-4 py-4 transition-all duration-300 cursor-pointer text-center ${
                          isDragging
                            ? 'border-[#1442FF] bg-[#1442FF]/12'
                            : verifyStatus === 'verified'
                              ? 'border-[#4ADE80]/45 bg-[#4ADE80]/[0.05]'
                              : uploadError
                                ? 'border-[#FF4200]/65 bg-[#FF4200]/[0.06]'
                                : 'border-[#E8EEF2]/22 hover:border-[#7AA7FF]/65 bg-transparent'
                        }`}
                      >
                        {isChecking && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-3 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#7AA7FF]/80 to-transparent argus-scan-line"
                          />
                        )}
                        <span
                          aria-hidden="true"
                          className={`absolute w-2.5 h-2.5 border-t border-l border-[#7AA7FF]/60 pointer-events-none transition-all duration-300 ${
                            selectedDoc ? 'top-1.5 left-1.5' : 'top-2.5 left-2.5'
                          } ${!selectedDoc && verifyStatus === 'idle' ? 'argus-bracket-idle' : ''}`}
                        />
                        <span
                          aria-hidden="true"
                          className={`absolute w-2.5 h-2.5 border-t border-r border-[#7AA7FF]/60 pointer-events-none transition-all duration-300 ${
                            selectedDoc ? 'top-1.5 right-1.5' : 'top-2.5 right-2.5'
                          } ${!selectedDoc && verifyStatus === 'idle' ? 'argus-bracket-idle' : ''}`}
                        />
                        <span
                          aria-hidden="true"
                          className={`absolute w-2.5 h-2.5 border-b border-l border-[#7AA7FF]/60 pointer-events-none transition-all duration-300 ${
                            selectedDoc ? 'bottom-1.5 left-1.5' : 'bottom-2.5 left-2.5'
                          } ${!selectedDoc && verifyStatus === 'idle' ? 'argus-bracket-idle' : ''}`}
                        />
                        <span
                          aria-hidden="true"
                          className={`absolute w-2.5 h-2.5 border-b border-r border-[#7AA7FF]/60 pointer-events-none transition-all duration-300 ${
                            selectedDoc ? 'bottom-1.5 right-1.5' : 'bottom-2.5 right-2.5'
                          } ${!selectedDoc && verifyStatus === 'idle' ? 'argus-bracket-idle' : ''}`}
                        />

                        {!selectedDoc ? (
                          <div className="flex flex-col items-center gap-2">
                            <div className="w-8 h-8 rounded-full border border-[#E8EEF2]/18 flex items-center justify-center text-[#7AA7FF]">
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
                            <span className="font-sans text-[13px] font-medium tracking-[0] text-[#E8EEF2]/88">
                              Drop required document or{' '}
                              <span className="text-[#7AA7FF] underline underline-offset-4">
                                browse
                              </span>
                            </span>
                            <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#E8EEF2]/42">
                              PDF · PNG · JPG · DOC · DOCX · MAX 8 MB
                            </span>
                          </div>
                        ) : (
                          <div
                            key={`${selectedDoc.name}-${selectedDoc.sizeBytes}`}
                            className="flex flex-col items-center gap-1.5 argus-file-rise"
                          >
                            <span className="font-sans text-[13.5px] font-semibold tracking-[0] text-[#E8EEF2] max-w-full break-all">
                              {selectedDoc.name}
                            </span>
                            <span className="font-mono text-[10.5px] tracking-[0.04em] text-[#7AA7FF]">
                              {formatBytes(selectedDoc.sizeBytes)}
                            </span>
                            {verifyStatus === 'idle' && (
                              <span className="mt-0.5 font-sans text-[11.5px] tracking-[0] text-[#E8EEF2]/45">
                                Click to replace file
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Verify Button & Status Line */}
                  <div
                    data-chrome-zone="true"
                    className="mt-4 w-full max-w-[360px] flex flex-col items-center gap-2"
                  >
                    <button
                      type="button"
                      disabled={!selectedDoc || isChecking}
                      onPointerEnter={() => {
                        if (selectedDoc && !isChecking) {
                          soundEngine.playHoverTick(1)
                        }
                      }}
                      onClick={handleVerifyDocument}
                      className={`group relative overflow-hidden w-full h-11 px-5 rounded-full border font-sans text-[13.5px] font-semibold tracking-[0] flex items-center justify-center gap-2 transition-all duration-300 ${
                        !selectedDoc || isChecking
                          ? 'border-[#E8EEF2]/12 bg-white/[0.05] text-[#E8EEF2]/75 cursor-not-allowed'
                          : 'border-[#E8EEF2]/20 bg-[#ECE9E1] hover:bg-[#1442FF] hover:border-[#1442FF] text-[#070F18] hover:text-[#F4F7FA] shadow-[0_12px_30px_rgba(0,0,0,0.35)] cursor-pointer'
                      }`}
                    >
                      {isChecking && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 left-0 bg-[#1442FF]/35 transition-all duration-500 ease-out"
                          style={{ width: `${verifyFillPct}%` }}
                        />
                      )}
                      <span className="relative z-10">
                        {isChecking ? 'Checking registry' : 'Verify Document'}
                      </span>
                      {!isChecking && (
                        <span className="relative z-10 text-[13px] opacity-65 group-hover:translate-x-0.5 group-hover:opacity-100 transition-all duration-200">
                          →
                        </span>
                      )}
                    </button>

                    <div className="min-h-[20px] font-mono text-[11px] tracking-[0]">
                      {uploadError ? (
                        <span className="text-[#FF4200]">{uploadError}</span>
                      ) : verifyStatus === 'verified' && verifiedName ? (
                        <span className="inline-flex items-center gap-1.5 text-[#4ADE80] argus-verified-slide">
                          <svg
                            viewBox="0 0 16 16"
                            className="w-3.5 h-3.5 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path
                              className="argus-tick-path"
                              d="M3.2 8.5l3.1 3.1 6.5-6.8"
                            />
                          </svg>
                          <span>Verified as {verifiedName}</span>
                        </span>
                      ) : isChecking ? (
                        <span className="text-[#7AA7FF]">
                          {verifyStatus === 'uploading'
                            ? 'Uploading document…'
                            : 'Checking registry…'}
                        </span>
                      ) : (
                        <span className="text-[#E8EEF2]/45">
                          {selectedDoc
                            ? 'Ready to verify.'
                            : 'Select a document to begin.'}
                        </span>
                      )}
                    </div>

                    <div className="w-full flex items-center justify-between pt-0.5">
                      {selectedDoc && !isChecking ? (
                        <button
                          type="button"
                          onClick={handleResetDocument}
                          className="font-sans text-[12px] tracking-[0] text-[#E8EEF2]/45 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                        >
                          Remove file
                        </button>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        onClick={handleBackToGoogle}
                        className="font-sans text-[12px] tracking-[0] text-[#E8EEF2]/45 hover:text-[#E8EEF2] transition-colors cursor-pointer"
                      >
                        ← Back to Google sign in
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Pane: Extracted Entity Record Table & Bottom Confirm Bar */}
                <div className="min-[820px]:col-span-7 rounded-xl bg-[#09121F]/80 border border-[#E8EEF2]/10 p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-white/10">
                      <h2 className="font-sans text-[13.5px] font-semibold tracking-[0] text-[#E8EEF2]">
                        Extracted entity record
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.08em] uppercase ${
                          verifyStatus === 'verified'
                            ? 'text-[#4ADE80]'
                            : verifyStatus === 'failed'
                              ? 'text-[#FF4200]'
                              : isChecking
                                ? 'text-[#7AA7FF]'
                                : 'text-[#E8EEF2]/45'
                        }`}
                      >
                        {verifyStatus === 'verified' && (
                          <svg
                            viewBox="0 0 16 16"
                            className="w-3.5 h-3.5 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path
                              className="argus-tick-path"
                              d="M3.2 8.5l3.1 3.1 6.5-6.8"
                            />
                          </svg>
                        )}
                        <span>{recordHeaderLabel}</span>
                      </span>
                    </div>

                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/10 font-mono text-[10px] tracking-[0.08em] uppercase text-[#E8EEF2]/45">
                            <th className="py-2 pr-3 font-medium w-[120px]">
                              Field
                            </th>
                            <th className="py-2 pr-3 font-medium">Value</th>
                            <th className="py-2 font-medium text-right w-[150px]">
                              Source
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/10">
                          {isChecking
                            ? BASE_RECORD_FIELDS.map((field) => (
                                <tr key={field.key}>
                                  <td className="py-2.5 pr-3 font-sans text-[12px] tracking-[0] text-[#E8EEF2]/60 align-top">
                                    {field.label}
                                  </td>
                                  <td className="py-2.5 pr-3 align-middle">
                                    <span
                                      aria-hidden="true"
                                      className="block h-3 w-full max-w-[200px] rounded argus-skeleton-shimmer"
                                    />
                                  </td>
                                  <td className="py-2.5 text-right font-mono text-[10.5px] text-[#E8EEF2]/30 align-top">
                                    Not available
                                  </td>
                                </tr>
                              ))
                            : (verifyStatus === 'verified' && recordRows.length > 0
                                ? recordRows
                                : BASE_RECORD_FIELDS.map((field) => ({
                                    key: field.key,
                                    label: field.label,
                                    value: 'Not available',
                                    source: 'Not available',
                                  }))
                              ).map((row) => {
                                const isVerifiedRow =
                                  verifyStatus === 'verified' &&
                                  recordRows.length > 0
                                const isResolved = Boolean(resolvedRows[row.key])
                                const displayVal = isVerifiedRow
                                  ? decodedRows[row.key] ?? row.value
                                  : row.value
                                return (
                                  <tr
                                    key={row.key}
                                    className={
                                      isVerifiedRow && isResolved
                                        ? 'argus-row-flash'
                                        : ''
                                    }
                                  >
                                    <td className="py-2.5 pr-3 font-sans text-[12px] tracking-[0] text-[#E8EEF2]/60 align-top">
                                      {row.label}
                                    </td>
                                    <td
                                      title={displayVal}
                                      className={`py-2.5 pr-3 font-mono text-[12px] tracking-[0] align-top break-words ${
                                        displayVal === 'Not available'
                                          ? 'text-[#E8EEF2]/40'
                                          : 'text-[#E8EEF2]'
                                      }`}
                                    >
                                      {displayVal}
                                    </td>
                                    <td
                                      title={row.source}
                                      className={`py-2.5 text-right font-mono text-[10.5px] tracking-[0] align-top break-words transition-opacity duration-300 ${
                                        row.source === 'Not available'
                                          ? 'text-[#E8EEF2]/35'
                                          : 'text-[#7AA7FF]/85'
                                      } ${
                                        isVerifiedRow && !isResolved
                                          ? 'opacity-0'
                                          : 'opacity-100'
                                      }`}
                                    >
                                      {row.source}
                                    </td>
                                  </tr>
                                )
                              })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Bottom Bar Holding Confirm Button */}
                  <div
                    data-chrome-zone="true"
                    className="mt-3.5 pt-3 border-t border-white/10 flex items-center justify-end"
                  >
                    <button
                      type="button"
                      disabled={verifyStatus !== 'verified'}
                      onPointerEnter={() => {
                        if (verifyStatus === 'verified') {
                          soundEngine.playHoverTick(1)
                        }
                      }}
                      onClick={handleLaunchConsole}
                      className={`group w-full sm:w-auto min-w-[220px] h-11 px-6 rounded-full border font-sans text-[13.5px] font-semibold tracking-[0] flex items-center justify-center gap-2.5 transition-all duration-300 ${
                        verifyStatus === 'verified'
                          ? 'border-[#1442FF] bg-[#1442FF] hover:bg-[#ECE9E1] hover:border-[#ECE9E1] text-[#F4F7FA] hover:text-[#070F18] shadow-[0_12px_30px_rgba(20,66,255,0.35)] cursor-pointer argus-confirm-pulse'
                          : 'border-[#E8EEF2]/15 bg-[#1442FF]/40 text-[#F4F7FA] opacity-[0.28] cursor-not-allowed'
                      }`}
                    >
                      <span>Confirm &amp; Enter Console</span>
                      <span className="text-[13px] group-hover:translate-x-0.5 transition-transform duration-200">
                        ↗
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Slide 2: Verified & Ready */}
            <div
              aria-hidden={step !== 'ready'}
              inert={step !== 'ready'}
              className={`w-full shrink-0 px-2 flex flex-col items-center text-center transition-opacity duration-400 ${
                step === 'ready' && !frozen
                  ? 'opacity-100 pointer-events-auto'
                  : step === 'ready'
                    ? 'opacity-100 pointer-events-none'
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
