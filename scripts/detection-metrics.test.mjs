import { describe, expect, it } from 'vitest'
import { polygonIou } from './detection-metrics.mjs'

const rectangle = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]

describe('polygon IoU used by the detection benchmark', () => {
  it('counts a missing detection and disjoint polygons as zero', () => {
    const reference = rectangle(0, 0, 2, 2)
    expect(polygonIou(reference, [])).toBe(0)
    expect(polygonIou([], reference)).toBe(0)
    expect(polygonIou(reference, rectangle(3, 0, 2, 2))).toBe(0)
  })
  it('measures identical, overlapping and contained rectangles', () => {
    const reference = rectangle(0, 0, 2, 2)
    expect(polygonIou(reference, reference)).toBeCloseTo(1)
    expect(polygonIou(reference, rectangle(1, 0, 2, 2))).toBeCloseTo(1 / 3)
    expect(polygonIou(reference, rectangle(.5, .5, 1, 1))).toBeCloseTo(.25)
  })
  it('clips sloping edges rather than comparing only bounding boxes', () => {
    const square = rectangle(0, 0, 2, 2)
    const diamond = [{ x: 1, y: -1 }, { x: 3, y: 1 }, { x: 1, y: 3 }, { x: -1, y: 1 }]
    expect(polygonIou(square, diamond)).toBeCloseTo(.5)
    expect(polygonIou(diamond, square)).toBeCloseTo(.5)
  })
})
