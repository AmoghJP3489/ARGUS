import { useEffect, useRef } from 'react'

export interface CausalMetamorphosisCanvasProps {
  phaseRef: React.RefObject<number>
  textBackdropRef: React.RefObject<number>
  tiltRef: React.RefObject<{ x: number; y: number }>
  paused?: boolean
  className?: string
}

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uTilt;
uniform float uPhase;
uniform float uTextBackdrop;

mat3 buildApertureRotation(float ry, float rx, float rz) {
  float cy = cos(ry), sy = sin(ry);
  float cx = cos(rx), sx = sin(rx);
  float cz = cos(rz), sz = sin(rz);

  mat3 mY = mat3(
    cy, 0.0, sy,
    0.0, 1.0, 0.0,
    -sy, 0.0, cy
  );
  mat3 mX = mat3(
    1.0, 0.0, 0.0,
    0.0, cx, -sx,
    0.0, sx, cx
  );
  mat3 mZ = mat3(
    cz, -sz, 0.0,
    sz, cz, 0.0,
    0.0, 0.0, 1.0
  );
  return mZ * mX * mY;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-4), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// 1:1 Act 01 integer-harmonic axial Z ring undulation
float ringWaveZ(float angle) {
  return 0.14 * sin(angle * 2.0 - uTime * 0.65) + 0.06 * cos(angle * 3.0 + uTime * 0.80);
}

// 10 varied blown-glass daughter bubbles dispersing cleanly around perimeter
vec3 bubbleTarget(int i, float t) {
  float fi = float(i);
  float goldenAngle = fi * 2.3999632 + sin(t * 0.22 + fi) * 0.14;
  float radialX = mix(1.36, 2.34, fract(fi * 0.37));
  float radialY = mix(0.76, 1.36, fract(fi * 0.61));
  float depthZ = mix(-0.84, 0.72, fract(fi * 0.43));

  vec3 anchor = vec3(
    cos(goldenAngle) * radialX,
    sin(goldenAngle) * radialY,
    depthZ
  );

  // Beat 4 serene orbital float
  anchor += vec3(
    sin(t * 0.36 + fi * 1.7) * 0.13,
    cos(t * 0.30 + fi * 2.3) * 0.11,
    sin(t * 0.25 + fi * 1.1) * 0.11
  );
  return anchor;
}

float bubbleRadius(int i) {
  float fi = float(i);
  return mix(0.095, 0.265, fract(fi * 0.73 + 0.19));
}

