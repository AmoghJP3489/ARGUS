import Lenis from 'lenis'
import { useCallback, useEffect, useRef, useState } from 'react'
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

function App() {
  const lenisRef = useRef<Lenis | null>(null)
  const scrollSurgeRef = useRef<number>(0)
  const featureSwapRef = useRef<number>(0)
  const plungeRef = useRef<number>(0)
  const [introComplete, setIntroComplete] = useState(false)
  const [introRunId, setIntroRunId] = useState(0)
  const [consoleLoginOpen, setConsoleLoginOpen] = useState(false)
  const [dashboardOpen, setDashboardOpen] = useState(false)
  const [splashTriggered, setSplashTriggered] = useState(false)
  const [splashOrigin, setSplashOrigin] = useState<{ x: number; y: number }>({
    x: 0.5,
    y: 0.5,
  })
  const [verifiedDocName, setVerifiedDocName] = useState<string>('')

  const overlayActive = consoleLoginOpen || dashboardOpen || splashTriggered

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
      lenisRef.current?.stop()
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
      lenisRef.current?.start()
    }
    return () => {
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
    setConsoleLoginOpen(true)
  }, [])

  const handleCloseConsole = useCallback(() => {
    setConsoleLoginOpen(false)
  }, [])

  const handleVerifiedEnter = useCallback(
    (docName: string, origin: { x: number; y: number }) => {
      setVerifiedDocName(docName)
      setSplashOrigin(origin)
      setSplashTriggered(true)
    },
    []
  )

  const handleSplashRevealPeak = useCallback(() => {
    setDashboardOpen(true)
  }, [])

  const handleSplashComplete = useCallback(() => {
    setConsoleLoginOpen(false)
    setSplashTriggered(false)
  }, [])

  const handleExitDashboard = useCallback(() => {
    setDashboardOpen(false)
    setSplashTriggered(false)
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

      {/* Liquid Droplet Metamorphosis -> Google Sign In -> Document Verification */}
      <ConsoleLoginView
        open={consoleLoginOpen}
        instantClose={dashboardOpen}
        onClose={handleCloseConsole}
        onVerifiedEnter={handleVerifiedEnter}
      />

      {/* Overhead Water Impact Ripple Transition -> Spacious ARGUS Console Dashboard */}
      <WaterSplashTransition
        isTriggered={splashTriggered}
        origin={splashOrigin}
        onRevealPeak={handleSplashRevealPeak}
        onComplete={handleSplashComplete}
      >
        <ConsoleDashboardView
          open={dashboardOpen}
          verifiedDocName={verifiedDocName}
          onExit={handleExitDashboard}
        />
      </WaterSplashTransition>
    </main>
  )
}

export default App
