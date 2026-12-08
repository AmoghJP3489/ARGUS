import Lenis from 'lenis'
import { useCallback, useEffect, useRef, useState } from 'react'
import { clearAuthToken, getAuthToken, setAuthToken } from './api/argusClient'
import { CausalIntelligenceSection } from './components/CausalIntelligenceSection'
import { ConsoleDashboardView } from './components/ConsoleDashboardView'
import { ConsoleLoginView } from './components/ConsoleLoginView'
import { DocVerifyMonolithSection } from './components/DocVerifyMonolithSection'
import { EditorialThesisSection } from './components/EditorialThesisSection'
import { FloatingPillNav } from './components/FloatingPillNav'
import { LiquidRevealHero } from './components/LiquidRevealHero'
import { OpeningSequence } from './components/OpeningSequence'
import { RiskAnalysisSection } from './components/RiskAnalysisSection'
import { WaterSplashTransition } from './components/WaterSplashTransition'

type ConsoleStage = 'closed' | 'verify' | 'submerging' | 'dashboard'

function readInitialOAuthParams(): {
  token: string | null
  authError: string | null
} {
  if (typeof window === 'undefined') {
    return { token: null, authError: null }
  }
  const params = new URLSearchParams(window.location.search)
  return {
    token: params.get('token'),
    authError: params.get('authError'),
  }
}

