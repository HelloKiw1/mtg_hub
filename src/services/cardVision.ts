import { orderCorners } from './liveGeometry.ts'
import type { CardDetection, Point, Quad } from './liveGeometry'
import { cardQuadsFromSegments, quadArea } from './cardGeometry.ts'
type Cv = typeof import('@techstark/opencv-js')
type Mat = import('@techstark/opencv-js').Mat

export interface PixelFrame { width: number; height: number; data: Uint8ClampedArray }

function distance(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y) }

export function rectifyMat(cv: Cv, source: Mat, corners: Quad, width: number, height: number): Mat {
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flatMap((point) => [point.x * source.cols, point.y * source.rows]))
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width - 1, 0, width - 1, height - 1, 0, height - 1])
  let transform: Mat | null = null
  const result = new cv.Mat()
  try {
    transform = cv.getPerspectiveTransform(from, to)
    cv.warpPerspective(source, result, transform, new cv.Size(width, height), cv.INTER_LINEAR, cv.BORDER_REPLICATE)
    return result
  } catch (error) { result.delete(); throw error }
  finally { from.delete(); to.delete(); transform?.delete() }
}

function fingerprint(cv: Cv, source: Mat, corners: Quad): number[] {
  const small = rectifyMat(cv, source, corners, 20, 28)
  try {
    const pixels = small.data
    // Artwork/color distinguishes cards sharing the same frame and text layout.
    // Exclude the border and footer so slight corner jitter does not look like a new card.
    const values: number[] = []
    for (let y = 3; y < 21; y++) for (let x = 2; x < 18; x++) {
      const i = (y * 20 + x) * 4
      values.push(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!)
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    const deviation = Math.max(24, Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length))
    return values.map((value) => (value - mean) / (deviation * 3))
  } finally { small.delete() }
}

export function frameSignature(cv: Cv, frame: PixelFrame, corners: Quad): number[] {
  const source = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data)
  try { return fingerprint(cv, source, corners) }
  finally { source.delete() }
}

function nested(a: Quad, b: Quad): boolean {
  const box = (q: Quad) => ({ left: Math.min(...q.map((p) => p.x)), right: Math.max(...q.map((p) => p.x)), top: Math.min(...q.map((p) => p.y)), bottom: Math.max(...q.map((p) => p.y)) })
  const x = box(a), y = box(b)
  const intersection = Math.max(0, Math.min(x.right, y.right) - Math.max(x.left, y.left)) * Math.max(0, Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top))
  return intersection / Math.min((x.right - x.left) * (x.bottom - x.top), (y.right - y.left) * (y.bottom - y.top)) > 0.65
}

function edgeCoverage(edges: Mat, corners: Quad, onlySide?: number): number[] {
  const pixels = edges.data
  const width = edges.cols, height = edges.rows
  return corners.map((a, n) => {
    if (onlySide !== undefined && n !== onlySide) return 1
    const b = corners[(n + 1) % 4]!
    const samples = Math.max(24, Math.round(Math.hypot(a.x - b.x, a.y - b.y)))
    let supported = 0
    for (let i = 0; i <= samples; i++) {
      const x = Math.round(a.x + (b.x - a.x) * i / samples), y = Math.round(a.y + (b.y - a.y) * i / samples)
      let found = false
      for (let dy = -2; dy <= 2 && !found; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height && pixels[(y + dy) * width + x + dx]! > 0) { found = true; break }
      }
      if (found) supported++
    }
    return supported / (samples + 1)
  })
}

