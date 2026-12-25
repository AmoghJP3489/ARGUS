import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { soundEngine } from '../audio/soundEngine'
import {
  WATERLINE_DURATION_MS,
  buildWaterlineClipPath,
  computeWaterlineParams,
} from '../utils/waterlineMath'

export interface WaterSplashTransitionProps {
  prewarm?: boolean
  isTransitioning: boolean
  isDashboardOpen?: boolean
  origin?: { x: number; y: number }
  onOutgoingFrame?: (t: number | null) => void
  onComplete?: () => void
  children?: ReactNode
}

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

/**
 * Underwater Dome-Port Submersion Fragment Shader.
 * 4 physical optical layers in premultiplied alpha:
 * - Layer A: 3D receding dome-port water surface sheet (backY .. frontY)
 * - Layer B: Blown-glass meniscus lip with directional specular & chromatic prism edge
 * - Layer C: 48 procedural 3D ray-sphere hollow blown-glass cavitation bubbles
 * - Layer D: Volumetric subsurface diagonal light shafts (god rays)
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uProgress;
uniform float uBaseY;
uniform float uAmp;
uniform float uPhase;
uniform float uDpr;

const vec3 COL_ABYSS  = vec3(0.027, 0.059, 0.094); // #070F18
const vec3 COL_DEEP   = vec3(0.016, 0.043, 0.110); // #040B1C
const vec3 COL_COBALT = vec3(0.078, 0.259, 1.000); // #1442FF
const vec3 COL_FOG    = vec3(0.910, 0.933, 0.949); // #E8EEF2
const vec3 COL_VERM   = vec3(1.000, 0.259, 0.000); // #FF4200

float evalFrontWave(float x, float baseY, float amp, float phase, out float outSlope) {
  float a1 = x * 4.7 + phase * 0.85;
  float a2 = x * 9.3 - phase * 1.35 + 1.1;
  float a3 = x * 15.8 + phase * 1.95 + 2.4;
  float a4 = x * 26.5 - phase * 2.60;

  float w1 = sin(a1) * 0.48;
  float w2 = sin(a2) * 0.27;
  float w3 = cos(a3) * 0.15;
  float w4 = sin(a4) * 0.10;

  float raw = w1 + w2 + w3 + w4;
  float sharpened = raw - 0.18 * (raw * raw - 0.35);

  float dRawDx =
    4.7 * 0.48 * cos(a1) +
    9.3 * 0.27 * cos(a2) -
    15.8 * 0.15 * sin(a3) +
    26.5 * 0.10 * cos(a4);
  outSlope = amp * dRawDx * (1.0 - 0.36 * raw);

  return baseY + amp * sharpened;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  v += 0.65 * valueNoise(p);
  v += 0.35 * valueNoise(p * 2.13 + vec2(3.7, 1.9));
  return v;
}

vec4 blendOver(vec4 dst, vec3 srcCol, float srcAlpha) {
  float a = clamp(srcAlpha, 0.0, 1.0);
  return vec4(
    dst.rgb * (1.0 - a) + srcCol * a,
    dst.a * (1.0 - a) + a
  );
}

void main() {
  float t = clamp(uProgress, 0.0, 1.0);
  if (t <= 0.0001 || uResolution.x <= 0.0 || uResolution.y <= 0.0) {
    fragColor = vec4(0.0);
    return;
  }

  float globalFadeIn = smoothstep(0.0, 0.04, t);
  float globalCalmOut = 1.0 - smoothstep(0.76, 1.00, t);
  float globalAlpha = globalFadeIn * globalCalmOut;
  if (globalAlpha <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec2 uv = gl_FragCoord.xy / uResolution;
  float yTop = 1.0 - uv.y;
  vec2 px = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);

  float slope = 0.0;
  float frontY = evalFrontWave(uv.x, uBaseY, uAmp, uPhase, slope);
  float signedDist = yTop - frontY;

  float surfaceThickness =
    0.048 +
    0.038 * sin(min(1.0, t / 0.85) * 3.14159265) +
    0.012 * sin(uv.x * 6.2 - uPhase * 0.9);
  float backY = frontY - surfaceThickness;

  vec3 L = normalize(vec3(-0.42, 0.76, 0.50));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  vec4 accum = vec4(0.0);

  // =========================================================================
  // LAYER A: 3D DOME-PORT WATER SURFACE SHEET (backY <= yTop <= frontY)
  // =========================================================================
  if (yTop >= backY && yTop <= frontY) {
    float vSurf = clamp((yTop - backY) / max(0.001, surfaceThickness), 0.0, 1.0);
    vec2 fbmUv = vec2(uv.x * 9.0 + uPhase * 0.25, vSurf * 3.5 - uPhase * 0.4);

    float n0 = fbm2(fbmUv);
    float nx = fbm2(fbmUv + vec2(0.08, 0.0));
    float ny = fbm2(fbmUv + vec2(0.0, 0.08));
    vec2 gradFbm = vec2(nx - n0, ny - n0) / 0.08;

    vec3 Nsurf = normalize(
      vec3(-slope * 0.75 + gradFbm.x * 0.42, 0.52 + gradFbm.y * 0.34, 0.78)
    );
    float fresnel =
      0.04 + 0.96 * pow(1.0 - clamp(dot(Nsurf, V), 0.0, 1.0), 4.0);
    float surfSpec = pow(max(dot(Nsurf, H), 0.0), 54.0);

    vec3 surfCol = mix(COL_DEEP, COL_COBALT * 0.55, clamp(0.18 + fresnel * 0.82, 0.0, 1.0));
    surfCol += COL_FOG * (surfSpec * 0.85);

    float farFeather = smoothstep(0.0, 0.22, vSurf);
    float nearEdge = smoothstep(1.0, 0.96, vSurf * 0.98);
    float surfAlpha = clamp((0.18 + fresnel * 0.30 + surfSpec * 0.24) * farFeather * nearEdge, 0.0, 0.52);

    accum = blendOver(accum, surfCol, surfAlpha);
  }

  // =========================================================================
  // LAYER D: VOLUMETRIC SUBSURFACE GOD RAYS (depth = yTop - frontY > 0.0)
  // =========================================================================
  if (signedDist > 0.0) {
    float depth = signedDist;
    float rayCoord = uv.x + depth * 0.30;

    float r1 = pow(max(0.0, sin(rayCoord * 14.0 + uPhase * 0.35) * cos(rayCoord * 6.5 - uPhase * 0.22)), 2.5);
    float r2 = pow(max(0.0, sin(rayCoord * 21.5 - uPhase * 0.28 + 1.1) * cos(rayCoord * 9.2 + uPhase * 0.18)), 2.5);
    float r3 = pow(max(0.0, sin(rayCoord * 10.2 + uPhase * 0.20 + 2.3) * cos(rayCoord * 4.8 - uPhase * 0.15)), 2.5);
    float r4 = pow(max(0.0, sin(rayCoord * 27.0 + uPhase * 0.41 + 0.7) * cos(rayCoord * 12.1 + uPhase * 0.31)), 2.5);
    float r5 = pow(max(0.0, sin(rayCoord * 17.3 - uPhase * 0.19 + 3.1) * cos(rayCoord * 7.7 - uPhase * 0.26)), 2.5);

    float shaft = clamp((r1 * 0.34 + r2 * 0.24 + r3 * 0.20 + r4 * 0.12 + r5 * 0.10) * 1.65, 0.0, 1.0);
    float atten = exp(-depth * 4.2) * smoothstep(0.0, 0.045, depth);
    float rayFade = 1.0 - smoothstep(0.58, 0.94, t);
    float rayAlpha = clamp(shaft * atten * rayFade * 0.13, 0.0, 0.13);

    if (rayAlpha > 0.001) {
      vec3 rayCol = mix(COL_COBALT, COL_FOG, 0.35);
      accum = blendOver(accum, rayCol, rayAlpha);
    }
  }

  // =========================================================================
  // LAYER C: 48 3D RAY-SPHERE BLOWN-GLASS CAVITATION BUBBLES
  // =========================================================================
  if (yTop > frontY - 0.015) {
    float bubbleFadeOut = 1.0 - smoothstep(0.70, 1.00, t);
    if (bubbleFadeOut > 0.002) {
      vec3 causticBounceDir = normalize(vec3(0.5, -0.65, 0.4));
      float plungeArc = sin(min(1.0, t / 0.85) * 3.14159265);

      for (int i = 0; i < 48; i++) {
        vec4 h = fract(
          sin(float(i) * vec4(127.1, 311.7, 74.7, 269.5)) * 43758.5453
        );
        float layer = mod(float(i), 3.0);
        float parallax = 0.75 + layer * 0.22;
        float rPx = mix(3.0, 17.5, pow(h.x, 2.2)) * uDpr;

        float bx = (0.04 + 0.92 * h.y) * uResolution.x;
        bx +=
          sin(t * (7.0 + h.z * 6.0) + h.w * 6.2831853) *
          (10.0 + 18.0 * h.x) *
          uDpr;

        float bSlopeUnused = 0.0;
        float frontYAtBx = evalFrontWave(
          clamp(bx / uResolution.x, 0.0, 1.0),
          uBaseY,
          uAmp,
          uPhase,
          bSlopeUnused
        );

        float lag = (0.02 + 0.34 * h.z) * (0.4 + 0.6 * plungeArc);
        float rise = t * t * (65.0 + 120.0 * h.x) * parallax * uDpr;
        float by = (frontYAtBx + lag) * uResolution.y - rise;

        // Keep bubbles submerged beneath/at the moving breach
        if (by < frontYAtBx * uResolution.y - rPx * 0.35) continue;

        vec2 dPx = px - vec2(bx, by);
        if (abs(dPx.x) > rPx || abs(dPx.y) > rPx) continue;

        float r2 = dot(dPx, dPx) / (rPx * rPx);
        if (r2 >= 1.0) continue;

        float nz = sqrt(1.0 - r2);
        vec3 Nb = normalize(vec3(dPx.x / rPx, -dPx.y / rPx, nz));

        float fres = pow(1.0 - nz, 2.8);
        float bSpec = pow(max(dot(Nb, H), 0.0), 64.0);
        float bCaustic = pow(max(dot(Nb, causticBounceDir), 0.0), 6.0) * fres;
        float edgeAA = smoothstep(1.0, 0.82, sqrt(r2));

        // Hollow obsidian glass center + luminous cobalt/fog-white blown-glass rim
        vec3 bRimCol =
          COL_COBALT * (0.75 * fres + 0.45 * bCaustic) +
          COL_FOG * (0.35 * fres + 1.15 * bSpec);
        float bRimAlpha = clamp(0.04 + fres * 0.72 + bSpec * 0.85, 0.0, 0.92);
        vec3 bCol = mix(COL_ABYSS, bRimCol, clamp(fres * 1.15 + bSpec, 0.0, 1.0));

        float bAlpha = bRimAlpha * edgeAA * bubbleFadeOut * (0.68 + 0.16 * layer);
        accum = blendOver(accum, bCol, bAlpha);
      }
    }
  }

  // =========================================================================
  // LAYER B: BLOWN-GLASS MENISCUS LIP (PIXEL-LOCKED TO yTop == frontY)
  // =========================================================================
  if (signedDist > -0.015 && signedDist < 0.095) {
    // Subsurface meniscus contact shadow (0.0 < signedDist < 0.09)
    if (signedDist > 0.0 && signedDist < 0.09) {
      float subShadow =
        exp(-signedDist * 28.0) *
        smoothstep(0.0, 0.004, signedDist) *
        smoothstep(0.09, 0.05, signedDist) *
        0.38;
      accum = blendOver(accum, COL_DEEP, subShadow);
    }

    float halfWidth = 0.011;
    if (abs(signedDist) <= halfWidth * 1.4) {
      float uLip = clamp(signedDist / halfWidth, -1.0, 1.0);
      vec3 Nlip = normalize(
        vec3(-slope * 0.65, -uLip * 0.85, sqrt(max(0.05, 1.0 - uLip * uLip)))
      );
      float spec = pow(max(dot(Nlip, H), 0.0), 84.0);
      float rimEnvelope = exp(-abs(signedDist) * 185.0);
      float highSlope = smoothstep(0.06, 0.15, abs(slope));

      // Chromatic prism edge: Vermilion (+0.0022), Cobalt (-0.0032), Fog White core (0.0)
      float cobaltAlpha =
        clamp(0.65 * exp(-abs(signedDist - 0.0032) * 145.0), 0.0, 0.72);
      float vermAlpha =
        clamp(0.22 * exp(-abs(signedDist + 0.0022) * 240.0) * rimEnvelope * highSlope, 0.0, 0.24);
      float fogAlpha =
        clamp((0.45 + 0.95 * spec) * exp(-abs(signedDist) * 260.0), 0.0, 0.96);

      accum = blendOver(accum, COL_COBALT, cobaltAlpha);
      accum = blendOver(accum, COL_VERM, vermAlpha);
      accum = blendOver(accum, COL_FOG, fogAlpha);
    }
  }

  fragColor = vec4(accum.rgb * globalAlpha, accum.a * globalAlpha);
}
`

interface GpuResources {
  gl: WebGL2RenderingContext
  program: WebGLProgram
  vao: WebGLVertexArrayObject | null
  quadBuf: WebGLBuffer | null
  uResolutionLoc: WebGLUniformLocation | null
  uTimeLoc: WebGLUniformLocation | null
  uProgressLoc: WebGLUniformLocation | null
  uBaseYLoc: WebGLUniformLocation | null
  uAmpLoc: WebGLUniformLocation | null
  uPhaseLoc: WebGLUniformLocation | null
  uDprLoc: WebGLUniformLocation | null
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

export function WaterSplashTransition({
  prewarm = false,
  isTransitioning,
  isDashboardOpen = false,
  onOutgoingFrame,
  onComplete,
  children,
}: WaterSplashTransitionProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const clipWrapperRef = useRef<HTMLDivElement | null>(null)
  const dashboardWrapperRef = useRef<HTMLDivElement | null>(null)
  const clipPathRef = useRef<SVGPathElement | null>(null)
  const dispMapRef = useRef<SVGFEDisplacementMapElement | null>(null)
  const gpuRef = useRef<GpuResources | null>(null)
  const onOutgoingFrameRef = useRef(onOutgoingFrame)
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onOutgoingFrameRef.current = onOutgoingFrame
    onCompleteRef.current = onComplete
  }, [onOutgoingFrame, onComplete])

  const shouldMountCanvas = prewarm || isTransitioning

  // Pre-warm WebGL2 context, vertex buffer & compiled shader while dormant on Verify Entity
  useEffect(() => {
    if (!shouldMountCanvas) return
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) {
      gpuRef.current = null
      return
    }

    const cssW = Math.max(1, window.innerWidth)
    const cssH = Math.max(1, window.innerHeight)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(cssW * dpr))
    canvas.height = Math.max(1, Math.round(cssH * dpr))

    let program: WebGLProgram
    try {
      program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE)
    } catch {
      gpuRef.current = null
      return
    }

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

    const resources: GpuResources = {
      gl,
      program,
      vao,
      quadBuf,
      uResolutionLoc: gl.getUniformLocation(program, 'uResolution'),
      uTimeLoc: gl.getUniformLocation(program, 'uTime'),
      uProgressLoc: gl.getUniformLocation(program, 'uProgress'),
      uBaseYLoc: gl.getUniformLocation(program, 'uBaseY'),
      uAmpLoc: gl.getUniformLocation(program, 'uAmp'),
      uPhaseLoc: gl.getUniformLocation(program, 'uPhase'),
      uDprLoc: gl.getUniformLocation(program, 'uDpr'),
    }

    // Dormant pipeline warmup pass (zero-alpha clear + 1 no-op draw)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(program)
    gl.bindVertexArray(vao)
    gl.uniform2f(resources.uResolutionLoc, canvas.width, canvas.height)
    gl.uniform1f(resources.uTimeLoc, 0)
    gl.uniform1f(resources.uProgressLoc, 0)
    gl.uniform1f(resources.uBaseYLoc, 1.1)
    gl.uniform1f(resources.uAmpLoc, 0)
    gl.uniform1f(resources.uPhaseLoc, 0)
    gl.uniform1f(resources.uDprLoc, dpr)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)

    gpuRef.current = resources

    return () => {
      if (gpuRef.current === resources) {
        gpuRef.current = null
        gl.deleteBuffer(quadBuf)
        gl.deleteVertexArray(vao)
        gl.deleteProgram(program)
      }
    }
  }, [shouldMountCanvas])

  // Conceal Dashboard below bottom edge & set initial refraction state before paint
  useLayoutEffect(() => {
    const clipWrapper = clipWrapperRef.current
    const dashWrapper = dashboardWrapperRef.current
    const pathEl = clipPathRef.current
    const dispMapEl = dispMapRef.current

    if (isTransitioning) {
      if (pathEl) {
        pathEl.setAttribute('d', buildWaterlineClipPath(1.1, 0, 0))
      }
      if (dispMapEl) {
        dispMapEl.setAttribute('scale', '0')
      }
      if (clipWrapper) {
        clipWrapper.style.clipPath = 'url(#argus-waterline-clip)'
        clipWrapper.style.willChange = 'clip-path'
      }
      if (dashWrapper) {
        dashWrapper.style.transform = 'translate3d(0, 52.00px, 0) scale(1.0320)'
        dashWrapper.style.filter = 'blur(4.50px)'
        dashWrapper.style.willChange = 'transform, filter'
      }
      onOutgoingFrameRef.current?.(0)
    } else {
      if (clipWrapper) {
        clipWrapper.style.clipPath = 'none'
        clipWrapper.style.willChange = 'auto'
      }
      if (dashWrapper) {
        dashWrapper.style.transform = 'none'
        dashWrapper.style.filter = 'none'
        dashWrapper.style.willChange = 'auto'
      }
      if (dispMapEl) {
        dispMapEl.setAttribute('scale', '0')
      }
      onOutgoingFrameRef.current?.(null)
    }
  }, [isTransitioning])

  // Two-frame mount barrier + delta-clamped 1550ms dome-port submersion clock
  useEffect(() => {
    if (!isTransitioning) return

    const canvas = canvasRef.current
    const clipWrapper = clipWrapperRef.current
    const dashWrapper = dashboardWrapperRef.current
    const pathEl = clipPathRef.current
    const dispMapEl = dispMapRef.current

    let disposed = false
    let rafId = 0
    let lastTime = 0
    let elapsed = 0

    const finalize = () => {
      if (clipWrapper) {
        clipWrapper.style.clipPath = 'none'
        clipWrapper.style.willChange = 'auto'
      }
      if (dashWrapper) {
        dashWrapper.style.transform = 'none'
        dashWrapper.style.filter = 'none'
        dashWrapper.style.willChange = 'auto'
      }
      if (dispMapEl) {
        dispMapEl.setAttribute('scale', '0')
      }
      if (canvas) {
        canvas.style.opacity = '0'
      }
      onOutgoingFrameRef.current?.(null)

      const gpu = gpuRef.current
      if (gpu) {
        gpuRef.current = null
        gpu.gl.deleteBuffer(gpu.quadBuf)
        gpu.gl.deleteVertexArray(gpu.vao)
        gpu.gl.deleteProgram(gpu.program)
        gpu.gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
      onCompleteRef.current?.()
    }

    const renderFrame = (elapsedMs: number) => {
      const t = Math.min(1, elapsedMs / WATERLINE_DURATION_MS)
      const { baseY, amp, phase } = computeWaterlineParams(t)

      // 1. Outgoing Verify Entity (z-10) camera-sink parallax
      onOutgoingFrameRef.current?.(t)

      // 2. Incoming Intelligence Console (z-20): SVG clipPath + buoyant settle + liquid refraction
      if (clipWrapper) {
        if (baseY < -0.06 || t >= 0.78) {
          clipWrapper.style.clipPath = 'none'
        } else {
          if (pathEl) {
            pathEl.setAttribute('d', buildWaterlineClipPath(baseY, amp, phase))
          }
          clipWrapper.style.clipPath = 'url(#argus-waterline-clip)'
        }
      }

      if (dashWrapper) {
        const settle = 1 - Math.pow(1 - t, 2.8)
        const ty = (1 - settle) * 52
        const scale = 1 + (1 - settle) * 0.032

        dashWrapper.style.transform =
          ty <= 0.02 && scale <= 1.0002
            ? 'none'
            : `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`

        const dispScale =
          t <= 0.25
            ? 24 * (t / 0.25)
            : t >= 0.86
              ? 0
              : 24 * Math.pow(Math.max(0, 1 - (t - 0.25) / 0.61), 2.1)

        const blurPx = 4.5 * Math.pow(1 - Math.min(1, t / 0.8), 2.0)

        if (dispMapEl) {
          dispMapEl.setAttribute('scale', dispScale.toFixed(2))
        }

        if (dispScale > 0.35) {
          dashWrapper.style.filter = `url(#argus-underwater-refract) blur(${blurPx.toFixed(2)}px)`
        } else {
          dashWrapper.style.filter = 'none'
        }
      }

      // 3. Top Layer (z-30): 4-Layer Dome-Port WebGL2 Shader
      const gpu = gpuRef.current
      if (gpu && canvas) {
        const cssW = Math.max(1, window.innerWidth)
        const cssH = Math.max(1, window.innerHeight)
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const targetW = Math.max(1, Math.round(cssW * dpr))
        const targetH = Math.max(1, Math.round(cssH * dpr))
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }

        const { gl } = gpu
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)

        gl.useProgram(gpu.program)
        gl.bindVertexArray(gpu.vao)
        gl.uniform2f(gpu.uResolutionLoc, canvas.width, canvas.height)
        gl.uniform1f(gpu.uTimeLoc, elapsedMs / 1000)
        gl.uniform1f(gpu.uProgressLoc, t)
        gl.uniform1f(gpu.uBaseYLoc, baseY)
        gl.uniform1f(gpu.uAmpLoc, amp)
        gl.uniform1f(gpu.uPhaseLoc, phase)
        gl.uniform1f(gpu.uDprLoc, dpr)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.bindVertexArray(null)
      }

      return t
    }

    const tick = (now: number) => {
      if (disposed) return

      const dt = Math.min(Math.max(0, now - lastTime), 32)
      lastTime = now
      elapsed += dt

      const t = renderFrame(elapsed)
      if (t < 1.0) {
        rafId = requestAnimationFrame(tick)
      } else {
        cancelAnimationFrame(rafId)
        disposed = true
        finalize()
      }
    }

    // Two-frame mount barrier: wait for Dashboard commit + paint before Frame 1 starts
    rafId = requestAnimationFrame(() => {
      if (disposed) return
      rafId = requestAnimationFrame((startNow) => {
        if (disposed) return
        lastTime = startNow
        elapsed = 0
        if (canvas) {
          canvas.style.opacity = '1'
        }
        soundEngine.playSubmersionAudio()
        renderFrame(0)
        rafId = requestAnimationFrame(tick)
      })
    })

    return () => {
      if (!disposed) {
        disposed = true
        cancelAnimationFrame(rafId)
      }
    }
  }, [isTransitioning])

  const layerActive = isTransitioning || isDashboardOpen

  return (
    <>
      <svg
        aria-hidden="true"
        className="fixed w-0 h-0 pointer-events-none overflow-hidden"
      >
        <defs>
          <clipPath id="argus-waterline-clip" clipPathUnits="objectBoundingBox">
            <path ref={clipPathRef} d="M 0,1 L 1,1 Z" />
          </clipPath>
          <filter
            id="argus-underwater-refract"
            x="-4%"
            y="-4%"
            width="108%"
            height="108%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.011 0.024"
              numOctaves={1}
              seed={7}
              result="noise"
            />
            <feDisplacementMap
              ref={dispMapRef}
              in="SourceGraphic"
              in2="noise"
              scale="0"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {children !== undefined && (
        <div
          ref={clipWrapperRef}
          className={
            isTransitioning
              ? 'fixed inset-0 z-20 pointer-events-none will-change-[clip-path]'
              : layerActive
                ? 'fixed inset-0 z-20 pointer-events-auto'
                : 'contents'
          }
        >
          <div
            ref={dashboardWrapperRef}
            className={
              isTransitioning
                ? 'w-full h-full will-change-[transform,filter]'
                : layerActive
                  ? 'w-full h-full'
                  : 'contents'
            }
          >
            {children}
          </div>
        </div>
      )}

      {shouldMountCanvas && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          style={{ opacity: 0 }}
          className="fixed inset-0 z-30 w-full h-full pointer-events-none"
        />
      )}
    </>
  )
}
