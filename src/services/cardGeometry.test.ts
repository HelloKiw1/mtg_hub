import { describe, expect, it } from 'vitest'
import { cardQuadsFromSegments, completeCardCorners, quadArea } from './cardGeometry'
import type { EdgeSegment } from './cardGeometry'
import type { ObservedCorners } from './cardGeometry'
import type { Quad } from './liveGeometry'

const line = (x: number, y: number, endX: number, endY: number): EdgeSegment => ({ a: { x, y }, b: { x: endX, y: endY } })
const sides = [line(210, 80, 210, 332), line(390, 80, 390, 332)]
const top = line(210, 80, 390, 80)
const bottom = line(210, 332, 390, 332)

describe('card outlines from interrupted edges', () => {
  it('reconstructs corners from separate edge fragments', () => {
    const cards = cardQuadsFromSegments([
      line(210, 100, 210, 312), line(390, 100, 390, 312),
      line(225, 80, 375, 80), line(225, 332, 375, 332),
    ], 640, 480)
    const card = cards.find((candidate) => !candidate.inferred)!
    expect(card.corners).toEqual([{ x: 210, y: 80 }, { x: 390, y: 80 }, { x: 390, y: 332 }, { x: 210, y: 332 }])
    expect(quadArea(card.corners)).toBe(180 * 252)
  })

  it.each(['top', 'bottom'] as const)('proposes a missing %s only for subsequent pixel validation', (side) => {
    const cards = cardQuadsFromSegments([...sides, side === 'top' ? bottom : top], 640, 480)
    expect(cards.filter((card) => !card.inferred)).toHaveLength(0)
    const inferred = cards.find((card) => card.inferred === side)!
    expect(inferred).toBeDefined()
    // The 180 × 252 fixture rounds the physical aspect ratio by < 1 pixel.
    expect(Math.abs(inferred.corners[0].y - 80)).toBeLessThan(1)
    expect(Math.abs(inferred.corners[2].y - 332)).toBeLessThan(1)
  })

  it('requires sufficiently long sides and keeps all proposed corners inside the frame', () => {
    expect(cardQuadsFromSegments([line(210, 150, 210, 175), line(390, 150, 390, 175), top, bottom], 640, 480)).toHaveLength(0)
    expect(cardQuadsFromSegments([line(0, 80, 0, 332), line(180, 80, 180, 332), line(0, 80, 180, 80), line(0, 332, 180, 332)], 640, 480)).toHaveLength(0)
  })

  it('rejects a square and does not duplicate coincident edge detections', () => {
    expect(cardQuadsFromSegments([line(210, 80, 210, 260), line(390, 80, 390, 260), top, line(210, 260, 390, 260)], 640, 480).filter((card) => !card.inferred)).toHaveLength(0)
    const cards = cardQuadsFromSegments([...sides, ...sides, top, top, bottom, bottom], 640, 480)
    expect(cards).toHaveLength(1)
  })
})

describe('four corners from three tracked correspondences', () => {
  const previous: Quad = [{ x: .2, y: .1 }, { x: .51, y: .14 }, { x: .48, y: .72 }, { x: .17, y: .67 }]
  const moved = previous.map((p) => ({ x: p.x * .98 + p.y * .03 + .008, y: p.x * .01 + p.y * 1.01 + .004 })) as Quad

  it.each([0, 1, 2, 3])('recovers missing corner %i while preserving the prior perspective', (missing) => {
    const observed = moved.map((p, i) => i === missing ? null : p) as ObservedCorners
    const result = completeCardCorners(previous, observed)!
    expect(result.inferredCorner).toBe(missing)
    result.corners.forEach((p, i) => { expect(p.x).toBeCloseTo(moved[i]!.x); expect(p.y).toBeCloseTo(moved[i]!.y) })
  })

  it('keeps four directly observed corners without marking an estimate', () => {
    expect(completeCardCorners(previous, moved)).toEqual({ corners: moved, inferredCorner: undefined })
  })

  it('rejects fewer than three points, crossed corners and estimates outside the camera', () => {
    expect(completeCardCorners(previous, [moved[0], null, moved[2], null])).toBeNull()
    expect(completeCardCorners(previous, [moved[0], moved[2], moved[1], moved[3]])).toBeNull()
    expect(completeCardCorners(previous, moved.map((p, i) => i === 0 ? null : { x: p.x + .8, y: p.y }) as ObservedCorners)).toBeNull()
  })
})
