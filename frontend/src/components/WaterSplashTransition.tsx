import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { soundEngine } from '../audio/soundEngine'

export interface WaterSplashTransitionProps {
  isTriggered: boolean
  origin?: { x: number; y: number }
  onRevealPeak?: () => void
  onComplete?: () => void
  children?: ReactNode
}

const TRANSITION_DURATION_MS = 950

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

/**
 * Darkroom Organic Water Ripple Shader.
 * - 100% transparent ahead of wavefront & in calm trailing center wake
 * - Angular wobble breaks geometric bullseye symmetry
 * - Directional top-left studio lighting with specular exponent 48.0:
 *   only angled wave slopes catch Fog White (#E8EEF2) & Electric Cobalt (#1442FF) glints
 * - Max alpha clamped ~0.65 strictly on crests, fading smoothly to 0.0 across t = 0.70 -> 1.00
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform float uTime;
uniform float uProgress;
uniform float uWaveRadiusNorm;
uniform float uAspect;
uniform vec2 uOrigin;

float sampleWaveHeight(vec2 p, float R, float t) {
  float d = length(p);
  float ang = atan(p.y, p.x);

  // Break bullseye symmetry with organic angular liquid wobble
  float dWarped =
    d +
    0.014 * sin(ang * 5.0 + t * 4.0) +
    0.008 * cos(ang * 9.0 - t * 3.0);

  // Relative position inside tight moving circular wave band (negative = trailing behind waveFront)
  float distFromFront = dWarped - R;

  // 100% zero outside moving circular band (fades smoothly ahead & behind)
  float bandEnv = exp(-pow((distFromFront + 0.055) / 0.072, 2.0));
  if (bandEnv < 0.002) {
    return 0.0;
  }

  // Primary leading crest + 4 rapidly decaying trailing capillary ripples
  float leadCrest = 0.028 * sin(distFromFront * 52.0 - t * 7.0) * exp(-pow(distFromFront * 24.0, 2.0));
  float cap1 = 0.018 * sin((distFromFront + 0.042) * 86.0 - t * 9.0) * exp(-pow((distFromFront + 0.045) * 18.0, 2.0));
  float cap2 = 0.011 * sin((distFromFront + 0.088) * 124.0 - t * 11.0) * exp(-pow((distFromFront + 0.090) * 15.0, 2.0));
  float cap3 = 0.006 * sin((distFromFront + 0.135) * 160.0 - t * 13.0) * exp(-pow((distFromFront + 0.135) * 13.0, 2.0));

  return (leadCrest + cap1 + cap2 + cap3) * bandEnv;
}

void main() {
  float t = clamp(uProgress, 0.0, 1.0);
  float globalDamp = 1.0 - smoothstep(0.70, 1.0, t);
  if (globalDamp <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec2 p = (vUv - uOrigin) * vec2(uAspect, 1.0);
  float R = uWaveRadiusNorm;

  // Quick reject far outside the moving wave band for 100% clear Dashboard & Verify UI
  float dRaw = length(p);
  if (dRaw > R + 0.12 || dRaw < R - 0.30) {
    fragColor = vec4(0.0);
    return;
  }

  float H = sampleWaveHeight(p, R, t);
  float eps = 0.0025;
  float hX = sampleWaveHeight(p + vec2(eps, 0.0), R, t);
  float hY = sampleWaveHeight(p + vec2(0.0, eps), R, t);

  float dHdx = (hX - H) / eps;
  float dHdy = (hY - H) / eps;
  float slopeMag = length(vec2(dHdx, dHdy));

  if (slopeMag < 0.01) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 N = normalize(vec3(-dHdx, -dHdy, 1.0));

  // Directional top-left studio lighting (zero uniform 360° neon rings)
  vec3 lightDir = normalize(vec3(-0.6, 0.7, 0.8));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);

  // Subtract flat-water baseline so calm water stays completely dark/transparent
  float flatSpec = pow(max(halfVec.z, 0.0), 48.0);
  float specRaw = pow(max(dot(N, halfVec), 0.0), 48.0);
  float spec = max(0.0, specRaw - flatSpec);

  float flatDiff = max(lightDir.z, 0.0);
  float angledDiff = max(0.0, dot(N, lightDir) - flatDiff);

  // ARGUS Darkroom Palette
  vec3 abyssal = vec3(0.02745, 0.05882, 0.09412); // #070F18
  vec3 cobalt = vec3(0.0784, 0.2588, 1.0);        // #1442FF
  vec3 iceCyan = vec3(0.4784, 0.8431, 1.0);       // #7AD7FF
  vec3 fogWhite = vec3(0.9098, 0.9333, 0.9490);   // #E8EEF2
  vec3 vermilion = vec3(1.0, 0.2588, 0.0);        // #FF4200

  float slopeMask = smoothstep(0.04, 0.48, slopeMag);
  float glint = clamp(spec * 2.4, 0.0, 1.0) * slopeMask;
  float cobaltCatch = clamp(angledDiff * 2.1, 0.0, 1.0) * slopeMask;

  // Tiny hint of Rescue Vermilion strictly on the steepest directional crests
  float steepCrest = smoothstep(0.55, 1.35, slopeMag) * glint;

  vec3 waveCol = abyssal * 0.65;
  waveCol += cobalt * (cobaltCatch * 0.85 + glint * 0.35);
  waveCol += iceCyan * (glint * 0.55);
  waveCol += fogWhite * (pow(glint, 1.35) * 0.95);
  waveCol += vermilion * (steepCrest * 0.28);

  // Subtle dark translucent meniscus along the moving ripple slopes, clamped <= 0.65
  float crestAlpha = clamp(glint * 0.65 + cobaltCatch * 0.38 + slopeMask * 0.14, 0.0, 0.65);
  float alpha = crestAlpha * globalDamp;

  // Premultiplied alpha output
  fragColor = vec4(waveCol * alpha, alpha);
}
`

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error('Failed to create WebGL2 shader')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error'
    gl.deleteShader(shader)
    throw new Error(`WebGL2 shader compile failed: ${log}`)
  }
  return shader
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc)
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    throw new Error('Failed to create WebGL2 program')
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Unknown program link error'
    gl.deleteProgram(program)
    throw new Error(`WebGL2 program link failed: ${log}`)
  }
  return program
}

/**
 * Self-contained procedural Web Audio cue:
 * Deep pressurized sub-bass droplet impact (135Hz -> 42Hz over 140ms)
 * layered with a crisp filtered liquid dispersion shimmer (1400Hz -> 480Hz, ~320ms).
 */
