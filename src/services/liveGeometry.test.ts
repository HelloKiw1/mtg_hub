import { describe, expect, it } from 'vitest'
import { cardSignatureDistance, cornerDistance, findCardAtPoint, LiveCardTracker, LiveScanGate, orderCorners, signatureDistance } from './liveGeometry'
import type { CardDetection, Quad } from './liveGeometry'

const corners: Quad = [{ x: .2, y: .1 }, { x: .5, y: .1 }, { x: .5, y: .7 }, { x: .2, y: .7 }]
const card = (signature = [0, .1, .3, -.3]): CardDetection => ({ corners, signature, area: .18 })

describe('live scan scheduling', () => {
  it('waits for stability and does not scan an identified stationary card again', () => {
    const gate = new LiveScanGate()
    expect(gate.observe(card(), 0).scan).toBe(false)
    expect(gate.observe(card(), 800).scan).toBe(false)
    expect(gate.observe(card(), 950).scan).toBe(true)
    gate.finish(true, 1000)
    expect(gate.observe(card(), 20000).scan).toBe(false)
    expect(gate.state).toBe('identified')
  })
  it('resets the stability timer when the card moves', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    const moved = { ...card(), corners: corners.map((p) => ({ x: p.x + .05, y: p.y })) as Quad }
    expect(gate.observe(moved, 800).scan).toBe(false)
    expect(gate.observe(moved, 1000).scan).toBe(false)
    expect(gate.observe(moved, 1750).scan).toBe(true)
  })
  it('tolerates short detection gaps and cancels after the card leaves', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    gate.observe(card(), 1000)
    expect(gate.observe(null, 1250).lost).toBe(false)
    expect(gate.observe(null, 1750).lost).toBe(true)
    expect(gate.state).toBe('searching')
    expect(gate.observe(card(), 1800).scan).toBe(false)
    expect(gate.observe(card(), 2800).scan).toBe(true)
  })
  it('confirms a replacement over several frames before resetting the live track', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    gate.observe(card(), 1000)
    const replacement = card([.6, -.6, -.6, .6])
    expect(gate.observe(replacement, 1100)).toEqual({ scan: false, lost: false })
    expect(gate.observe(replacement, 1300)).toEqual({ scan: false, lost: false })
    expect(gate.observe(replacement, 1500)).toEqual({ scan: false, lost: true })
    expect(gate.observe(replacement, 2500).scan).toBe(true)
  })
  it('keeps a visually tracked identity through an occlusion and still detects a new tracked card', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0); gate.observe(card(), 1000); gate.finish(true, 1001)
    for (const now of [1200, 1400, 1600]) {
      const covered = { ...card([.6, -.6, -.6, .6]), tracking: 'optical-flow' as const, identitySignature: card().signature }
      expect(gate.observe(covered, now).scan).toBe(false)
      expect(gate.state).toBe('identified')
    }
    const replacement = { ...card([.6, -.6, -.6, .6]), tracking: 'optical-flow' as const, identitySignature: [.6, -.6, -.6, .6] }
    gate.observe(replacement, 1800); gate.observe(replacement, 2000); gate.observe(replacement, 2200)
    expect(gate.state).toBe('stabilizing')
    expect(gate.observe(replacement, 3200).scan).toBe(true)
  })
  it('does not reset stability or an identified card for one appearance glitch', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    expect(gate.observe(card([.6, -.6, -.6, .6]), 750).scan).toBe(false)
    expect(gate.observe(card(), 950).scan).toBe(true)
    gate.finish(true, 1000)
    gate.observe(card([.6, -.6, -.6, .6]), 1100)
    expect(gate.observe(card(), 1400).scan).toBe(false)
    expect(gate.state).toBe('identified')
  })
  it('acquires a stationary card even when appearance fluctuates before the first capture', () => {
    const gate = new LiveScanGate()
    let firstScan: number | null = null
    for (let i = 0; i <= 5; i++) {
      if (gate.observe(i % 2 ? card([.6, -.6, -.6, .6]) : card(), i * 220).scan) firstScan = i * 220
    }
    expect(firstScan).toBe(1100)
  })
  it('retries a failed reading once after a cooldown, then waits for another card', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    gate.observe(card(), 1000)
    gate.finish(false, 1100)
    expect(gate.observe(card(), 5000).scan).toBe(false)
    expect(gate.observe(card(), 6200).scan).toBe(true)
    gate.finish(false, 6300)
    expect(gate.observe(card(), 20000).scan).toBe(false)
    expect(gate.state).toBe('paused')
  })
  it('does not start OCR while another lookup is running', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    expect(gate.observe(card(), 1000, false).scan).toBe(false)
    expect(gate.observe(card(), 1200, true).scan).toBe(true)
    gate.pause()
    expect(gate.observe(card(), 5000).scan).toBe(false)
  })
})

