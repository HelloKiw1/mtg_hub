import { completeCardCorners, quadArea } from './cardGeometry.ts'
import type { ObservedCorners } from './cardGeometry'
import { findCards, frameSignature } from './cardVision.ts'
import type { PixelFrame } from './cardVision'
import { cardSignatureDistance, cornerDistance } from './liveGeometry.ts'
import type { CardDetection, CornerIndex, Point, Quad } from './liveGeometry'

type Cv = typeof import('@techstark/opencv-js')
type Mat = import('@techstark/opencv-js').Mat
interface Feature { point: Point; corner: CornerIndex | null }
interface MotionState { gray: Mat; card: CardDetection; identity: number[]; features: Feature[]; at: number; frames: number }
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Track image features at four card corners, recovering one missing corner. */
export class CardMotionDetector {
  private previous: MotionState | null = null
  private lastSearch = -Infinity
  private otherCards: CardDetection[] = []
  private cv: Cv
  constructor(cv: Cv) { this.cv = cv }

  reset() { this.previous?.gray.delete(); this.previous = null; this.lastSearch = -Infinity; this.otherCards = [] }

  detect(frame: PixelFrame, live = false, now = performance.now()): CardDetection[] {
    if (!live) { this.reset(); return findCards(this.cv, frame) }
    const cv = this.cv, rgba = cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, frame.data), gray = new cv.Mat()
    try { cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY) }
    catch (error) { gray.delete(); throw error }
    finally { rgba.delete() }
    let retained = false
    try {
      if (this.previous && (this.previous.gray.cols !== frame.width || this.previous.gray.rows !== frame.height || now - this.previous.at >= 700)) this.reset()
      const old = this.previous
      const motion = old ? this.follow(gray, frame, old) : null
      // The fast path follows the already located object. A full contour
      // search runs periodically or immediately when image tracking fails.
      const searched = !motion || now - this.lastSearch >= 350
      const cards = searched ? findCards(cv, frame) : []
      if (searched) this.lastSearch = now
      let selected = motion?.card ?? (old ? cards.find((card) => cornerDistance(card.corners, old.card.corners) < .12) : null) ?? cards[0]
      let features = motion?.features
      let frames = (old?.frames ?? 0) + 1, identity = motion && old ? old.identity : selected?.signature
      // Periodically re-anchor to a compatible complete outline, correcting
      // accumulated flow error and recovering features after an occlusion.
      const compatible = selected && cards.find((card) => cornerDistance(card.corners, selected!.corners) < .012)
      if (compatible && frames >= 12 && (selected?.inferredCorner === undefined || this.cornerHasEdges(gray, compatible.corners, selected.inferredCorner))) {
        selected = compatible; features = undefined; frames = 0; identity = compatible.signature
      }
      if (!selected) { this.reset(); return cards }
      if (!features || features.length < 24 && selected.inferredCorner === undefined) features = this.seed(gray, selected.corners)
      if (searched) this.otherCards = cards.filter((card) => card !== selected && cornerDistance(card.corners, selected.corners) >= .12)
      old?.gray.delete()
      this.previous = { gray, card: selected, identity: identity ?? selected.signature, features, at: now, frames }
      retained = true
      return [selected, ...this.otherCards.filter((card) => cornerDistance(card.corners, selected.corners) >= .12)]
    } finally { if (!retained) gray.delete() }
  }

  private seed(gray: Mat, corners: Quad): Feature[] {
    const cv = this.cv, features: Feature[] = []
    for (let n = 0; n < 4; n++) {
      const corner = n as CornerIndex, p = corners[corner], a = corners[(n + 1) % 4]!, b = corners[(n + 3) % 4]!
      const near = [p, { x: p.x + (a.x - p.x) * .18, y: p.y + (a.y - p.y) * .18 }, { x: p.x + (b.x - p.x) * .18, y: p.y + (b.y - p.y) * .18 }]
      const left = Math.max(0, Math.floor(Math.min(...near.map((q) => q.x)) * gray.cols)), top = Math.max(0, Math.floor(Math.min(...near.map((q) => q.y)) * gray.rows))
      const right = Math.min(gray.cols, Math.ceil(Math.max(...near.map((q) => q.x)) * gray.cols)), bottom = Math.min(gray.rows, Math.ceil(Math.max(...near.map((q) => q.y)) * gray.rows))
      if (right - left < 6 || bottom - top < 6) continue
      const roi = gray.roi(new cv.Rect(left, top, right - left, bottom - top)), points = new cv.Mat()
      try {
        cv.goodFeaturesToTrack(roi, points, 24, .03, 4)
        const data = points.data32F
        let kept = 0
        for (let i = 0; i < points.rows && kept < 8; i++) {
          const point = { x: left + data[i * 2]!, y: top + data[i * 2 + 1]! }
          const inside = corners.every((a, index) => {
            const b = corners[(index + 1) % 4]!, dx = (b.x - a.x) * gray.cols, dy = (b.y - a.y) * gray.rows
            return (dx * (point.y - a.y * gray.rows) - dy * (point.x - a.x * gray.cols)) / Math.hypot(dx, dy) >= 1.5
          })
          if (inside) { features.push({ point, corner }); kept++ }
        }
      } finally { roi.delete(); points.delete() }
    }
    // Interior print stays useful when fingers obscure more than one corner.
    const left = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x)) * gray.cols)), top = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y)) * gray.rows))
    const right = Math.min(gray.cols, Math.ceil(Math.max(...corners.map((p) => p.x)) * gray.cols)), bottom = Math.min(gray.rows, Math.ceil(Math.max(...corners.map((p) => p.y)) * gray.rows))
    if (right - left > 6 && bottom - top > 6) {
      const roi = gray.roi(new cv.Rect(left, top, right - left, bottom - top)), points = new cv.Mat()
      try {
        cv.goodFeaturesToTrack(roi, points, 160, .025, 5)
        const pixels = points.data32F
        for (let i = 0; i < points.rows && features.length < 96; i++) {
          const point = { x: left + pixels[i * 2]!, y: top + pixels[i * 2 + 1]! }
          const inside = corners.every((a, index) => {
            const b = corners[(index + 1) % 4]!, dx = (b.x - a.x) * gray.cols, dy = (b.y - a.y) * gray.rows
            return (dx * (point.y - a.y * gray.rows) - dy * (point.x - a.x * gray.cols)) / Math.hypot(dx, dy) >= 3
          })
          if (inside && !features.some((feature) => Math.hypot(feature.point.x - point.x, feature.point.y - point.y) < 5)) features.push({ point, corner: null })
        }
      } finally { roi.delete(); points.delete() }
    }
    return features
  }

  private follow(gray: Mat, frame: PixelFrame, previous: MotionState): { card: CardDetection; features: Feature[] } | null {
    const cv = this.cv
    if (previous.features.length < 6) return null
    const from = cv.matFromArray(previous.features.length, 1, cv.CV_32FC2, previous.features.flatMap(({ point }) => [point.x, point.y]))
    const next = new cv.Mat(), status = new cv.Mat(), error = new cv.Mat(), back = new cv.Mat(), backStatus = new cv.Mat(), backError = new cv.Mat()
    try {
      cv.calcOpticalFlowPyrLK(previous.gray, gray, from, next, status, error, new cv.Size(21, 21), 3)
      cv.calcOpticalFlowPyrLK(gray, previous.gray, next, back, backStatus, backError, new cv.Size(21, 21), 3)
      const positions = next.data32F, returns = back.data32F, valid = status.data, errors = error.data32F, backward = backStatus.data
      const features: Feature[] = [], matches: { from: Point; to: Point }[] = [], displacements: { dx: number; dy: number }[][] = [[], [], [], []]
      previous.features.forEach((feature, i) => {
        const x = positions[i * 2]!, y = positions[i * 2 + 1]!
        if (!valid[i] || !backward[i] || errors[i]! > 18 || Math.hypot(returns[i * 2]! - feature.point.x, returns[i * 2 + 1]! - feature.point.y) > 1.5 || x < 1 || y < 1 || x >= frame.width - 1 || y >= frame.height - 1) return
        features.push({ corner: feature.corner, point: { x, y } })
        matches.push({ from: feature.point, to: { x, y } })
        if (feature.corner !== null) displacements[feature.corner]!.push({ dx: x - feature.point.x, dy: y - feature.point.y })
      })
      const projection = this.project(previous.card.corners, matches, frame, previous.features.length)
      if (projection) {
        displacements.forEach((group) => { group.length = 0 })
        features.forEach((feature, i) => {
          if (projection.inliers.has(i) && feature.corner !== null) displacements[feature.corner]!.push({ dx: matches[i]!.to.x - matches[i]!.from.x, dy: matches[i]!.to.y - matches[i]!.from.y })
        })
      }
      const observed = previous.card.corners.map((p, i) => {
        const group = displacements[i]!
        if (group.length < 2) return null
        const dx = median(group.map((q) => q.dx)), dy = median(group.map((q) => q.dy))
        if (group.filter((q) => Math.hypot(q.dx - dx, q.dy - dy) < 2.5).length < 2) return null
        return { x: p.x + dx / frame.width, y: p.y + dy / frame.height }
      }) as ObservedCorners
      const completed = projection ? completeCardCorners(previous.card.corners, projection.corners) : completeCardCorners(previous.card.corners, observed)
      if (!completed) return null
      const inferredCorners = observed.flatMap((point, index) => point ? [] : [index as CornerIndex])
      const signature = frameSignature(cv, frame, completed.corners)
      if (cardSignatureDistance(previous.identity, signature) > (projection && inferredCorners.length ? .22 : .16)) return null
      return { card: { ...completed, inferredCorner: inferredCorners[0], inferredCorners, signature, identitySignature: previous.identity, area: quadArea(completed.corners), tracking: 'optical-flow' }, features: projection ? features.filter((_, i) => projection.inliers.has(i)) : features }
    } catch { return null }
    finally { from.delete(); next.delete(); status.delete(); error.delete(); back.delete(); backStatus.delete(); backError.delete() }
  }

  private project(corners: Quad, matches: { from: Point; to: Point }[], frame: PixelFrame, referenceCount: number): { corners: Quad; inliers: Set<number> } | null {
    if (matches.length < 8) return null
    const cv = this.cv, from = cv.matFromArray(matches.length, 1, cv.CV_32FC2, matches.flatMap((p) => [p.from.x, p.from.y]))
    const to = cv.matFromArray(matches.length, 1, cv.CV_32FC2, matches.flatMap((p) => [p.to.x, p.to.y])), mask = new cv.Mat()
    let transform: Mat | null = null
    try {
      transform = cv.findHomography(from, to, cv.RANSAC, 2.5, mask, 500, .995)
      if (transform.empty()) return null
      const flags = mask.data, inliers = matches.filter((_, i) => flags[i])
      if (inliers.length < 8 || inliers.length / matches.length < .65 || inliers.length / referenceCount < .25) return null
      const spanX = Math.max(...inliers.map((p) => p.from.x)) - Math.min(...inliers.map((p) => p.from.x))
      const spanY = Math.max(...inliers.map((p) => p.from.y)) - Math.min(...inliers.map((p) => p.from.y))
      const width = (Math.max(...corners.map((p) => p.x)) - Math.min(...corners.map((p) => p.x))) * frame.width
      const height = (Math.max(...corners.map((p) => p.y)) - Math.min(...corners.map((p) => p.y))) * frame.height
      if (spanX < width * .35 || spanY < height * .35) return null
      const h = transform.data64F
      const projected = corners.map((p) => {
        const x = p.x * frame.width, y = p.y * frame.height, z = h[6]! * x + h[7]! * y + h[8]!
        return { x: (h[0]! * x + h[1]! * y + h[2]!) / z / frame.width, y: (h[3]! * x + h[4]! * y + h[5]!) / z / frame.height }
      }) as Quad
      return { corners: projected, inliers: new Set(matches.flatMap((_, i) => flags[i] ? [i] : [])) }
    } finally { from.delete(); to.delete(); mask.delete(); transform?.delete() }
  }

  private cornerHasEdges(gray: Mat, corners: Quad, corner: CornerIndex): boolean {
    const pixels = gray.data, p = corners[corner]
    return [corners[(corner + 1) % 4]!, corners[(corner + 3) % 4]!].every((end) => {
      const dx = (end.x - p.x) * gray.cols, dy = (end.y - p.y) * gray.rows, length = Math.hypot(dx, dy)
      let supported = 0
      for (let i = 2; i < 18; i++) {
        const t = i / 80, x = Math.round(p.x * gray.cols + dx * t), y = Math.round(p.y * gray.rows + dy * t)
        const nx = Math.round(-dy / length * 3), ny = Math.round(dx / length * 3)
        if (x - Math.abs(nx) < 0 || x + Math.abs(nx) >= gray.cols || y - Math.abs(ny) < 0 || y + Math.abs(ny) >= gray.rows) continue
        if (Math.abs(pixels[(y + ny) * gray.cols + x + nx]! - pixels[(y - ny) * gray.cols + x - nx]!) > 12) supported++
      }
      return supported >= 9
    })
  }
}
