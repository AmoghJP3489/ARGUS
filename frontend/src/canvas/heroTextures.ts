export interface ArgusBounds {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface HeroLayers {
  layerA: HTMLCanvasElement
  layerB: HTMLCanvasElement
  layerFeatures: HTMLCanvasElement
  argusBounds: ArgusBounds
  maskLineUvY: number
  wordmarkHeightUv: number
  maskHalfWidthUv: number
}

interface WordmarkGeometry {
  width: number
  height: number
  cx: number
  cy: number
  argusFontSize: number
  argusTrackingEm: number
  argusWordLeft: number
  argusBaselineY: number
  argusDotX: number
  argusDotY: number
  argusDotRadius: number
  argusBounds: ArgusBounds
  featuresWordLeft: number
  featuresDotX: number
  featuresWidth: number
  argusCapHeight: number
  revealFontSize: number
  revealTrackingEm: number
  revealLine1Left: number
  revealLine1Y: number
  revealLine2Left: number
  revealLine2Y: number
  revealDotX: number
  revealDotY: number
  revealDotRadius: number
}

function clamp(min: number, value: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function measureTrackedWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  trackingEm: number,
  fontSizePx: number
): number {
  const trackingPx = trackingEm * fontSizePx
  const trackedCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string }

  if (typeof trackedCtx.letterSpacing === 'string') {
    trackedCtx.letterSpacing = `${trackingPx}px`
    const w = ctx.measureText(text).width
    trackedCtx.letterSpacing = '0px'
    return w
  }

  let total = 0
  for (let i = 0; i < text.length; i++) {
    total += ctx.measureText(text[i]).width
    if (i < text.length - 1) total += trackingPx
  }
  return total
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingEm: number,
  fontSizePx: number,
  align: 'left' | 'right' = 'left'
): number {
  const trackingPx = trackingEm * fontSizePx
  const trackedCtx = ctx as CanvasRenderingContext2D & { letterSpacing?: string }

  if (typeof trackedCtx.letterSpacing === 'string') {
    trackedCtx.letterSpacing = `${trackingPx}px`
    const prevAlign = ctx.textAlign
    ctx.textAlign = align
    ctx.fillText(text, x, y)
    const width = ctx.measureText(text).width
    ctx.textAlign = prevAlign
    trackedCtx.letterSpacing = '0px'
    return width
  }

  const totalWidth = measureTrackedWidth(ctx, text, trackingEm, fontSizePx)
  let cursorX = align === 'right' ? x - totalWidth : x
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    ctx.fillText(ch, cursorX, y)
    cursorX += ctx.measureText(ch).width + (i < text.length - 1 ? trackingPx : 0)
  }
  ctx.textAlign = prevAlign
  return totalWidth
}

function measureGlyphCapHeight(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSizePx: number
): number {
  const metrics = ctx.measureText(text)
  if (metrics.actualBoundingBoxAscent > 0) {
    return metrics.actualBoundingBoxAscent
  }
  return fontSizePx * 0.72
}