describe('live outline tracking', () => {
  it('displays computer-vision motion immediately instead of waiting at the old screen position', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate(), scans: number[] = []
    gate.observe(tracker.update([card()], 0), 0)
    for (let i = 1; i <= 8; i++) {
      const measured = { ...card(), tracking: 'optical-flow' as const, corners: corners.map((p) => ({ x: p.x + i * .055, y: p.y + i * .005 })) as Quad }
      const tracked = tracker.update([measured], i * 180)!
      expect(cornerDistance(tracked.corners, measured.corners)).toBeLessThan(1e-8)
      if (gate.observe(tracked, i * 180, !tracker.moving).scan) { scans.push(i * 180); gate.finish(true, i * 180 + 1) }
    }
    expect(scans).toEqual([900])
    expect(gate.state).toBe('identified')
  })

  it('follows a coherently displaced detection even when its crop fingerprint changes', () => {
    const tracker = new LiveCardTracker()
    tracker.update([card()], 0)
    const measured = { ...card([.5, -.5, .5, -.5]), corners: corners.map((p) => ({ x: p.x + .08, y: p.y })) as Quad }
    expect(cornerDistance(tracker.update([measured], 180)!.corners, measured.corners)).toBeLessThan(1e-8)
  })
  // The same centered card alternates between competing border estimates.
  const alternative = (): CardDetection => ({
    corners: [{ x: .17, y: .13 }, { x: .53, y: .13 }, { x: .53, y: .67 }, { x: .17, y: .67 }],
    area: .1944, signature: [.5, -.4, -.3, .6],
  })

  it('keeps consistent proportions and starts reading despite competing outlines and fingerprints', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    const scans: number[] = []
    for (let i = 0; i <= 10; i++) {
      const tracked = tracker.update([i % 2 ? alternative() : card()], i * 220)!
      expect(tracked.corners).toEqual(corners)
      if (gate.observe(tracked, i * 220, !tracker.moving).scan) scans.push(i * 220)
    }
    expect(scans).toEqual([1100])
  })

  it('accepts a persistent refinement without restarting the wait for a stationary card', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    gate.observe(tracker.update([card()], 0), 0)
    for (const now of [200, 400, 600]) gate.observe(tracker.update([alternative()], now), now)
    expect(tracker.current!.corners).toEqual(alternative().corners)
    expect(gate.observe(tracker.update([alternative()], 1000), 1000).scan).toBe(true)
  })

  it('does not use an isolated bad outline or an average of incompatible rectangles', () => {
    const tracker = new LiveCardTracker()
    tracker.update([card()], 0)
    tracker.update([card()], 200)
    const bad = alternative()
    expect(tracker.update([bad], 400)!.corners).toEqual(corners)
    expect(tracker.update([card()], 600)!.corners).toEqual(corners)
  })

  it('ignores one deformed proposal and captures only on a fresh matching frame', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    gate.observe(tracker.update([card()], 0), 0)
    gate.observe(tracker.update([card()], 400), 400)
    const bad = { ...card(), corners: corners.map((p, i) => ({ x: p.x + (i === 2 ? .25 : 0), y: p.y })) as Quad }
    const pending = tracker.update([bad], 1000)
    expect(tracker.current!.corners).toEqual(corners)
    expect(tracker.moving).toBe(true)
    expect(gate.observe(pending, 1000, !tracker.moving).scan).toBe(false)
    const fresh = tracker.update([card()], 1200)
    expect(gate.observe(fresh, 1200, !tracker.moving).scan).toBe(true)
  })

  it('follows gentle translation, rotation and scale during acquisition, reading and after identification', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    const scans: number[] = []
    for (let i = 0; i <= 14; i++) {
      const angle = i * .02, scale = 1 + i * .02
      const live: CardDetection = {
        ...card(), area: .18 * scale * scale,
        corners: corners.map((p) => ({
          x: .35 + i * .009 + scale * ((p.x - .35) * Math.cos(angle) - (p.y - .4) * Math.sin(angle)),
          y: .4 + Math.sin(i / 3) * .008 + scale * ((p.x - .35) * Math.sin(angle) + (p.y - .4) * Math.cos(angle)),
        })) as Quad,
      }
      const now = i * 220, tracked = tracker.update([live], now)!
      expect(cornerDistance(tracked.corners, live.corners)).toBeLessThan(1e-8)
      expect(tracked.area).toBeCloseTo(live.area)
      expect(tracker.moving).toBe(false)
      const decision = gate.observe(tracked, now, !tracker.moving)
      expect(decision.lost).toBe(false)
      if (decision.scan) scans.push(now)
      if (now >= 1100 && now < 2200) expect(gate.state).toBe('reading')
      if (now === 2200) gate.finish(true, now)
    }
    expect(scans).toEqual([1100])
    expect(gate.state).toBe('identified')
    expect(tracker.current!.corners[0].x).toBeGreaterThan(corners[0].x + .1)
  })

  it('follows gentle hand movement even when the detector alternates proportions', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    const scans: number[] = []
    for (let i = 0; i <= 12; i++) {
      const dx = i * .008, dy = i * .003
      const proposal = i % 2 ? alternative() : card()
      const observed = { ...proposal, corners: proposal.corners.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad }
      const tracked = tracker.update([observed], i * 220)!
      const expected = corners.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad
      expect(cornerDistance(tracked.corners, expected)).toBeLessThan(1e-8)
      expect(tracker.moving).toBe(false)
      if (gate.observe(tracked, i * 220, !tracker.moving).scan) { scans.push(i * 220); gate.finish(true, i * 220 + 1) }
    }
    expect(scans).toEqual([1100])
    expect(gate.state).toBe('identified')
  })

  it('keeps the selected card when detection order changes', () => {
    const tracker = new LiveCardTracker()
    const other = { ...card(), corners: corners.map((p) => ({ x: p.x + .4, y: p.y })) as Quad }
    tracker.update([card(), other], 0)
    expect(tracker.update([other, card()], 200)!.corners).toEqual(corners)
  })

  it('preserves the estimated-corner marker while following motion and clears it after reacquisition', () => {
    const tracker = new LiveCardTracker()
    tracker.update([{ ...card(), inferredCorner: 0 }], 0)
    const moved = { ...card(), corners: corners.map((p) => ({ x: p.x + .01, y: p.y + .005 })) as Quad }
    expect(tracker.update([{ ...moved, inferredCorner: 0 }], 200)!.inferredCorner).toBe(0)
    expect(tracker.update([moved], 400)!.inferredCorner).toBeUndefined()
  })

  it('follows real movement and makes the gate wait again before capturing', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    gate.observe(tracker.update([card()], 0), 0)
    const moved = { ...card(), corners: corners.map((p) => ({ x: p.x + .07, y: p.y })) as Quad }
    for (const now of [800, 1000, 1200]) {
      const tracked = tracker.update([moved], now)!
      expect(gate.observe(tracked, now, !tracker.moving).scan).toBe(false)
    }
    expect(cornerDistance(tracker.current!.corners, moved.corners)).toBeLessThan(1e-8)
    expect(gate.observe(tracker.update([moved], 2150), 2150, !tracker.moving).scan).toBe(true)
  })

  it('holds the display during a short miss without starting OCR from stale evidence', () => {
    const tracker = new LiveCardTracker(), gate = new LiveScanGate()
    gate.observe(tracker.update([card()], 0), 0)
    gate.observe(tracker.update([card()], 600), 600)
    expect(gate.observe(tracker.update([], 1000), 1000).scan).toBe(false)
    expect(tracker.current).not.toBeNull()
    gate.observe(tracker.update([], 1400), 1400)
    expect(tracker.current).toBeNull()
    expect(gate.state).toBe('searching')
    expect(gate.observe(tracker.update([card()], 1500), 1500).scan).toBe(false)
  })
})