function playWaterImpact(): void {
  if (typeof window === 'undefined' || !soundEngine.isEnabled()) return

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtx) return

    const ctx = new AudioCtx()
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore autoplay lock errors cleanly
      })
    }

    const now = ctx.currentTime
    const master = ctx.createGain()
    master.gain.setValueAtTime(0.55, now)
    master.connect(ctx.destination)

    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.setValueAtTime(135, now)
    subOsc.frequency.exponentialRampToValueAtTime(42, now + 0.14)

    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.001, now)
    subGain.gain.linearRampToValueAtTime(0.45, now + 0.008)
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16)

    subOsc.connect(subGain)
    subGain.connect(master)
    subOsc.start(now)
    subOsc.stop(now + 0.18)

    const noiseLen = Math.floor(ctx.sampleRate * 0.36)
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    for (let i = 0; i < noiseLen; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noiseSrc = ctx.createBufferSource()
    noiseSrc.buffer = noiseBuf

    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.setValueAtTime(420, now)

    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.setValueAtTime(2.2, now)
    bp.frequency.setValueAtTime(1400, now)
    bp.frequency.exponentialRampToValueAtTime(480, now + 0.32)

    const noiseGain = ctx.createGain()
    noiseGain.gain.setValueAtTime(0.001, now)
    noiseGain.gain.linearRampToValueAtTime(0.22, now + 0.018)
    noiseGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.33)

    noiseSrc.connect(hp)
    hp.connect(bp)
    bp.connect(noiseGain)
    noiseGain.connect(master)
    noiseSrc.start(now)
    noiseSrc.stop(now + 0.35)

    window.setTimeout(() => {
      try {
        master.disconnect()
        if (ctx.state !== 'closed') {
          void ctx.close()
        }
      } catch {
        // Ignore cleanup errors
      }
    }, 520)
  } catch {
    // Never throw if AudioContext is restricted
  }
}

