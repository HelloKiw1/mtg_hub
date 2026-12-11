import { beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { createCanvas } from '@napi-rs/canvas'
import { paintPrintedCard, paintImpostor, impostorKinds } from '../../scripts/vision-fixtures'
import type { PrintedCardOptions } from '../../scripts/vision-fixtures'
import { findCards, rectifyFrame } from './cardVision'
import { signatureDistance } from './liveGeometry'
import type { PixelFrame } from './cardVision'

let cv: typeof import('@techstark/opencv-js')
beforeAll(async () => {
  const cvModule = createRequire(import.meta.url)('@techstark/opencv-js') as typeof cv
  if (cvModule instanceof Promise) cv = await cvModule
  else {
    cv = cvModule
    if (typeof cv.Mat !== 'function') await new Promise<void>((resolve) => { cv.onRuntimeInitialized = resolve })
  }
}, 20000)

function scene(rectangles: { x: number; y: number; width: number; height: number; color?: number[] }[] = []): PixelFrame {
  const width = 640, height = 480
  const data = new Uint8ClampedArray(width * height * 4)
  const layers = [...rectangles].reverse()
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rectangle = layers.find((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
    const color = rectangle?.color ?? (rectangle ? [218, 215, 208] : [25, 30, 26])
    const index = (y * width + x) * 4
    data.set([...color, 255], index)
  }
  return { width, height, data }
}

function printedScene(cards: ({ x: number; y: number; width: number; height: number } & PrintedCardOptions)[]): PixelFrame {
  const canvas = createCanvas(640, 480), ctx = canvas.getContext('2d')
  ctx.fillStyle = 'rgb(25,30,26)'; ctx.fillRect(0, 0, 640, 480)
  for (const card of cards) paintPrintedCard(ctx, card.x, card.y, card.width, card.height, card)
  return { width: 640, height: 480, data: ctx.getImageData(0, 0, 640, 480).data }
}

describe('OpenCV card contours', () => {
  it('does not detect a card in an empty scene or a square', () => {
    expect(findCards(cv, scene())).toHaveLength(0)
    expect(findCards(cv, scene([{ x: 180, y: 100, width: 200, height: 200 }]))).toHaveLength(0)
  })
  it('detects an upright card and suppresses nested artwork contours', () => {
    const cards = findCards(cv, printedScene([{ x: 210, y: 80, width: 180, height: 252 }]))
    expect(cards).toHaveLength(1)
    expect(cards[0]!.corners[0].x).toBeCloseTo(210 / 640, 1)
    expect(cards[0]!.corners[2].y).toBeCloseTo(332 / 480, 1)
    expect(cards[0]!.signature).toHaveLength(864)
  })
  it('detects card boundaries with low contrast against the background', () => {
    const cards = findCards(cv, printedScene([{ x: 210, y: 80, width: 180, height: 252, lowContrast: true }]))
    expect(cards).toHaveLength(1)
  })
  it('returns separate outlines for two visible cards', () => {
    expect(findCards(cv, printedScene([{ x: 50, y: 90, width: 160, height: 224 }, { x: 360, y: 70, width: 180, height: 252 }]))).toHaveLength(2)
  })
  it('distinguishes different artwork while tolerating a change in exposure', () => {
    const first = findCards(cv, printedScene([{ x: 210, y: 80, width: 180, height: 252, art: [180, 40, 30] }]))[0]!
    const different = findCards(cv, printedScene([{ x: 210, y: 80, width: 180, height: 252, art: [30, 40, 180] }]))[0]!
    const brighter = findCards(cv, printedScene([{ x: 210, y: 80, width: 180, height: 252, art: [180, 40, 30], exposure: 10 }]))[0]!
    expect(signatureDistance(first.signature, different.signature)).toBeGreaterThan(0.16)
    expect(signatureDistance(first.signature, brighter.signature)).toBeLessThan(0.08)
  })
  it('ignores severely clipped cards without enough visible layout', () => {
    expect(findCards(cv, printedScene([{ x: -100, y: 30, width: 190, height: 266 }]))).toHaveLength(0)
  })
  it.each(impostorKinds)('rejects a card-shaped %s instead of accepting geometry alone', (kind) => {
    const canvas = createCanvas(640, 480), ctx = canvas.getContext('2d')
    ctx.fillStyle = '#191e1a'; ctx.fillRect(0, 0, 640, 480)
    paintImpostor(ctx, kind, 210, 80, 180, 252)
    expect(findCards(cv, { width: 640, height: 480, data: ctx.getImageData(0, 0, 640, 480).data })).toHaveLength(0)
  })
  it('selects the printed card beside a larger rectangular distractor', () => {
    const frame = printedScene([{ x: 410, y: 110, width: 120, height: 168 }])
    for (let y = 50; y < 330; y++) for (let x = 80; x < 280; x++) frame.data.set([215, 215, 210, 255], (y * frame.width + x) * 4)
    const cards = findCards(cv, frame)
    expect(cards).toHaveLength(1)
    expect(cards[0]!.corners[0].x).toBeGreaterThan(.6)
  })
  it('rectifies the detected card while keeping its top and bottom orientation', () => {
    const frame = scene([{ x: 200, y: 80, width: 180, height: 252, color: [220, 40, 30] }, { x: 200, y: 206, width: 180, height: 126, color: [30, 40, 220] }])
    const result = rectifyFrame(cv, frame, [{ x: 200 / 640, y: 80 / 480 }, { x: 379 / 640, y: 80 / 480 }, { x: 379 / 640, y: 331 / 480 }, { x: 200 / 640, y: 331 / 480 }])
    expect([result.width, result.height]).toEqual([630, 880])
    expect(result.data[0]).toBeGreaterThan(result.data[2]!)
    const bottom = ((result.height - 1) * result.width + 10) * 4
    expect(result.data[bottom + 2]).toBeGreaterThan(result.data[bottom]!)
  })
})