function printedCardEvidence(cv: Cv, source: Mat, corners: Quad): boolean {
  // Every proposal must resemble a printed front: a mostly uniform
  // title strip, text detail and horizontal frame separators. This is a
  // conservative layout check, not a classifier for every Magic treatment.
  const card = rectifyMat(cv, source, corners, 84, 120)
  try {
    const pixels = card.data
    const detail = (top: number, bottom: number) => {
      let total = 0, count = 0
      for (let y = Math.round(top * 120); y < bottom * 120; y++) for (let x = 5; x < 78; x++) {
        const i = (y * 84 + x) * 4
        total += Math.abs(pixels[i]! - pixels[i + 4]!) * .299 + Math.abs(pixels[i + 1]! - pixels[i + 5]!) * .587 + Math.abs(pixels[i + 2]! - pixels[i + 6]!) * .114
        count++
      }
      return total / count
    }
    const separator = (top: number, bottom: number) => {
      let best = 0
      for (let y = Math.max(2, Math.round(top * 120)); y < Math.min(118, bottom * 120); y++) {
        let count = 0, signed = 0, absolute = 0
        for (let x = 5; x < 78; x++) {
          const i = ((y - 2) * 84 + x) * 4, j = ((y + 2) * 84 + x) * 4
          const delta = (pixels[i]! - pixels[j]!) * .299 + (pixels[i + 1]! - pixels[j + 1]!) * .587 + (pixels[i + 2]! - pixels[j + 2]!) * .114
          signed += delta; absolute += Math.abs(delta)
          const difference = Math.abs(pixels[i]! - pixels[j]!) * .299 + Math.abs(pixels[i + 1]! - pixels[j + 1]!) * .587 + Math.abs(pixels[i + 2]! - pixels[j + 2]!) * .114
          if (difference > 22) count++
        }
        // A frame separator changes in the same direction across the row.
        // Random texture can have strong edges everywhere without this support.
        if (Math.abs(signed) / Math.max(1, absolute) > .6) best = Math.max(best, count / 73)
      }
      return best
    }
    const header = []
    for (let x = 6; x < 78; x++) {
      const values = []
      for (let y = 4; y < 13; y++) { const i = (y * 84 + x) * 4; values.push(pixels[i]! * .299 + pixels[i + 1]! * .587 + pixels[i + 2]! * .114) }
      values.sort((a, b) => a - b)
      header.push(values[7]!)
    }
    const mean = header.reduce((sum, value) => sum + value, 0) / header.length
    const variation = Math.sqrt(header.reduce((sum, value) => sum + (value - mean) ** 2, 0) / header.length)
    const regionColor = (top: number, bottom: number) => {
      const sum = [0, 0, 0], chroma = [0, 0], squaredChroma = [0, 0]; let count = 0
      for (let y = top; y < bottom; y++) for (let x = 8; x < 76; x++) {
        const i = (y * 84 + x) * 4
        for (let channel = 0; channel < 3; channel++) sum[channel]! += pixels[i + channel]!
        for (let channel = 0; channel < 2; channel++) {
          const difference = pixels[i + channel]! - pixels[i + channel + 1]!
          chroma[channel]! += difference; squaredChroma[channel]! += difference * difference
        }
        count++
      }
      return { rgb: sum.map((value) => value / count), chromaVariation: Math.max(...chroma.map((value, channel) => Math.sqrt(Math.max(0, squaredChroma[channel]! / count - (value / count) ** 2)))) }
    }
    const art = regionColor(22, 58), rules = regionColor(80, 108)
    // A page of text has detail and horizontal lines too. Require a distinct
    // illustration panel, rather than the same paper/texture in every region.
    const distinctArt = Math.max(...art.rgb.map((value, channel) => Math.abs(value - rules.rgb[channel]!))) > 10
    const luminance = (rgb: number[]) => rgb[0]! * .299 + rgb[1]! * .587 + rgb[2]! * .114
    // Standard fronts have a lighter text panel with a consistent paper tone.
    // This also rejects quads extended from a page/striped object into the background.
    const textPanel = luminance(rules.rgb) > luminance(art.rgb) + 2 && rules.chromaVariation < 20
    return variation < 26 && distinctArt && textPanel && detail(.035, .12) > 3 && detail(.53, .65) > 3 && detail(.65, .91) > 2 && separator(.06, .18) > .6 && separator(.48, .67) > .6
  } finally { card.delete() }
}

