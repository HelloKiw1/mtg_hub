export interface Point { x: number; y: number }
export type Quad = [Point, Point, Point, Point]
export interface CardDetection { corners: Quad; signature: number[]; area: number }
export type ScanState = 'searching' | 'stabilizing' | 'reading' | 'identified' | 'retry' | 'paused'

export function orderCorners(points: Point[]): Quad {
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 })
  const sorted = [...points].sort((a, b) => Math.atan2(a.y - center.y, a.x - center.x) - Math.atan2(b.y - center.y, b.x - center.x))
  const first = sorted.reduce((best, point, index) => point.x + point.y < sorted[best]!.x + sorted[best]!.y ? index : best, 0)
  return [...sorted.slice(first), ...sorted.slice(0, first)] as Quad
}

export function signatureDistance(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 1
  return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length
}

export function cornerDistance(a: Quad, b: Quad): number {
  return a.reduce((sum, point, i) => sum + Math.hypot(point.x - b[i]!.x, point.y - b[i]!.y), 0) / 4
}

export function findCardAtPoint(cards: CardDetection[], point: Point): CardDetection | null {
  const containing = cards.filter(({ corners }) => {
    let inside = false
    for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
      const current = corners[i]!
      const previous = corners[j]!
      const crosses = (current.y > point.y) !== (previous.y > point.y) &&
        point.x < (previous.x - current.x) * (point.y - current.y) / (previous.y - current.y) + current.x
      if (crosses) inside = !inside
    }
    return inside
  })
  return containing.sort((a, b) => a.area - b.area)[0] ?? null
}

// Separate stability, disappearance and retry state from the camera/OCR lifecycle.
export class LiveScanGate {
  state: ScanState = 'searching'
  private anchor: Quad | null = null
  private signature: number[] = []
  private stableSince = 0
  private lastSeen = 0
  private retryAt = 0
  private attempts = 0

  reset() {
    this.state = 'searching'
    this.anchor = null
    this.signature = []
    this.attempts = 0
    this.retryAt = 0
  }

  observe(card: CardDetection | null, now: number, enabled = true): { scan: boolean; lost: boolean } {
    if (!card) {
      if (this.anchor && now - this.lastSeen >= 700) {
        const lost = this.state === 'reading'
        this.reset()
        return { scan: false, lost }
      }
      return { scan: false, lost: false }
    }
    let lost = false
    const changed = this.anchor && signatureDistance(this.signature, card.signature) > 0.16
    if (!this.anchor || changed) {
      lost = this.state === 'reading'
      this.reset()
      this.anchor = card.corners
      this.signature = card.signature
      this.stableSince = now
      this.state = 'stabilizing'
    } else if (cornerDistance(this.anchor, card.corners) > 0.022) {
      this.anchor = card.corners
      this.stableSince = now
    }
    this.lastSeen = now
    if (enabled && !['reading', 'identified', 'paused'].includes(this.state) && now - this.stableSince >= 900 && now >= this.retryAt) {
      this.state = 'reading'
      this.attempts++
      return { scan: true, lost }
    }
    return { scan: false, lost }
  }

  finish(success: boolean, now: number) {
    if (this.state !== 'reading') return
    this.state = success ? 'identified' : this.attempts >= 2 ? 'paused' : 'retry'
    this.retryAt = now + 5000
  }

  pause() { if (this.anchor) this.state = 'paused' }
}