it('orders contour corners for perspective correction', () => {
  expect(orderCorners([corners[2], corners[0], corners[3], corners[1]])).toEqual(corners)
})

it('tolerates texture shifting between pixels while distinguishing broad artwork changes', () => {
  const texture = (shift: number) => Array.from({ length: 864 }, (_, i) => (Math.floor(i / 3) % 16 + shift) % 2 ? .5 : -.5)
  expect(signatureDistance(texture(0), texture(1))).toBeGreaterThan(.16)
  expect(cardSignatureDistance(texture(0), texture(1))).toBeLessThan(.08)
  const split = Array.from({ length: 864 }, (_, i) => Math.floor(i / 3) % 16 < 8 ? .5 : -.5)
  expect(cardSignatureDistance(split, split.map((value) => -value))).toBeGreaterThan(.16)
})

describe('manual card selection', () => {
  it('selects the smallest detected card containing the clicked point', () => {
    const larger = card()
    const smaller = { ...card(), corners: [{ x: .3, y: .2 }, { x: .4, y: .2 }, { x: .4, y: .5 }, { x: .3, y: .5 }] as Quad, area: .03 }
    expect(findCardAtPoint([larger, smaller], { x: .35, y: .35 })).toBe(smaller)
  })

  it('does not select a card when the clicked point is outside its outline', () => {
    expect(findCardAtPoint([card()], { x: .8, y: .8 })).toBeNull()
  })
})
