import { useEffect, useRef } from 'react'
import { renderHeroLayers } from '../canvas/heroTextures'

export interface LiquidRevealHeroProps {
  introComplete?: boolean
  paused?: boolean
  scrollSurgeRef?: React.RefObject<number>
  featureSwapRef?: React.RefObject<number>
  plungeRef?: React.RefObject<number>
  onReplayIntro?: () => void
  onEnterConsole?: () => void
}

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

const TRAIL_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevTrail;
uniform vec2 uTexelSize;
uniform vec2 uMouse;
uniform vec2 uPrevMouse;
uniform float uAspect;
uniform float uRadius;
uniform float uVelocity;
uniform float uActiveWeight;
uniform float uDecayBase;
uniform float uDt;
uniform float uUseQuantizedFallback;

void main() {
  vec2 offset = uTexelSize * 1.25;
  float c = texture(uPrevTrail, vUv).r;
  float n = texture(uPrevTrail, vUv + vec2(0.0, offset.y)).r;
  float s = texture(uPrevTrail, vUv - vec2(0.0, offset.y)).r;
  float e = texture(uPrevTrail, vUv + vec2(offset.x, 0.0)).r;
  float w = texture(uPrevTrail, vUv - vec2(offset.x, 0.0)).r;
  float diffused = c * 0.58 + (n + s + e + w) * 0.105;

  float decay = pow(uDecayBase, clamp(uDt * 60.0, 0.2, 3.0));
  float trail = max(0.0, diffused * decay - uUseQuantizedFallback * 0.003);

  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec2 a = vec2(uPrevMouse.x * uAspect, uPrevMouse.y);
  vec2 b = vec2(uMouse.x * uAspect, uMouse.y);
  vec2 pa = p - a;
  vec2 ba = b - a;
  float baLenSq = dot(ba, ba);
  float h = baLenSq > 1e-7 ? clamp(dot(pa, ba) / baLenSq, 0.0, 1.0) : 0.0;
  float distCursor = length(pa - ba * h);

  float activeRadius = uRadius * mix(1.0, 1.35, clamp(uVelocity, 0.0, 1.0));
  float stamp = smoothstep(activeRadius, activeRadius * 0.16, distCursor) * uActiveWeight;

  trail = clamp(max(trail, stamp), 0.0, 1.0);
  fragColor = vec4(trail, 0.0, 0.0, 1.0);
}
`

const COMPOSITE_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uLayerA;
uniform sampler2D uLayerB;
uniform sampler2D uLayerFeatures;
uniform sampler2D uTrail;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uTilt;
uniform vec3 uCursorPull;
uniform float uFeatureSwap;
uniform float uMaskLineUvY;
uniform float uWordmarkHeightUv;
uniform float uMaskHalfWidthUv;
uniform float uPlunge;

vec3 mod289(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec2 mod289(vec2 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec3 permute(vec3 x) {
  return mod289(((x * 34.0) + 1.0) * x);
}

float snoise(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;

  i = mod289(i);
  vec3 p = permute(
    permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0)
  );

  vec3 m = max(
    0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)),
    0.0
  );
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;

  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);

  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm(vec2 p) {
  float value = 0.0;
  value += 0.65 * snoise(p);
  value += 0.35 * snoise(p * 2.03 + vec2(17.3, -9.1));
  return value * 0.5 + 0.5;
}

float sampleDistortedField(vec2 uv, float aspect) {
  float trailVal = texture(uTrail, uv).r;
  vec2 noiseCoord = vec2(uv.x * aspect, uv.y) * 5.6 + vec2(uTime * 0.38, -uTime * 0.25);
  float n = fbm(noiseCoord);
  float edgePerturb = (n - 0.5) * 0.21 * smoothstep(0.03, 0.35, trailVal);
  return trailVal + edgePerturb;
}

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
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float ringWaveZ(float angle) {
  return 0.14 * sin(angle * 2.0 - uTime * 0.65) + 0.06 * cos(angle * 3.0 + uTime * 0.80);
}

float mapAperture(vec3 q, vec2 cursorObjXY) {
  // Wider elliptical framing so ARGUS. and its #FF4200 period stay 100% clear
  vec3 qe = vec3(q.x * 0.68, q.y * 1.16, q.z);
  float a = (abs(qe.x) + abs(qe.y) > 1e-5) ? atan(qe.y, qe.x) : 0.0;

  // Sleek elliptical major radius
  float R =
    1.14 +
    0.055 * sin(a * 3.0 - uTime * 0.72) +
    0.035 * cos(a * 2.0 + uTime * 0.54);

  // Smooth Z undulation
  qe.z += ringWaveZ(a);

  // Sleek sculptural blown-glass tube + subtle ferrofluid swell
  vec2 dCursor = qe.xy - vec2(cursorObjXY.x * 0.68, cursorObjXY.y * 1.16);
  float ferroPull = exp(-dot(dCursor, dCursor) * 2.6) * uCursorPull.z;
  float r =
    0.138 +
    0.028 * sin(a * 2.0 - uTime * 0.92) +
    0.014 * cos(a * 4.0 + uTime * 0.62) +
    0.045 * ferroPull;
  qe.z += 0.09 * ferroPull;

  // Seamless integer-harmonic viscous swell
  float foldEnv = 0.35 + 0.65 * pow(max(0.5 + 0.5 * sin(uTime * 0.55 - a * 2.0), 0.0), 2.0);
  float crease = sin(qe.x * 2.2 + qe.y * 1.8 - uTime * 0.82) * cos(qe.z * 2.3 + uTime * 0.60);
  float dRing = length(vec2(length(qe.xy) - R, qe.z)) - r + 0.018 * crease * foldEnv;

  // 3 small droplets stretching strictly outward from the ring (never inward over text)
  float a1 = uTime * 0.42;
  float rD1 = 1.16 + 0.24 * (0.5 + 0.5 * sin(uTime * 0.65));
  vec3 p1 = vec3(
    cos(a1) * rD1,
    sin(a1) * rD1,
    -ringWaveZ(a1) + 0.06 * sin(uTime * 0.9)
  );
  float dDrop1 = length(qe - p1) - 0.092;

  float a2 = -uTime * 0.34 + 2.1;
  float rD2 = 1.16 + 0.24 * (0.5 + 0.5 * cos(uTime * 0.58 + 1.1));
  vec3 p2 = vec3(
    cos(a2) * rD2,
    sin(a2) * rD2,
    -ringWaveZ(a2) + 0.05 * cos(uTime * 0.82 + 1.5)
  );
  float dDrop2 = length(qe - p2) - 0.078;

  float a3 = uTime * 0.27 + 4.2;
  float rD3 = 1.16 + 0.24 * (0.5 + 0.5 * sin(uTime * 0.51 + 2.4));
  vec3 p3 = vec3(
    cos(a3) * rD3,
    sin(a3) * rD3,
    -ringWaveZ(a3) + 0.06 * sin(uTime * 0.74 + 3.1)
  );
  float dDrop3 = length(qe - p3) - 0.085;

  float d = smin(dRing, dDrop1, 0.24);
  d = smin(d, dDrop2, 0.24);
  d = smin(d, dDrop3, 0.24);

  return d * 0.65;
}

vec3 calcApertureNormal(vec3 q, vec2 cursorObjXY) {
  const float e = 0.0020;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapAperture(q + k.xyy * e, cursorObjXY) +
    k.yyx * mapAperture(q + k.yyx * e, cursorObjXY) +
    k.yxy * mapAperture(q + k.yxy * e, cursorObjXY) +
    k.xxx * mapAperture(q + k.xxx * e, cursorObjXY)
  );
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 sampleSceneA(vec2 sUv, float wScale, float wAlpha, float swap) {
  vec3 bg = vec3(0.02745, 0.05882, 0.09412); // Pure #070F18 Abyssal Navy
  vec2 zUv = (sUv - 0.5) / wScale + 0.5;
  if (zUv.x <= 0.001 || zUv.x >= 0.999 || zUv.y <= 0.001 || zUv.y >= 0.999) {
    return bg;
  }

  float pxY = 1.0 / max(uResolution.y, 1.0);
  float clipAbove = smoothstep(uMaskLineUvY - pxY * 1.15, uMaskLineUvY + pxY * 1.15, zUv.y);

  // 1. Outgoing ARGUS. drops beneath maskLineY across uFeatureSwap: 0.00 -> 0.48
  float outU = clamp(swap / 0.48, 0.0, 1.0);
  float outT = pow(smoothstep(0.0, 1.0, outU), 1.35);
  vec2 outUv = vec2(zUv.x, zUv.y + outT * uWordmarkHeightUv);
  vec4 texA = vec4(0.0);
  if (outUv.x > 0.001 && outUv.x < 0.999 && outUv.y > 0.001 && outUv.y < 0.999) {
    texA = texture(uLayerA, outUv) * clipAbove;
  }

  // 2. Incoming Features. rises upward from underneath maskLineY across uFeatureSwap: 0.42 -> 0.96
  float inU = clamp((swap - 0.42) / 0.54, 0.0, 1.0);
  float inT = 1.0 - pow(1.0 - smoothstep(0.0, 1.0, inU), 2.1);
  vec2 inWordUv = vec2(zUv.x, zUv.y + (1.0 - inT) * uWordmarkHeightUv);
  vec4 featWord = vec4(0.0);
  if (inWordUv.x > 0.001 && inWordUv.x < 0.999 && inWordUv.y > 0.001 && inWordUv.y < 0.999) {
    featWord = texture(uLayerFeatures, inWordUv) * clipAbove;
  }

  // 3. Incoming Subtitle below maskLineY settles smoothly cleanly underneath
  float subInT = smoothstep(0.46, 0.94, swap);
  vec2 inSubUv = vec2(zUv.x, zUv.y + (1.0 - subInT) * 0.014);
  vec4 featSub = vec4(0.0);
  if (inSubUv.x > 0.001 && inSubUv.x < 0.999 && inSubUv.y > 0.001 && inSubUv.y < 0.999) {
    featSub = texture(uLayerFeatures, inSubUv) * (1.0 - clipAbove) * subInT;
  }

  vec4 texFeat = featWord + featSub;
  vec3 comp = bg * (1.0 - texA.a) + texA.rgb;
  comp = comp * (1.0 - texFeat.a) + texFeat.rgb;

  // 4. Fleeting 1px Fog White architectural hairline strictly during swap motion
  float hairlineY = 1.0 - smoothstep(0.0, pxY * 1.15, abs(zUv.y - uMaskLineUvY));
  float hairlineX = 1.0 - smoothstep(uMaskHalfWidthUv * 0.55, uMaskHalfWidthUv, abs(zUv.x - 0.5));
  float lineVis = sin(clamp(swap, 0.0, 1.0) * 3.14159265);
  comp += vec3(0.9098, 0.9333, 0.9490) * (0.30 * hairlineY * hairlineX * lineVis);

  return mix(bg, comp, wAlpha);
}

vec3 sampleSceneB(vec2 sUv, float wScale, float wAlpha) {
  vec2 cUv = clamp(sUv, vec2(0.001), vec2(0.999));
  float vig = clamp(1.0 - length(cUv - 0.5) * 0.55, 0.0, 1.0);
  vec3 bg = mix(vec3(0.048, 0.165, 0.78), vec3(0.078, 0.259, 1.0), vig);
  vec2 zUv = (sUv - 0.5) / wScale + 0.5;
  if (zUv.x <= 0.001 || zUv.x >= 0.999 || zUv.y <= 0.001 || zUv.y >= 0.999) {
    return bg;
  }
  vec4 texB = texture(uLayerB, zUv);
  return mix(bg, bg * (1.0 - texB.a) + texB.rgb, wAlpha);
}

// High-contrast darkroom studio light panels (shadowed sides stay pitch dark)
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
  float distortedField = sampleDistortedField(vUv, aspect);

  vec2 eps = vec2(2.0 / max(uResolution.x, 1.0), 2.0 / max(uResolution.y, 1.0));
  float fxP = sampleDistortedField(vUv + vec2(eps.x, 0.0), aspect);
  float fxM = sampleDistortedField(vUv - vec2(eps.x, 0.0), aspect);
  float fyP = sampleDistortedField(vUv + vec2(0.0, eps.y), aspect);
  float fyM = sampleDistortedField(vUv - vec2(0.0, eps.y), aspect);

  vec2 grad = vec2(fxP - fxM, fyP - fyM);
  float gradLen = length(grad);
  vec2 gradNorm = gradLen > 1e-5 ? grad / gradLen : vec2(0.0);

  float swap = clamp(uFeatureSwap, 0.0, 1.0);
  float swapRevealDamp = 1.0 - smoothstep(0.02, 0.22, swap);

  float plunge = clamp(uPlunge, 0.0, 1.0);
  float plungeEase = plunge * plunge * (3.0 - 2.0 * plunge);
  float diveCurve = pow(plunge, 1.35);
  float whipFlare = sin(plunge * 3.14159265);

  float wordT = clamp((plunge - 0.05) / 0.50, 0.0, 1.0);
  float wScale = 1.0 + wordT * 0.45;
  float wAlpha = 1.0 - wordT;

  float mask =
    smoothstep(0.34, 0.368, distortedField) *
    swapRevealDamp *
    (1.0 - smoothstep(0.50, 0.82, plunge));

  // Refractive liquid glass meniscus along the reveal boundary
  float edgeBand =
    smoothstep(0.26, 0.355, distortedField) *
    (1.0 - smoothstep(0.355, 0.46, distortedField)) *
    swapRevealDamp *
    (1.0 - smoothstep(0.50, 0.82, plunge));
  vec2 refractedUv = clamp(vUv - gradNorm * edgeBand * 0.014, vec2(0.001), vec2(0.999));

  vec3 finalA = sampleSceneA(vUv, wScale, wAlpha, swap);
  vec3 finalB = sampleSceneB(refractedUv, wScale, wAlpha);

  // Bend primary glass ray gently along the reveal meniscus inside Layer B
  vec2 rayUv = mix(vUv, refractedUv, mask * 0.75);
  vec2 pScreen = (rayUv - 0.5) * vec2(aspect, 1.0);
  vec3 ro = vec3(0.0, 0.0, mix(3.75, -0.55, diveCurve));
  vec3 rd = normalize(vec3(pScreen, -1.55));

  float bSphere = dot(ro, rd);
  float cSphere = dot(ro, ro) - 2.55 * 2.55;
  float disc = bSphere * bSphere - cSphere;

  if (disc >= 0.0) {
    float sqrtDisc = sqrt(disc);
    float t = max(0.0, -bSphere - sqrtDisc);
    float tEnd = min(6.8, -bSphere + sqrtDisc);

    float tiltDamp = 1.0 - plungeEase * 0.8;
    mat3 apertureRot = buildApertureRotation(
      (sin(uTime * 0.28) * 0.18 + uTilt.x * 0.48) * tiltDamp,
      (cos(uTime * 0.22) * 0.14 - uTilt.y * 0.42) * tiltDamp,
      uTime * 0.06
    );
    mat3 apertureInvRot = transpose(apertureRot);

    vec3 roObj = apertureInvRot * ro;
    vec3 rdObj = apertureInvRot * rd;
    vec2 cursorObjXY = (apertureInvRot * vec3(uCursorPull.xy, 0.0)).xy;

    float minDist = 1e5;
    float tClosest = t;
    bool hit = false;

    for (int i = 0; i < 48; i++) {
      vec3 posObj = roObj + rdObj * t;
      float d = mapAperture(posObj, cursorObjXY);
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
      vec3 N1 = normalize(apertureRot * calcApertureNormal(pos1Obj, cursorObjXY));
      vec3 V = -rd;
      float NdotV1 = clamp(dot(N1, V), 0.0, 1.0);

      // Trace through hollow interior to find far glass exit wall (14 steps)
      vec3 rdIn = refract(rd, N1, 1.0 / 1.44);
      if (length(rdIn) < 0.001) rdIn = rd;
      vec3 rdInObj = normalize(apertureInvRot * rdIn);

      float tIn = 0.038;
      for (int j = 0; j < 14; j++) {
        float dIn = mapAperture(pos1Obj + rdInObj * tIn, cursorObjXY);
        if (dIn > 0.002) break;
        tIn += max(-dIn, 0.018);
        if (tIn > 0.85) break;
      }
      vec3 pos2Obj = pos1Obj + rdInObj * tIn;
      vec3 N2 = normalize(apertureRot * (-calcApertureNormal(pos2Obj, cursorObjXY)));
      float NdotV2 = clamp(dot(N2, -rdIn), 0.0, 1.0);

      // Steep dielectric Fresnel (F0 = 0.04): 90%+ clear belly, crisp walls
      float fresnelOuter = 0.04 + 0.96 * pow(max(1.0 - NdotV1, 0.0), 4.8);
      float fresnelInner = pow(max(1.0 - NdotV2, 0.0), 4.0) * 0.48;
      float edgeWall = pow(max(1.0 - NdotV1, 0.0), 2.4);

      // Chromatic RGB UV refraction strictly concentrated along steep curved glass walls
      float chromMult = 1.0 + whipFlare * 1.45;
      vec2 lensBend = (N1.xy * 0.65 - N2.xy * 0.35) * (0.15 + 0.85 * edgeWall) * chromMult;

      vec3 reflOuter = sampleGlassStudio(reflect(rd, N1));
      vec3 reflInner = sampleGlassStudio(reflect(rdIn, N2));
      vec3 plungeRimFlare = edgeWall * whipFlare * vec3(0.14, 0.42, 1.0) * 0.85;

      // --- LAYER A: CRYSTAL-CLEAR BLOWN GLASS ON #070F18 ---
      vec3 refrA = vec3(
        sampleSceneA(vUv - lensBend * 0.028, wScale, wAlpha, swap).r,
        sampleSceneA(vUv - lensBend * 0.036, wScale, wAlpha, swap).g,
        sampleSceneA(vUv - lensBend * 0.046, wScale, wAlpha, swap).b
      );
      refrA *= mix(vec3(1.0), vec3(0.86, 0.92, 1.0), edgeWall * 0.28);

      vec3 glassSpecA = acesFilmic(
        reflInner * fresnelInner * 0.55 +
        reflOuter * fresnelOuter * 1.35 +
        plungeRimFlare
      );
      vec3 glassA = clamp(refrA * (1.0 - fresnelOuter * 0.35) + glassSpecA, 0.0, 1.0);
      finalA = mix(finalA, glassA, objAlpha);

      // --- LAYER B: CRYSTAL CHROME & SILVER GLASS ON #1442FF ---
      vec3 refrB = vec3(
        sampleSceneB(refractedUv - lensBend * 0.028, wScale, wAlpha).r,
        sampleSceneB(refractedUv - lensBend * 0.036, wScale, wAlpha).g,
        sampleSceneB(refractedUv - lensBend * 0.046, wScale, wAlpha).b
      );
      vec3 vermilionSpark =
        pow(max(1.0 - NdotV1, 0.0), 4.5) *
        smoothstep(0.45, 0.95, dot(N1, normalize(vec3(0.74, -0.42, 0.50)))) *
        vec3(1.0, 0.259, 0.0) *
        0.55;
      vec3 glassSpecB = acesFilmic(
        reflInner * fresnelInner * 0.65 +
        reflOuter * fresnelOuter * 1.45 +
        pow(max(1.0 - NdotV1, 0.0), 3.6) * vec3(0.82, 0.92, 1.0) * 0.52 +
        vermilionSpark +
        plungeRimFlare
      );
      vec3 glassB = clamp(refrB * (1.0 - fresnelOuter * 0.28) + glassSpecB, 0.0, 1.0);
      finalB = mix(finalB, glassB, objAlpha);
    }
  }

  vec3 finalCol = mix(finalA, finalB, mask);
  finalCol += edgeBand * vec3(0.38, 0.56, 1.0) * 0.22;

  // Clean hand-off into pure #070F18 Abyssal Navy darkroom between plunge = 0.72 -> 1.0
  float darkroomFade = smoothstep(0.72, 1.0, plunge);
  finalCol = mix(finalCol, vec3(0.02745, 0.05882, 0.09412), darkroomFade);

  fragColor = vec4(finalCol, 1.0);
}
`

