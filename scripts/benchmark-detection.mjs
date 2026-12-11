import { createCanvas, loadImage } from '@napi-rs/canvas'
import { createRequire } from 'node:module'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { findCards } from '../src/services/cardVision.ts'
import { findCards as baseline } from './baseline-card-detector.ts'
import { polygonIou } from './detection-metrics.mjs'

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, '.qa/detection')
await mkdir(resolve(output, 'overlays'), { recursive: true })
const truth = JSON.parse(await readFile(resolve(root, 'scripts/detection-ground-truth.json'), 'utf8'))
let cv = createRequire(import.meta.url)('@techstark/opencv-js')
if (cv instanceof Promise) cv = await cv
else if (typeof cv.Mat !== 'function') await new Promise((resolve) => { cv.onRuntimeInitialized = resolve })
const results = []
const detectors = { baseline, current: findCards }
const clippedLeft = { 'Aerial Doombot_total.jpg': 360, 'Agents of S.H.I.E.L.D_total.jpg': 210, 'Capelã do Raiar do Dia_total.jpg': 240, 'Go Nuts!_total.jpg': 300, 'HULK SMASH!_total.jpg': 278, 'Wakanda Royal Guard_total.jpg': 248 }
function run(canvas, detector) {
  const ctx = canvas.getContext('2d')
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const start = performance.now()
  const cards = detector(cv, { width: canvas.width, height: canvas.height, data: pixels.data })
  return { cards: cards.map(({ corners, area }) => ({ corners, area })), ms: performance.now() - start }
}
for (const annotation of truth.images) {
  const image = await loadImage(resolve(root, 'img', annotation.file))
  const canvas = createCanvas(640, 360), ctx = canvas.getContext('2d')
  if (image.width / image.height !== 16 / 9) throw new Error(`Recheck annotations for a changed photo: ${annotation.file}`)
  ctx.drawImage(image, 0, 0, 640, 360)
  const reference = annotation.corners?.map(([x, y]) => ({ x: x / 640, y: y / 360 }))
  const left = reference ? Math.min(...annotation.corners.map(([x]) => x)) : clippedLeft[annotation.file]
  if (!Number.isFinite(left)) throw new Error(`Missing negative crop boundary: ${annotation.file}`)
  const background = createCanvas(Math.max(1, Math.floor(left - 16)), 360)
  background.getContext('2d').drawImage(canvas, 0, 0)
  const rotated = createCanvas(background.height, background.width)
  const rotatedContext = rotated.getContext('2d')
  rotatedContext.translate(rotated.width, 0); rotatedContext.rotate(Math.PI / 2); rotatedContext.drawImage(background, 0, 0)
  const row = { file: annotation.file, clipped: annotation.clipped, variants: {} }
  for (const [name, detector] of Object.entries(detectors)) {
    const result = run(canvas, detector)
    const ious = reference ? result.cards.map((card) => polygonIou(reference, card.corners)) : []
    row.variants[name] = { ...result, primaryIou: ious[0] ?? 0, bestIou: Math.max(0, ...ious), extraDetections: reference ? ious.filter((iou) => iou < .5).length : null, backgroundDetections: run(background, detector).cards.length, rotatedBackgroundDetections: run(rotated, detector).cards.length }
  }
  const draw = (corners, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath()
    corners.forEach((p, i) => i ? ctx.lineTo(p.x * 640, p.y * 360) : ctx.moveTo(p.x * 640, p.y * 360))
    ctx.closePath(); ctx.stroke()
  }
  row.variants.current.cards.forEach(({ corners }) => draw(corners, '#00ff66'))
  if (reference) draw(reference, '#00d5ff')
  await writeFile(resolve(output, 'overlays', annotation.file.replace(/\.jpg$/i, '.png')), canvas.toBuffer('image/png'))
  results.push(row)
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
}
const full = results.filter((row) => !row.clipped)
const summary = { photos: results.length, fullCards: full.length, clippedPhotosExcludedFromCornerMetrics: results.length - full.length, negativeCrops: results.length * 2, iouThreshold: .8, variants: {} }
for (const name of Object.keys(detectors)) {
  const values = results.map((row) => row.variants[name])
  const timings = values.map((row) => row.ms).sort((a, b) => a - b)
  summary.variants[name] = {
    anyDetection: values.filter((row) => row.cards.length).length,
    correctPrimaryOutline: full.filter((row) => row.variants[name].primaryIou >= .8).length,
    meanPrimaryIou: full.reduce((sum, row) => sum + row.variants[name].primaryIou, 0) / full.length,
    extraDetections: full.reduce((sum, row) => sum + row.variants[name].extraDetections, 0),
    falsePositivesInNegativeCrops: values.reduce((sum, row) => sum + row.backgroundDetections + row.rotatedBackgroundDetections, 0),
    meanMs: values.reduce((sum, row) => sum + row.ms, 0) / values.length,
    medianMs: timings[Math.floor(timings.length / 2)],
    p95Ms: timings[Math.floor(timings.length * .95)],
  }
}
await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
