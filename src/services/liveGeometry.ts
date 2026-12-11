export interface Point { x: number; y: number }
export type Quad = [Point, Point, Point, Point]
export type CornerIndex = 0 | 1 | 2 | 3
export interface CardDetection { corners: Quad; signature: number[]; area: number; inferredCorner?: CornerIndex; inferredCorners?: CornerIndex[]; tracking?: 'optical-flow'; identitySignature?: number[] }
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

export function cardSignatureDistance(a: number[], b: number[]): number {
  if (a.length !== 864 || b.length !== 864) return signatureDistance(a, b)
  // The live fingerprint is 16 × 18 RGB samples. Compare 4 × 3 patches
  // instead of individual pixels: tiny crop shifts move texture between
  // neighboring samples without changing the card's broad artwork/colors.
  let difference = 0
  for (let y = 0; y < 18; y += 3) for (let x = 0; x < 16; x += 4) for (let c = 0; c < 3; c++) {
    let patch = 0
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 4; dx++) {
      const i = ((y + dy) * 16 + x + dx) * 3 + c
      patch += a[i]! - b[i]!
    }
    difference += Math.abs(patch / 12)
  }
  return difference / 72
}

export function cornerDistance(a: Quad, b: Quad): number {
  return a.reduce((sum, point, i) => sum + Math.hypot(point.x - b[i]!.x, point.y - b[i]!.y), 0) / 4
}

function center(corners: Quad): Point {
  return corners.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 })
}

function alignQuadPose(reference: Quad, measured: Quad): { corners: Quad; error: number; scaleSquared: number } {
  const from = center(reference), to = center(measured)
  let dot = 0, cross = 0, energy = 0
  for (let i = 0; i < 4; i++) {
    const x = reference[i]!.x - from.x, y = reference[i]!.y - from.y
    const u = measured[i]!.x - to.x, v = measured[i]!.y - to.y
    dot += x * u + y * v
    cross += x * v - y * u
    energy += x * x + y * y
  }
  const a = dot / Math.max(.000001, energy), b = cross / Math.max(.000001, energy)
  const corners = reference.map((p) => ({ x: to.x + a * (p.x - from.x) - b * (p.y - from.y), y: to.y + b * (p.x - from.x) + a * (p.y - from.y) })) as Quad
  return { corners, error: cornerDistance(corners, measured), scaleSquared: a * a + b * b }
}

function shapeDistance(a: Quad, b: Quad): number {
  return alignQuadPose(a, b).error
}

function abruptPoseChange(a: Quad, b: Quad): boolean {
  const radius = (corners: Quad) => {
    const c = center(corners)
    return corners.reduce((sum, p) => sum + Math.hypot(p.x - c.x, p.y - c.y), 0) / 4
  }
  const scale = radius(b) / Math.max(.001, radius(a))
  const angle = (q: Quad) => Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x)
  const turn = Math.abs(Math.atan2(Math.sin(angle(b) - angle(a)), Math.cos(angle(b) - angle(a))))
  // A changing contour/aspect ratio is not by itself motion of the hand.
  const x = center(a), y = center(b)
  return Math.hypot(x.x - y.x, x.y - y.y) > .025 || scale < .8 || scale > 1.25 || turn > .16
}

/** Follow the card's pose on every frame; confirm changes in its proportions. */
export class LiveCardTracker {
  current: CardDetection | null = null
  observed: CardDetection | null = null
  moving = false
  private samples: { card: CardDetection; at: number }[] = []
  private lastSeen = 0

  reset() { this.current = null; this.observed = null; this.moving = false; this.samples = []; this.lastSeen = 0 }