function clamp(min: number, value: number, max: number): number {
  return Math.max(min, Math.min(max, value))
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
    console.error('WebGL2 shader compile failed:', log)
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
    console.error('WebGL2 program link failed:', log)
    gl.deleteProgram(program)
    throw new Error(`WebGL2 program link failed: ${log}`)
  }
  return program
}

function createCanvasTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture()
  if (!tex) throw new Error('Failed to allocate WebGL2 texture')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  return tex
}

function uploadCanvasTexture(
  gl: WebGL2RenderingContext,
  tex: WebGLTexture,
  source: HTMLCanvasElement
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
}

interface TrailTarget {
  fbo: WebGLFramebuffer
  texture: WebGLTexture
}

function createTrailTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  useFloat: boolean
): TrailTarget {
  const texture = gl.createTexture()
  const fbo = gl.createFramebuffer()
  if (!texture || !fbo) {
    if (texture) gl.deleteTexture(texture)
    if (fbo) gl.deleteFramebuffer(fbo)
    throw new Error('Failed to allocate trail framebuffer')
  }

  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

  if (useFloat) {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      width,
      height,
      0,
      gl.RGBA,
      gl.HALF_FLOAT,
      null
    )
  } else {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null
    )
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0
  )
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  return { fbo, texture }
}