export function WaterSplashTransition({
  isTriggered,
  origin = { x: 0.5, y: 0.5 },
  onRevealPeak,
  onComplete,
  children,
}: WaterSplashTransitionProps) {
  const [overlayActive, setOverlayActive] = useState(isTriggered)
  const [prevTriggered, setPrevTriggered] = useState(isTriggered)

  if (isTriggered !== prevTriggered) {
    setPrevTriggered(isTriggered)
    if (isTriggered) {
      setOverlayActive(true)
    }
  }

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const revealWrapperRef = useRef<HTMLDivElement | null>(null)
  const originRef = useRef(origin)
  const onRevealPeakRef = useRef(onRevealPeak)
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    originRef.current = origin
    onRevealPeakRef.current = onRevealPeak
    onCompleteRef.current = onComplete
  }, [origin, onRevealPeak, onComplete])

  // Conceal dashboard at circle(0%) immediately at t = 0.0 before first paint
  useLayoutEffect(() => {
    const wrapper = revealWrapperRef.current
    if (!wrapper) return

    if (isTriggered) {
      const oxPct = (clamp(0, originRef.current.x, 1) * 100).toFixed(2)
      const oyPct = (clamp(0, originRef.current.y, 1) * 100).toFixed(2)
      wrapper.style.clipPath = `circle(0% at ${oxPct}% ${oyPct}%)`
      wrapper.style.transform = 'scale(1.02)'
      wrapper.style.opacity = '1'
    } else {
      wrapper.style.clipPath = 'none'
      wrapper.style.transform = 'none'
      wrapper.style.opacity = '1'
    }
  }, [isTriggered])

  useEffect(() => {
    if (!isTriggered) return

    const canvas = canvasRef.current
    const wrapper = revealWrapperRef.current

    // Mount/swap Dashboard underneath immediately at t = 0.0 (zero black screen pause)
    onRevealPeakRef.current?.()

    const finalize = () => {
      if (wrapper) {
        wrapper.style.clipPath = 'none'
        wrapper.style.transform = 'none'
        wrapper.style.opacity = '1'
      }
      setOverlayActive(false)
      onCompleteRef.current?.()
    }

    if (!canvas) {
      finalize()
      return
    }

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })

    if (!gl) {
      finalize()
      return
    }

    let disposed = false
    let rafId = 0

    const program = createProgram(
      gl,
      VERTEX_SHADER_SOURCE,
      FRAGMENT_SHADER_SOURCE
    )
    const vao = gl.createVertexArray()
    const quadBuf = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    const uTimeLoc = gl.getUniformLocation(program, 'uTime')
    const uProgressLoc = gl.getUniformLocation(program, 'uProgress')
    const uWaveRadiusLoc = gl.getUniformLocation(program, 'uWaveRadiusNorm')
    const uAspectLoc = gl.getUniformLocation(program, 'uAspect')
    const uOriginLoc = gl.getUniformLocation(program, 'uOrigin')

    let cssW = Math.max(1, window.innerWidth)
    let cssH = Math.max(1, window.innerHeight)

    const syncSize = () => {
      cssW = Math.max(1, window.innerWidth)
      cssH = Math.max(1, window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.round(cssW * dpr))
      const targetH = Math.max(1, Math.round(cssH * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
    }
    syncSize()

    playWaterImpact()

    const ox = clamp(0, originRef.current.x, 1)
    const oy = clamp(0, originRef.current.y, 1)
    const oxPct = (ox * 100).toFixed(2)
    const oyPct = (oy * 100).toFixed(2)

    const startTs = performance.now()

    const cleanupGpu = () => {
      gl.deleteBuffer(quadBuf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }

    const tick = (now: number) => {
      if (disposed) return
      syncSize()

      const elapsedMs = now - startTs
      const t = clamp(0, elapsedMs / TRANSITION_DURATION_MS, 1)

      // Sweep radius continuously from 0% -> 155% across t = 0.00 -> 0.85
      const revealU = clamp(0, t / 0.85, 1)
      const revealEase = 1 - Math.pow(1 - revealU, 2.4)
      const radiusPct = revealEase * 155

      // CSS circle(P%) reference length = hypot(w, h) / SQRT2; convert to normalized height units for WebGL2
      const cssRefPx = Math.hypot(cssW, cssH) / Math.SQRT2
      const waveRadiusNorm = ((radiusPct / 100) * cssRefPx) / Math.max(1, cssH)

      if (wrapper) {
        if (t >= 0.88) {
          wrapper.style.clipPath = 'none'
        } else {
          wrapper.style.clipPath = `circle(${radiusPct.toFixed(2)}% at ${oxPct}% ${oyPct}%)`
        }

        const scale = 1.02 - revealEase * 0.02
        wrapper.style.transform =
          revealU >= 0.999 ? 'none' : `scale(${scale.toFixed(4)})`
      }

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)

      gl.useProgram(program)
      gl.bindVertexArray(vao)
      gl.uniform1f(uTimeLoc, elapsedMs / 1000)
      gl.uniform1f(uProgressLoc, t)
      gl.uniform1f(uWaveRadiusLoc, waveRadiusNorm)
      gl.uniform1f(uAspectLoc, cssW / Math.max(1, cssH))
      gl.uniform2f(uOriginLoc, ox, 1.0 - oy)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)

      if (t < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        disposed = true
        cleanupGpu()
        finalize()
      }
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      if (!disposed) {
        disposed = true
        cancelAnimationFrame(rafId)
        cleanupGpu()
      }
    }
  }, [isTriggered])

  return (
    <>
      {children !== undefined && (
        <div
          ref={revealWrapperRef}
          className={
            overlayActive
              ? 'fixed inset-0 z-[75] will-change-[clip-path,transform]'
              : 'contents'
          }
        >
          {children}
        </div>
      )}

      {overlayActive && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="fixed inset-0 z-[90] w-full h-full pointer-events-none"
        />
      )}
    </>
  )
}