function computeGeometry(
  measureCtx: CanvasRenderingContext2D,
  width: number,
  height: number
): WordmarkGeometry {
  const cx = width * 0.5
  const cy = height * 0.49

  // Layer A: Clash Display 700, balanced ~52%-68% desktop span
  const argusTrackingEm = -0.025
  let argusFontSize = clamp(76, width * 0.145, 224)

  const measureDisplayWord = (word: string, fontPx: number) => {
    measureCtx.font = `700 ${fontPx}px "Clash Display", sans-serif`
    const textW = measureTrackedWidth(measureCtx, word, argusTrackingEm, fontPx)
    const dRadius = fontPx * 0.068
    const dGap = fontPx * 0.032
    return {
      textW,
      dRadius,
      dGap,
      totalW: textW + dGap + dRadius * 2,
    }
  }

  let argusMeasured = measureDisplayWord('ARGUS', argusFontSize)
  const maxArgusWidth = width >= 640 ? width * 0.68 : width * 0.8
  if (argusMeasured.totalW > maxArgusWidth && argusMeasured.totalW > 0) {
    argusFontSize = argusFontSize * (maxArgusWidth / argusMeasured.totalW)
    argusMeasured = measureDisplayWord('ARGUS', argusFontSize)
  }

  // Exact matching size & baseline Y for "Features."
  const featuresMeasured = measureDisplayWord('Features', argusFontSize)

  measureCtx.font = `700 ${argusFontSize}px "Clash Display", sans-serif`
  const argusCapHeight = measureGlyphCapHeight(measureCtx, 'ARGUS', argusFontSize)
  const argusWordLeft = cx - argusMeasured.totalW * 0.5
  const argusBaselineY = cy + argusCapHeight * 0.5
  const argusDotX =
    argusWordLeft +
    argusMeasured.textW +
    argusMeasured.dGap +
    argusMeasured.dRadius
  const argusDotY = argusBaselineY - argusMeasured.dRadius

  const featuresWordLeft = cx - featuresMeasured.totalW * 0.5
  const featuresDotX =
    featuresWordLeft +
    featuresMeasured.textW +
    featuresMeasured.dGap +
    featuresMeasured.dRadius

  const padX = argusFontSize * 0.1
  const padY = argusFontSize * 0.18
  const left = argusWordLeft - padX
  const right = argusWordLeft + argusMeasured.totalW + padX
  const top = cy - argusCapHeight * 0.5 - padY
  const bottom = cy + argusCapHeight * 0.5 + padY

  const argusBounds: ArgusBounds = {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }

  // Layer B: Stacked Clash Display 700 "CAUSAL / INTELLIGENCE." aligned to ~94% of argusBounds.width
  const revealTrackingEm = -0.02
  const measureLine2 = (fontPx: number) => {
    measureCtx.font = `700 ${fontPx}px "Clash Display", sans-serif`
    const wordW = measureTrackedWidth(
      measureCtx,
      'INTELLIGENCE',
      revealTrackingEm,
      fontPx
    )
    const dRadius = fontPx * 0.068
    const dGap = fontPx * 0.03
    return {
      wordW,
      dRadius,
      dGap,
      totalW: wordW + dGap + dRadius * 2,
    }
  }

  let revealFontSize = clamp(24, argusBounds.width * 0.11, 108)
  const probeLine2 = measureLine2(revealFontSize)
  const targetRevealWidth = argusBounds.width * 0.94
  if (probeLine2.totalW > 0) {
    revealFontSize = revealFontSize * (targetRevealWidth / probeLine2.totalW)
  }

  let finalLine2 = measureLine2(revealFontSize)
  if (finalLine2.totalW > argusBounds.width * 0.95 && finalLine2.totalW > 0) {
    revealFontSize = revealFontSize * ((argusBounds.width * 0.94) / finalLine2.totalW)
    finalLine2 = measureLine2(revealFontSize)
  }

  measureCtx.font = `700 ${revealFontSize}px "Clash Display", sans-serif`
  const line1Width = measureTrackedWidth(
    measureCtx,
    'CAUSAL',
    revealTrackingEm,
    revealFontSize
  )
  const revealCapHeight = measureGlyphCapHeight(
    measureCtx,
    'INTELLIGENCE',
    revealFontSize
  )
  const revealLineHeight = revealFontSize * 0.92
  const revealLine1Y = cy - (revealLineHeight - revealCapHeight) * 0.5
  const revealLine2Y = revealLine1Y + revealLineHeight

  const revealLine1Left = cx - line1Width * 0.5
  const revealLine2Left = cx - finalLine2.totalW * 0.5
  const revealDotRadius = finalLine2.dRadius
  const revealDotX =
    revealLine2Left + finalLine2.wordW + finalLine2.dGap + revealDotRadius
  const revealDotY = revealLine2Y - revealDotRadius

  return {
    width,
    height,
    cx,
    cy,
    argusFontSize,
    argusTrackingEm,
    argusWordLeft,
    argusBaselineY,
    argusDotX,
    argusDotY,
    argusDotRadius: argusMeasured.dRadius,
    argusBounds,
    featuresWordLeft,
    featuresDotX,
    featuresWidth: featuresMeasured.totalW,
    argusCapHeight,
    revealFontSize,
    revealTrackingEm,
    revealLine1Left,
    revealLine1Y,
    revealLine2Left,
    revealLine2Y,
    revealDotX,
    revealDotY,
    revealDotRadius,
  }
}

