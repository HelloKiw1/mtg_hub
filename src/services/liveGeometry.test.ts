import { describe, expect, it } from 'vitest'
import { findCardAtPoint, LiveScanGate, orderCorners } from './liveGeometry'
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
  it('cancels an old scan when a different card replaces it at the same position', () => {
    const gate = new LiveScanGate()
    gate.observe(card(), 0)
    gate.observe(card(), 1000)
    const replacement = card([.6, -.6, -.6, .6])
    expect(gate.observe(replacement, 1100)).toEqual({ scan: false, lost: true })
    expect(gate.observe(replacement, 2100).scan).toBe(true)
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

it('orders contour corners for perspective correction', () => {
  expect(orderCorners([corners[2], corners[0], corners[3], corners[1]])).toEqual(corners)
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
