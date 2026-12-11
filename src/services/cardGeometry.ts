import { orderCorners } from './liveGeometry.ts'
import type { CornerIndex, Point, Quad } from './liveGeometry'

export type ObservedCorners = [Point | null, Point | null, Point | null, Point | null]

/** Transport a previously measured card using three corresponding corners.
 * This is an affine estimate of the hidden corner, preserving the previous
 * perspective rather than assuming a screen-aligned rectangle.
 */
export function completeCardCorners(previous: Quad, observed: ObservedCorners): { corners: Quad; inferredCorner?: CornerIndex } | null {
  const visible = observed.flatMap((point, index) => point ? [index] : [])
  if (visible.length < 3) return null
  const corners = observed.map((point) => point ? { ...point } : null) as ObservedCorners
  let inferredCorner: CornerIndex | undefined
  if (visible.length === 3) {
    inferredCorner = observed.findIndex((p) => !p) as CornerIndex
    const [i, j, k] = visible as [number, number, number]
    const a = previous[i]!, b = previous[j]!, c = previous[k]!, missing = previous[inferredCorner]
    const u = delta(a, b), v = delta(a, c), d = delta(a, missing)
    const divisor = cross(u, v)
    if (Math.abs(divisor) < 1e-8) return null
    const s = cross(d, v) / divisor, t = cross(u, d) / divisor
    const x = observed[i]!, y = observed[j]!, z = observed[k]!
    corners[inferredCorner] = { x: x.x + s * (y.x - x.x) + t * (z.x - x.x), y: x.y + s * (y.y - x.y) + t * (z.y - x.y) }
  }
  const result = corners as Quad
  if (result.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1)) return null
  const turns = result.map((p, i) => cross(delta(p, result[(i + 1) % 4]!), delta(result[(i + 1) % 4]!, result[(i + 2) % 4]!)))
  const area = quadArea(result), previousArea = quadArea(previous)
  if (turns.some((turn) => turn <= 1e-6) || area < previousArea * .55 || area > previousArea * 1.8) return null
  return { corners: result, inferredCorner }
}

export interface EdgeSegment { a: Point; b: Point }
export interface CardQuad { corners: Quad; area: number; support: number; inferred?: 'top' | 'bottom' }

const length = (line: EdgeSegment) => Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y)
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })

function intersection(a: EdgeSegment, b: EdgeSegment): Point | null {
  const u = delta(a.a, a.b), v = delta(b.a, b.b)
  const divisor = cross(u, v)
  if (Math.abs(divisor) < 1e-6) return null
  const t = cross(delta(a.a, b.a), v) / divisor
  return { x: a.a.x + t * u.x, y: a.a.y + t * u.y }
}

export function quadArea(corners: Point[]): number {
  return Math.abs(corners.reduce((sum, p, i) => { const q = corners[(i + 1) % corners.length]!; return sum + cross(p, q) }, 0)) / 2
}