function drawLayerA(
  canvas: HTMLCanvasElement,
  g: WordmarkGeometry,
  scale: number
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Transparent alpha typography canvas (WebGL2 renders #070F18 + constellation behind)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  ctx.textBaseline = 'alphabetic'
  ctx.font = `700 ${g.argusFontSize}px "Clash Display", sans-serif`
  ctx.fillStyle = '#E8EEF2'
  drawTrackedText(
    ctx,
    'ARGUS',
    g.argusWordLeft,
    g.argusBaselineY,
    g.argusTrackingEm,
    g.argusFontSize
  )

  ctx.fillStyle = '#FF4200'
  ctx.beginPath()
  ctx.arc(g.argusDotX, g.argusDotY, g.argusDotRadius, 0, Math.PI * 2)
  ctx.fill()
}

function drawLayerFeatures(
  canvas: HTMLCanvasElement,
  g: WordmarkGeometry,
  scale: number
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  // Monumental "Features." at exact matching display size, baseline Y, and centering as ARGUS.
  ctx.textBaseline = 'alphabetic'
  ctx.font = `700 ${g.argusFontSize}px "Clash Display", sans-serif`
  ctx.fillStyle = '#E8EEF2'
  drawTrackedText(
    ctx,
    'Features',
    g.featuresWordLeft,
    g.argusBaselineY,
    g.argusTrackingEm,
    g.argusFontSize
  )

  ctx.fillStyle = '#FF4200'
  ctx.beginPath()
  ctx.arc(g.featuresDotX, g.argusDotY, g.argusDotRadius, 0, Math.PI * 2)
  ctx.fill()

  // Quiet centered subtitle matching Layer A's subtitle size, weight, color, and exact Y-offset
  const subFontSize = g.width >= 768 ? 17 : 15
  const subTop = Math.round(g.argusBounds.bottom + 24) + subFontSize * 0.16
  ctx.font = `500 ${subFontSize}px "Plus Jakarta Sans", sans-serif`
  ctx.fillStyle = 'rgba(232, 238, 242, 0.55)'
  ctx.textBaseline = 'top'
  const subtitle = 'Document verification, risk intelligence, and causal proof.'
  const subWidth = measureTrackedWidth(ctx, subtitle, -0.01, subFontSize)
  drawTrackedText(
    ctx,
    subtitle,
    g.cx - subWidth * 0.5,
    subTop,
    -0.01,
    subFontSize,
    'left'
  )
}

function drawCornerTypography(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  const padX = clamp(28, width * 0.045, 72)
  const padTop = 104
  const padBottom = 92
  const showFullCorners = width >= 640

  ctx.save()
  ctx.textBaseline = 'alphabetic'

  // 1. Top-Left (always drawn)
  ctx.font = '500 13px "Plus Jakarta Sans", sans-serif'
  ctx.fillStyle = 'rgba(244, 247, 250, 0.72)'
  ctx.textAlign = 'left'
  ctx.fillText('Hidden Signal', padX, padTop)

  ctx.font = '600 14.5px "Clash Display", sans-serif'
  ctx.fillStyle = '#F4F7FA'
  ctx.fillText('Proof over probability.', padX, padTop + 20)

  // 2. Top-Right (desktop/tablet >= 640px)
  if (showFullCorners) {
    const rightX = width - padX

    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif'
    ctx.fillStyle = 'rgba(244, 247, 250, 0.72)'
    ctx.textAlign = 'right'
    ctx.fillText('Causal Engine', rightX, padTop)

    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif'
    ctx.fillStyle = '#F4F7FA'
    ctx.fillText('Counterfactual core', rightX, padTop + 20)
  }

  // 3. Bottom-Left (desktop/tablet >= 640px)
  if (showFullCorners) {
    const lineHeight = 13.5 * 1.45
    const bottomY = height - padBottom
    ctx.font = '500 13.5px "Plus Jakarta Sans", sans-serif'
    ctx.fillStyle = 'rgba(244, 247, 250, 0.85)'
    ctx.textAlign = 'left'
    ctx.fillText(
      'Every disruption leaves a causal signature',
      padX,
      bottomY - lineHeight
    )
    ctx.fillText('long before transit stalls.', padX, bottomY)
  }

  // 4. Bottom-Right (always drawn)
  {
    const rightX = width - padX
    const bottomY = height - padBottom

    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif'
    ctx.fillStyle = 'rgba(244, 247, 250, 0.78)'
    ctx.textAlign = 'right'
    ctx.fillText('Zero blind spots', rightX, bottomY)
  }

  ctx.restore()
}

function drawLayerB(
  canvas: HTMLCanvasElement,
  g: WordmarkGeometry,
  scale: number
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Transparent alpha typography canvas (WebGL2 renders #1442FF Cobalt + chrome aperture behind)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  drawCornerTypography(ctx, g.width, g.height)

  ctx.textBaseline = 'alphabetic'
  ctx.font = `700 ${g.revealFontSize}px "Clash Display", sans-serif`
  ctx.fillStyle = '#F4F7FA'

  drawTrackedText(
    ctx,
    'CAUSAL',
    g.revealLine1Left,
    g.revealLine1Y,
    g.revealTrackingEm,
    g.revealFontSize
  )
  drawTrackedText(
    ctx,
    'INTELLIGENCE',
    g.revealLine2Left,
    g.revealLine2Y,
    g.revealTrackingEm,
    g.revealFontSize
  )

  ctx.fillStyle = '#FF4200'
  ctx.beginPath()
  ctx.arc(g.revealDotX, g.revealDotY, g.revealDotRadius, 0, Math.PI * 2)
  ctx.fill()
}

export async function createFeaturesTexture(
  width: number,
  height: number,
  dpr: number
): Promise<HTMLCanvasElement> {
  await Promise.allSettled([
    document.fonts.load('700 160px "Clash Display"'),
    document.fonts.load('500 17px "Plus Jakarta Sans"'),
    document.fonts.ready,
  ])

  const scale = Math.min(dpr || 1, 2)
  const safeW = Math.max(1, Math.floor(width))
  const safeH = Math.max(1, Math.floor(height))
  const pixelW = Math.max(1, Math.round(safeW * scale))
  const pixelH = Math.max(1, Math.round(safeH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = pixelW
  canvas.height = pixelH

  const ctx = canvas.getContext('2d')
  if (ctx) {
    const geometry = computeGeometry(ctx, safeW, safeH)
    drawLayerFeatures(canvas, geometry, scale)
  }

  return canvas
}

export async function renderHeroLayers(
  width: number,
  height: number,
  dpr: number
): Promise<HeroLayers> {
  await Promise.allSettled([
    document.fonts.load('700 160px "Clash Display"'),
    document.fonts.load('600 64px "Clash Display"'),
    document.fonts.load('600 14px "Clash Display"'),
    document.fonts.load('500 11px "JetBrains Mono"'),
    document.fonts.load('500 13.5px "Plus Jakarta Sans"'),
    document.fonts.load('500 17px "Plus Jakarta Sans"'),
    document.fonts.ready,
  ])

  const scale = Math.min(dpr || 1, 2)
  const safeW = Math.max(1, Math.floor(width))
  const safeH = Math.max(1, Math.floor(height))
  const pixelW = Math.max(1, Math.round(safeW * scale))
  const pixelH = Math.max(1, Math.round(safeH * scale))

  const layerA = document.createElement('canvas')
  layerA.width = pixelW
  layerA.height = pixelH

  const layerB = document.createElement('canvas')
  layerB.width = pixelW
  layerB.height = pixelH

  const layerFeatures = document.createElement('canvas')
  layerFeatures.width = pixelW
  layerFeatures.height = pixelH

  const measureCtx = layerA.getContext('2d')
  if (!measureCtx) {
    return {
      layerA,
      layerB,
      layerFeatures,
      argusBounds: {
        left: safeW * 0.25,
        top: safeH * 0.35,
        right: safeW * 0.75,
        bottom: safeH * 0.65,
        width: safeW * 0.5,
        height: safeH * 0.3,
      },
      maskLineUvY: 0.44,
      wordmarkHeightUv: 0.16,
      maskHalfWidthUv: 0.32,
    }
  }

  const geometry = computeGeometry(measureCtx, safeW, safeH)
  drawLayerA(layerA, geometry, scale)
  drawLayerB(layerB, geometry, scale)
  drawLayerFeatures(layerFeatures, geometry, scale)

  const maskOffsetPx = Math.max(4, Math.min(8, geometry.argusFontSize * 0.045))
  const maskLineCanvasY = geometry.argusBaselineY + maskOffsetPx
  const maskLineUvY = 1.0 - maskLineCanvasY / safeH
  const wordmarkHeightUv =
    (geometry.argusCapHeight + geometry.argusFontSize * 0.24) / safeH
  const maskHalfWidthUv =
    (Math.max(geometry.argusBounds.width, geometry.featuresWidth) * 0.56) / safeW

  return {
    layerA,
    layerB,
    layerFeatures,
    argusBounds: geometry.argusBounds,
    maskLineUvY,
    wordmarkHeightUv,
    maskHalfWidthUv,
  }
}