float mapMetamorphosis(vec3 q, float phase) {
  float condenseT = smoothstep(0.24, 0.54, phase);
  float dispT = smoothstep(0.54, 0.84, phase);

  // 1:1 Act 01 elliptical torus ratios easing smoothly to spherical (1.0) during condensation
  vec3 qe = vec3(
    q.x * mix(0.68, 1.0, condenseT),
    q.y * mix(1.16, 1.0, condenseT),
    q.z
  );
  float a = (abs(qe.x) + abs(qe.y) > 1e-5) ? atan(qe.y, qe.x) : 0.0;

  // Stage 1 -> Stage 2: Exact Act 01 aperture major radius (1.14) collapses R -> 0
  float ringFade = 1.0 - condenseT;
  float R =
    (1.14 +
      0.055 * sin(a * 3.0 - uTime * 0.72) +
      0.035 * cos(a * 2.0 + uTime * 0.54)) *
    ringFade;

  qe.z += ringWaveZ(a) * ringFade;

  // Stage 2 -> Stage 3: Tube swells from 0.138 into 0.86 giant sphere, then shrinks away on dispersion
  float sphereShrink = smoothstep(0.28, 0.72, dispT);
  float r =
    mix(0.138, 0.86, pow(condenseT, 0.86)) * (1.0 - sphereShrink) +
    (0.028 * sin(a * 2.0 - uTime * 0.92) + 0.014 * cos(a * 4.0 + uTime * 0.62)) * ringFade;

  // 1:1 Act 01 viscous fold swell + gentle surface-tension condensation wobble
  float foldEnv = 0.35 + 0.65 * pow(max(0.5 + 0.5 * sin(uTime * 0.55 - a * 2.0), 0.0), 2.0);
  float crease = sin(qe.x * 2.2 + qe.y * 1.8 - uTime * 0.82) * cos(qe.z * 2.3 + uTime * 0.60);
  float wobble = sin(condenseT * 3.14159265) * 0.036;

  float sphereFade = 1.0 - smoothstep(0.56, 0.76, dispT);
  float dRing =
    length(vec2(length(qe.xy) - R, qe.z)) -
    r +
    (0.018 * crease * foldEnv + wobble * crease) +
    (1.0 - sphereFade) * 3.5;

  // Exact Act 01 3 satellite droplets pulling inward cleanly into the giant sphere during Beat 2
  float satPull = 1.0 - condenseT;
  float satMask = smoothstep(0.32, 0.02, condenseT);

  float a1 = uTime * 0.42;
  float rD1 = (1.16 + 0.24 * (0.5 + 0.5 * sin(uTime * 0.65))) * satPull;
  vec3 p1 = vec3(
    cos(a1) * rD1,
    sin(a1) * rD1,
    (-ringWaveZ(a1) + 0.06 * sin(uTime * 0.9)) * satPull
  );
  float dDrop1 = length(qe - p1) - 0.092 * satMask;

  float a2 = -uTime * 0.34 + 2.1;
  float rD2 = (1.16 + 0.24 * (0.5 + 0.5 * cos(uTime * 0.58 + 1.1))) * satPull;
  vec3 p2 = vec3(
    cos(a2) * rD2,
    sin(a2) * rD2,
    (-ringWaveZ(a2) + 0.05 * cos(uTime * 0.82 + 1.5)) * satPull
  );
  float dDrop2 = length(qe - p2) - 0.078 * satMask;

  float a3 = uTime * 0.27 + 4.2;
  float rD3 = (1.16 + 0.24 * (0.5 + 0.5 * sin(uTime * 0.51 + 2.4))) * satPull;
  vec3 p3 = vec3(
    cos(a3) * rD3,
    sin(a3) * rD3,
    (-ringWaveZ(a3) + 0.06 * sin(uTime * 0.74 + 3.1)) * satPull
  );
  float dDrop3 = length(qe - p3) - 0.085 * satMask;

  float d = dRing;
  if (satMask > 0.01) {
    float satK = 0.24 * satMask;
    d = smin(d, dDrop1, satK);
    d = smin(d, dDrop2, satK);
    d = smin(d, dDrop3, satK);
  }

  // Beat 3 -> Beat 4: 10 smaller bubbles stretch taut necks & disperse into peripheral orbit
  if (dispT > 0.002) {
    float travel = smoothstep(0.02, 0.90, dispT);
    float radiusGrow = smoothstep(0.0, 0.52, dispT);
    float neckK = mix(0.30, 0.018, smoothstep(0.22, 0.62, dispT));

    for (int i = 0; i < 10; i++) {
      vec3 targetPos = bubbleTarget(i, uTime);
      vec3 pos = targetPos * travel;
      float rFinal = bubbleRadius(i);
      float rDrop = mix(0.08, rFinal, radiusGrow);
      float dDisp = length(q - pos) - rDrop;
      d = smin(d, dDisp, neckK);
    }
  }

  return d * 0.65;
}