export function findCards(cv: Cv, frame: PixelFrame): CardDetection[] {
  const source = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data)
  const gray = new cv.Mat(), blurred = new cv.Mat(), edges = new cv.Mat(), softEdges = new cv.Mat(), hierarchy = new cv.Mat()
  const sharpBlur = new cv.Mat(), rawEdges = new cv.Mat(), lines = new cv.Mat()
  const contours = new cv.MatVector()
  const kernel = cv.Mat.ones(5, 5, cv.CV_8U)
  const smallKernel = cv.Mat.ones(3, 3, cv.CV_8U)
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0)
    cv.Canny(blurred, edges, 40, 120)
    cv.Canny(blurred, softEdges, 12, 45)
    cv.bitwise_or(edges, softEdges, edges)
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel)
    const shapes: { corners: Quad; area: number }[] = []
    const collect = (mask: Mat, precisions: number[]) => {
      cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i), polygon = new cv.Mat()
        try {
          const area = cv.contourArea(contour)
          if (area < frame.width * frame.height * 0.015 || area > frame.width * frame.height * 0.94) continue
          const perimeter = cv.arcLength(contour, true)
          for (const precision of precisions) {
            cv.approxPolyDP(contour, polygon, perimeter * precision, true)
            if (polygon.rows !== 4 || !cv.isContourConvex(polygon)) continue
            const pixels = polygon.data32S
            const points = Array.from({ length: 4 }, (_, n) => ({ x: pixels[n * 2]!, y: pixels[n * 2 + 1]! }))
            if (points.some((p) => p.x < 2 || p.y < 2 || p.x >= frame.width - 2 || p.y >= frame.height - 2)) continue
            const corners = orderCorners(points)
            const width = (distance(corners[0], corners[1]) + distance(corners[2], corners[3])) / 2
            const height = (distance(corners[0], corners[3]) + distance(corners[1], corners[2])) / 2
            if (width < 48 || height < 68 || width / height < 0.5 || width / height > 0.92) continue
            const rectangular = corners.every((p, n) => {
              const a = corners[(n + 3) % 4]!, b = corners[(n + 1) % 4]!
              const cosine = ((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y)) / (distance(a, p) * distance(b, p))
              return Math.abs(cosine) < 0.65
            })
            const polygonArea = quadArea(corners)
            if (rectangular && area / polygonArea > .85) shapes.push({ corners: corners.map((p) => ({ x: p.x / frame.width, y: p.y / frame.height })) as Quad, area: polygonArea / (frame.width * frame.height) })
          }
        } finally { contour.delete(); polygon.delete() }
      }
    }
    collect(edges, [.03])
    // Keep the thresholds separate: combining weak edges and a wide closing
    // kernel can join a card border to the fingers holding it.
    cv.GaussianBlur(gray, sharpBlur, new cv.Size(3, 3), 0)
    cv.Canny(sharpBlur, rawEdges, 12, 45)
    cv.morphologyEx(rawEdges, edges, cv.MORPH_CLOSE, smallKernel)
    collect(edges, [.02, .03, .045])
    cv.Canny(sharpBlur, softEdges, 40, 120)
    cv.morphologyEx(softEdges, edges, cv.MORPH_CLOSE, smallKernel)
    collect(edges, [.02, .03])
    cv.HoughLinesP(rawEdges, lines, 1, Math.PI / 180, 35, Math.max(40, frame.height * .12), 12)
    const linePixels = lines.data32S
    const segments = Array.from({ length: lines.rows }, (_, i) => ({ a: { x: linePixels[i * 4]!, y: linePixels[i * 4 + 1]! }, b: { x: linePixels[i * 4 + 2]!, y: linePixels[i * 4 + 3]! } }))
    for (const candidate of cardQuadsFromSegments(segments, frame.width, frame.height)) {
      let pixelCorners = candidate.corners
      if (candidate.inferred) {
        const side = candidate.inferred === 'top' ? 0 : 2
        const moving = side === 0 ? [0, 1] : [2, 3]
        let bestScore = -1
        for (let dy = -14; dy <= 14; dy++) {
          const shifted = candidate.corners.map((p, n) => {
            if (!moving.includes(n)) return p
            const opposite = candidate.corners[3 - n]!
            return { x: p.x + dy * (p.x - opposite.x) / (p.y - opposite.y), y: p.y + dy }
          }) as Quad
          if (shifted.some((p) => p.x < 2 || p.y < 2 || p.x >= frame.width - 2 || p.y >= frame.height - 2)) continue
          const score = edgeCoverage(rawEdges, shifted, side)[side]! - Math.abs(dy) * .002
          if (score > bestScore) { bestScore = score; pixelCorners = shifted }
        }
      }
      const corners = pixelCorners.map((p) => ({ x: p.x / frame.width, y: p.y / frame.height })) as Quad
      const support = edgeCoverage(rawEdges, pixelCorners)
      if (Math.min(...support) < .6 || support.reduce((sum, value) => sum + value, 0) / 4 < .82) continue
      shapes.push({ corners, area: quadArea(pixelCorners) / (frame.width * frame.height) })
    }
    const cards: CardDetection[] = []
    for (const shape of shapes.sort((a, b) => b.area - a.area)) {
      if (cards.some((card) => nested(card.corners, shape.corners))) continue
      if (!printedCardEvidence(cv, source, shape.corners)) continue
      cards.push({ corners: shape.corners, area: shape.area, signature: fingerprint(cv, source, shape.corners) })
      if (cards.length === 4) break
    }
    return cards
  } finally { source.delete(); gray.delete(); blurred.delete(); edges.delete(); softEdges.delete(); hierarchy.delete(); contours.delete(); kernel.delete(); smallKernel.delete(); sharpBlur.delete(); rawEdges.delete(); lines.delete() }
}

export function rectifyFrame(cv: Cv, frame: PixelFrame, corners: Quad): PixelFrame {
  const source = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data)
  let result: Mat | null = null
  try {
    result = rectifyMat(cv, source, corners, 630, 880)
    return { width: result.cols, height: result.rows, data: new Uint8ClampedArray(result.data) }
  } finally { source.delete(); result?.delete() }
}