/** Propose cards from four supported lines even when a finger breaks a contour. */
export function cardQuadsFromSegments(segments: EdgeSegment[], width: number, height: number): CardQuad[] {
  const deduplicate = (lines: EdgeSegment[], vertical: boolean) => {
    const kept: EdgeSegment[] = []
    for (const line of lines.sort((a, b) => length(b) - length(a))) {
      const center = vertical ? height / 2 : width / 2
      const position = (edge: EdgeSegment) => vertical
        ? edge.a.x + (center - edge.a.y) * (edge.b.x - edge.a.x) / (edge.b.y - edge.a.y)
        : edge.a.y + (center - edge.a.x) * (edge.b.y - edge.a.y) / (edge.b.x - edge.a.x)
      const slope = (edge: EdgeSegment) => vertical ? (edge.b.x - edge.a.x) / (edge.b.y - edge.a.y) : (edge.b.y - edge.a.y) / (edge.b.x - edge.a.x)
      if (kept.some((other) => Math.abs(position(line) - position(other)) < 4 && Math.abs(slope(line) - slope(other)) < .05)) continue
      kept.push(line)
      if (kept.length === 16) break
    }
    return kept
  }
  const vertical = deduplicate(segments.filter(({ a, b }) => Math.abs(b.y - a.y) > Math.abs(b.x - a.x) * 2), true)
  const horizontal = deduplicate(segments.filter(({ a, b }) => Math.abs(b.x - a.x) > Math.abs(b.y - a.y) * 2), false)
  const candidates: CardQuad[] = []
  const inferred: CardQuad[] = []
  for (let i = 0; i < vertical.length; i++) for (let j = i + 1; j < vertical.length; j++) {
    const left = vertical[i]!, right = vertical[j]!
    const xAt = (edge: EdgeSegment, y: number) => edge.a.x + (y - edge.a.y) * (edge.b.x - edge.a.x) / (edge.b.y - edge.a.y)
    const separation = Math.abs(xAt(left, height / 2) - xAt(right, height / 2))
    if (separation < 45 || separation > height * .95) continue
    if (Math.abs((left.b.x - left.a.x) / (left.b.y - left.a.y) - (right.b.x - right.a.x) / (right.b.y - right.a.y)) > .25) continue
    const centerX = (xAt(left, height / 2) + xAt(right, height / 2)) / 2
    const topBound = Math.min(left.a.y, left.b.y, right.a.y, right.b.y)
    const bottomBound = Math.max(left.a.y, left.b.y, right.a.y, right.b.y)
    // A long pair of sides and one cross-edge can recover a border broken by
    // a finger. The missing edge is verified against image pixels by the caller.
    for (const edge of horizontal) {
      if (Math.min(length(left), length(right)) < separation / (63 / 88) * .6 || length(edge) < separation * .6) continue
      for (const side of ['top', 'bottom'] as const) {
        const shift = separation / (63 / 88) * (side === 'top' ? -1 : 1)
        const moved = { a: { x: edge.a.x, y: edge.a.y + shift }, b: { x: edge.b.x, y: edge.b.y + shift } }
        const top = side === 'top' ? moved : edge, bottom = side === 'bottom' ? moved : edge
        const points = [intersection(left, top), intersection(right, top), intersection(right, bottom), intersection(left, bottom)]
        if (points.some((p) => !p || p.x < 2 || p.y < 2 || p.x >= width - 2 || p.y >= height - 2)) continue
        const corners = orderCorners(points as Point[])
        if (topBound < corners[0].y - Math.abs(shift) * .15 || bottomBound > corners[2].y + Math.abs(shift) * .15) continue
        const area = quadArea(corners)
        if (area < width * height * .025 || area > width * height * .85) continue
        inferred.push({ corners, area, support: Math.min(1, (length(left) + length(right) + length(edge)) / (2 * Math.abs(shift) + separation)), inferred: side })
      }
    }
    for (let k = 0; k < horizontal.length; k++) for (let l = k + 1; l < horizontal.length; l++) {
      const top = horizontal[k]!, bottom = horizontal[l]!
      const yAt = (edge: EdgeSegment) => edge.a.y + (centerX - edge.a.x) * (edge.b.y - edge.a.y) / (edge.b.x - edge.a.x)
      const gap = Math.abs(yAt(top) - yAt(bottom))
      if (gap < separation / .96 || gap > separation / .48) continue
      if (Math.abs((top.b.y - top.a.y) / (top.b.x - top.a.x) - (bottom.b.y - bottom.a.y) / (bottom.b.x - bottom.a.x)) > .25) continue
      const points = [intersection(left, top), intersection(right, top), intersection(right, bottom), intersection(left, bottom)]
      if (points.some((p) => !p || p.x < 2 || p.y < 2 || p.x >= width - 2 || p.y >= height - 2)) continue
      const corners = orderCorners(points as Point[])
      const edgeLengths = corners.map((p, n) => Math.hypot(p.x - corners[(n + 1) % 4]!.x, p.y - corners[(n + 1) % 4]!.y))
      const w = (edgeLengths[0]! + edgeLengths[2]!) / 2, h = (edgeLengths[1]! + edgeLengths[3]!) / 2
      if (w < 48 || h < 75 || w / h < .54 || w / h > .88 || topBound < corners[0].y - h * .25 || bottomBound > corners[2].y + h * .25) continue
      if (Math.min(length(left), length(right)) < h * .45 || Math.min(length(top), length(bottom)) < w * .45) continue
      const area = quadArea(corners)
      if (area < width * height * .02 || area > width * height * .85) continue
      const rectangular = corners.every((p, n) => {
        const a = delta(p, corners[(n + 3) % 4]!), b = delta(p, corners[(n + 1) % 4]!)
        return Math.abs((a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))) < .4
      })
      if (!rectangular) continue
      const support = Math.min(1, (length(left) + length(right) + length(top) + length(bottom)) / (2 * (w + h))) - Math.abs(w / h - 63 / 88) * .3
      candidates.push({ corners, area, support })
    }
  }
  const unique: CardQuad[] = []
  const proposals = [...candidates.sort((a, b) => b.support - a.support || b.area - a.area).slice(0, 60), ...inferred.sort((a, b) => b.support - a.support || b.area - a.area).slice(0, 16)]
  for (const candidate of proposals) {
    if (!candidate.inferred && unique.filter((quad) => !quad.inferred).length >= 20) continue
    if (candidate.inferred && unique.filter((quad) => quad.inferred).length >= 12) continue
    if (unique.some((other) => other.corners.reduce((sum, p, i) => sum + Math.hypot(p.x - candidate.corners[i]!.x, p.y - candidate.corners[i]!.y), 0) < 16)) continue
    unique.push(candidate)
  }
  return unique
}