vec3 calcApertureNormal(vec3 q, float phase) {
  const float e = 0.0020;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapMetamorphosis(q + k.xyy * e, phase) +
    k.yyx * mapMetamorphosis(q + k.yyx * e, phase) +
    k.yxy * mapMetamorphosis(q + k.yxy * e, phase) +
    k.xxx * mapMetamorphosis(q + k.xxx * e, phase)
  );
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// 1:1 Act 01 Darkroom Studio Softboxes
vec3 sampleGlassStudio(vec3 R) {
  vec3 env = vec3(0.0);

  // Upper-left crisp silver-white crystal softbox
  float topBox = dot(R, normalize(vec3(-0.55, 0.74, 0.38)));
  env += smoothstep(0.82, 0.985, topBox) * vec3(0.91, 0.95, 1.0) * 1.55;
  env += smoothstep(0.68, 0.92, topBox) * vec3(0.078, 0.259, 1.0) * 0.55;

  // Lower-right Maritime Cobalt studio diffuser
  float rightBox = dot(R, normalize(vec3(0.76, -0.42, 0.48)));
  env += smoothstep(0.74, 0.97, rightBox) * vec3(0.078, 0.259, 1.0) * 1.15;
  env += smoothstep(0.90, 0.99, rightBox) * vec3(0.82, 0.91, 1.0) * 0.65;

  // Back-top grazing kicker
  float backRim = dot(R, normalize(vec3(0.32, 0.78, -0.54)));
  env += smoothstep(0.80, 0.98, backRim) * vec3(0.42, 0.64, 1.0) * 0.65;

  return env;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float phase = clamp(uPhase, 0.0, 1.0);

  // Beat 1: Reverse Aperture Pull-Back Entry (revPlunge 1.0 -> 0.0 across uPhase 0.0 -> 0.24)
  float entryT = clamp(phase / 0.24, 0.0, 1.0);
  float revPlunge = 1.0 - entryT;
  float plungeEase = revPlunge * revPlunge * (3.0 - 2.0 * revPlunge);
  float diveCurve = pow(revPlunge, 1.35);
  float whipFlare = sin(revPlunge * 3.14159265);
  float entryFade = smoothstep(0.0, 0.06, phase);

  float dispT = smoothstep(0.54, 0.84, phase);
  float textBackdrop = clamp(uTextBackdrop, 0.0, 1.0);
  float intensity = entryFade * mix(1.0, 0.42, textBackdrop);

  vec3 bg = vec3(0.02745, 0.05882, 0.09412); // Pure #070F18 Abyssal Navy
  vec2 pScreen = (vUv - 0.5) * vec2(aspect, 1.0);
  vec3 ro = vec3(0.0, 0.0, mix(3.75, -0.55, diveCurve));
  vec3 rd = normalize(vec3(pScreen, -1.55));

  float boundR = mix(2.55, 3.70, dispT);
  float bSphere = dot(ro, rd);
  float cSphere = dot(ro, ro) - boundR * boundR;
  float disc = bSphere * bSphere - cSphere;

  vec3 col = bg;

  if (disc >= 0.0 && intensity > 0.002) {
    float sqrtDisc = sqrt(disc);
    float t = max(0.0, -bSphere - sqrtDisc);
    float tEnd = min(7.6, -bSphere + sqrtDisc);

    float tiltDamp = 1.0 - plungeEase * 0.8;
    mat3 apertureRot = buildApertureRotation(
      (sin(uTime * 0.28) * 0.18 + uTilt.x * 0.48) * tiltDamp,
      (cos(uTime * 0.22) * 0.14 - uTilt.y * 0.42) * tiltDamp,
      uTime * 0.06 * (1.0 - dispT * 0.45)
    );
    mat3 apertureInvRot = transpose(apertureRot);

    vec3 roObj = apertureInvRot * ro;
    vec3 rdObj = apertureInvRot * rd;

    float minDist = 1e5;
    float tClosest = t;
    bool hit = false;

    for (int i = 0; i < 48; i++) {
      vec3 posObj = roObj + rdObj * t;
      float d = mapMetamorphosis(posObj, phase);
      if (d < minDist) {
        minDist = d;
        tClosest = t;
      }
      if (d < 0.0014) {
        hit = true;
        break;
      }
      t += d;
      if (t > tEnd) break;
    }

    float px = 1.6 / max(uResolution.y, 1.0);
    float aaOuter = max(px * 2.5, 0.0044);
    float objAlpha = hit ? 1.0 : smoothstep(aaOuter, 0.0014, minDist);

    if (objAlpha > 0.001) {
      float evalT = hit ? t : tClosest;
      vec3 pos1Obj = roObj + rdObj * evalT;
      vec3 N1 = normalize(apertureRot * calcApertureNormal(pos1Obj, phase));
      vec3 V = -rd;
      float NdotV1 = clamp(dot(N1, V), 0.0, 1.0);

      // 1:1 Act 01 trace through hollow interior to find far glass exit wall (14 steps)
      vec3 rdIn = refract(rd, N1, 1.0 / 1.44);
      if (length(rdIn) < 0.001) rdIn = rd;
      vec3 rdInObj = normalize(apertureInvRot * rdIn);

      float tIn = 0.038;
      for (int j = 0; j < 14; j++) {
        float dIn = mapMetamorphosis(pos1Obj + rdInObj * tIn, phase);
        if (dIn > 0.002) break;
        tIn += max(-dIn, 0.018);
        if (tIn > 1.15) break;
      }
      vec3 pos2Obj = pos1Obj + rdInObj * tIn;
      vec3 N2 = normalize(apertureRot * (-calcApertureNormal(pos2Obj, phase)));
      float NdotV2 = clamp(dot(N2, -rdIn), 0.0, 1.0);

      // 1:1 Act 01 steep dielectric Fresnel (F0 = 0.04): crystal-clear belly, crisp walls
      float fresnelOuter = 0.04 + 0.96 * pow(max(1.0 - NdotV1, 0.0), 4.8);
      float fresnelInner = pow(max(1.0 - NdotV2, 0.0), 4.0) * 0.48;
      float edgeWall = pow(max(1.0 - NdotV1, 0.0), 2.4);

      vec3 reflOuter = sampleGlassStudio(reflect(rd, N1));
      vec3 reflInner = sampleGlassStudio(reflect(rdIn, N2));
      vec3 plungeRimFlare = edgeWall * whipFlare * vec3(0.14, 0.42, 1.0) * 0.85;

      // Subtle #FF4200 chromatic optical edge dispersion on steep curves
      vec3 vermilionSpark =
        pow(max(1.0 - NdotV1, 0.0), 4.5) *
        smoothstep(0.45, 0.95, dot(N1, normalize(vec3(0.74, -0.42, 0.50)))) *
        vec3(1.0, 0.259, 0.0) *
        0.42;

      vec3 refractedBg = bg * mix(vec3(1.0), vec3(0.86, 0.92, 1.0), edgeWall * 0.28);

      vec3 glassSpec = acesFilmic(
        (reflInner * fresnelInner * 0.55 +
          reflOuter * fresnelOuter * 1.35 +
          vermilionSpark +
          plungeRimFlare) *
          intensity
      );

      vec3 glassCol = clamp(
        refractedBg * (1.0 - fresnelOuter * 0.35 * intensity) + glassSpec,
        0.0,
        1.0
      );
      col = mix(bg, glassCol, objAlpha * entryFade);
    }
  }

  fragColor = vec4(col, 1.0);
}
`

export function CausalMetamorphosisCanvas({
  phaseRef,
  textBackdropRef,
  tiltRef,
  paused = false,
  className = '',
}: CausalMetamorphosisCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pausedRef = useRef(paused)
  const isVisibleRef = useRef(false)
  const resumeLoopRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    pausedRef.current = paused
    if (!paused && isVisibleRef.current) {
      resumeLoopRef.current?.()
    }
  }, [paused])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) return

    let disposed = false
    let rafId = 0
    let loopRunning = false
    let timeAcc = 0
    let prevTs = performance.now()
    let programReady = false

    const parallelExt = gl.getExtension('KHR_parallel_shader_compile') as {
      COMPLETION_STATUS_KHR: number
    } | null

    const vs = gl.createShader(gl.VERTEX_SHADER)
    const fs = gl.createShader(gl.FRAGMENT_SHADER)
    const program = gl.createProgram()
    if (!vs || !fs || !program) {
      if (vs) gl.deleteShader(vs)
      if (fs) gl.deleteShader(fs)
      if (program) gl.deleteProgram(program)
      return
    }

    gl.shaderSource(vs, VERTEX_SHADER_SOURCE)
    gl.compileShader(vs)
    gl.shaderSource(fs, FRAGMENT_SHADER_SOURCE)
    gl.compileShader(fs)
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)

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

    let uTimeLoc: WebGLUniformLocation | null = null
    let uResLoc: WebGLUniformLocation | null = null
    let uTiltLoc: WebGLUniformLocation | null = null
    let uPhaseLoc: WebGLUniformLocation | null = null
    let uTextBackdropLoc: WebGLUniformLocation | null = null

    const finalizeProgram = (): boolean => {
      if (programReady) return true
      if (
        parallelExt &&
        !gl.getProgramParameter(program, parallelExt.COMPLETION_STATUS_KHR)
      ) {
        return false
      }

      gl.deleteShader(vs)
      gl.deleteShader(fs)

      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log =
          gl.getProgramInfoLog(program) || 'Unknown program link error'
        throw new Error(`WebGL2 program link failed: ${log}`)
      }

      uTimeLoc = gl.getUniformLocation(program, 'uTime')
      uResLoc = gl.getUniformLocation(program, 'uResolution')
      uTiltLoc = gl.getUniformLocation(program, 'uTilt')
      uPhaseLoc = gl.getUniformLocation(program, 'uPhase')
      uTextBackdropLoc = gl.getUniformLocation(program, 'uTextBackdrop')
      programReady = true
      return true
    }

    if (!parallelExt) {
      finalizeProgram()
    }

    const syncSize = () => {
      const parent = canvas.parentElement
      const w = Math.max(1, parent?.clientWidth ?? window.innerWidth)
      const h = Math.max(1, parent?.clientHeight ?? window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.round(w * dpr))
      const targetH = Math.max(1, Math.round(h * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
    }

    const drawFrame = () => {
      gl.viewport(0, 0, canvas.width, canvas.height)
      if (!finalizeProgram()) {
        gl.clearColor(0.02745, 0.05882, 0.09412, 1.0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        return
      }
      gl.useProgram(program)
      gl.bindVertexArray(vao)

      const tilt = tiltRef.current ?? { x: 0, y: 0 }
      const phase = phaseRef.current ?? 0
      const textBackdrop = textBackdropRef.current ?? 0

      gl.uniform1f(uTimeLoc, timeAcc)
      gl.uniform2f(uResLoc, canvas.width, canvas.height)
      gl.uniform2f(uTiltLoc, tilt.x, tilt.y)
      gl.uniform1f(uPhaseLoc, phase)
      gl.uniform1f(uTextBackdropLoc, textBackdrop)

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)
    }

    const renderLoop = (now: number) => {
      if (disposed || pausedRef.current || !isVisibleRef.current) {
        loopRunning = false
        return
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000))
      prevTs = now
      timeAcc += dt

      drawFrame()
      rafId = requestAnimationFrame(renderLoop)
    }

    const ensureLoop = () => {
      if (disposed || pausedRef.current || !isVisibleRef.current || loopRunning) {
        return
      }
      loopRunning = true
      prevTs = performance.now()
      rafId = requestAnimationFrame(renderLoop)
    }

    resumeLoopRef.current = ensureLoop

    const resizeObserver = new ResizeObserver(() => {
      syncSize()
      if (!pausedRef.current && isVisibleRef.current) {
        drawFrame()
      }
    })
    if (canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement)
    }
    syncSize()

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          isVisibleRef.current = entry.isIntersecting
          if (entry.isIntersecting && !pausedRef.current) {
            ensureLoop()
          }
        }
      },
      { rootMargin: '150px' }
    )
    intersectionObserver.observe(canvas)

    return () => {
      disposed = true
      resumeLoopRef.current = null
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      intersectionObserver.disconnect()
      if (!programReady) {
        gl.deleteShader(vs)
        gl.deleteShader(fs)
      }
      gl.deleteBuffer(quadBuf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
    }
  }, [phaseRef, textBackdropRef, tiltRef])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block h-full w-full pointer-events-none ${className}`}
    />
  )
}