  update(cards: CardDetection[], now: number): CardDetection | null {
    if (!cards.length) {
      this.observed = null
      this.moving = false
      if (now - this.lastSeen >= 700) this.reset()
      // The outline may remain visible during a short miss, but a held
      // detection must never trigger capture without a fresh observation.
      return null
    }
    const previous = this.current
    const nearby = previous ? cards.filter((card) => cornerDistance(previous.corners, card.corners) < .12) : []
    const raw = nearby.sort((a, b) => cornerDistance(previous!.corners, a.corners) - cornerDistance(previous!.corners, b.corners))[0] ?? cards[0]!
    this.observed = raw
    this.lastSeen = now
    if (!previous) {
      this.current = raw
      this.samples = [{ card: raw, at: now }]
      return raw
    }
    this.moving = abruptPoseChange(previous.corners, raw.corners)
    // Motion already validated against image features must reach the screen
    // immediately. Speed controls capture readiness, never display position.
    if (raw.tracking === 'optical-flow') {
      this.moving = false
      this.current = raw
      this.samples = [{ card: raw, at: now }]
      return raw
    }
    const pose = alignQuadPose(previous.corners, raw.corners)
    // Translation, rotation and scale follow the live measurement immediately.
    // Only an incompatible deformation waits for agreement in later frames.
    if (pose.error < .012 && cornerDistance(previous.corners, pose.corners) > 1e-8) this.current = { ...raw, corners: pose.corners, area: previous.area * pose.scaleSquared }
    else if (pose.error >= .012) {
      // A broken corner must not stop gentle motion of the whole card. The
      // median displacement follows translation without inheriting that corner.
      const medianDelta = (axis: 'x' | 'y') => {
        const values = raw.corners.map((p, i) => p[axis] - previous.corners[i]![axis]).sort((a, b) => a - b)
        return (values[1]! + values[2]!) / 2
      }
      const dx = medianDelta('x'), dy = medianDelta('y')
      if (Math.hypot(dx, dy) <= .02 && Math.hypot(dx, dy) > 1e-8) this.current = { ...previous, corners: previous.corners.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad }
    }
    this.samples = [...this.samples.filter((sample) => now - sample.at <= 1000), { card: raw, at: now }].slice(-5)
    const consensus = this.samples.map((sample) => ({
      ...sample,
      votes: this.samples.filter((other) => shapeDistance(sample.card.corners, other.card.corners) < .018).length,
      error: this.samples.reduce((sum, other) => sum + shapeDistance(sample.card.corners, other.card.corners), 0),
    })).sort((a, b) => b.votes - a.votes || a.error - b.error)[0]!
    const refinement = shapeDistance(previous.corners, consensus.card.corners)
    const currentVotes = this.samples.filter((sample) => shapeDistance(previous.corners, sample.card.corners) < .018).length
    // A 3-to-2 majority that flips every frame must not flip the outline.
    if (!this.moving && consensus.votes >= 3 && refinement > .006 && (refinement < .018 || consensus.votes >= currentVotes + 2) && shapeDistance(consensus.card.corners, raw.corners) < .018) {
      // Use the current frame, rather than a past rectangle in screen space.
      this.current = raw
    }
    if (this.moving) {
      const support = this.samples.filter((sample) => cornerDistance(sample.card.corners, raw.corners) < .018).length
      const previousSupport = this.samples.filter((sample) => cornerDistance(sample.card.corners, previous.corners) < .018).length
      if (support >= 3 && support >= previousSupport + 2) this.current = raw
    }
    if (cornerDistance(this.current!.corners, raw.corners) < .018) this.current = { ...this.current!, signature: raw.signature, identitySignature: raw.identitySignature, inferredCorner: raw.inferredCorner, inferredCorners: raw.inferredCorners }
    if (this.moving && cornerDistance(this.current!.corners, raw.corners) > .02) return null
    return this.current
  }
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
  private signatureCorners: Quad | null = null
  private replacement: { signature: number[]; since: number; frames: number } | null = null
  private stableSince = 0
  private lastSeen = 0
  private retryAt = 0
  private attempts = 0

  reset() {
    this.state = 'searching'
    this.anchor = null
    this.signature = []
    this.signatureCorners = null
    this.replacement = null
    this.stableSince = 0
    this.lastSeen = 0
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
    const identity = card.identitySignature ?? card.signature
    // A different rectification changes the fingerprint even on the same
    // physical card. Compare identity only between similarly aligned crops.
    let changed = false
    if (this.signatureCorners && shapeDistance(this.signatureCorners, card.corners) > .025) {
      this.signature = identity
      this.signatureCorners = card.corners
      this.replacement = null
    } else if (this.anchor && this.state !== 'stabilizing' && cardSignatureDistance(this.signature, identity) > .16) {
      if (this.replacement && cardSignatureDistance(this.replacement.signature, identity) < .12) this.replacement.frames++
      else this.replacement = { signature: identity, since: now, frames: 1 }
      changed = this.replacement.frames >= 3 && now - this.replacement.since >= 350
    } else {
      this.replacement = null
      // Before the first capture there is no established identity to replace.
      // Exposure or changing proportions must not restart acquisition.
      if (this.state === 'stabilizing') { this.signature = identity; this.signatureCorners = card.corners }
    }
    if (!this.anchor || changed) {
      lost = this.state === 'reading'
      this.reset()
      this.anchor = card.corners
      this.signature = identity
      this.signatureCorners = card.corners
      this.stableSince = now
      this.state = 'stabilizing'
    } else {
      // Measure motion between consecutive observations. Slow movement across
      // the screen must not accumulate into a restart of the acquisition.
      if (card.tracking !== 'optical-flow' && abruptPoseChange(this.anchor, card.corners)) this.stableSince = now
      this.anchor = card.corners
    }
    this.lastSeen = now
    if (enabled && !this.replacement && !['reading', 'identified', 'paused'].includes(this.state) && now - this.stableSince >= 900 && now >= this.retryAt) {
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
