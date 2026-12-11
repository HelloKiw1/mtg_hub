// Frozen pre-calibration detector, used only by the reproducible benchmark.
// Frozen detector before calibration with img/*_total.jpg. Benchmark only;
// preserve its behavior so future runs compare with the same starting point.
import { orderCorners } from '../src/services/liveGeometry.ts'
import type { CardDetection, Point, Quad } from '../src/services/liveGeometry'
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
    // Artwork/color distinguishes cards sharing the same frame and text layout.
    // Exclude the border and footer so slight corner jitter does not look like a new card.
    const values: number[] = []
    for (let y = 3; y < 21; y++) for (let x = 2; x < 18; x++) {
      const i = (y * 20 + x) * 4
      values.push(small.data[i]!, small.data[i + 1]!, small.data[i + 2]!)
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    const deviation = Math.max(24, Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length))
    return values.map((value) => (value - mean) / (deviation * 3))
  } finally { small.delete() }
}

function nested(a: Quad, b: Quad): boolean {
  const box = (q: Quad) => ({ left: Math.min(...q.map((p) => p.x)), right: Math.max(...q.map((p) => p.x)), top: Math.min(...q.map((p) => p.y)), bottom: Math.max(...q.map((p) => p.y)) })
  const x = box(a), y = box(b)
  const intersection = Math.max(0, Math.min(x.right, y.right) - Math.max(x.left, y.left)) * Math.max(0, Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top))
  return intersection / Math.min((x.right - x.left) * (x.bottom - x.top), (y.right - y.left) * (y.bottom - y.top)) > 0.65
}

export function findCards(cv: Cv, frame: PixelFrame): CardDetection[] {
  const source = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data)
  const gray = new cv.Mat(), blurred = new cv.Mat(), edges = new cv.Mat(), softEdges = new cv.Mat(), hierarchy = new cv.Mat()
  const contours = new cv.MatVector()
  const kernel = cv.Mat.ones(5, 5, cv.CV_8U)
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0)
    cv.Canny(blurred, edges, 40, 120)
    cv.Canny(blurred, softEdges, 12, 45)
    cv.bitwise_or(edges, softEdges, edges)
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel)
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    const shapes: { corners: Quad; area: number }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i), polygon = new cv.Mat()
      try {
        const area = cv.contourArea(contour)
        if (area < frame.width * frame.height * 0.015 || area > frame.width * frame.height * 0.94) continue
        cv.approxPolyDP(contour, polygon, cv.arcLength(contour, true) * 0.03, true)
        if (polygon.rows !== 4 || !cv.isContourConvex(polygon)) continue
        const points = Array.from({ length: 4 }, (_, n) => ({ x: polygon.data32S[n * 2]!, y: polygon.data32S[n * 2 + 1]! }))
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
        if (rectangular) shapes.push({ corners: corners.map((p) => ({ x: p.x / frame.width, y: p.y / frame.height })) as Quad, area: area / (frame.width * frame.height) })
      } finally { contour.delete(); polygon.delete() }
    }
    const cards: CardDetection[] = []
    for (const shape of shapes.sort((a, b) => b.area - a.area)) {
      if (cards.some((card) => nested(card.corners, shape.corners))) continue
      cards.push({ ...shape, signature: fingerprint(cv, source, shape.corners) })
      if (cards.length === 4) break
    }
    return cards
  } finally { source.delete(); gray.delete(); blurred.delete(); edges.delete(); softEdges.delete(); hierarchy.delete(); contours.delete(); kernel.delete() }
}

export function rectifyFrame(cv: Cv, frame: PixelFrame, corners: Quad): PixelFrame {
  const source = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data)
  let result: Mat | null = null
  try {
    result = rectifyMat(cv, source, corners, 630, 880)
    return { width: result.cols, height: result.rows, data: new Uint8ClampedArray(result.data) }
  } finally { source.delete(); result?.delete() }
}
