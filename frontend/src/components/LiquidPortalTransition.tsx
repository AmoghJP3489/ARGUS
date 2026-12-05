import { useEffect, useRef } from 'react'
import { soundEngine } from '../audio/soundEngine'

export interface LiquidPortalTransitionProps {
  active: boolean
  onProgress?: (progress: number, clipPolygon: string) => void
  onComplete: () => void
}

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

/**
 * Shared wave-front curve (matches JS computeWaveClipPolygon pixel-for-pixel).
 */
function waveFrontX(yCss: number, p: number): number {
  const base = -0.14 + p * 1.46
  const crest =
    0.042 * Math.sin(yCss * 7.5 - p * 9.0) +
    0.022 * Math.cos(yCss * 13.5 + p * 6.0)
  return base + crest
}

function computeWaveClipPolygon(p: number): string {
  const steps = 16
  const pts: string[] = ['0% 100%', '0% 0%']
  for (let i = 0; i <= steps; i++) {
    const y = i / steps
    const xPct = Math.max(0, Math.min(100, waveFrontX(y, p) * 100))
    pts.push(`${xPct.toFixed(2)}% ${(y * 100).toFixed(1)}%`)
  }
  return `polygon(${pts.join(', ')})`
}

/**
 * Full-Viewport WebGL2 Left-to-Right Traveling Liquid Wave Transition.
 * Matches ARGUS palette strictly:
 * - Abyssal Navy (#070F18) liquid body
 * - Electric Cobalt (#1442FF) & Cryo Ice (#7AA7FF) specular wave crests
 * - Subtle Rescue Vermilion (#FF4200) optical dispersion along the leading crest
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform float uProgress;
uniform float uTime;
uniform vec2 uResolution;

float waveFrontX(float yCss, float p) {
  float base = -0.14 + p * 1.46;
  float crest =
    0.042 * sin(yCss * 7.5 - p * 9.0) +
    0.022 * cos(yCss * 13.5 + p * 6.0);
  return base + crest;
}

float waveHeight(vec2 uv, float p, float t) {
  float cssY = 1.0 - uv.y;
  float front = waveFrontX(cssY, p);
  float dx = uv.x - front; // <= 0 behind front, > 0 ahead of front

  if (dx > 0.04 || dx < -0.46) {
    return 0.0;
  }

  // Envelope: peaks sharply right behind the leading wave edge, tapers smoothly in wake
  float leadFade = 1.0 - smoothstep(-0.02, 0.02, dx);
  float wakeFade = smoothstep(-0.44, -0.08, dx);
  float env = leadFade * wakeFade;

  // Multi-harmonic traveling water waves marching left -> right
  float phase1 = dx * 32.0 - t * 6.5 + sin(cssY * 7.0 + t * 2.2) * 0.9;
  float phase2 = dx * 58.0 - t * 9.0 + cos(cssY * 12.0 - t * 3.1) * 0.7;
  float phase3 = dx * 92.0 - t * 12.0 + sin(cssY * 19.0 + t * 4.0) * 0.5;

  float h =
    0.58 * sin(phase1) +
    0.28 * cos(phase2) +
    0.14 * sin(phase3);

  return h * env;
}

vec3 sampleStudioEnv(vec3 R) {
  vec3 env = vec3(0.0);

  // Upper-left silver-ice softbox (1:1 ARGUS studio lighting)
  float topBox = dot(R, normalize(vec3(-0.55, 0.74, 0.38)));
  env += smoothstep(0.76, 0.985, topBox) * vec3(0.91, 0.95, 1.0) * 1.5;
  env += smoothstep(0.56, 0.90, topBox) * vec3(0.078, 0.259, 1.0) * 0.62;

  // Lower-right Electric Cobalt diffuser
  float rightBox = dot(R, normalize(vec3(0.76, -0.42, 0.48)));
  env += smoothstep(0.68, 0.96, rightBox) * vec3(0.078, 0.259, 1.0) * 1.2;
  env += smoothstep(0.88, 0.99, rightBox) * vec3(0.82, 0.91, 1.0) * 0.65;

  return env;
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float prog = clamp(uProgress, 0.0, 1.0);
  float cssY = 1.0 - vUv.y;
  float front = waveFrontX(cssY, prog);
  float dx = vUv.x - front;

  // Outside active traveling wave band -> pure transparent
  if (dx > 0.025 || dx < -0.45) {
    fragColor = vec4(0.0);
    return;
  }

  vec2 eps = vec2(2.5 / max(uResolution.x, 1.0), 2.5 / max(uResolution.y, 1.0));
  float hL = waveHeight(vUv - vec2(eps.x, 0.0), prog, uTime);
  float hR = waveHeight(vUv + vec2(eps.x, 0.0), prog, uTime);
  float hD = waveHeight(vUv - vec2(0.0, eps.y), prog, uTime);
  float hU = waveHeight(vUv + vec2(0.0, eps.y), prog, uTime);

  vec3 N = normalize(vec3((hL - hR) * 1.85, (hD - hU) * 1.35, 0.22));
  vec3 V = vec3(0.0, 0.0, 1.0);
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 3.6);

  vec3 R = reflect(-V, N);
  vec3 studio = sampleStudioEnv(R);

  // Exact ARGUS palette: Abyssal Navy + Electric Cobalt + Cryo Ice + subtle Rescue Vermilion spark
  vec3 abyssal = vec3(0.02745, 0.05882, 0.09412); // #070F18
  vec3 cobalt = vec3(0.0784, 0.2588, 1.0);           // #1442FF
  vec3 cryoIce = vec3(0.478, 0.655, 1.0);            // #7AA7FF
  vec3 vermilion = vec3(1.0, 0.2588, 0.0);           // #FF4200

  // Leading crest glow right along dx = 0
  float leadingCrest = exp(-pow((dx + 0.012) * 32.0, 2.0));
  float secondaryCrest = exp(-pow((dx + 0.085) * 22.0, 2.0)) * 0.65;
  float wakeCrest = exp(-pow((dx + 0.18) * 16.0, 2.0)) * 0.35;

  float crestLight = leadingCrest + secondaryCrest + wakeCrest;
  float vermilionSpark =
    leadingCrest *
    pow(max(dot(N.xy, vec2(0.75, -0.45)), 0.0), 2.2) *
    0.65;

  vec3 spec = acesFilmic(
    studio * fresnel * 1.35 +
    cobalt * crestLight * 0.62 +
    cryoIce * leadingCrest * 0.45 +
    vermilion * vermilionSpark
  );

  vec3 col = abyssal + spec;

  // Opaque liquid seam bridging Verification -> Dashboard, tapering softly into wake
  float leadAlpha = 1.0 - smoothstep(-0.008, 0.018, dx);
  float wakeAlpha = smoothstep(-0.42, -0.07, dx);
  float alpha = clamp(leadAlpha * wakeAlpha * (0.94 * leadingCrest + 0.86 * wakeAlpha), 0.0, 1.0);

  fragColor = vec4(col, alpha);
}
`

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('Failed to create WebGL2 shader')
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

export function LiquidPortalTransition({
  active,
  onProgress,
  onComplete,
}: LiquidPortalTransitionProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const onProgressRef = useRef(onProgress)
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onProgressRef.current = onProgress
    onCompleteRef.current = onComplete
  }, [onProgress, onComplete])

  useEffect(() => {
    if (!active) return

    const canvas = canvasRef.current
    if (!canvas) {
      onProgressRef.current?.(1, 'none')
      onCompleteRef.current()
      return
    }

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })

    if (!gl) {
      onProgressRef.current?.(1, 'none')
      onCompleteRef.current()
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

    const uProgressLoc = gl.getUniformLocation(program, 'uProgress')
    const uTimeLoc = gl.getUniformLocation(program, 'uTime')
    const uResLoc = gl.getUniformLocation(program, 'uResolution')

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.round(window.innerWidth * dpr))
      const h = Math.max(1, Math.round(window.innerHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
    }
    syncSize()

    const durationMs = 1550
    soundEngine.playWaveSweep(durationMs / 1000)

    const startTs = performance.now()
    let lockPinged = false

    const tick = (now: number) => {
      if (disposed) return
      syncSize()

      const raw = Math.min(1, Math.max(0, (now - startTs) / durationMs))
      // Smooth sine-in-out momentum as the wave sweeps left -> right
      const prog = -(Math.cos(Math.PI * raw) - 1) / 2

      if (raw >= 0.84 && !lockPinged) {
        lockPinged = true
        soundEngine.playLockPing()
      }

      onProgressRef.current?.(prog, computeWaveClipPolygon(prog))

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

      gl.useProgram(program)
      gl.bindVertexArray(vao)
      gl.uniform1f(uProgressLoc, prog)
      gl.uniform1f(uTimeLoc, (now - startTs) / 1000)
      gl.uniform2f(uResLoc, canvas.width, canvas.height)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)

      if (raw < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        onProgressRef.current?.(1, 'none')
        onCompleteRef.current()
      }
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      gl.deleteBuffer(quadBuf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
    }
  }, [active])

  if (!active) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[90] w-full h-full pointer-events-none"
    />
  )
}
