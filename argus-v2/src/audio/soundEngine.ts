/**
 * Procedural Web Audio Sound Engine for ARGUS Opening Sequence
 * Tuned for clear, crisp laptop-speaker audibility via masterGain + DynamicsCompressorNode.
 */

type Listener = (enabled: boolean) => void

class SoundEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private compressor: DynamicsCompressorNode | null = null
  private enabled = false
  private listeners: Set<Listener> = new Set()

  // Buffers
  private keyNoiseBuffer: AudioBuffer | null = null
  private pinkNoiseBuffer: AudioBuffer | null = null
  private lastChamberDetentTs = 0

  // Continuous Scroll-Scrubbed Portal Sweep nodes
  private sweepNoiseSource: AudioBufferSourceNode | null = null
  private sweepBandpass: BiquadFilterNode | null = null
  private sweepOsc: OscillatorNode | null = null
  private sweepOscGain: GainNode | null = null
  private sweepMasterGain: GainNode | null = null
  private isSweepActive = false

  // Continuous Aperture Plunge Turbine Sweep nodes
  private plungeNoiseSource: AudioBufferSourceNode | null = null
  private plungeBandpass: BiquadFilterNode | null = null
  private plungeSubOsc: OscillatorNode | null = null
  private plungeSubGain: GainNode | null = null
  private plungeHarmOsc: OscillatorNode | null = null
  private plungeHarmGain: GainNode | null = null
  private plungeMasterGain: GainNode | null = null
  private isPlungeActive = false

  // Continuous Act 03 Reverse Pull-Back Airlock Turbine nodes
  private entryNoiseSource: AudioBufferSourceNode | null = null
  private entryBandpass: BiquadFilterNode | null = null
  private entrySubOsc: OscillatorNode | null = null
  private entrySubGain: GainNode | null = null
  private entryMasterGain: GainNode | null = null
  private isEntryActive = false

  // Continuous Act 03 Condensation Pull low-pass compression hum nodes
  private condenseNoiseSource: AudioBufferSourceNode | null = null
  private condenseLowpass: BiquadFilterNode | null = null
  private condenseSubOsc: OscillatorNode | null = null
  private condenseSubGain: GainNode | null = null
  private condenseMasterGain: GainNode | null = null
  private isCondenseActive = false

  /**
   * Synchronously initialize/resume AudioContext inside a user gesture handler
   * and wire masterGain (0.65) -> DynamicsCompressorNode -> destination.
   */
  private ensureAudioGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext
      if (!AudioCtx) return null

      const ctx = new AudioCtx()
      const masterGain = ctx.createGain()
      masterGain.gain.setValueAtTime(0.65, ctx.currentTime)

      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.setValueAtTime(-16, ctx.currentTime)
      compressor.knee.setValueAtTime(18, ctx.currentTime)
      compressor.ratio.setValueAtTime(4, ctx.currentTime)
      compressor.attack.setValueAtTime(0.003, ctx.currentTime)
      compressor.release.setValueAtTime(0.15, ctx.currentTime)

      masterGain.connect(compressor)
      compressor.connect(ctx.destination)

      this.ctx = ctx
      this.masterGain = masterGain
      this.compressor = compressor

      this.createBuffers(ctx)
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }

    return this.ctx
  }

  private createBuffers(ctx: AudioContext) {
    // 1. 35ms decaying white noise burst for crisp mechanical keyclick transient
    const keyLen = Math.floor(ctx.sampleRate * 0.035)
    const keyBuf = ctx.createBuffer(1, keyLen, ctx.sampleRate)
    const keyData = keyBuf.getChannelData(0)
    for (let i = 0; i < keyLen; i++) {
      const env = Math.exp(-i / (ctx.sampleRate * 0.009))
      keyData[i] = (Math.random() * 2 - 1) * env
    }
    this.keyNoiseBuffer = keyBuf

    // 2. 2.0s looping pink-ish air noise for smooth portal scroll sweep
    const pinkLen = ctx.sampleRate * 2
    const pinkBuf = ctx.createBuffer(1, pinkLen, ctx.sampleRate)
    const pinkData = pinkBuf.getChannelData(0)
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let b3 = 0
    let b4 = 0
    let b5 = 0
    let b6 = 0
    for (let i = 0; i < pinkLen; i++) {
      const white = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + white * 0.0555179
      b1 = 0.99332 * b1 + white * 0.0750759
      b2 = 0.969 * b2 + white * 0.153852
      b3 = 0.8665 * b3 + white * 0.3104856
      b4 = 0.55 * b4 + white * 0.5329522
      b5 = -0.7616 * b5 - white * 0.016898
      pinkData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
      b6 = white * 0.115926
    }
    this.pinkNoiseBuffer = pinkBuf
  }

  public isEnabled(): boolean {
    return this.enabled
  }

  /**
   * Unlocks audio silently on first user gesture if not already unlocked.
   */
  public enableSound(playClick = false): boolean {
    const ctx = this.ensureAudioGraph()
    if (!ctx) return false

    const wasEnabled = this.enabled
    this.enabled = true

    if (!wasEnabled) {
      this.notify()
      if (playClick) {
        this.playKeystroke(false)
      }
    }
    return true
  }

  /**
   * Synchronous click handler for SOUND: OFF / ON toggle pill.
   * Immediately plays one confirmation keyclick when turning ON.
   */
  public toggleSound(): boolean {
    if (this.enabled) {
      this.enabled = false
      this.stopSweepImmediate()
      this.stopPlungeImmediate()
      this.stopEntryImmediate()
      this.stopCondenseImmediate()
      this.notify()
      return false
    }

    const ctx = this.ensureAudioGraph()
    if (!ctx) return false

    this.enabled = true
    this.notify()
    // Instant audible confirmation click
    this.playKeystroke(false)
    return true
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of this.listeners) {
      listener(this.enabled)
    }
  }

  /**
   * Audible Tactile Mechanical Keyclick:
   * 1. Sharp keycap click transient (28ms white-noise burst -> 2200Hz bandpass, Q=1.8, gain=0.42, ±15% pitch jitter)
   * 2. Crisp mechanical body thock (triangle/sine drop 340Hz -> 130Hz over 35ms, gain=0.30; 260Hz -> 105Hz on spaces/dashes)
   */
  public playKeystroke(isSpaceOrPunctuation = false) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const pitchJitter = 1.0 + (Math.random() * 0.3 - 0.15) // ±15% variation
    const volJitter = 1.0 + (Math.random() * 0.16 - 0.08)

    // Layer 1: Sharp keycap click transient
    if (this.keyNoiseBuffer) {
      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.keyNoiseBuffer

      const bandpass = ctx.createBiquadFilter()
      bandpass.type = 'bandpass'
      const centerFreq = (isSpaceOrPunctuation ? 1900 : 2200) * pitchJitter
      bandpass.frequency.setValueAtTime(centerFreq, now)
      bandpass.Q.setValueAtTime(1.8, now)

      const clickGain = ctx.createGain()
      const clickLevel = (isSpaceOrPunctuation ? 0.32 : 0.42) * volJitter
      clickGain.gain.setValueAtTime(clickLevel, now)
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028)

      noiseSrc.connect(bandpass)
      bandpass.connect(clickGain)
      clickGain.connect(this.masterGain)

      noiseSrc.start(now)
      noiseSrc.stop(now + 0.032)
    }

    // Layer 2: Crisp mechanical body thock
    const osc = ctx.createOscillator()
    osc.type = isSpaceOrPunctuation ? 'sine' : 'triangle'

    const startHz = (isSpaceOrPunctuation ? 260 : 340) * pitchJitter
    const endHz = (isSpaceOrPunctuation ? 105 : 130) * pitchJitter

    osc.frequency.setValueAtTime(startHz, now)
    osc.frequency.exponentialRampToValueAtTime(endHz, now + 0.035)

    const thockGain = ctx.createGain()
    const thockLevel = (isSpaceOrPunctuation ? 0.24 : 0.3) * volJitter
    thockGain.gain.setValueAtTime(thockLevel, now)
    thockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038)

    osc.connect(thockGain)
    thockGain.connect(this.masterGain)

    osc.start(now)
    osc.stop(now + 0.042)
  }

  /**
   * Audible Scroll-Scrubbed Optical Portal Sweep:
   * Active across 0.01 < p < 0.96 when |deltaP| > 0.0005.
   * Bandpass-filtered pink air rush + soft sine harmonic climbing 240Hz -> 780Hz with p.
   */
  public updateScrollSound(p: number, deltaP: number) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const absDelta = Math.abs(deltaP)
    const active = p > 0.01 && p < 0.96 && absDelta > 0.0005

    if (!active) {
      if (this.sweepMasterGain) {
        // Smooth ~140ms fade back to silence
        this.sweepMasterGain.gain.setTargetAtTime(0.0001, now, 0.04)
      }
      return
    }

    this.ensureSweepNodes(ctx)
    if (
      !this.sweepMasterGain ||
      !this.sweepBandpass ||
      !this.sweepOsc
    ) {
      return
    }

    // Climb smoothly from 240Hz -> 780Hz across p
    const freq = 240 + p * 540
    this.sweepBandpass.frequency.setTargetAtTime(freq, now, 0.03)
    this.sweepOsc.frequency.setTargetAtTime(freq, now, 0.03)

    // Scale gain cleanly by scroll speed up to 0.28
    const speedFactor = Math.min(1.0, absDelta * 45.0)
    const targetGain = Math.max(0.02, speedFactor * 0.28)
    this.sweepMasterGain.gain.setTargetAtTime(targetGain, now, 0.025)
  }

  /**
   * Subtle, satisfying glass "lock" resonance ping when portal crosses p >= 0.90.
   */
  public playLockPing() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(520, now)
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.26)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.24, now)
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.26)

    osc.connect(gain)
    gain.connect(this.masterGain)

    osc.start(now)
    osc.stop(now + 0.28)
  }

  /**
   * Baseline Masked Text Swap Cue (~90ms):
   * Whisper-clean, damped mechanical slide/settle tick when crossing swap = 0.50.
   */
  public playMaskSwapCue() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime

    // 1. Dry filtered air slide transient
    if (this.keyNoiseBuffer) {
      const airSrc = ctx.createBufferSource()
      airSrc.buffer = this.keyNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(1150, now)
      filter.frequency.exponentialRampToValueAtTime(440, now + 0.07)
      filter.Q.setValueAtTime(2.6, now)

      const airGain = ctx.createGain()
      airGain.gain.setValueAtTime(0.18, now)
      airGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075)

      airSrc.connect(filter)
      filter.connect(airGain)
      airGain.connect(this.masterGain)
      airSrc.start(now)
      airSrc.stop(now + 0.08)
    }

    // 2. Damped mechanical settle thock
    const bodyOsc = ctx.createOscillator()
    bodyOsc.type = 'sine'
    bodyOsc.frequency.setValueAtTime(220, now + 0.015)
    bodyOsc.frequency.exponentialRampToValueAtTime(98, now + 0.082)

    const bodyGain = ctx.createGain()
    bodyGain.gain.setValueAtTime(0.001, now + 0.012)
    bodyGain.gain.linearRampToValueAtTime(0.14, now + 0.02)
    bodyGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.09)

    bodyOsc.connect(bodyGain)
    bodyGain.connect(this.masterGain)
    bodyOsc.start(now + 0.012)
    bodyOsc.stop(now + 0.095)
  }

  /**
   * Pill Hover Micro-Tick:
   * Ultra-short (18ms) crisp high-mid damped metallic tick (~1850Hz stepped by pill index 0..4).
   */
  public playHoverTick(index = 0) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const stepFreq = 1720 + Math.min(4, Math.max(0, index)) * 110

    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(stepFreq, now)
    osc.frequency.exponentialRampToValueAtTime(stepFreq * 0.68, now + 0.018)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.14, now)
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.019)

    osc.connect(gain)
    gain.connect(this.masterGain)

    osc.start(now)
    osc.stop(now + 0.022)
  }

  /**
   * Card Portal Expand / Collapse:
   * Soft, airy filtered sweep (320Hz -> 680Hz on open, 580Hz -> 240Hz on close, ~220ms).
   */
  public playPortalShift(opening: boolean) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const startHz = opening ? 320 : 580
    const endHz = opening ? 680 : 240

    if (this.pinkNoiseBuffer) {
      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.pinkNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(startHz, now)
      filter.frequency.exponentialRampToValueAtTime(endHz, now + 0.22)
      filter.Q.setValueAtTime(2.4, now)

      const noiseGain = ctx.createGain()
      noiseGain.gain.setValueAtTime(0.001, now)
      noiseGain.gain.linearRampToValueAtTime(0.28, now + 0.05)
      noiseGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22)

      noiseSrc.connect(filter)
      filter.connect(noiseGain)
      noiseGain.connect(this.masterGain)

      noiseSrc.start(now)
      noiseSrc.stop(now + 0.24)
    }

    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(startHz, now)
    osc.frequency.exponentialRampToValueAtTime(endHz, now + 0.22)

    const oscGain = ctx.createGain()
    oscGain.gain.setValueAtTime(0.001, now)
    oscGain.gain.linearRampToValueAtTime(0.09, now + 0.04)
    oscGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.22)

    osc.connect(oscGain)
    oscGain.connect(this.masterGain)

    osc.start(now)
    osc.stop(now + 0.24)
  }

  /**
   * Aperture Plunge Turbine Sweep:
   * While scrubbing through plunge (0.02 -> 0.96), drives a deep resonant airlock/turbine
   * filter sweep rising smoothly in pitch and airy shimmer as you fly through the glass ring.
   */
  public updatePlungeSound(plunge: number, deltaPlunge: number) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const absDelta = Math.abs(deltaPlunge)
    const active = plunge > 0.02 && plunge < 0.96 && absDelta > 0.0004

    if (!active) {
      if (this.plungeMasterGain) {
        this.plungeMasterGain.gain.setTargetAtTime(0.0001, now, 0.045)
      }
      return
    }

    this.ensurePlungeNodes(ctx)
    if (
      !this.plungeMasterGain ||
      !this.plungeBandpass ||
      !this.plungeSubOsc ||
      !this.plungeHarmOsc
    ) {
      return
    }

    // Turbine sub climbs 68Hz -> 195Hz, shimmering harmonic 320Hz -> 940Hz, bandpass 180Hz -> 1150Hz
    const subFreq = 68 + plunge * 127
    const harmFreq = 320 + plunge * 620
    const airFreq = 180 + plunge * 970

    this.plungeSubOsc.frequency.setTargetAtTime(subFreq, now, 0.03)
    this.plungeHarmOsc.frequency.setTargetAtTime(harmFreq, now, 0.03)
    this.plungeBandpass.frequency.setTargetAtTime(airFreq, now, 0.03)

    // Fade silently as plunge exits toward 0.96
    const exitFade = plunge > 0.8 ? Math.max(0, 1 - (plunge - 0.8) / 0.16) : 1.0
    const speedFactor = Math.min(1.0, absDelta * 55.0)
    const targetGain = Math.max(0.015, speedFactor * 0.34) * exitFade
    this.plungeMasterGain.gain.setTargetAtTime(targetGain, now, 0.03)
  }

  /**
   * Heavy Monolith 180° Flip:
   * 1. Immediate pneumatic air-release whoosh + subtle mechanical unlatch (0ms -> 380ms)
   * 2. Deep sub-bass titanium lock thump + metallic harmonic ring timed right at magnetic settle (~580ms)
   */
  public playMonolithFlip(toBack: boolean) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime

    // 1A: Immediate crisp mechanical unlatch click
    const unlatchOsc = ctx.createOscillator()
    unlatchOsc.type = 'triangle'
    unlatchOsc.frequency.setValueAtTime(toBack ? 920 : 780, now)
    unlatchOsc.frequency.exponentialRampToValueAtTime(280, now + 0.028)

    const unlatchGain = ctx.createGain()
    unlatchGain.gain.setValueAtTime(0.24, now)
    unlatchGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.03)

    unlatchOsc.connect(unlatchGain)
    unlatchGain.connect(this.masterGain)
    unlatchOsc.start(now)
    unlatchOsc.stop(now + 0.035)

    // 1B: Pneumatic air-release whoosh (0ms -> 380ms)
    if (this.pinkNoiseBuffer) {
      const airSrc = ctx.createBufferSource()
      airSrc.buffer = this.pinkNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.setValueAtTime(2.6, now)
      filter.frequency.setValueAtTime(toBack ? 1450 : 1180, now)
      filter.frequency.exponentialRampToValueAtTime(340, now + 0.36)

      const airGain = ctx.createGain()
      airGain.gain.setValueAtTime(0.001, now)
      airGain.gain.linearRampToValueAtTime(0.32, now + 0.055)
      airGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.38)

      airSrc.connect(filter)
      filter.connect(airGain)
      airGain.connect(this.masterGain)
      airSrc.start(now)
      airSrc.stop(now + 0.4)
    }

    // 2A: Deep sub-bass titanium lock thump at magnetic settle (~580ms)
    const settleTime = now + 0.58
    const thumpOsc = ctx.createOscillator()
    thumpOsc.type = 'sine'
    thumpOsc.frequency.setValueAtTime(112, settleTime)
    thumpOsc.frequency.exponentialRampToValueAtTime(36, settleTime + 0.18)

    const thumpGain = ctx.createGain()
    thumpGain.gain.setValueAtTime(0.001, settleTime - 0.005)
    thumpGain.gain.linearRampToValueAtTime(0.42, settleTime)
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, settleTime + 0.2)

    thumpOsc.connect(thumpGain)
    thumpGain.connect(this.masterGain)
    thumpOsc.start(settleTime - 0.005)
    thumpOsc.stop(settleTime + 0.22)

    // 2B: Subtle machined titanium harmonic ring at settle (~580ms)
    const ringFreq = toBack ? 440 : 392
    const ringOsc = ctx.createOscillator()
    ringOsc.type = 'sine'
    ringOsc.frequency.setValueAtTime(ringFreq, settleTime)

    const ringGain = ctx.createGain()
    ringGain.gain.setValueAtTime(0.001, settleTime - 0.005)
    ringGain.gain.linearRampToValueAtTime(0.085, settleTime + 0.01)
    ringGain.gain.exponentialRampToValueAtTime(0.0005, settleTime + 0.28)

    ringOsc.connect(ringGain)
    ringGain.connect(this.masterGain)
    ringOsc.start(settleTime - 0.005)
    ringOsc.stop(settleTime + 0.3)
  }

  /**
   * Subtle one-time pneumatic settle cue when Act 02 monolith locks into view.
   */
  public playMonolithArrive() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(92, now)
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.16)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.24, now)
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18)

    osc.connect(gain)
    gain.connect(this.masterGain)
    osc.start(now)
    osc.stop(now + 0.2)
  }

  /**
   * Subtle rising glass resonance cue when Act 03 Causal Aperture rift opens.
   */
  public playApertureResonance() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(220, now)
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.46)

    const oscGain = ctx.createGain()
    oscGain.gain.setValueAtTime(0.001, now)
    oscGain.gain.linearRampToValueAtTime(0.16, now + 0.12)
    oscGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.68)

    osc.connect(oscGain)
    oscGain.connect(this.masterGain)
    osc.start(now)
    osc.stop(now + 0.72)

    if (this.pinkNoiseBuffer) {
      const airSrc = ctx.createBufferSource()
      airSrc.buffer = this.pinkNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(340, now)
      filter.frequency.exponentialRampToValueAtTime(920, now + 0.48)
      filter.Q.setValueAtTime(3.2, now)

      const airGain = ctx.createGain()
      airGain.gain.setValueAtTime(0.001, now)
      airGain.gain.linearRampToValueAtTime(0.2, now + 0.1)
      airGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.56)

      airSrc.connect(filter)
      filter.connect(airGain)
      airGain.connect(this.masterGain)
      airSrc.start(now)
      airSrc.stop(now + 0.6)
    }
  }

  /**
   * Act 03 Reverse Aperture Pull-Back Turbine (uPhase: 0.01 -> 0.24):
   * Velocity-coupled dark band-pass airlock turbine deceleration (740Hz -> 170Hz).
   */
  public updateCausalEntrySound(p: number, deltaP: number) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const absDelta = Math.abs(deltaP)
    const active = p >= 0.01 && p <= 0.24 && absDelta > 0.0003

    if (!active) {
      if (this.entryMasterGain) {
        this.entryMasterGain.gain.setTargetAtTime(0.0001, now, 0.032)
      }
      return
    }

    this.ensureEntryNodes(ctx)
    if (!this.entryMasterGain || !this.entryBandpass || !this.entrySubOsc) {
      return
    }

    const t = Math.max(0, Math.min(1, (p - 0.01) / 0.23))
    // Airlock turbine deceleration: 740Hz -> 170Hz with low-end hull weight (132Hz -> 58Hz)
    const bandHz = 740 - t * 570
    const subHz = 132 - t * 74

    this.entryBandpass.frequency.setTargetAtTime(bandHz, now, 0.03)
    this.entrySubOsc.frequency.setTargetAtTime(subHz, now, 0.03)

    const speedFactor = Math.min(1.0, absDelta * 60.0)
    const endTaper = t > 0.85 ? Math.max(0.2, 1 - (t - 0.85) / 0.15) : 1.0
    const targetGain = Math.max(0.014, speedFactor * 0.3) * endTaper
    this.entryMasterGain.gain.setTargetAtTime(targetGain, now, 0.028)
  }

  /**
   * Magnetic hull lock thump when Act 01 aperture snaps into center frame (uPhase >= 0.22).
   */
  public playCausalLockThump() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime

    // 1. Damped sine hull body (105Hz -> 44Hz)
    const thumpOsc = ctx.createOscillator()
    thumpOsc.type = 'sine'
    thumpOsc.frequency.setValueAtTime(105, now)
    thumpOsc.frequency.exponentialRampToValueAtTime(44, now + 0.16)

    const thumpGain = ctx.createGain()
    thumpGain.gain.setValueAtTime(0.001, now)
    thumpGain.gain.linearRampToValueAtTime(0.32, now + 0.008)
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18)

    thumpOsc.connect(thumpGain)
    thumpGain.connect(this.masterGain)
    thumpOsc.start(now)
    thumpOsc.stop(now + 0.2)

    // 2. 22ms filtered transient click
    if (this.keyNoiseBuffer) {
      const clickSrc = ctx.createBufferSource()
      clickSrc.buffer = this.keyNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(1150, now)
      filter.Q.setValueAtTime(2.8, now)

      const clickGain = ctx.createGain()
      clickGain.gain.setValueAtTime(0.2, now)
      clickGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.022)

      clickSrc.connect(filter)
      filter.connect(clickGain)
      clickGain.connect(this.masterGain)
      clickSrc.start(now)
      clickSrc.stop(now + 0.026)
    }
  }

  /**
   * Act 03 Gravitational Condensation Hum (uPhase: 0.24 -> 0.54):
   * Velocity-coupled vacuum compression (260Hz tightening to 95Hz, increasing filter Q).
   */
  public updateCondenseSound(p: number, deltaP: number) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime
    const absDelta = Math.abs(deltaP)
    const active = p >= 0.24 && p <= 0.54 && absDelta > 0.0003

    if (!active) {
      if (this.condenseMasterGain) {
        this.condenseMasterGain.gain.setTargetAtTime(0.0001, now, 0.03)
      }
      return
    }

    this.ensureCondenseNodes(ctx)
    if (!this.condenseMasterGain || !this.condenseLowpass || !this.condenseSubOsc) {
      return
    }

    const t = Math.max(0, Math.min(1, (p - 0.24) / 0.3))
    // Filter tightens 260Hz -> 95Hz while Q climbs 1.8 -> 4.8 as the ring squeezes inward
    const filterHz = 260 - t * 165
    const filterQ = 1.8 + t * 3.0
    const subHz = 92 - t * 40

    this.condenseLowpass.frequency.setTargetAtTime(filterHz, now, 0.03)
    this.condenseLowpass.Q.setTargetAtTime(filterQ, now, 0.03)
    this.condenseSubOsc.frequency.setTargetAtTime(subHz, now, 0.03)

    const env = Math.sin(t * Math.PI)
    const speedFactor = Math.min(1.0, absDelta * 62.0)
    const targetGain = Math.max(0.015, speedFactor * 0.28) * Math.max(0.25, env)
    this.condenseMasterGain.gain.setTargetAtTime(targetGain, now, 0.028)
  }

  /**
   * Pressurized Cryo-Glass Fracture / Dispersion (~340ms):
   * Zero chimes/bells/bloops — sub-pressure drop + 4 staggered dry high-Q fractures + airlock hiss.
   */
  public playDispersionFracture() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime

    // 1. Sub-Pressure Drop (115Hz -> 36Hz over 150ms, gain 0.42)
    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.setValueAtTime(115, now)
    subOsc.frequency.exponentialRampToValueAtTime(36, now + 0.15)

    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.001, now)
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.008)
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.165)

    subOsc.connect(subGain)
    subGain.connect(this.masterGain)
    subOsc.start(now)
    subOsc.stop(now + 0.18)

    // 2. Dry Cryo-Crystal Micro-Fractures (4 staggered high-Q bandpass noise snaps)
    if (this.keyNoiseBuffer) {
      const fractures = [
        { offset: 0.0, hz: 1800, dur: 0.024, level: 0.24 },
        { offset: 0.028, hz: 2500, dur: 0.02, level: 0.22 },
        { offset: 0.062, hz: 3200, dur: 0.019, level: 0.2 },
        { offset: 0.105, hz: 2100, dur: 0.03, level: 0.18 },
      ] as const

      for (const frac of fractures) {
        const t0 = now + frac.offset
        const snapSrc = ctx.createBufferSource()
        snapSrc.buffer = this.keyNoiseBuffer

        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.frequency.setValueAtTime(frac.hz, t0)
        bp.Q.setValueAtTime(6.0, t0)

        const snapGain = ctx.createGain()
        snapGain.gain.setValueAtTime(frac.level, t0)
        snapGain.gain.exponentialRampToValueAtTime(0.0008, t0 + frac.dur)

        snapSrc.connect(bp)
        bp.connect(snapGain)
        snapGain.connect(this.masterGain)
        snapSrc.start(t0)
        snapSrc.stop(t0 + frac.dur + 0.006)
      }
    }

    // 3. Soft Receding Airlock Pressure Release (900Hz -> 320Hz over 280ms, gain 0.14)
    if (this.pinkNoiseBuffer) {
      const airSrc = ctx.createBufferSource()
      airSrc.buffer = this.pinkNoiseBuffer

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(900, now)
      filter.frequency.exponentialRampToValueAtTime(320, now + 0.28)
      filter.Q.setValueAtTime(2.2, now)

      const airGain = ctx.createGain()
      airGain.gain.setValueAtTime(0.001, now)
      airGain.gain.linearRampToValueAtTime(0.14, now + 0.025)
      airGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3)

      airSrc.connect(filter)
      filter.connect(airGain)
      airGain.connect(this.masterGain)
      airSrc.start(now)
      airSrc.stop(now + 0.33)
    }
  }

  /**
   * Water Droplet Fall, Pool Impact, Crown Splash & Ripple Shimmer:
   * - 0ms -> impactDelay: airy descent glide
   * - impactDelay: physical water-cavity bubble plop (310Hz -> 880Hz) + deep pool sub-thump (125Hz -> 44Hz)
   * - impactDelay+: filtered pink-noise splash burst + 5 staggered micro-droplet plinks
   */
  public playWaterDropSplash(impactDelaySec = 0.44) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const tImpact = now + Math.max(0.05, impactDelaySec)

    // 1. Falling droplet air glide
    if (this.pinkNoiseBuffer) {
      const fallSrc = ctx.createBufferSource()
      fallSrc.buffer = this.pinkNoiseBuffer

      const fallFilter = ctx.createBiquadFilter()
      fallFilter.type = 'bandpass'
      fallFilter.frequency.setValueAtTime(980, now)
      fallFilter.frequency.exponentialRampToValueAtTime(320, tImpact)
      fallFilter.Q.setValueAtTime(2.6, now)

      const fallGain = ctx.createGain()
      fallGain.gain.setValueAtTime(0.001, now)
      fallGain.gain.linearRampToValueAtTime(0.11, now + 0.08)
      fallGain.gain.exponentialRampToValueAtTime(0.001, tImpact)

      fallSrc.connect(fallFilter)
      fallFilter.connect(fallGain)
      fallGain.connect(this.masterGain)
      fallSrc.start(now)
      fallSrc.stop(tImpact + 0.02)
    }

    // 2. Water cavity bubble resonance ("plop" chirp 310Hz -> 880Hz)
    const bubbleOsc = ctx.createOscillator()
    bubbleOsc.type = 'sine'
    bubbleOsc.frequency.setValueAtTime(310, tImpact)
    bubbleOsc.frequency.exponentialRampToValueAtTime(880, tImpact + 0.072)

    const bubbleGain = ctx.createGain()
    bubbleGain.gain.setValueAtTime(0.001, tImpact - 0.004)
    bubbleGain.gain.linearRampToValueAtTime(0.28, tImpact + 0.006)
    bubbleGain.gain.exponentialRampToValueAtTime(0.0008, tImpact + 0.11)

    bubbleOsc.connect(bubbleGain)
    bubbleGain.connect(this.masterGain)
    bubbleOsc.start(tImpact - 0.004)
    bubbleOsc.stop(tImpact + 0.12)

    // 3. Deep pool body thump (125Hz -> 44Hz)
    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.setValueAtTime(125, tImpact)
    subOsc.frequency.exponentialRampToValueAtTime(44, tImpact + 0.18)

    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.001, tImpact - 0.004)
    subGain.gain.linearRampToValueAtTime(0.38, tImpact + 0.008)
    subGain.gain.exponentialRampToValueAtTime(0.0008, tImpact + 0.2)

    subOsc.connect(subGain)
    subGain.connect(this.masterGain)
    subOsc.start(tImpact - 0.004)
    subOsc.stop(tImpact + 0.22)

    // 4. Crown splash spray burst
    if (this.pinkNoiseBuffer) {
      const splashSrc = ctx.createBufferSource()
      splashSrc.buffer = this.pinkNoiseBuffer

      const splashFilter = ctx.createBiquadFilter()
      splashFilter.type = 'bandpass'
      splashFilter.frequency.setValueAtTime(1800, tImpact + 0.01)
      splashFilter.frequency.exponentialRampToValueAtTime(520, tImpact + 0.42)
      splashFilter.Q.setValueAtTime(1.5, tImpact + 0.01)

      const splashGain = ctx.createGain()
      splashGain.gain.setValueAtTime(0.001, tImpact)
      splashGain.gain.linearRampToValueAtTime(0.26, tImpact + 0.025)
      splashGain.gain.exponentialRampToValueAtTime(0.0008, tImpact + 0.46)

      splashSrc.connect(splashFilter)
      splashFilter.connect(splashGain)
      splashGain.connect(this.masterGain)
      splashSrc.start(tImpact)
      splashSrc.stop(tImpact + 0.48)
    }

    // 5. Secondary micro-droplets landing back into the pool
    const plinks = [
      { offset: 0.13, startHz: 680, endHz: 1120, gain: 0.085 },
      { offset: 0.21, startHz: 820, endHz: 1380, gain: 0.075 },
      { offset: 0.29, startHz: 590, endHz: 980, gain: 0.07 },
      { offset: 0.38, startHz: 920, endHz: 1480, gain: 0.055 },
      { offset: 0.49, startHz: 740, endHz: 1210, gain: 0.045 },
    ] as const

    for (const p of plinks) {
      const t0 = tImpact + p.offset
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(p.startHz, t0)
      osc.frequency.exponentialRampToValueAtTime(p.endHz, t0 + 0.036)

      const g = ctx.createGain()
      g.gain.setValueAtTime(0.001, t0)
      g.gain.linearRampToValueAtTime(p.gain, t0 + 0.004)
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.05)

      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(t0)
      osc.stop(t0 + 0.06)
    }
  }

  /**
   * Left-to-Right Traveling Liquid Wave Sweep (~1.5s):
   * Rolling Abyssal sub-swell + bandpass pink-water rush sweeping smoothly across the viewport.
   */
  public playWaveSweep(durationSec = 1.55) {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const dur = Math.max(0.6, durationSec)
    const peakTime = now + dur * 0.44

    // 1. Traveling bandpass pink-water wave rush (220Hz -> 920Hz -> 300Hz)
    if (this.pinkNoiseBuffer) {
      const waveSrc = ctx.createBufferSource()
      waveSrc.buffer = this.pinkNoiseBuffer
      waveSrc.loop = true

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.setValueAtTime(1.85, now)
      filter.frequency.setValueAtTime(220, now)
      filter.frequency.exponentialRampToValueAtTime(920, peakTime)
      filter.frequency.exponentialRampToValueAtTime(280, now + dur)

      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.001, now)
      gain.gain.linearRampToValueAtTime(0.28, peakTime)
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur)

      waveSrc.connect(filter)
      filter.connect(gain)
      gain.connect(this.masterGain)
      waveSrc.start(now)
      waveSrc.stop(now + dur + 0.05)
    }

    // 2. Smooth low-end liquid swell (72Hz -> 108Hz -> 48Hz)
    const swellOsc = ctx.createOscillator()
    swellOsc.type = 'sine'
    swellOsc.frequency.setValueAtTime(72, now)
    swellOsc.frequency.exponentialRampToValueAtTime(108, peakTime)
    swellOsc.frequency.exponentialRampToValueAtTime(48, now + dur)

    const swellGain = ctx.createGain()
    swellGain.gain.setValueAtTime(0.001, now)
    swellGain.gain.linearRampToValueAtTime(0.24, now + dur * 0.35)
    swellGain.gain.exponentialRampToValueAtTime(0.0008, now + dur)

    swellOsc.connect(swellGain)
    swellGain.connect(this.masterGain)
    swellOsc.start(now)
    swellOsc.stop(now + dur + 0.05)
  }

  private ensureSweepNodes(ctx: AudioContext) {
    if (this.isSweepActive || !this.masterGain || !this.pinkNoiseBuffer) return

    try {
      const now = ctx.currentTime

      const sweepMasterGain = ctx.createGain()
      sweepMasterGain.gain.setValueAtTime(0.0001, now)
      sweepMasterGain.connect(this.masterGain)

      // Air rush pink noise through resonant bandpass
      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.pinkNoiseBuffer
      noiseSrc.loop = true

      const bandpass = ctx.createBiquadFilter()
      bandpass.type = 'bandpass'
      bandpass.frequency.setValueAtTime(240, now)
      bandpass.Q.setValueAtTime(2.0, now)

      const noiseGain = ctx.createGain()
      noiseGain.gain.setValueAtTime(0.85, now)

      noiseSrc.connect(bandpass)
      bandpass.connect(noiseGain)
      noiseGain.connect(sweepMasterGain)
      noiseSrc.start(now)

      // Soft glass sine harmonic tracking the sweep frequency
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(240, now)

      const oscGain = ctx.createGain()
      oscGain.gain.setValueAtTime(0.22, now)

      osc.connect(oscGain)
      oscGain.connect(sweepMasterGain)
      osc.start(now)

      this.sweepNoiseSource = noiseSrc
      this.sweepBandpass = bandpass
      this.sweepOsc = osc
      this.sweepOscGain = oscGain
      this.sweepMasterGain = sweepMasterGain
      this.isSweepActive = true
    } catch {
      // Graceful fallback
    }
  }

  private stopSweepImmediate() {
    if (!this.isSweepActive) return
    try {
      const now = this.ctx?.currentTime ?? 0
      this.sweepMasterGain?.gain.setValueAtTime(0.0001, now)
      this.sweepNoiseSource?.stop()
      this.sweepOsc?.stop()
      this.sweepNoiseSource?.disconnect()
      this.sweepBandpass?.disconnect()
      this.sweepOsc?.disconnect()
      this.sweepOscGain?.disconnect()
      this.sweepMasterGain?.disconnect()
    } catch {
      // Graceful cleanup
    }
    this.sweepNoiseSource = null
    this.sweepBandpass = null
    this.sweepOsc = null
    this.sweepOscGain = null
    this.sweepMasterGain = null
    this.isSweepActive = false
  }

  private ensurePlungeNodes(ctx: AudioContext) {
    if (this.isPlungeActive || !this.masterGain || !this.pinkNoiseBuffer) return

    try {
      const now = ctx.currentTime

      const plungeMasterGain = ctx.createGain()
      plungeMasterGain.gain.setValueAtTime(0.0001, now)
      plungeMasterGain.connect(this.masterGain)

      // Airlock rush noise through swept resonant bandpass
      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.pinkNoiseBuffer
      noiseSrc.loop = true

      const bandpass = ctx.createBiquadFilter()
      bandpass.type = 'bandpass'
      bandpass.frequency.setValueAtTime(180, now)
      bandpass.Q.setValueAtTime(3.2, now)

      const noiseGain = ctx.createGain()
      noiseGain.gain.setValueAtTime(0.75, now)

      noiseSrc.connect(bandpass)
      bandpass.connect(noiseGain)
      noiseGain.connect(plungeMasterGain)
      noiseSrc.start(now)

      // Deep turbine sub harmonic (triangle)
      const subOsc = ctx.createOscillator()
      subOsc.type = 'triangle'
      subOsc.frequency.setValueAtTime(68, now)

      const subGain = ctx.createGain()
      subGain.gain.setValueAtTime(0.32, now)

      subOsc.connect(subGain)
      subGain.connect(plungeMasterGain)
      subOsc.start(now)

      // Shimmering portal sine harmonic
      const harmOsc = ctx.createOscillator()
      harmOsc.type = 'sine'
      harmOsc.frequency.setValueAtTime(320, now)

      const harmGain = ctx.createGain()
      harmGain.gain.setValueAtTime(0.14, now)

      harmOsc.connect(harmGain)
      harmGain.connect(plungeMasterGain)
      harmOsc.start(now)

      this.plungeNoiseSource = noiseSrc
      this.plungeBandpass = bandpass
      this.plungeSubOsc = subOsc
      this.plungeSubGain = subGain
      this.plungeHarmOsc = harmOsc
      this.plungeHarmGain = harmGain
      this.plungeMasterGain = plungeMasterGain
      this.isPlungeActive = true
    } catch {
      // Graceful fallback
    }
  }

  private stopPlungeImmediate() {
    if (!this.isPlungeActive) return
    try {
      const now = this.ctx?.currentTime ?? 0
      this.plungeMasterGain?.gain.setValueAtTime(0.0001, now)
      this.plungeNoiseSource?.stop()
      this.plungeSubOsc?.stop()
      this.plungeHarmOsc?.stop()
      this.plungeNoiseSource?.disconnect()
      this.plungeBandpass?.disconnect()
      this.plungeSubOsc?.disconnect()
      this.plungeSubGain?.disconnect()
      this.plungeHarmOsc?.disconnect()
      this.plungeHarmGain?.disconnect()
      this.plungeMasterGain?.disconnect()
    } catch {
      // Graceful cleanup
    }
    this.plungeNoiseSource = null
    this.plungeBandpass = null
    this.plungeSubOsc = null
    this.plungeSubGain = null
    this.plungeHarmOsc = null
    this.plungeHarmGain = null
    this.plungeMasterGain = null
    this.isPlungeActive = false
  }

  private ensureEntryNodes(ctx: AudioContext) {
    if (this.isEntryActive || !this.masterGain || !this.pinkNoiseBuffer) return

    try {
      const now = ctx.currentTime

      const master = ctx.createGain()
      master.gain.setValueAtTime(0.0001, now)
      master.connect(this.masterGain)

      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.pinkNoiseBuffer
      noiseSrc.loop = true

      const bandpass = ctx.createBiquadFilter()
      bandpass.type = 'bandpass'
      bandpass.frequency.setValueAtTime(740, now)
      bandpass.Q.setValueAtTime(2.6, now)

      const noiseGain = ctx.createGain()
      noiseGain.gain.setValueAtTime(0.75, now)

      noiseSrc.connect(bandpass)
      bandpass.connect(noiseGain)
      noiseGain.connect(master)
      noiseSrc.start(now)

      const subOsc = ctx.createOscillator()
      subOsc.type = 'triangle'
      subOsc.frequency.setValueAtTime(132, now)

      const subGain = ctx.createGain()
      subGain.gain.setValueAtTime(0.32, now)

      subOsc.connect(subGain)
      subGain.connect(master)
      subOsc.start(now)

      this.entryNoiseSource = noiseSrc
      this.entryBandpass = bandpass
      this.entrySubOsc = subOsc
      this.entrySubGain = subGain
      this.entryMasterGain = master
      this.isEntryActive = true
    } catch {
      // Graceful fallback
    }
  }

  private stopEntryImmediate() {
    if (!this.isEntryActive) return
    try {
      const now = this.ctx?.currentTime ?? 0
      this.entryMasterGain?.gain.setValueAtTime(0.0001, now)
      this.entryNoiseSource?.stop()
      this.entrySubOsc?.stop()
      this.entryNoiseSource?.disconnect()
      this.entryBandpass?.disconnect()
      this.entrySubOsc?.disconnect()
      this.entrySubGain?.disconnect()
      this.entryMasterGain?.disconnect()
    } catch {
      // Graceful cleanup
    }
    this.entryNoiseSource = null
    this.entryBandpass = null
    this.entrySubOsc = null
    this.entrySubGain = null
    this.entryMasterGain = null
    this.isEntryActive = false
  }

  private ensureCondenseNodes(ctx: AudioContext) {
    if (this.isCondenseActive || !this.masterGain || !this.pinkNoiseBuffer) return

    try {
      const now = ctx.currentTime

      const master = ctx.createGain()
      master.gain.setValueAtTime(0.0001, now)
      master.connect(this.masterGain)

      const noiseSrc = ctx.createBufferSource()
      noiseSrc.buffer = this.pinkNoiseBuffer
      noiseSrc.loop = true

      const lowpass = ctx.createBiquadFilter()
      lowpass.type = 'lowpass'
      lowpass.frequency.setValueAtTime(320, now)
      lowpass.Q.setValueAtTime(3.6, now)

      const noiseGain = ctx.createGain()
      noiseGain.gain.setValueAtTime(0.7, now)

      noiseSrc.connect(lowpass)
      lowpass.connect(noiseGain)
      noiseGain.connect(master)
      noiseSrc.start(now)

      const subOsc = ctx.createOscillator()
      subOsc.type = 'sine'
      subOsc.frequency.setValueAtTime(84, now)

      const subGain = ctx.createGain()
      subGain.gain.setValueAtTime(0.36, now)

      subOsc.connect(subGain)
      subGain.connect(master)
      subOsc.start(now)

      this.condenseNoiseSource = noiseSrc
      this.condenseLowpass = lowpass
      this.condenseSubOsc = subOsc
      this.condenseSubGain = subGain
      this.condenseMasterGain = master
      this.isCondenseActive = true
    } catch {
      // Graceful fallback
    }
  }

  private stopCondenseImmediate() {
    if (!this.isCondenseActive) return
    try {
      const now = this.ctx?.currentTime ?? 0
      this.condenseMasterGain?.gain.setValueAtTime(0.0001, now)
      this.condenseNoiseSource?.stop()
      this.condenseSubOsc?.stop()
      this.condenseNoiseSource?.disconnect()
      this.condenseLowpass?.disconnect()
      this.condenseSubOsc?.disconnect()
      this.condenseSubGain?.disconnect()
      this.condenseMasterGain?.disconnect()
    } catch {
      // Graceful cleanup
    }
    this.condenseNoiseSource = null
    this.condenseLowpass = null
    this.condenseSubOsc = null
    this.condenseSubGain = null
    this.condenseMasterGain = null
    this.isCondenseActive = false
  }

  /**
   * Procedural Hydrophone Submersion Audio (0ms -> 1250ms):
   * 1. Submerging Hydrophone Sweep: 1.3s pink/brown noise through lowpass (1150Hz -> 420Hz Q=3.2 -> 105Hz Q=0.8)
   * 2. Deep Hull Pressure Plunge: 74Hz -> 36Hz sine sub-oscillator
   * 3. 5 muffled underwater micro-cavitation pops (150ms, 240ms, 330ms, 460ms, 590ms)
   */
  public playSubmersionAudio() {
    if (!this.enabled) return
    const ctx = this.ctx ?? this.ensureAudioGraph()
    if (!ctx || !this.masterGain) return
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const now = ctx.currentTime

    // 1. Submerging Hydrophone Sweep (0ms -> 1150ms, decaying by 1250ms)
    const noiseLen = Math.floor(ctx.sampleRate * 1.3)
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    let b0 = 0
    let b1 = 0
    let b2 = 0
    for (let i = 0; i < noiseLen; i++) {
      const white = Math.random() * 2 - 1
      b0 = 0.997 * b0 + white * 0.029
      b1 = 0.985 * b1 + white * 0.032
      b2 = 0.95 * b2 + white * 0.048
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 0.55))
    }

    const noiseSrc = ctx.createBufferSource()
    noiseSrc.buffer = noiseBuf

    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.setValueAtTime(1150, now)
    lowpass.frequency.exponentialRampToValueAtTime(420, now + 0.26)
    lowpass.frequency.exponentialRampToValueAtTime(105, now + 1.15)

    lowpass.Q.setValueAtTime(1.0, now)
    lowpass.Q.linearRampToValueAtTime(3.2, now + 0.26)
    lowpass.Q.linearRampToValueAtTime(0.8, now + 1.15)

    const noiseGain = ctx.createGain()
    noiseGain.gain.setValueAtTime(0.0001, now)
    noiseGain.gain.linearRampToValueAtTime(0.24, now + 0.09)
    noiseGain.gain.setValueAtTime(0.22, now + 0.42)
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.25)

    noiseSrc.connect(lowpass)
    lowpass.connect(noiseGain)
    noiseGain.connect(this.masterGain)
    noiseSrc.start(now)
    noiseSrc.stop(now + 1.28)

    // 2. Deep Hull Pressure Plunge (0ms -> 850ms)
    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.setValueAtTime(74, now)
    subOsc.frequency.exponentialRampToValueAtTime(36, now + 0.85)

    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.0001, now)
    subGain.gain.linearRampToValueAtTime(0.18, now + 0.08)
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85)

    subOsc.connect(subGain)
    subGain.connect(this.masterGain)
    subOsc.start(now)
    subOsc.stop(now + 0.88)

    // 3. Subtle Underwater Micro-Cavitation Pops (140ms -> 680ms)
    const popFilter = ctx.createBiquadFilter()
    popFilter.type = 'lowpass'
    popFilter.frequency.setValueAtTime(520, now)
    popFilter.Q.setValueAtTime(0.9, now)
    popFilter.connect(this.masterGain)

    const popOffsets = [0.15, 0.24, 0.33, 0.46, 0.59]
    for (const offset of popOffsets) {
      const start = now + offset
      const popOsc = ctx.createOscillator()
      popOsc.type = 'sine'
      popOsc.frequency.setValueAtTime(210, start)
      popOsc.frequency.exponentialRampToValueAtTime(440, start + 0.028)

      const popGain = ctx.createGain()
      popGain.gain.setValueAtTime(0.0001, start)
      popGain.gain.linearRampToValueAtTime(0.035, start + 0.006)
      popGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.028)

      popOsc.connect(popGain)
      popGain.connect(popFilter)
      popOsc.start(start)
      popOsc.stop(start + 0.032)
    }
  }

  /**
   * Darkroom Hydrostatic Glass Detent:
   * Minimum 55ms cooldown; 24ms sine pulse whose pitch scales gently with fill height
   * (240Hz + normalizedLevel * 340Hz, +45Hz upward glide) through a 680Hz low-pass filter.
   */
  public playChamberDetent(normalizedLevel: number) {
    if (!this.enabled) return
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (nowMs - this.lastChamberDetentTs < 55) return
    this.lastChamberDetentTs = nowMs

    const ctx = this.ctx ?? this.ensureAudioGraph()
    if (!ctx || !this.masterGain) return
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }

    const level = Math.max(0, Math.min(1, normalizedLevel))
    const now = ctx.currentTime
    const startHz = 240 + level * 340
    const endHz = startHz + 45

    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(startHz, now)
    osc.frequency.exponentialRampToValueAtTime(endHz, now + 0.02)

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(680, now)
    lp.Q.setValueAtTime(2.2, now)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(0.026, now + 0.003)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024)

    osc.connect(lp)
    lp.connect(gain)
    gain.connect(this.masterGain)

    osc.start(now)
    osc.stop(now + 0.028)
  }

  public teardown() {
    this.stopSweepImmediate()
    this.stopPlungeImmediate()
    this.stopEntryImmediate()
    this.stopCondenseImmediate()
    this.masterGain?.disconnect()
    this.compressor?.disconnect()
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close()
    }
    this.ctx = null
    this.masterGain = null
    this.compressor = null
    this.keyNoiseBuffer = null
    this.pinkNoiseBuffer = null
    this.listeners.clear()
    this.enabled = false
  }
}

export const soundEngine = new SoundEngine()
