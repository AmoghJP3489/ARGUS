import { useEffect, useRef, useState } from 'react'

const BEAT_1_LINES = [
  'Conventional visibility dashboards only explain',
  'a supply-chain disruption after the vessel is',
  'already anchored outside a congested port.',
]

const BEAT_2_LINES = [
  'Argus turns fragmented bills of lading, live tax registries, and global signal feeds into mathematically defensible causal early warnings — before your inventory stalls.',
]

export interface EditorialThesisSectionProps {
  onEnterConsole?: () => void
}

export function EditorialThesisSection({
  onEnterConsole,
}: EditorialThesisSectionProps = {}) {
  const beat1Ref = useRef<HTMLDivElement | null>(null)
  const beat2Ref = useRef<HTMLDivElement | null>(null)

  const [beat1Visible, setBeat1Visible] = useState(false)
  const [beat2Visible, setBeat2Visible] = useState(false)

  // Observe line-mask reveal triggers for Beat 1 & Beat 2
  useEffect(() => {
    const b1 = beat1Ref.current
    const b2 = beat2Ref.current
    if (!b1 || !b2) return

    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (entry.target === b1) setBeat1Visible(true)
            if (entry.target === b2) setBeat2Visible(true)
          }
        }
      },
      { threshold: 0.22 }
    )

    obs.observe(b1)
    obs.observe(b2)

    return () => obs.disconnect()
  }, [])

  return (
    <section
      id="act-03"
      data-theme="abyssal"
      className="relative w-full pt-32 pb-16 md:pt-44 md:pb-20 px-6 md:px-14 border-t border-white/10 bg-[#070F18] text-[#E8EEF2] select-none"
    >
      <div className="max-w-[1260px] w-full mx-auto space-y-28 md:space-y-40">
        {/* The Signal Gap */}
        <div ref={beat1Ref} className="space-y-6">
          <div className="font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
            The Signal Gap
          </div>

          <h2 className="font-display font-medium text-[clamp(1.75rem,3.6vw,3.35rem)] tracking-[-0.028em] leading-[1.16] max-w-[1040px] text-[#E8EEF2]">
            {BEAT_1_LINES.map((line, i) => (
              <span key={i} className="block overflow-hidden pb-1">
                <span
                  className="block will-change-transform transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    transform: beat1Visible
                      ? 'translate3d(0, 0%, 0)'
                      : 'translate3d(0, 108%, 0)',
                    opacity: beat1Visible ? 1 : 0,
                    transitionDelay: `${i * 90}ms`,
                  }}
                >
                  {line}
                </span>
              </span>
            ))}
          </h2>
        </div>

        {/* The Thesis */}
        <div ref={beat2Ref} className="pt-14 md:pt-20 border-t border-white/10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            <div className="lg:col-span-4 font-sans text-[13px] font-medium tracking-normal text-[#E8EEF2]/45">
              The Thesis
            </div>

            <div className="lg:col-span-8 max-w-3xl">
              <div className="overflow-hidden">
                <p
                  className="font-sans font-medium text-[clamp(1.35rem,2.3vw,2.05rem)] tracking-[-0.02em] leading-[1.32] text-[#E8EEF2]/82 will-change-transform transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    transform: beat2Visible
                      ? 'translate3d(0, 0%, 0)'
                      : 'translate3d(0, 108%, 0)',
                    opacity: beat2Visible ? 1 : 0,
                  }}
                >
                  {BEAT_2_LINES[0]}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Ultra-Clean Editorial Footer */}
        <footer className="pt-8 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-4">
            <span className="font-display font-bold tracking-[-0.02em] text-[18px] text-[#E8EEF2]">
              ARGUS<span className="text-[#FF4200]">.</span>
            </span>
            <span className="font-sans text-[12.5px] text-[#E8EEF2]/45">
              © 2026 Argus Causal Systems
            </span>
          </div>

          <button
            type="button"
            onClick={onEnterConsole}
            className="h-9 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#070F18]/55 font-sans text-[12px] font-medium text-[#E8EEF2] inline-flex items-center hover:border-[#1442FF] hover:bg-[#1442FF] transition-colors duration-200 cursor-pointer"
          >
            Enter Console ↗
          </button>
        </footer>
      </div>
    </section>
  )
}