function App() {
  const [initialOAuth] = useState(readInitialOAuthParams)
  const lenisRef = useRef<Lenis | null>(null)
  const verifyWrapperRef = useRef<HTMLDivElement | null>(null)
  const scrollSurgeRef = useRef<number>(0)
  const featureSwapRef = useRef<number>(0)
  const plungeRef = useRef<number>(0)
  const [introComplete, setIntroComplete] = useState(false)
  const [introRunId, setIntroRunId] = useState(0)
  const [consoleStage, setConsoleStage] = useState<ConsoleStage>(() =>
    initialOAuth.token || initialOAuth.authError ? 'verify' : 'closed'
  )
  const [loginInitialStep, setLoginInitialStep] = useState<'google' | 'verify'>(
    () => (initialOAuth.token ? 'verify' : 'google')
  )
  const oauthError = initialOAuth.authError
  const [splashOrigin, setSplashOrigin] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  })
  const [verifiedDocName, setVerifiedDocName] = useState<string>('')

  useEffect(() => {
    if (initialOAuth.token) {
      setAuthToken(initialOAuth.token)
      window.history.replaceState(
        {},
        document.title,
        window.location.pathname + window.location.hash
      )
    } else if (initialOAuth.authError) {
      window.history.replaceState(
        {},
        document.title,
        window.location.pathname + window.location.hash
      )
    }
  }, [initialOAuth])

  const consoleLoginOpen =
    consoleStage === 'verify' || consoleStage === 'submerging'
  const isTransitioning = consoleStage === 'submerging'
  const dashboardOpen =
    consoleStage === 'submerging' || consoleStage === 'dashboard'
  const overlayActive = consoleStage !== 'closed'

  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.15,
      smoothWheel: true,
    })
    lenisRef.current = lenis

    let rafId = 0
    const raf = (time: number) => {
      lenis.raf(time)
      rafId = requestAnimationFrame(raf)
    }
    rafId = requestAnimationFrame(raf)

    return () => {
      cancelAnimationFrame(rafId)
      lenis.destroy()
      if (lenisRef.current === lenis) {
        lenisRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (overlayActive) {
      document.body.classList.add('argus-overlay-open')
      lenisRef.current?.stop()
      document.body.style.overflow = 'hidden'
    } else {
      document.body.classList.remove('argus-overlay-open')
      document.body.style.overflow = ''
      lenisRef.current?.start()
    }
    return () => {
      document.body.classList.remove('argus-overlay-open')
      document.body.style.overflow = ''
    }
  }, [overlayActive])

  const handleReplayIntro = useCallback(() => {
    lenisRef.current?.scrollTo(0, { immediate: true })
    window.scrollTo(0, 0)
    setIntroComplete(false)
    setIntroRunId((prev) => prev + 1)
  }, [])

  const handleEnterConsole = useCallback(() => {
    setLoginInitialStep(getAuthToken() ? 'verify' : 'google')
    setConsoleStage('verify')
  }, [])

  const handleCloseConsole = useCallback(() => {
    setConsoleStage('closed')
  }, [])

  const handleVerifiedEnter = useCallback(
    (docName: string, origin: { x: number; y: number }) => {
      setVerifiedDocName(docName)
      setSplashOrigin(origin)
      setConsoleStage('submerging')
    },
    []
  )

  const handleOutgoingFrame = useCallback((t: number | null) => {
    const el = verifyWrapperRef.current
    if (!el) return
    if (t === null) {
      el.style.filter = ''
      el.style.transform = ''
      el.style.opacity = ''
      return
    }
    const liftProgress = Math.min(1, t / 0.72)
    const ty = -(liftProgress * liftProgress * 135)
    const scale = 1 - liftProgress * 0.055
    const blurPx = liftProgress * 7.5
    const opacity = Math.max(0, 1 - Math.pow(liftProgress, 1.4) * 0.88)

    el.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`
    el.style.filter = `blur(${blurPx.toFixed(2)}px)`
    el.style.opacity = opacity.toFixed(4)
  }, [])

  const handleSplashComplete = useCallback(() => {
    setConsoleStage('dashboard')
  }, [])

  const handleExitDashboard = useCallback(() => {
    setConsoleStage('closed')
  }, [])

  const handleLogout = useCallback(() => {
    clearAuthToken()
    setLoginInitialStep('google')
    setVerifiedDocName('')
    setConsoleStage('closed')
  }, [])

  return (
    <main className="w-full bg-[#070F18]">
      {/* Floating Centered MetaLab Glass Pill Navbar (Glides in past Act 01) */}
      <FloatingPillNav lenisRef={lenisRef} />

      {/* Act 01: Scroll-Pinned 480vh Typewriter, Optical Rift, Masked Swap & Aperture Plunge Runway */}
      <OpeningSequence
        introComplete={introComplete}
        introRunId={introRunId}
        lenisRef={lenisRef}
        scrollSurgeRef={scrollSurgeRef}
        featureSwapRef={featureSwapRef}
        plungeRef={plungeRef}
        onIntroCompleteChange={setIntroComplete}
      >
        <LiquidRevealHero
          introComplete={introComplete}
          paused={overlayActive}
          scrollSurgeRef={scrollSurgeRef}
          featureSwapRef={featureSwapRef}
          plungeRef={plungeRef}
          onReplayIntro={handleReplayIntro}
          onEnterConsole={handleEnterConsole}
        />
      </OpeningSequence>

      {/* Act 02 (Module 01 / 03): The Heavy Monolith 180° Hardware Flip (DocVerify) */}
      <DocVerifyMonolithSection />

      {/* Act 02 (Module 02 / 03): Risk Analysis Monolith + Left Pill Switcher */}
      <RiskAnalysisSection />

      {/* Act 02 (Module 03 / 03): Causal Intelligence Blown-Glass Metamorphosis & Editorial */}
      <CausalIntelligenceSection />

      {/* Act 03: Editorial Thesis Band (Locked Abyssal Navy #070F18) */}
      <EditorialThesisSection onEnterConsole={handleEnterConsole} />

      {/* Single Stage Container: Bottom (z-10 Verify Entity) + Middle (z-20 Dashboard) + Top (z-30 Dome-Port WebGL2) */}
      <div
        className={
          isTransitioning || dashboardOpen
            ? 'fixed inset-0 z-[70] bg-[#070F18] overflow-hidden'
            : consoleLoginOpen
              ? `fixed inset-0 z-[70] ${loginInitialStep === 'verify' ? 'bg-[#070F18] ' : ''}overflow-hidden`
              : 'contents'
        }
      >
        <div
          ref={verifyWrapperRef}
          className={
            isTransitioning
              ? 'fixed inset-0 z-10 pointer-events-none will-change-[transform,filter,opacity]'
              : consoleLoginOpen
                ? 'fixed inset-0 z-10'
                : 'contents'
          }
        >
          <ConsoleLoginView
            open={consoleLoginOpen}
            initialStep={loginInitialStep}
            oauthError={oauthError}
            instantClose={dashboardOpen}
            frozen={isTransitioning}
            onClose={handleCloseConsole}
            onLogout={handleLogout}
            onVerifiedEnter={handleVerifiedEnter}
          />
        </div>

        <WaterSplashTransition
          prewarm={consoleLoginOpen}
          isTransitioning={isTransitioning}
          isDashboardOpen={dashboardOpen}
          origin={splashOrigin}
          onOutgoingFrame={handleOutgoingFrame}
          onComplete={handleSplashComplete}
        >
          <ConsoleDashboardView
            open={dashboardOpen}
            verifiedDocName={verifiedDocName}
            onExit={handleExitDashboard}
            onLogout={handleLogout}
          />
        </WaterSplashTransition>
      </div>
    </main>
  )
}

export default App
