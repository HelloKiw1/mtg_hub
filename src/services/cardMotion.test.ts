import { beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { createCanvas } from '@napi-rs/canvas'
import { paintPrintedCard, paintImpostor } from '../../scripts/vision-fixtures'
import { CardMotionDetector } from './cardMotion'
import { cornerDistance, LiveCardTracker } from './liveGeometry'
import type { PixelFrame } from './cardVision'
import type { Quad } from './liveGeometry'

let cv: typeof import('@techstark/opencv-js')
beforeAll(async () => {
  const runtime = createRequire(import.meta.url)('@techstark/opencv-js') as typeof cv
  if (runtime instanceof Promise) cv = await runtime
  else { cv = runtime; if (typeof cv.Mat !== 'function') await new Promise<void>((resolve) => { cv.onRuntimeInitialized = resolve }) }
}, 20000)

function cameraFrame(dx = 0, dy = 0, coverCorner = false, blank = false, interior = false, coverLeft = false): PixelFrame {
  const width = 320, height = 240, canvas = createCanvas(width, height), ctx = canvas.getContext('2d')
  ctx.fillStyle = '#1e1e1e'; ctx.fillRect(0, 0, width, height)
  if (!blank) paintPrintedCard(ctx, 100 + dx, 45 + dy, 100, 140, { interior })
  ctx.fillStyle = 'rgb(155,105,75)'
  if (coverCorner) ctx.fillRect(97 + dx, 42 + dy, 31, 40)
  if (coverLeft) ctx.fillRect(97 + dx, 42 + dy, 25, 146)
  return { width, height, data: ctx.getImageData(0, 0, width, height).data }
}

describe('OpenCV corner motion between camera frames', () => {
  it('projects the four corners with the perspective motion measured inside the card', () => {
    const detector = new CardMotionDetector(cv), tracker = new LiveCardTracker(), initial = cameraFrame(0, 0, false, false, true)
    const source = cv.matFromArray(240, 320, cv.CV_8UC4, initial.data)
    try {
      const first = tracker.update(detector.detect(initial, true, 0), 0)!
      for (let n = 1; n <= 5; n++) {
        const h = [1, .015 * n, 4 * n, .005 * n, 1, n, .0001 * n, .00002 * n, 1]
        const matrix = cv.matFromArray(3, 3, cv.CV_64FC1, h), warped = new cv.Mat()
        try {
          cv.warpPerspective(source, warped, matrix, new cv.Size(320, 240), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(30, 30, 30, 255))
          const card = tracker.update(detector.detect({ width: 320, height: 240, data: new Uint8ClampedArray(warped.data) }, true, n * 150), n * 150)!
          expect(card).toBeDefined()
          expect(card.tracking).toBe('optical-flow')
          const expected = first.corners.map((p) => {
            const x = p.x * 320, y = p.y * 240, z = h[6]! * x + h[7]! * y + h[8]!
            return { x: (h[0]! * x + h[1]! * y + h[2]!) / z / 320, y: (h[3]! * x + h[4]! * y + h[5]!) / z / 240 }
          }) as Quad
          expect(cornerDistance(card.corners, expected)).toBeLessThan(.012)
        } finally { matrix.delete(); warped.delete() }
      }
    } finally { detector.reset(); source.delete() }
  })
  it('uses interior image features to follow the card when two corners are covered', () => {
    const detector = new CardMotionDetector(cv), tracker = new LiveCardTracker()
    try {
      const first = tracker.update(detector.detect(cameraFrame(0, 0, false, false, true), true, 0), 0)!
      for (let n = 1; n <= 4; n++) {
        const tracked = tracker.update(detector.detect(cameraFrame(n * 10, n, false, false, true, true), true, n * 180), n * 180)!
        expect(tracked).toBeDefined()
        expect(tracked.tracking).toBe('optical-flow')
        expect(tracked.inferredCorners).toEqual(expect.arrayContaining([0, 3]))
        const expected = first.corners.map((p) => ({ x: p.x + n * 10 / 320, y: p.y + n / 240 })) as Quad
        expect(cornerDistance(tracked.corners, expected)).toBeLessThan(.012)
      }
    } finally { detector.reset() }
  })
  it('moves the displayed contour on every frame during continuous lateral motion', () => {
    const detector = new CardMotionDetector(cv), tracker = new LiveCardTracker()
    try {
      const first = tracker.update(detector.detect(cameraFrame(), true, 0), 0)!
      for (let n = 1; n <= 4; n++) {
        const tracked = tracker.update(detector.detect(cameraFrame(n * 12, n), true, n * 180), n * 180)!
        expect(tracked).toBeDefined()
        const expected = first.corners.map((p) => ({ x: p.x + n * 12 / 320, y: p.y + n / 240 })) as Quad
        expect(cornerDistance(tracked.corners, expected)).toBeLessThan(.012)
      }
    } finally { detector.reset() }
  })
  it('follows image features through rotation, scale and translation', () => {
    const detector = new CardMotionDetector(cv), firstFrame = cameraFrame()
    const source = cv.matFromArray(firstFrame.height, firstFrame.width, cv.CV_8UC4, firstFrame.data)
    try {
      const first = detector.detect(firstFrame, true, 0)[0]!
      for (let n = 1; n <= 5; n++) {
        const a = Math.cos(n * .015) * (1 + n * .01), b = Math.sin(n * .015) * (1 + n * .01)
        const tx = 150 + n * 3 - a * 150 + b * 115, ty = 115 + n - b * 150 - a * 115
        const matrix = cv.matFromArray(2, 3, cv.CV_64FC1, [a, -b, tx, b, a, ty]), warped = new cv.Mat()
        try {
          cv.warpAffine(source, warped, matrix, new cv.Size(320, 240), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(30, 30, 30, 255))
          const card = detector.detect({ width: 320, height: 240, data: new Uint8ClampedArray(warped.data) }, true, n * 200)[0]!
          expect(card).toBeDefined()
          const expected = first.corners.map((p) => ({ x: (a * p.x * 320 - b * p.y * 240 + tx) / 320, y: (b * p.x * 320 + a * p.y * 240 + ty) / 240 })) as Quad
          expect(cornerDistance(card.corners, expected)).toBeLessThan(.012)
        } finally { matrix.delete(); warped.delete() }
      }
    } finally { detector.reset(); source.delete() }
  })

  it('follows the same card and estimates one covered corner from the other three', () => {
    const detector = new CardMotionDetector(cv)
    try {
      const first = detector.detect(cameraFrame(), true, 0)[0]!
      expect(first).toBeDefined()
      for (let n = 1; n <= 4; n++) {
        const card = detector.detect(cameraFrame(n * 3, n * 2, n >= 2), true, n * 200)[0]!
        expect(card).toBeDefined()
        const expected = first.corners.map((p) => ({ x: p.x + n * 3 / 320, y: p.y + n * 2 / 240 })) as Quad
        expect(cornerDistance(card.corners, expected)).toBeLessThan(.012)
        if (n >= 2) expect(card.inferredCorner).toBe(0)
        else expect(card.inferredCorner).toBeUndefined()
      }
    } finally { detector.reset() }
  })

  it('does not keep a ghost card after the image becomes empty', () => {
    const detector = new CardMotionDetector(cv)
    try {
      detector.detect(cameraFrame(), true, 0)
      detector.detect(cameraFrame(3, 2), true, 200)
      expect(detector.detect(cameraFrame(0, 0, false, true), true, 400)).toHaveLength(0)
    } finally { detector.reset() }
  })
  it('does not transfer the track to a rectangular object replacing the card', () => {
    const detector = new CardMotionDetector(cv), canvas = createCanvas(320, 240), ctx = canvas.getContext('2d')
    try {
      expect(detector.detect(cameraFrame(), true, 0)).toHaveLength(1)
      for (const kind of ['paper', 'phone', 'text-page'] as const) {
        ctx.fillStyle = '#1e1e1e'; ctx.fillRect(0, 0, 320, 240)
        paintImpostor(ctx, kind, 100, 45, 100, 140)
        const frame = { width: 320, height: 240, data: ctx.getImageData(0, 0, 320, 240).data }
        expect(detector.detect(frame, true, 200)).toHaveLength(0)
        detector.reset(); detector.detect(cameraFrame(), true, 0)
      }
    } finally { detector.reset() }
  })

  it('keeps manual detection independent of previous video frames', () => {
    const detector = new CardMotionDetector(cv)
    try {
      detector.detect(cameraFrame(), true, 0)
      expect(detector.detect(cameraFrame(0, 0, false, true))).toHaveLength(0)
      expect(detector.detect(cameraFrame(0, 0, false, true), true, 500)).toHaveLength(0)
    } finally { detector.reset() }
  })
})