export function LiquidRevealHero({
  introComplete = true,
  paused = false,
  scrollSurgeRef,
  featureSwapRef,
  plungeRef,
  onReplayIntro,
  onEnterConsole,
}: LiquidRevealHeroProps) {
  const sectionRef = useRef<HTMLElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const cursorDotRef = useRef<HTMLDivElement | null>(null)
  const subtitleRef = useRef<HTMLParagraphElement | null>(null)
  const headerRef = useRef<HTMLElement | null>(null)
  const footerRef = useRef<HTMLElement | null>(null)
  const dragHintRef = useRef<HTMLSpanElement | null>(null)
  const introCompleteRef = useRef<boolean>(introComplete)
  const pausedPropRef = useRef<boolean>(paused)
  const isVisibleRef = useRef<boolean>(true)
  const syncLoopStateRef = useRef<(() => void) | null>(null)
  const deactivatePointerRef = useRef<(() => void) | null>(null)
  const tiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const cursorPullRef = useRef<{ x: number; y: number; z: number }>({
    x: 0,
    y: 0,
    z: 0,
  })

  useEffect(() => {
    pausedPropRef.current = paused
    syncLoopStateRef.current?.()
  }, [paused])

  useEffect(() => {
    introCompleteRef.current = introComplete
    if (!introComplete && sectionRef.current) {
      sectionRef.current.style.cursor = 'default'
      if (cursorDotRef.current) {
        cursorDotRef.current.style.opacity = '0'
      }
    }
  }, [introComplete])

  useEffect(() => {
    const section = sectionRef.current
    const canvas = canvasRef.current
    if (!section || !canvas) return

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

    let useFloatFbo = Boolean(gl.getExtension('EXT_color_buffer_float'))
    if (useFloatFbo) {
      gl.getExtension('OES_texture_half_float_linear')
      const probe = createTrailTarget(gl, 2, 2, true)
      gl.bindFramebuffer(gl.FRAMEBUFFER, probe.fbo)
      const complete =
        gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteFramebuffer(probe.fbo)
      gl.deleteTexture(probe.texture)
      if (!complete) {
        useFloatFbo = false
      }
    }

    const trailProgram = createProgram(
      gl,
      VERTEX_SHADER_SOURCE,
      TRAIL_FRAGMENT_SHADER_SOURCE
    )
    const compositeProgram = createProgram(
      gl,
      VERTEX_SHADER_SOURCE,
      COMPOSITE_FRAGMENT_SHADER_SOURCE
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

    const texA = createCanvasTexture(gl)
    const texB = createCanvasTexture(gl)
    const texFeat = createCanvasTexture(gl)

    let trailW = Math.max(2, Math.floor(section.clientWidth * 0.5))
    let trailH = Math.max(2, Math.floor(section.clientHeight * 0.5))
    let trailTargets: [TrailTarget, TrailTarget] = [
      createTrailTarget(gl, trailW, trailH, useFloatFbo),
      createTrailTarget(gl, trailW, trailH, useFloatFbo),
    ]
    let readIndex = 0

    const uTrailLocs = {
      uPrevTrail: gl.getUniformLocation(trailProgram, 'uPrevTrail'),
      uTexelSize: gl.getUniformLocation(trailProgram, 'uTexelSize'),
      uMouse: gl.getUniformLocation(trailProgram, 'uMouse'),
      uPrevMouse: gl.getUniformLocation(trailProgram, 'uPrevMouse'),
      uAspect: gl.getUniformLocation(trailProgram, 'uAspect'),
      uRadius: gl.getUniformLocation(trailProgram, 'uRadius'),
      uVelocity: gl.getUniformLocation(trailProgram, 'uVelocity'),
      uActiveWeight: gl.getUniformLocation(trailProgram, 'uActiveWeight'),
      uDecayBase: gl.getUniformLocation(trailProgram, 'uDecayBase'),
      uDt: gl.getUniformLocation(trailProgram, 'uDt'),
      uUseQuantizedFallback: gl.getUniformLocation(
        trailProgram,
        'uUseQuantizedFallback'
      ),
    }

    const uCompLocs = {
      uLayerA: gl.getUniformLocation(compositeProgram, 'uLayerA'),
      uLayerB: gl.getUniformLocation(compositeProgram, 'uLayerB'),
      uLayerFeatures: gl.getUniformLocation(compositeProgram, 'uLayerFeatures'),
      uTrail: gl.getUniformLocation(compositeProgram, 'uTrail'),
      uTime: gl.getUniformLocation(compositeProgram, 'uTime'),
      uResolution: gl.getUniformLocation(compositeProgram, 'uResolution'),
      uTilt: gl.getUniformLocation(compositeProgram, 'uTilt'),
      uCursorPull: gl.getUniformLocation(compositeProgram, 'uCursorPull'),
      uFeatureSwap: gl.getUniformLocation(compositeProgram, 'uFeatureSwap'),
      uMaskLineUvY: gl.getUniformLocation(compositeProgram, 'uMaskLineUvY'),
      uWordmarkHeightUv: gl.getUniformLocation(
        compositeProgram,
        'uWordmarkHeightUv'
      ),
      uMaskHalfWidthUv: gl.getUniformLocation(
        compositeProgram,
        'uMaskHalfWidthUv'
      ),
      uPlunge: gl.getUniformLocation(compositeProgram, 'uPlunge'),
    }

    // Mutable animation & pointer state (ZERO per-frame React state updates)
    const state = {
      width: Math.max(1, section.clientWidth),
      height: Math.max(1, section.clientHeight),
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      insideCanvas: false,
      targetActive: 0,
      activeWeight: 0,
      mouseX: 0.5,
      mouseY: 0.51,
      prevMouseX: 0.5,
      prevMouseY: 0.51,
      targetMouseX: 0.5,
      targetMouseY: 0.51,
      velocity: 0,
      radiusNorm: 0.08,
      lastMoveTs: 0,
      texturesReady: false,
      maskLineUvY: 0.44,
      wordmarkHeightUv: 0.16,
      maskHalfWidthUv: 0.32,
      resizeCounter: 0,
      userInteracted: false,
      teaserStarted: false,
      teaserActive: false,
      teaserStartTs: 0,
    }

    const rebuildTextures = async () => {
      const currentCounter = ++state.resizeCounter
      const w = Math.max(1, section.clientWidth)
      const h = Math.max(1, section.clientHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)

      state.width = w
      state.height = h
      state.dpr = dpr

      canvas.width = Math.max(1, Math.round(w * dpr))
      canvas.height = Math.max(1, Math.round(h * dpr))

      const newTrailW = Math.max(2, Math.floor(w * 0.5))
      const newTrailH = Math.max(2, Math.floor(h * 0.5))
      if (newTrailW !== trailW || newTrailH !== trailH) {
        trailW = newTrailW
        trailH = newTrailH
        for (const t of trailTargets) {
          gl.deleteFramebuffer(t.fbo)
          gl.deleteTexture(t.texture)
        }
        trailTargets = [
          createTrailTarget(gl, trailW, trailH, useFloatFbo),
          createTrailTarget(gl, trailW, trailH, useFloatFbo),
        ]
        readIndex = 0
      }

      await Promise.race([
        Promise.all([
          document.fonts.load('700 160px "Clash Display"'),
          document.fonts.load('600 64px "Clash Display"'),
          document.fonts.load('600 14px "Clash Display"'),
          document.fonts.load('500 11px "JetBrains Mono"'),
          document.fonts.load('500 13.5px "Plus Jakarta Sans"'),
          document.fonts.ready,
        ]),
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, 800)
        }),
      ])
      if (disposed || currentCounter !== state.resizeCounter) return

      const {
        layerA,
        layerB,
        layerFeatures,
        argusBounds,
        maskLineUvY,
        wordmarkHeightUv,
        maskHalfWidthUv,
      } = await renderHeroLayers(w, h, dpr)
      if (disposed || currentCounter !== state.resizeCounter) return

      if (subtitleRef.current) {
        subtitleRef.current.style.top = `${Math.round(argusBounds.bottom + 24)}px`
      }

      const baseRadiusPx = clamp(78, Math.min(w, h) * 0.135, 138)
      state.radiusNorm = baseRadiusPx / Math.max(1, h)
      state.maskLineUvY = maskLineUvY
      state.wordmarkHeightUv = wordmarkHeightUv
      state.maskHalfWidthUv = maskHalfWidthUv

      uploadCanvasTexture(gl, texA, layerA)
      uploadCanvasTexture(gl, texB, layerB)
      uploadCanvasTexture(gl, texFeat, layerFeatures)
      state.texturesReady = true
    }

    const deactivatePointer = () => {
      state.insideCanvas = false
      state.targetActive = 0
      state.activeWeight = 0
      section.style.cursor = 'default'
      if (cursorDotRef.current) {
        cursorDotRef.current.style.opacity = '0'
      }
    }
    deactivatePointerRef.current = deactivatePointer

    const handlePointerPosition = (
      clientX: number,
      clientY: number,
      target: EventTarget | null
    ) => {
      if (!introCompleteRef.current) return

      const el = target instanceof Element ? target : null
      if (el?.closest('[data-chrome-zone="true"]')) {
        deactivatePointer()
        return
      }

      const rect = section.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const x = clientX - rect.left
      const y = clientY - rect.top
      const outsideHero = x < 0 || x > rect.width || y < 0 || y > rect.height

      if (outsideHero) {
        deactivatePointer()
        return
      }

      const uvX = x / rect.width
      const uvY = 1.0 - y / rect.height

      state.userInteracted = true
      if (state.teaserActive) {
        state.teaserActive = false
      }

      if (!state.insideCanvas) {
        state.insideCanvas = true
        state.mouseX = uvX
        state.mouseY = uvY
        state.prevMouseX = uvX
        state.prevMouseY = uvY
      }

      state.targetMouseX = uvX
      state.targetMouseY = uvY
      state.targetActive = 1
      state.lastMoveTs = performance.now()
      section.style.cursor = 'none'

      if (cursorDotRef.current) {
        cursorDotRef.current.style.opacity = '1'
        cursorDotRef.current.style.transform = `translate3d(${x - 3.5}px, ${y - 3.5}px, 0)`
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      handlePointerPosition(e.clientX, e.clientY, e.target)
    }

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        handlePointerPosition(
          e.touches[0].clientX,
          e.touches[0].clientY,
          e.target
        )
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('mouseleave', deactivatePointer)
    section.addEventListener('pointerleave', deactivatePointer)
    section.addEventListener('touchmove', onTouchMove, { passive: true })
    section.addEventListener('touchend', deactivatePointer, { passive: true })
    section.addEventListener('touchcancel', deactivatePointer, { passive: true })

    const resizeObserver = new ResizeObserver(() => {
      void rebuildTextures()
    })
    resizeObserver.observe(section)
    void rebuildTextures()

    const startTs = performance.now()
    let prevFrameTs = startTs
    let timeAcc = 0
    let loopRunning = false

    const renderFrame = (now: number) => {
      if (disposed || pausedPropRef.current || !isVisibleRef.current) {
        loopRunning = false
        return
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - prevFrameTs) / 1000))
      prevFrameTs = now
      const surge = Math.min(3.0, Math.max(0, scrollSurgeRef?.current ?? 0))
      const swap = clamp(0, featureSwapRef?.current ?? 0, 1)
      const plunge = clamp(0, plungeRef?.current ?? 0, 1)
      timeAcc += dt * (1.0 + surge * 2.2)
      const elapsed = timeAcc

      // Smoothly hide "Drag to reveal" hint during swap (0.0 -> 0.25)
      if (dragHintRef.current) {
        if (swap > 0.001 && introCompleteRef.current) {
          const hintOp = clamp(0, 1 - swap / 0.25, 1)
          dragHintRef.current.style.opacity = hintOp.toFixed(3)
        } else if (dragHintRef.current.style.opacity !== '') {
          dragHintRef.current.style.opacity = ''
        }
      }

      // Direct DOM swap & plunge choreography for chrome & subtitle (zero React state re-renders)
      if (plunge > 0.001 && introCompleteRef.current) {
        const chromeOp = clamp(0, 1 - plunge / 0.25, 1)
        const chromeVis = chromeOp > 0.02 ? 'visible' : 'hidden'
        if (headerRef.current) {
          headerRef.current.style.opacity = chromeOp.toFixed(3)
          headerRef.current.style.visibility = chromeVis
        }
        if (footerRef.current) {
          footerRef.current.style.opacity = chromeOp.toFixed(3)
          footerRef.current.style.visibility = chromeVis
        }

        const wordT = clamp(0, (plunge - 0.05) / 0.5, 1)
        const wordScale = 1 + wordT * 0.45
        const swapSubFade = clamp(0, 1 - swap / 0.44, 1)
        const wordOp = (1 - wordT) * swapSubFade
        if (subtitleRef.current) {
          subtitleRef.current.style.opacity = wordOp.toFixed(3)
          subtitleRef.current.style.transform = `scale(${wordScale.toFixed(4)})`
        }
        if (plunge > 0.15 && cursorDotRef.current) {
          cursorDotRef.current.style.opacity = '0'
        }
      } else {
        if (headerRef.current && headerRef.current.style.opacity !== '') {
          headerRef.current.style.opacity = ''
          headerRef.current.style.visibility = ''
        }
        if (footerRef.current && footerRef.current.style.opacity !== '') {
          footerRef.current.style.opacity = ''
          footerRef.current.style.visibility = ''
        }
        if (subtitleRef.current) {
          if (swap > 0.001 && introCompleteRef.current) {
            const outSubU = clamp(0, swap / 0.44, 1)
            const outSubT = outSubU * outSubU * (3 - 2 * outSubU)
            subtitleRef.current.style.opacity = (1 - outSubT).toFixed(3)
            subtitleRef.current.style.transform = `translate3d(0, ${(outSubT * 10).toFixed(1)}px, 0)`
          } else if (subtitleRef.current.style.opacity !== '') {
            subtitleRef.current.style.opacity = ''
            subtitleRef.current.style.transform = ''
          }
        }
      }

      if (swap > 0.08) {
        if (cursorDotRef.current && cursorDotRef.current.style.opacity !== '0') {
          cursorDotRef.current.style.opacity = '0'
        }
        if (section.style.cursor !== 'default') {
          section.style.cursor = 'default'
        }
      }

      if (!introCompleteRef.current) {
        state.teaserStarted = false
        state.teaserActive = false
        state.userInteracted = false
      } else if (
        state.texturesReady &&
        !state.teaserStarted &&
        !state.userInteracted
      ) {
        state.teaserStarted = true
        state.teaserActive = true
        state.teaserStartTs = now
        state.mouseX = 0.36
        state.mouseY = 0.51
        state.prevMouseX = 0.36
        state.prevMouseY = 0.51
        state.targetMouseX = 0.36
        state.targetMouseY = 0.51
      }

      const activelyMoving =
        state.insideCanvas &&
        state.targetActive > 0.5 &&
        now - state.lastMoveTs < 140

      let decayBase = !introCompleteRef.current
        ? 0.85
        : activelyMoving || state.teaserActive
          ? 0.964
          : 0.928

      if (!introCompleteRef.current) {
        state.activeWeight = 0.0
      } else if (state.teaserActive) {
        const progress = (now - state.teaserStartTs) / 1100
        if (progress >= 1.0) {
          state.teaserActive = false
          state.activeWeight = 0.0
          decayBase = 0.928
        } else {
          const eased = progress * progress * (3.0 - 2.0 * progress)
          state.prevMouseX = state.mouseX
          state.prevMouseY = state.mouseY
          state.mouseX = 0.36 + eased * (0.64 - 0.36)
          state.mouseY = 0.51
          state.velocity = Math.sin(progress * Math.PI) * 0.45
          state.activeWeight = Math.sin(progress * Math.PI) * 0.92
          decayBase = 0.964
        }
      } else if (state.insideCanvas && state.targetActive > 0.5) {
        const followRate = 1.0 - Math.exp(-30 * dt)
        state.prevMouseX = state.mouseX
        state.prevMouseY = state.mouseY
        state.mouseX += (state.targetMouseX - state.mouseX) * followRate
        state.mouseY += (state.targetMouseY - state.mouseY) * followRate

        const dx =
          (state.mouseX - state.prevMouseX) *
          (state.width / Math.max(1, state.height))
        const dy = state.mouseY - state.prevMouseY
        const instantSpeed = Math.hypot(dx, dy) / dt
        const normalizedSpeed = Math.min(1.0, instantSpeed * 0.45)
        const velLerp = 1.0 - Math.exp(-12 * dt)
        state.velocity += (normalizedSpeed - state.velocity) * velLerp

        const goalActive = activelyMoving ? 1.0 : 0.0
        const activeRate = activelyMoving ? 24 : 12
        state.activeWeight +=
          (goalActive - state.activeWeight) * (1.0 - Math.exp(-activeRate * dt))
      } else {
        state.activeWeight = 0.0
        state.velocity *= Math.exp(-10 * dt)
      }

      // Smooth inertial cursor-tilt parallax & ferrofluid world-space pull
      const pointerActive =
        introCompleteRef.current &&
        swap <= 0.08 &&
        state.insideCanvas &&
        state.targetActive > 0.5
      const targetTiltX = pointerActive ? (state.targetMouseX - 0.5) * 0.55 : 0
      const targetTiltY = pointerActive ? (state.targetMouseY - 0.5) * 0.42 : 0
      const tiltRate = 1.0 - Math.pow(1.0 - 0.045, dt * 60.0)
      tiltRef.current.x += (targetTiltX - tiltRef.current.x) * tiltRate
      tiltRef.current.y += (targetTiltY - tiltRef.current.y) * tiltRate

      const aspect = state.width / Math.max(1, state.height)
      const planeScale = 3.75 / 1.55
      const pullLerp = 1.0 - Math.pow(1.0 - 0.08, dt * 60.0)
      if (pointerActive) {
        const targetPullX = clamp(
          -1.8,
          (state.targetMouseX - 0.5) * aspect * planeScale,
          1.8
        )
        const targetPullY = clamp(
          -1.1,
          (state.targetMouseY - 0.5) * planeScale,
          1.1
        )
        cursorPullRef.current.x +=
          (targetPullX - cursorPullRef.current.x) * pullLerp
        cursorPullRef.current.y +=
          (targetPullY - cursorPullRef.current.y) * pullLerp
        cursorPullRef.current.z += (1.0 - cursorPullRef.current.z) * pullLerp
      } else {
        cursorPullRef.current.z += (0.0 - cursorPullRef.current.z) * pullLerp
      }

      if (!state.texturesReady) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.clearColor(0.02745, 0.05882, 0.09412, 1.0)
        gl.clear(gl.COLOR_BUFFER_BIT)
      } else {
        const readTarget = trailTargets[readIndex]
        const writeIndex = 1 - readIndex
        const writeTarget = trailTargets[writeIndex]

        gl.bindVertexArray(vao)

        // Pass 1: 0.5x Ping-Pong Trail Update
        gl.bindFramebuffer(gl.FRAMEBUFFER, writeTarget.fbo)
        gl.viewport(0, 0, trailW, trailH)
        gl.useProgram(trailProgram)

        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, readTarget.texture)
        gl.uniform1i(uTrailLocs.uPrevTrail, 0)
        gl.uniform2f(uTrailLocs.uTexelSize, 1.0 / trailW, 1.0 / trailH)
        gl.uniform2f(uTrailLocs.uMouse, state.mouseX, state.mouseY)
        gl.uniform2f(uTrailLocs.uPrevMouse, state.prevMouseX, state.prevMouseY)
        gl.uniform1f(uTrailLocs.uAspect, aspect)
        gl.uniform1f(uTrailLocs.uRadius, state.radiusNorm)
        gl.uniform1f(uTrailLocs.uVelocity, state.velocity)
        gl.uniform1f(uTrailLocs.uActiveWeight, state.activeWeight)
        gl.uniform1f(uTrailLocs.uDecayBase, decayBase)
        gl.uniform1f(uTrailLocs.uDt, dt)
        gl.uniform1f(uTrailLocs.uUseQuantizedFallback, useFloatFbo ? 0.0 : 1.0)

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        readIndex = writeIndex

        // Pass 2: Full-Resolution Argus Aperture Raymarch + Liquid Typography Composite
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.useProgram(compositeProgram)

        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texA)
        gl.uniform1i(uCompLocs.uLayerA, 0)

        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, texB)
        gl.uniform1i(uCompLocs.uLayerB, 1)

        gl.activeTexture(gl.TEXTURE2)
        gl.bindTexture(gl.TEXTURE_2D, writeTarget.texture)
        gl.uniform1i(uCompLocs.uTrail, 2)

        gl.activeTexture(gl.TEXTURE3)
        gl.bindTexture(gl.TEXTURE_2D, texFeat)
        gl.uniform1i(uCompLocs.uLayerFeatures, 3)

        gl.uniform1f(uCompLocs.uTime, elapsed)
        gl.uniform2f(uCompLocs.uResolution, canvas.width, canvas.height)
        gl.uniform2f(uCompLocs.uTilt, tiltRef.current.x, tiltRef.current.y)
        gl.uniform3f(
          uCompLocs.uCursorPull,
          cursorPullRef.current.x,
          cursorPullRef.current.y,
          cursorPullRef.current.z
        )
        gl.uniform1f(uCompLocs.uFeatureSwap, swap)
        gl.uniform1f(uCompLocs.uMaskLineUvY, state.maskLineUvY)
        gl.uniform1f(uCompLocs.uWordmarkHeightUv, state.wordmarkHeightUv)
        gl.uniform1f(uCompLocs.uMaskHalfWidthUv, state.maskHalfWidthUv)
        gl.uniform1f(uCompLocs.uPlunge, plunge)

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.bindVertexArray(null)
      }

      if (!disposed && !pausedPropRef.current && isVisibleRef.current) {
        rafId = requestAnimationFrame(renderFrame)
      } else {
        loopRunning = false
      }
    }

    const startLoop = () => {
      if (disposed || loopRunning) return
      if (pausedPropRef.current || !isVisibleRef.current) return
      loopRunning = true
      prevFrameTs = performance.now()
      rafId = requestAnimationFrame(renderFrame)
    }

    const stopLoop = () => {
      if (!loopRunning) return
      loopRunning = false
      cancelAnimationFrame(rafId)
      rafId = 0
    }

    syncLoopStateRef.current = () => {
      if (!pausedPropRef.current && isVisibleRef.current) {
        startLoop()
      } else {
        stopLoop()
      }
    }

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        isVisibleRef.current = entry.isIntersecting
        syncLoopStateRef.current?.()
      },
      { rootMargin: '120px' }
    )
    intersectionObserver.observe(section)

    startLoop()

    return () => {
      disposed = true
      deactivatePointerRef.current = null
      syncLoopStateRef.current = null
      intersectionObserver.disconnect()
      stopLoop()
      resizeObserver.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', deactivatePointer)
      section.removeEventListener('pointerleave', deactivatePointer)
      section.removeEventListener('touchmove', onTouchMove)
      section.removeEventListener('touchend', deactivatePointer)
      section.removeEventListener('touchcancel', deactivatePointer)

      gl.deleteTexture(texA)
      gl.deleteTexture(texB)
      gl.deleteTexture(texFeat)
      for (const t of trailTargets) {
        gl.deleteFramebuffer(t.fbo)
        gl.deleteTexture(t.texture)
      }
      gl.deleteBuffer(quadBuf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(trailProgram)
      gl.deleteProgram(compositeProgram)
    }
  }, [scrollSurgeRef, featureSwapRef, plungeRef])

  const handleChromeEnter = () => {
    deactivatePointerRef.current?.()
  }

  return (
    <section
      ref={sectionRef}
      id="act-01"
      data-theme="abyssal"
      aria-label="ARGUS Causal Intelligence Hero"
      className="relative w-full h-[100svh] overflow-hidden bg-[#070F18] text-[var(--ink)] cursor-default select-none"
    >
      {/* Full-Viewport WebGL2 Liquid Reveal Surface */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full touch-pan-y"
      />

      {/* Crisp 7px Rescue Vermilion Optical Pinpoint Dot */}
      <div
        ref={cursorDotRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-20 h-[7px] w-[7px] rounded-full bg-[#FF4200] opacity-0 transition-opacity duration-150 will-change-transform"
      />

      {/* Quiet Editorial Subtitle Centered Below ARGUS. */}
      <p
        ref={subtitleRef}
        className={`pointer-events-none absolute inset-x-0 top-[64%] z-10 px-6 text-center text-[15px] md:text-[17px] font-medium tracking-[-0.01em] text-[#E8EEF2]/55 transition-opacity duration-500 ease-out will-change-[transform,opacity] ${
          introComplete ? 'opacity-100' : 'opacity-0'
        }`}
      >
        Autonomous supply-chain risk &amp; causal proof.
      </p>

      {/* Persistent Top Navigation Bar (Zero Dead Zones — Interactive Only on Logo & CTA) */}
      <header
        ref={headerRef}
        className={`pointer-events-none fixed top-0 inset-x-0 z-30 h-16 px-6 md:px-10 flex items-center justify-between transition-opacity duration-500 ease-out will-change-opacity ${
          introComplete ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <a
          href="#act-01"
          data-chrome-zone="true"
          onPointerEnter={handleChromeEnter}
          className={`inline-flex items-baseline font-display font-bold tracking-[-0.02em] text-[19px] text-[#E8EEF2] cursor-pointer ${
            introComplete ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          ARGUS<span className="text-[#FF4200]">.</span>
        </a>

        <button
          type="button"
          data-chrome-zone="true"
          onPointerEnter={handleChromeEnter}
          onClick={onEnterConsole}
          className={`h-9 px-5 rounded-full border border-[#E8EEF2]/20 bg-[#070F18]/55 backdrop-blur-md text-[12px] font-medium text-[#E8EEF2] hover:border-[#1442FF] hover:bg-[#1442FF] transition-all duration-300 cursor-pointer ${
            introComplete ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          Enter Console ↗
        </button>
      </header>

      {/* Minimal Editorial Bottom Rail */}
      <footer
        ref={footerRef}
        className={`pointer-events-none absolute bottom-0 inset-x-0 z-20 h-14 px-6 md:px-10 border-t border-[#E8EEF2]/10 bg-transparent flex items-center justify-between font-sans text-[12.5px] tracking-normal text-[#E8EEF2]/50 transition-opacity duration-500 ease-out will-change-opacity ${
          introComplete ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span ref={dragHintRef} className="transition-opacity duration-200">
          Drag to reveal
        </span>

        <div className="flex items-center gap-4">
          {onReplayIntro && (
            <>
              <button
                type="button"
                data-chrome-zone="true"
                onPointerEnter={handleChromeEnter}
                onClick={onReplayIntro}
                className={`text-[#E8EEF2]/55 hover:text-[#E8EEF2] transition-colors cursor-pointer ${
                  introComplete ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                Replay
              </button>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
            </>
          )}
          <span>Scroll ↓</span>
        </div>
      </footer>
    </section>
  )
}
