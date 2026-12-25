export const WATERLINE_DURATION_MS = 1550
export const WATERLINE_SEGMENTS = 64

export interface WaterlineParams {
  baseY: number
  amp: number
  phase: number
}

/**
 * Guaranteed [0, 1] monotonic hydrodynamic plunge easing:
 * Fast heavy plunge entry from bottom, viscous liquid drag as camera settles deep underwater.
 */
export function easeSubmerge(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  const smooth = c * c * (3 - 2 * c)
  const tail = 1 - Math.pow(1 - c, 2.45)
  return smooth * 0.28 + tail * 0.72
}

/**
 * Computes shared base elevation, wave swell amplitude, and lateral phase for progress t in [0, 1].
 */
export function computeWaterlineParams(t: number): WaterlineParams {
  const c = Math.max(0, Math.min(1, t))
  const eased = easeSubmerge(c)
  return {
    baseY: 1.1 - eased * 1.32,
    amp: 0.036 * Math.sin(Math.min(1, c / 0.85) * Math.PI),
    phase: c * 6.8,
  }
}

/**
 * Multi-harmonic asymmetric Gerstner-style front wave (mirrors GLSL evalFrontWave line-for-line).
 * x in [0, 1], returns normalized yTop in screen space (0 = top, 1 = bottom).
 */
export function evalFrontWave(
  x: number,
  baseY: number,
  amp: number,
  phase: number
): number {
  const w1 = Math.sin(x * 4.7 + phase * 0.85) * 0.48
  const w2 = Math.sin(x * 9.3 - phase * 1.35 + 1.1) * 0.27
  const w3 = Math.cos(x * 15.8 + phase * 1.95 + 2.4) * 0.15
  const w4 = Math.sin(x * 26.5 - phase * 2.6) * 0.1
  // Slight crest sharpening (trochoidal bias: crests slightly sharper than troughs)
  const raw = w1 + w2 + w3 + w4
  const sharpened = raw - 0.18 * (raw * raw - 0.35)
  return baseY + amp * sharpened
}

/**
 * Builds the closed SVG objectBoundingBox polygon enclosing the submerged region below evalFrontWave.
 */
export function buildWaterlineClipPath(
  baseY: number,
  amp: number,
  phase: number
): string {
  const parts: string[] = ['M 0,1']
  for (let i = 0; i <= WATERLINE_SEGMENTS; i++) {
    const x = i / WATERLINE_SEGMENTS
    const y = Math.max(0, Math.min(1, evalFrontWave(x, baseY, amp, phase)))
    parts.push(`L ${x.toFixed(4)},${y.toFixed(5)}`)
  }
  parts.push('L 1,1 Z')
  return parts.join(' ')
}
