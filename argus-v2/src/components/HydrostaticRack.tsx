import { useEffect, useRef } from 'react'
import { soundEngine } from '../audio/soundEngine'

export interface ChamberConfig {
  id: string
  label: string
  value: number
  baseline: number
  min: number
  max: number
  step?: number
  unit: '%' | 'd'
  isShockLever?: boolean
  onChange: (nextVal: number) => void
}

export interface HydrostaticRackProps {
  chambers: ChamberConfig[]
}

interface ChamberPhysics {
  displayLevel: number
  levelVel: number
  sloshAngle: number
  sloshVel: number
  sloshEnergy: number
  phase: number
  shockMix: number
  activeMix: number
}

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

/**
 * 3D Raytraced Borosilicate Glass Cylinder Rack (4 Chambers).
 * - Telephoto macro camera (~12.5 deg downward pitch) for crisp 3D elliptical rims & liquid surfaces
 * - Double-walled borosilicate glass (R_OUT = 0.205, R_IN = 0.175, solid puck base)
 * - Snell's-law underwater refraction magnifying etched measurement ticks
 * - Beer-Lambert obsidian interior with grazing Electric Cobalt / Rescue Vermilion edge refraction
 * - 360 deg capillary meniscus climb + studio softbox reflections
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uDpr;
uniform vec4 uLevels;
uniform vec4 uBaselines;
uniform vec4 uSloshAngles;
uniform vec4 uSloshEnergies;
uniform vec4 uPhases;
uniform vec4 uShockMixes;
uniform vec4 uActives;

const vec3 COL_ABYSS  = vec3(0.027, 0.059, 0.094); // #070F18
const vec3 COL_CORE   = vec3(0.012, 0.028, 0.068); // Deep obsidian liquid interior
const vec3 COL_COBALT = vec3(0.078, 0.259, 1.000); // #1442FF
const vec3 COL_FOG    = vec3(0.910, 0.933, 0.949); // #E8EEF2
const vec3 COL_VERM   = vec3(1.000, 0.259, 0.000); // #FF4200

const float R_OUT      = 0.205;
const float R_IN       = 0.175;
const float Y_BOT      = -0.420;
const float Y_TOP      =  0.420;
const float Y_BASE_TOP = -0.365;

float safePow(float b, float e) {
  return pow(max(b, 0.0001), e);
}

vec3 safeNormalize(vec3 v) {
  float l = length(v);
  return (l > 0.0001) ? (v / l) : vec3(0.0, 0.0, 1.0);
}

vec2 hitCyl(vec3 ro, vec3 rd, float R) {
  float a = dot(rd.xz, rd.xz);
  if (a < 0.0001) return vec2(-1.0);
  float b = dot(ro.xz, rd.xz);
  float c = dot(ro.xz, ro.xz) - R * R;
  float disc = b * b - a * c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(max(disc, 0.0));
  return vec2((-b - s) / max(a, 0.0001), (-b + s) / max(a, 0.0001));
}

vec3 sampleStudioEnv(vec3 R, vec3 fluidTint) {
  vec3 env = COL_ABYSS * 0.18;

  // 1. Primary vertical key softbox (left-front)
  float keySoftbox =
    smoothstep(0.06, 0.0, abs(R.x + 0.58) - 0.05) *
    smoothstep(-0.6, 0.6, R.y) *
    smoothstep(-0.15, 0.35, R.z);
  env += COL_FOG * (keySoftbox * 1.15);

  // 2. Overhead diffuser panel (reflects vividly across 3D elliptical sloshing surface)
  float overheadDiffuser =
    smoothstep(0.46, 0.72, R.y) *
    smoothstep(0.75, 0.15, abs(R.x));
  env += COL_FOG * (overheadDiffuser * 0.85);

  // 3. Right rim accent strip in fluidTint
  float rightRim =
    smoothstep(0.08, 0.0, abs(R.x - 0.72) - 0.04) *
    smoothstep(-0.7, 0.7, R.y);
  env += fluidTint * (rightRim * 0.95);

  // 4. Micro chromatic back-edge prism glint
  float backVerm =
    smoothstep(0.07, 0.0, abs(R.x + 0.82) - 0.03) *
    smoothstep(-0.6, 0.6, R.y);
  env += COL_VERM * (backVerm * 0.18);

  return env;
}

float liquidH(vec2 xz, float ySurfBase, float sloshAngle, float sloshEnergy, float phase) {
  float rNorm = clamp(length(xz) / max(R_IN, 0.0001), 0.0, 1.0);
  float meniscus = 0.015 * safePow(rNorm, 5.0);
  float amp = 0.004 + sloshEnergy * 0.022;
  float w =
    sin(xz.x * 18.0 + phase) * cos(xz.y * 12.0 - phase * 0.7) * 0.65 +
    sin(xz.x * 29.0 - xz.y * 21.0 + phase * 1.45) * 0.35;
  return ySurfBase + xz.x * sloshAngle * 0.30 + amp * w + meniscus;
}

vec3 liquidNormal(vec2 xz, float ySurfBase, float sloshAngle, float sloshEnergy, float phase) {
  float eps = 0.002;
  float h0 = liquidH(xz, ySurfBase, sloshAngle, sloshEnergy, phase);
  float hx = liquidH(xz + vec2(eps, 0.0), ySurfBase, sloshAngle, sloshEnergy, phase);
  float hz = liquidH(xz + vec2(0.0, eps), ySurfBase, sloshAngle, sloshEnergy, phase);
  return safeNormalize(vec3(-(hx - h0) / eps, 1.0, -(hz - h0) / eps));
}

vec4 blendOver(vec4 dst, vec3 srcCol, float srcAlpha) {
  float a = clamp(srcAlpha, 0.0, 1.0);
  return vec4(
    dst.rgb * (1.0 - a) + srcCol * a,
    dst.a * (1.0 - a) + a
  );
}

vec4 evalBackTicks(vec3 pTick, float yBaseline, float activeMix) {
  if (pTick.y < Y_BASE_TOP || pTick.y > Y_TOP) return vec4(0.0);

  float ang = (abs(pTick.x) + abs(pTick.z) > 0.0001) ? atan(pTick.x, -pTick.z) : 0.0;
  float yLow = Y_BASE_TOP + 0.045;
  float yHigh = Y_TOP - 0.085;

  vec4 outT = vec4(0.0);

  // 11 etched horizontal graduation ticks along right-back quadrant
  if (ang > 0.10 && ang < 0.80 && pTick.y >= yLow - 0.008 && pTick.y <= yHigh + 0.008) {
    float normY = clamp((pTick.y - yLow) / max(yHigh - yLow, 0.0001), 0.0, 1.0);
    float tickStep = normY * 10.0;
    float idxF = floor(tickStep + 0.5);
    float tickY = mix(yLow, yHigh, idxF / 10.0);
    float distY = abs(pTick.y - tickY);

    bool isMajor = (abs(idxF) < 0.1 || abs(idxF - 5.0) < 0.1 || abs(idxF - 10.0) < 0.1);
    float angMin = isMajor ? 0.14 : 0.24;
    float angMax = isMajor ? 0.76 : 0.68;

    float angMask = smoothstep(angMin - 0.03, angMin + 0.02, ang) * smoothstep(angMax + 0.03, angMax - 0.02, ang);
    float lineMask = smoothstep(0.0042, 0.0012, distY) * angMask;
    float bright = (isMajor ? 0.42 : 0.20) * (1.0 + 0.35 * activeMix);
    outT = blendOver(outT, COL_FOG, lineMask * bright);
  }

  // Etched baseline reference notch on left-back edge
  if (ang < -0.18 && ang > -0.84) {
    float baseAngMask = smoothstep(-0.84, -0.76, ang) * smoothstep(-0.18, -0.26, ang);
    float baseLine = smoothstep(0.0048, 0.0012, abs(pTick.y - yBaseline)) * baseAngMask;
    outT = blendOver(outT, COL_FOG, baseLine * 0.55);
  }

  return outT;
}

void main() {
  vec2 safeRes = max(uResolution, vec2(1.0));
  vec2 uv = gl_FragCoord.xy / safeRes;
  int idx = clamp(int(floor(uv.x * 4.0)), 0, 3);

  float level = 0.0;
  float baseline = 0.0;
  float sloshAngle = 0.0;
  float sloshEnergy = 0.0;
  float phase = 0.0;
  float shockMix = 0.0;
  float activeMix = 0.0;

  if (idx == 0) {
    level = uLevels.x;
    baseline = uBaselines.x;
    sloshAngle = uSloshAngles.x;
    sloshEnergy = uSloshEnergies.x;
    phase = uPhases.x;
    shockMix = uShockMixes.x;
    activeMix = uActives.x;
  } else if (idx == 1) {
    level = uLevels.y;
    baseline = uBaselines.y;
    sloshAngle = uSloshAngles.y;
    sloshEnergy = uSloshEnergies.y;
    phase = uPhases.y;
    shockMix = uShockMixes.y;
    activeMix = uActives.y;
  } else if (idx == 2) {
    level = uLevels.z;
    baseline = uBaselines.z;
    sloshAngle = uSloshAngles.z;
    sloshEnergy = uSloshEnergies.z;
    phase = uPhases.z;
    shockMix = uShockMixes.z;
    activeMix = uActives.z;
  } else {
    level = uLevels.w;
    baseline = uBaselines.w;
    sloshAngle = uSloshAngles.w;
    sloshEnergy = uSloshEnergies.w;
    phase = uPhases.w;
    shockMix = uShockMixes.w;
    activeMix = uActives.w;
  }

  float slotW = safeRes.x * 0.25;
  float slotAspect = slotW / max(1.0, safeRes.y);
  float fitScale = max(1.0, 0.405 / max(0.20, slotAspect));
  vec2 p = vec2((fract(uv.x * 4.0) - 0.5) * slotAspect, uv.y - 0.5) * fitScale;

  // Telephoto macro 3D camera (~12.5 deg downward pitch)
  vec3 ro = vec3(0.0, 0.745, 3.45);
  vec3 target = vec3(0.0, -0.02, 0.0);
  vec3 forward = safeNormalize(target - ro);
  vec3 right = safeNormalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);
  vec3 rd = safeNormalize(forward * 3.15 + right * p.x + up * p.y);

  vec3 fluidTint = mix(COL_COBALT, COL_VERM, clamp(shockMix, 0.0, 1.0));
  float ySurfBase = mix(Y_BASE_TOP + 0.045, Y_TOP - 0.085, clamp(level, 0.0, 1.0));
  float yBaseline = mix(Y_BASE_TOP + 0.045, Y_TOP - 0.085, clamp(baseline, 0.0, 1.0));

  vec2 tOut = hitCyl(ro, rd, R_OUT);
  vec2 tIn  = hitCyl(ro, rd, R_IN);

  float safeRdY = (rd.y < -0.0001) ? rd.y : -0.0001;
  float tTopPlane = (Y_TOP - ro.y) / safeRdY;
  float tBotPlane = (Y_BOT - ro.y) / safeRdY;
  float tBaseTopPlane = (Y_BASE_TOP - ro.y) / safeRdY;

  vec3 pTop = ro + rd * tTopPlane;
  float rTop = length(pTop.xz);

  vec3 pOutN = ro + rd * tOut.x;
  vec3 pOutF = ro + rd * tOut.y;

  bool hitOuterWall = (tOut.x > 0.0 && pOutN.y >= Y_BOT && pOutN.y <= Y_TOP);
  bool hitTopCap = (tTopPlane > 0.0 && rTop <= R_OUT);
  bool hitCylSilhouette = hitOuterWall || hitTopCap;

  // Soft ambient contact shadow beneath cylinder base
  if (!hitCylSilhouette) {
    vec3 pFloor = ro + rd * tBotPlane;
    float rFloor = length(pFloor.xz);
    float shadowMask = smoothstep(R_OUT * 1.48, R_OUT * 0.72, rFloor) * smoothstep(-0.48, -0.30, p.y);
    if (shadowMask > 0.002) {
      float sa = shadowMask * 0.34;
      fragColor = vec4((COL_ABYSS * 0.8) * sa, sa);
    } else {
      fragColor = vec4(0.0);
    }
    return;
  }

  vec4 accum = vec4(0.0);

  // Outer silhouette anti-aliasing
  float edgeAA = 1.0;
  if (hitOuterWall) {
    float b = dot(ro.xz, rd.xz);
    float a = dot(rd.xz, rd.xz);
    float c = dot(ro.xz, ro.xz) - R_OUT * R_OUT;
    float disc = max(0.0, b * b - a * c);
    edgeAA *= smoothstep(0.0, 0.0014, disc);
    edgeAA *= smoothstep(Y_BOT - 0.002, Y_BOT + 0.003, pOutN.y);
  } else if (hitTopCap) {
    edgeAA *= smoothstep(R_OUT + 0.0025, R_OUT - 0.002, rTop);
  }

  // Determine interior bore traversal [tBoreEnter, tBoreExit]
  float tBoreEnter = -1.0;
  float tBoreExit = -1.0;
  bool enteredThroughTop = false;

  if (tTopPlane > 0.0 && rTop < R_IN) {
    tBoreEnter = tTopPlane;
    enteredThroughTop = true;
  } else if (tIn.x > 0.0) {
    vec3 pInN = ro + rd * tIn.x;
    if (pInN.y >= Y_BASE_TOP && pInN.y <= Y_TOP) {
      tBoreEnter = tIn.x;
    }
  }

  if (tBoreEnter > 0.0 && tIn.y > 0.0) {
    tBoreExit = min(tIn.y, tBaseTopPlane);
  }

  bool inBore = (tBoreEnter > 0.0 && tBoreExit > tBoreEnter);

  // Ray-liquid-surface intersection inside bore
  float tLiqEnter = -1.0;
  float tLiqExit = tBoreExit;
  bool hasTopSurf = false;
  vec3 pSurf = vec3(0.0);
  vec3 Nsurf = vec3(0.0, 1.0, 0.0);

  if (inBore) {
    vec3 pStart = ro + rd * tBoreEnter;
    float fStart = pStart.y - liquidH(pStart.xz, ySurfBase, sloshAngle, sloshEnergy, phase);
    vec3 pEnd = ro + rd * tBoreExit;
    float fEnd = pEnd.y - liquidH(pEnd.xz, ySurfBase, sloshAngle, sloshEnergy, phase);

    if (fStart <= 0.0) {
      tLiqEnter = tBoreEnter;
    } else if (fEnd <= 0.0) {
      const int SURF_MARCH_STEPS = 8;
      const int SURF_BISECT_STEPS = 4;
      float tA = tBoreEnter;
      float tB = tBoreExit;
      for (int i = 0; i < SURF_MARCH_STEPS; i++) {
        float tM = mix(tBoreEnter, tBoreExit, float(i + 1) / float(SURF_MARCH_STEPS));
        vec3 pm = ro + rd * tM;
        float fm = pm.y - liquidH(pm.xz, ySurfBase, sloshAngle, sloshEnergy, phase);
        if (fm <= 0.0) {
          tB = tM;
          break;
        }
        tA = tM;
      }
      for (int j = 0; j < SURF_BISECT_STEPS; j++) {
        float tMid = 0.5 * (tA + tB);
        vec3 pm = ro + rd * tMid;
        float fm = pm.y - liquidH(pm.xz, ySurfBase, sloshAngle, sloshEnergy, phase);
        if (fm > 0.0) tA = tMid;
        else tB = tMid;
      }
      tLiqEnter = 0.5 * (tA + tB);
      hasTopSurf = true;
      pSurf = ro + rd * tLiqEnter;
      Nsurf = liquidNormal(pSurf.xz, ySurfBase, sloshAngle, sloshEnergy, phase);
    }
  }

  float chordLen = (tLiqEnter > 0.0) ? max(0.0, tLiqExit - tLiqEnter) : 0.0;

  // =========================================================================
  // 1. BACK GLASS WALL + ETCHED TICKS + SNELL'S-LAW UNDERWATER REFRACTION
  // =========================================================================
  if (inBore) {
    vec3 pBack = ro + rd * tBoreExit;
    if (chordLen > 0.0) {
      vec3 pEntry = ro + rd * tLiqEnter;
      vec3 nEntry = hasTopSurf
        ? Nsurf
        : safeNormalize(vec3(pEntry.x, 0.0, pEntry.z));
      vec3 rdRef = refract(rd, nEntry, 1.0 / 1.333);
      if (dot(rdRef, rdRef) < 0.01) rdRef = rd;
      rdRef = safeNormalize(rdRef);

      float sBase = (rdRef.y < -0.0001)
        ? max(0.0, (Y_BASE_TOP - pEntry.y) / min(rdRef.y, -0.0001))
        : 100.0;

      if (hasTopSurf) {
        vec2 tRef = hitCyl(pEntry, rdRef, R_IN);
        float sHit = (tRef.y > 0.0) ? min(tRef.y, sBase) : sBase;
        pBack = pEntry + rdRef * max(0.0, sHit);
      } else {
        float denom = max(0.0001, dot(rdRef.xz, rdRef.xz));
        float sCyl = -2.0 * dot(pEntry.xz, rdRef.xz) / denom;
        pBack = pEntry + rdRef * max(0.0, min(sCyl, sBase));
      }
    }

    vec4 tickCol = evalBackTicks(pBack, yBaseline, activeMix);
    if (chordLen > 0.0) {
      tickCol.rgb = mix(tickCol.rgb, fluidTint, 0.22);
      tickCol.a = clamp(tickCol.a * 1.65, 0.0, 0.88);
    }
    accum = blendOver(accum, tickCol.rgb, tickCol.a);
  }

  // =========================================================================
  // 2. BEER-LAMBERT OBSIDIAN LIQUID VOLUME & BASE CAUSTIC POOL
  // =========================================================================
  if (chordLen > 0.0) {
    float edgeFactor = safePow(1.0 - clamp(chordLen / max(2.0 * R_IN, 0.0001), 0.0, 1.0), 1.8);
    vec3 pEntry = ro + rd * tLiqEnter;
    vec3 pExit  = ro + rd * tLiqExit;
    float midY = 0.5 * (pEntry.y + pExit.y);

    // Deep smoky obsidian core transitioning into grazing fluidTint near cylinder edges & meniscus
    float nearSurf = exp(-max(0.0, ySurfBase - midY) * 14.0) * 0.38;
    vec3 volCol = mix(COL_CORE, fluidTint, clamp(edgeFactor * 0.55 + nearSurf, 0.0, 0.78));
    float volAlpha = clamp(0.50 + 0.28 * (1.0 - edgeFactor), 0.0, 0.78);

    // Base caustic focus ring on top of solid glass base
    if (pExit.y <= Y_BASE_TOP + 0.015) {
      float rBaseNorm = length(pExit.xz) / max(R_IN, 0.0001);
      float cDist = (rBaseNorm - 0.62) / 0.22;
      float causticRing = exp(-(cDist * cDist));
      float shimmer = 0.75 + 0.25 * sin(pExit.x * 24.0 + phase * 1.3);
      volCol += (fluidTint * 0.45 + COL_FOG * 0.15) * causticRing * shimmer * (0.45 + 0.35 * sloshEnergy);
    }

    // 6 microscopic cavitation specks inside liquid volume
    const int BUBBLE_COUNT = 6;
    float bubbleSpec = 0.0;
    float speckVis = smoothstep(0.03, 0.25, sloshEnergy) * 0.85 + 0.15;
    for (int bi = 0; bi < BUBBLE_COUNT; bi++) {
      float fi = float(bi);
      vec3 bh = fract(sin(fi * vec3(127.1, 311.7, 74.7)) * 43758.5453);
      float bx = (bh.x - 0.5) * 2.0 * R_IN * 0.72 + sin(uTime * 2.2 + fi * 1.9) * 0.014;
      float cycle = fract(uTime * (0.28 + bh.y * 0.24) + bh.z);
      float by = mix(Y_BASE_TOP + 0.03, ySurfBase - 0.02, cycle);
      float bz = (bh.z - 0.5) * R_IN * 0.9;
      vec3 bPos = vec3(bx, by, bz);

      float tProj = dot(bPos - ro, rd);
      if (tProj > tLiqEnter && tProj < tLiqExit) {
        vec3 closest = ro + rd * tProj;
        float distB = length(closest - bPos);
        float br = max(0.0001, mix(0.0055, 0.0095, bh.x));
        if (distB < br) {
          float bn = sqrt(max(0.0, 1.0 - (distB * distB) / (br * br)));
          float rim = safePow(1.0 - bn, 2.2);
          float specDot = smoothstep(br * 0.48, 0.0, length((closest - bPos).xy - vec2(-0.35, 0.35) * br));
          bubbleSpec += (rim * 0.24 + specDot * 0.28) * speckVis;
        }
      }
    }
    volCol += COL_FOG * min(bubbleSpec, 0.28);

    accum = blendOver(accum, volCol, volAlpha);
  }

  // =========================================================================
  // 3. 3D ELLIPTICAL LIQUID SURFACE & 360° CAPILLARY MENISCUS RIM
  // =========================================================================
  if (hasTopSurf) {
    float F = 0.03 + 0.97 * safePow(1.0 - max(dot(Nsurf, -rd), 0.0), 4.5);
    vec3 Rsurf = reflect(rd, Nsurf);
    vec3 surfReflect = sampleStudioEnv(Rsurf, fluidTint);

    accum = blendOver(accum, surfReflect, clamp(F * 0.95, 0.0, 0.92));

    // 360 deg glass-contact meniscus band
    float rNorm = clamp(length(pSurf.xz) / max(R_IN, 0.0001), 0.0, 1.0);
    float meniscusMask = smoothstep(0.80, 0.97, rNorm);
    vec3 meniscusCol = COL_FOG * 0.72 + fluidTint * 0.55;
    if (sloshEnergy > 0.08) {
      meniscusCol += COL_VERM * (0.16 * clamp(sloshEnergy, 0.0, 1.0) * smoothstep(-0.05, 0.12, pSurf.x));
    }
    accum = blendOver(accum, meniscusCol, meniscusMask * 0.78);
  }

  // =========================================================================
  // 4. DOUBLE-WALLED BOROSILICATE GLASS THICKNESS & SOLID BASE PUCK
  // =========================================================================
  // Solid Glass Base Puck (Y_BOT <= y <= Y_BASE_TOP)
  bool inSolidBase = hitOuterWall && (pOutN.y <= Y_BASE_TOP || (tBoreExit >= tBaseTopPlane && tBoreEnter > 0.0));
  if (inSolidBase && !inBore) {
    vec3 nBase = safeNormalize(vec3(pOutN.x, 0.0, pOutN.z));
    float fresBase = safePow(1.0 - max(dot(nBase, -rd), 0.0), 3.0);
    vec3 baseCol = mix(COL_ABYSS * 1.15, fluidTint * 0.32 + COL_FOG * 0.28, fresBase);
    baseCol += fluidTint * (0.18 * smoothstep(Y_BOT, Y_BASE_TOP, pOutN.y));
    float botRim = smoothstep(0.015, 0.0, abs(pOutN.y - Y_BOT));
    baseCol += COL_FOG * (botRim * 0.28);
    accum = blendOver(accum, baseCol, 0.72);
  } else if (hitOuterWall && !inBore && !enteredThroughTop) {
    // Left & Right 15% Borosilicate Glass Wall Thickness (R_IN < r < R_OUT)
    vec3 nWall = safeNormalize(vec3(pOutN.x, 0.0, pOutN.z));
    float wallFres = safePow(1.0 - max(dot(nWall, -rd), 0.0), 2.4);
    float leftKeySide = smoothstep(-0.08, -0.18, pOutN.x);
    float submergedSide = smoothstep(ySurfBase + 0.012, ySurfBase - 0.015, pOutN.y);

    vec3 wallCol = COL_ABYSS;
    wallCol += COL_FOG * (0.55 * leftKeySide * wallFres);
    // Light piping along submerged glass walls
    wallCol += fluidTint * (0.65 * submergedSide * wallFres);
    float wallAlpha = clamp(0.42 + wallFres * 0.45, 0.0, 0.88);
    accum = blendOver(accum, wallCol, wallAlpha);
  }

  // Crisp 3D Elliptical Top Glass Rim Annulus (y == Y_TOP, R_IN <= r <= R_OUT)
  if (hitTopCap && rTop >= R_IN && rTop <= R_OUT) {
    float rimCenter = smoothstep(R_OUT, 0.5 * (R_IN + R_OUT), rTop) * smoothstep(R_IN, 0.5 * (R_IN + R_OUT), rTop);
    float topFres = 0.55 + 0.45 * smoothstep(-R_OUT, R_OUT, -pTop.x);
    vec3 rimCol = mix(COL_ABYSS, COL_FOG, 0.35 + 0.45 * rimCenter * topFres);
    float rimAlpha = clamp((0.28 + 0.22 * activeMix) + 0.35 * rimCenter, 0.0, 0.85);
    accum = blendOver(accum, rimCol, rimAlpha);
  }

  // =========================================================================
  // 5. OUTER CYLINDRICAL FRONT GLASS FRESNEL SPECULAR & HOVER GLINT
  // =========================================================================
  if (hitOuterWall) {
    vec3 nOut = safeNormalize(vec3(pOutN.x, 0.0, pOutN.z));
    float fresOut = safePow(1.0 - max(dot(nOut, -rd), 0.0), 4.2);
    vec3 rOut = reflect(rd, nOut);
    vec3 envOut = sampleStudioEnv(rOut, fluidTint);

    float frontSpecAlpha = clamp(
      0.06 + fresOut * (0.32 + 0.18 * activeMix) + smoothstep(0.65, 1.4, length(envOut)) * 0.24,
      0.0,
      0.86
    );
    accum = blendOver(accum, envOut, frontSpecAlpha);
  }

  // Subtle back-wall base floor reflection if viewed dry
  if (hitOuterWall && pOutF.y >= Y_BOT && pOutF.y <= Y_TOP && accum.a < 0.08) {
    accum = blendOver(accum, COL_ABYSS, 0.08);
  }

  float finalAlpha = clamp(accum.a * edgeAA, 0.0, 1.0);
  fragColor = vec4(accum.rgb * edgeAA, finalAlpha);
}
`

interface GpuResources {
  gl: WebGL2RenderingContext
  program: WebGLProgram
  vao: WebGLVertexArrayObject | null
  quadBuf: WebGLBuffer | null
  uResolutionLoc: WebGLUniformLocation | null
  uTimeLoc: WebGLUniformLocation | null
  uDprLoc: WebGLUniformLocation | null
  uLevelsLoc: WebGLUniformLocation | null
  uBaselinesLoc: WebGLUniformLocation | null
  uSloshAnglesLoc: WebGLUniformLocation | null
  uSloshEnergiesLoc: WebGLUniformLocation | null
  uPhasesLoc: WebGLUniformLocation | null
  uShockMixesLoc: WebGLUniformLocation | null
  uActivesLoc: WebGLUniformLocation | null
}

function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) {
    console.error('HydrostaticRack: failed to create WebGL2 shader')
    return null
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error'
    console.error('HydrostaticRack WebGL2 shader compile failed:', log)
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc)
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  const program = gl.createProgram()
  if (!program) {
    console.error('HydrostaticRack: failed to create WebGL2 program')
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Unknown program link error'
    console.error('HydrostaticRack WebGL2 program link failed:', log)
    gl.deleteProgram(program)
    return null
  }
  return program
}

function createInitialPhysics(chambers: ChamberConfig[]): ChamberPhysics[] {
  return [0, 1, 2, 3].map((i) => {
    const c = chambers[i]
    const range = c ? Math.max(1, c.max - c.min) : 1
    const norm = c ? clamp(0, (c.value - c.min) / range, 1) : 0
    const shockMix =
      c && c.isShockLever
        ? clamp(0, (c.value - c.baseline) / Math.max(1, c.max - c.baseline), 1)
        : 0
    return {
      displayLevel: norm,
      levelVel: 0,
      sloshAngle: 0,
      sloshVel: 0,
      sloshEnergy: 0,
      phase: i * 1.55,
      shockMix,
      activeMix: 0,
    }
  })
}

export function HydrostaticRack({ chambers }: HydrostaticRackProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const gpuRef = useRef<GpuResources | null>(null)

  const chambersRef = useRef(chambers)
  const physicsRef = useRef<ChamberPhysics[]>(createInitialPhysics(chambers))
  const draggingIdxRef = useRef<number | null>(null)
  const hoveredIdxRef = useRef<number | null>(null)
  const lastPointerRef = useRef({ x: 0, y: 0 })
  const lastEmittedValsRef = useRef<number[]>(chambers.map((c) => c.value))
  const sizeRef = useRef({ width: 400, height: 244, dpr: 1 })

  useEffect(() => {
    chambersRef.current = chambers
    for (let i = 0; i < chambers.length; i++) {
      lastEmittedValsRef.current[i] = chambers[i].value
    }
  }, [chambers])

  // ResizeObserver for single shared DPR-scaled WebGL2 canvas
  useEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (!stage || !canvas) return

    const syncSize = () => {
      const rect = stage.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w <= 0 || h <= 0) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      sizeRef.current = { width: w, height: h, dpr }
      const targetW = Math.round(w * dpr)
      const targetH = Math.round(h * dpr)
      if (targetW > 0 && targetH > 0 && (canvas.width !== targetW || canvas.height !== targetH)) {
        canvas.width = targetW
        canvas.height = targetH
      }
    }

    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  // Shared WebGL2 context + unified 4-chamber spring-damper physics rAF loop
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let contextLost = false
    const onContextLost = (e: Event) => {
      e.preventDefault()
      contextLost = true
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl || gl.isContextLost()) {
      canvas.removeEventListener('webglcontextlost', onContextLost)
      return
    }

    const program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE)
    if (!program) {
      canvas.removeEventListener('webglcontextlost', onContextLost)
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

    const gpu: GpuResources = {
      gl,
      program,
      vao,
      quadBuf,
      uResolutionLoc: gl.getUniformLocation(program, 'uResolution'),
      uTimeLoc: gl.getUniformLocation(program, 'uTime'),
      uDprLoc: gl.getUniformLocation(program, 'uDpr'),
      uLevelsLoc: gl.getUniformLocation(program, 'uLevels'),
      uBaselinesLoc: gl.getUniformLocation(program, 'uBaselines'),
      uSloshAnglesLoc: gl.getUniformLocation(program, 'uSloshAngles'),
      uSloshEnergiesLoc: gl.getUniformLocation(program, 'uSloshEnergies'),
      uPhasesLoc: gl.getUniformLocation(program, 'uPhases'),
      uShockMixesLoc: gl.getUniformLocation(program, 'uShockMixes'),
      uActivesLoc: gl.getUniformLocation(program, 'uActives'),
    }
    gpuRef.current = gpu

    let disposed = false
    let rafId = 0
    let lastTime = performance.now()
    let elapsed = 0

    const tick = (now: number) => {
      if (disposed) return

      const dt = Math.min(Math.max(0.001, (now - lastTime) / 1000), 0.032)
      lastTime = now
      elapsed += dt

      const currentChambers = chambersRef.current
      const phys = physicsRef.current

      const levels = [0, 0, 0, 0]
      const baselines = [0, 0, 0, 0]
      const sloshAngles = [0, 0, 0, 0]
      const sloshEnergies = [0, 0, 0, 0]
      const phases = [0, 0, 0, 0]
      const shockMixes = [0, 0, 0, 0]
      const actives = [0, 0, 0, 0]

      for (let i = 0; i < 4; i++) {
        const c = currentChambers[i]
        const p = phys[i]
        if (!c || !p) continue

        const range = Math.max(1, c.max - c.min)
        const target = clamp(0, (c.value - c.min) / range, 1)
        const baselineNorm = clamp(0, (c.baseline - c.min) / range, 1)
        const isDragging = draggingIdxRef.current === i
        const isActive = isDragging || hoveredIdxRef.current === i

        // Level spring-damper
        const stiffness = isDragging ? 420 : 155
        const damping = isDragging ? 30 : 15.5
        const force = (target - p.displayLevel) * stiffness
        p.levelVel = (p.levelVel + force * dt) * Math.exp(-damping * dt)
        p.displayLevel = clamp(0, p.displayLevel + p.levelVel * dt, 1)
        p.sloshEnergy = Math.min(
          1.0,
          p.sloshEnergy + Math.abs(p.levelVel) * dt * 1.6
        )

        // Slosh pendulum & wave phase
        const sloshAcc = -115.0 * p.sloshAngle - 4.4 * p.sloshVel
        p.sloshVel += sloshAcc * dt
        p.sloshAngle = clamp(-0.55, p.sloshAngle + p.sloshVel * dt, 0.55)
        p.sloshEnergy *= Math.exp(-2.4 * dt)
        p.phase += dt * (2.2 + p.sloshEnergy * 5.8)

        const targetShockMix = c.isShockLever
          ? clamp(0, (c.value - c.baseline) / Math.max(1, c.max - c.baseline), 1)
          : 0
        p.shockMix += (targetShockMix - p.shockMix) * Math.min(1, dt * 10)
        p.activeMix += ((isActive ? 1 : 0) - p.activeMix) * Math.min(1, dt * 12)

        levels[i] = p.displayLevel
        baselines[i] = baselineNorm
        sloshAngles[i] = p.sloshAngle
        sloshEnergies[i] = p.sloshEnergy
        phases[i] = p.phase
        shockMixes[i] = p.shockMix
        actives[i] = p.activeMix
      }

      if (canvas.width === 0 || canvas.height === 0 || contextLost || gl.isContextLost()) {
        rafId = requestAnimationFrame(tick)
        return
      }

      const { dpr } = sizeRef.current
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)

      gl.useProgram(program)
      gl.bindVertexArray(vao)
      gl.uniform2f(gpu.uResolutionLoc, canvas.width, canvas.height)
      gl.uniform1f(gpu.uTimeLoc, elapsed)
      gl.uniform1f(gpu.uDprLoc, dpr)
      gl.uniform4f(
        gpu.uLevelsLoc,
        levels[0],
        levels[1],
        levels[2],
        levels[3]
      )
      gl.uniform4f(
        gpu.uBaselinesLoc,
        baselines[0],
        baselines[1],
        baselines[2],
        baselines[3]
      )
      gl.uniform4f(
        gpu.uSloshAnglesLoc,
        sloshAngles[0],
        sloshAngles[1],
        sloshAngles[2],
        sloshAngles[3]
      )
      gl.uniform4f(
        gpu.uSloshEnergiesLoc,
        sloshEnergies[0],
        sloshEnergies[1],
        sloshEnergies[2],
        sloshEnergies[3]
      )
      gl.uniform4f(
        gpu.uPhasesLoc,
        phases[0],
        phases[1],
        phases[2],
        phases[3]
      )
      gl.uniform4f(
        gpu.uShockMixesLoc,
        shockMixes[0],
        shockMixes[1],
        shockMixes[2],
        shockMixes[3]
      )
      gl.uniform4f(
        gpu.uActivesLoc,
        actives[0],
        actives[1],
        actives[2],
        actives[3]
      )
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindVertexArray(null)

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      if (gpuRef.current === gpu) {
        gpuRef.current = null
      }
      gl.deleteBuffer(quadBuf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
    }
  }, [])

  const updateChamberFromClientY = (
    idx: number,
    clientY: number,
    slotEl: HTMLDivElement
  ) => {
    const c = chambersRef.current[idx]
    if (!c) return
    const rect = slotEl.getBoundingClientRect()
    const padTop = 26
    const padBottom = 26
    const usableH = Math.max(1, rect.height - padTop - padBottom)
    const norm = clamp(0, 1 - (clientY - rect.top - padTop) / usableH, 1)
    const step = c.step ?? 1
    const range = Math.max(1, c.max - c.min)
    const rawVal = c.min + norm * range
    const stepped = clamp(
      c.min,
      c.min + Math.round((rawVal - c.min) / step) * step,
      c.max
    )

    if (stepped !== lastEmittedValsRef.current[idx]) {
      lastEmittedValsRef.current[idx] = stepped
      soundEngine.playChamberDetent((stepped - c.min) / range)
      c.onChange(stepped)
    }
  }

  const handlePointerDown = (
    idx: number,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    draggingIdxRef.current = idx
    lastPointerRef.current = { x: e.clientX, y: e.clientY }
    const p = physicsRef.current[idx]
    if (p) {
      p.sloshEnergy = Math.min(1, p.sloshEnergy + 0.16)
    }
    updateChamberFromClientY(idx, e.clientY, e.currentTarget)
  }

  const handlePointerMove = (
    idx: number,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (draggingIdxRef.current !== idx) return
    const dx = e.clientX - lastPointerRef.current.x
    const dy = e.clientY - lastPointerRef.current.y
    lastPointerRef.current = { x: e.clientX, y: e.clientY }

    const p = physicsRef.current[idx]
    if (p) {
      const sign = dx >= 0 ? 1 : -1
      p.sloshVel = clamp(
        -3.8,
        p.sloshVel + clamp(dx * 0.022, -1.1, 1.1) + dy * 0.009 * sign,
        3.8
      )
      p.sloshEnergy = Math.min(1, p.sloshEnergy + Math.abs(dy) * 0.014)
    }
    updateChamberFromClientY(idx, e.clientY, e.currentTarget)
  }

  const endDrag = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingIdxRef.current !== idx) return
    draggingIdxRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleDoubleClick = (idx: number) => {
    const c = chambersRef.current[idx]
    if (!c) return
    const p = physicsRef.current[idx]
    if (p) {
      p.sloshEnergy = Math.min(1, p.sloshEnergy + 0.35)
    }
    if (c.value !== c.baseline) {
      lastEmittedValsRef.current[idx] = c.baseline
      const range = Math.max(1, c.max - c.min)
      soundEngine.playChamberDetent((c.baseline - c.min) / range)
      c.onChange(c.baseline)
    }
  }

  const handleKeyDown = (
    idx: number,
    e: React.KeyboardEvent<HTMLDivElement>
  ) => {
    const c = chambersRef.current[idx]
    if (!c) return
    const step = c.step ?? 1
    const bigStep = step * 5
    let next: number | null = null

    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      next = clamp(c.min, c.value + (e.shiftKey ? bigStep : step), c.max)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      next = clamp(c.min, c.value - (e.shiftKey ? bigStep : step), c.max)
    } else if (e.key === 'Home') {
      next = c.min
    } else if (e.key === 'End') {
      next = c.max
    } else if (e.key === 'Backspace' || e.key === '0') {
      next = c.baseline
    }

    if (next !== null) {
      e.preventDefault()
      const p = physicsRef.current[idx]
      if (p) {
        p.sloshEnergy = Math.min(1, p.sloshEnergy + 0.18)
      }
      if (next !== c.value) {
        lastEmittedValsRef.current[idx] = next
        const range = Math.max(1, c.max - c.min)
        soundEngine.playChamberDetent((next - c.min) / range)
        c.onChange(next)
      }
    }
  }

  return (
    <div className="w-full select-none">
      {/* Top Value Readout Row */}
      <div className="grid grid-cols-4 gap-2 mb-2">
        {chambers.map((c) => {
          const delta = c.value - c.baseline
          const isWorsening = c.isShockLever ? delta > 0 : delta < 0
          return (
            <div key={c.id} className="flex flex-col items-center text-center">
              <div className="font-mono font-semibold text-[18px] sm:text-[19px] leading-none tabular-nums text-[#E8EEF2]">
                {c.value}
                {c.unit}
              </div>
              <div
                className={`font-mono text-[11px] tabular-nums mt-1 h-4 ${
                  delta === 0
                    ? 'text-[#E8EEF2]/28'
                    : isWorsening
                      ? 'text-[#FF6B3D]'
                      : 'text-[#7AA2FF]'
                }`}
              >
                {delta === 0
                  ? 'Base'
                  : delta > 0
                    ? `+${delta}${c.unit}`
                    : `${delta}${c.unit}`}
              </div>
            </div>
          )
        })}
      </div>

      {/* Central Interactive Glass Stage */}
      <div ref={stageRef} className="relative w-full h-[244px] select-none">
        {/* Bottom Layer: Single Shared 3D Raytraced WebGL2 Canvas */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Top Layer: 4 Completely Transparent Interactive Hit-Zones */}
        <div className="relative z-10 grid grid-cols-4 w-full h-full">
          {chambers.map((c, idx) => (
            <div
              key={c.id}
              role="slider"
              tabIndex={0}
              aria-label={c.label}
              aria-valuemin={c.min}
              aria-valuemax={c.max}
              aria-valuenow={c.value}
              aria-valuetext={`${c.value}${c.unit}`}
              onPointerEnter={() => {
                hoveredIdxRef.current = idx
              }}
              onPointerLeave={() => {
                if (hoveredIdxRef.current === idx) {
                  hoveredIdxRef.current = null
                }
              }}
              onPointerDown={(e) => handlePointerDown(idx, e)}
              onPointerMove={(e) => handlePointerMove(idx, e)}
              onPointerUp={(e) => endDrag(idx, e)}
              onPointerCancel={(e) => endDrag(idx, e)}
              onDoubleClick={() => handleDoubleClick(idx)}
              onKeyDown={(e) => handleKeyDown(idx, e)}
              className="bg-transparent border-0 w-full h-full cursor-ns-resize touch-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[#E8EEF2]/30 rounded-xl"
            />
          ))}
        </div>
      </div>

      {/* Bottom Label Row */}
      <div className="grid grid-cols-4 gap-2 mt-2 text-center">
        {chambers.map((c) => (
          <div key={c.id}>
            <div className="font-sans text-[12px] font-medium text-[#E8EEF2]/78 leading-snug">
              {c.label}
            </div>
            <div className="font-mono text-[10px] text-[#E8EEF2]/28 mt-0.5 tabular-nums">
              {c.min}–{c.max}
              {c.unit}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
