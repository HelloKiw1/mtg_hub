import { createCanvas, loadImage } from '@napi-rs/canvas'
import { createRequire } from 'node:module'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findCards } from '../src/services/cardVision.ts'
import { findCards as original } from './baseline-card-detector.ts'
import { impostorKinds, paintImpostor } from './vision-fixtures.ts'

const root = resolve(import.meta.dirname, '..'), output = resolve(root, '.qa/impostors')
await mkdir(output, { recursive: true })
const truth = JSON.parse(await readFile(resolve(root, 'scripts/detection-ground-truth.json'), 'utf8'))
const samples = truth.images.filter((image) => !image.clipped).filter((_, index) => index % 14 === 0)
// An optional local snapshot lets a change be compared with its immediate predecessor.
const previousPath = process.argv[2]
const previous = previousPath ? (await import(pathToFileURL(resolve(previousPath)).href)).findCards : original
const detectors = { previous, current: findCards }
let cv = createRequire(import.meta.url)('@techstark/opencv-js')
if (cv instanceof Promise) cv = await cv
else if (typeof cv.Mat !== 'function') await new Promise((resolve) => { cv.onRuntimeInitialized = resolve })
const results = []
for (const annotation of samples) {
  const image = await loadImage(resolve(root, 'img', annotation.file)), photo = createCanvas(640, 360)
  photo.getContext('2d').drawImage(image, 0, 0, 640, 360)
  const left = Math.max(20, Math.min(...annotation.corners.map(([x]) => x)) - 16)
  const background = createCanvas(640, 360)
  background.getContext('2d').drawImage(photo, 0, 0, left, 360, 0, 0, 640, 360)
  for (const kind of impostorKinds) for (const width of [90, 135, 180]) for (const angle of [-12, 0, 12]) {
    const canvas = createCanvas(640, 360), ctx = canvas.getContext('2d'), height = width * 88 / 63
    ctx.drawImage(background, 0, 0)
    ctx.save(); ctx.translate(320, 180); ctx.rotate(angle * Math.PI / 180)
    paintImpostor(ctx, kind, -width / 2, -height / 2, width, height); ctx.restore()
    const frame = { width: 640, height: 360, data: ctx.getImageData(0, 0, 640, 360).data }
    const row = { background: annotation.file, kind, width, angle, variants: {} }
    for (const [name, detector] of Object.entries(detectors)) {
      const start = performance.now(), cards = detector(cv, frame)
      row.variants[name] = { detections: cards.length, ms: performance.now() - start, corners: cards.map((card) => card.corners) }
    }
    if (row.variants.current.detections || width === 135 && angle === 0) {
      for (const corners of row.variants.current.corners) {
        ctx.strokeStyle = '#ff5353'; ctx.lineWidth = 2; ctx.beginPath()
        corners.forEach((point, index) => index ? ctx.lineTo(point.x * 640, point.y * 360) : ctx.moveTo(point.x * 640, point.y * 360))
        ctx.closePath(); ctx.stroke()
      }
      await writeFile(resolve(output, `${samples.indexOf(annotation)}-${kind}-${width}-${angle}.png`), canvas.toBuffer('image/png'))
    }
    results.push(row)
  }
}
const summary = { backgrounds: samples.length, kinds: [...impostorKinds], scenes: results.length, variants: {} }
for (const name of Object.keys(detectors)) summary.variants[name] = {
  falsePositiveScenes: results.filter((row) => row.variants[name].detections > 0).length,
  detections: results.reduce((sum, row) => sum + row.variants[name].detections, 0),
  byKind: Object.fromEntries(impostorKinds.map((kind) => [kind, results.filter((row) => row.kind === kind && row.variants[name].detections > 0).length])),
  meanMs: results.reduce((sum, row) => sum + row.variants[name].ms, 0) / results.length,
}
await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
