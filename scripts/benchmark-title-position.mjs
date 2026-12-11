import { createCanvas, loadImage } from '@napi-rs/canvas'
import { createWorker } from 'tesseract.js'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { recognizeCardTitle } from '../src/services/ocr.ts'
import { locateCardTitleRegion } from '../src/services/image.ts'

const root = resolve(import.meta.dirname, '..'), output = resolve(root, '.qa/title-position')
await mkdir(output, { recursive: true })
globalThis.document = { createElement: () => createCanvas(1, 1) }
const truth = JSON.parse(await readFile(resolve(root, 'scripts/ocr-ground-truth.json'), 'utf8'))
const samples = Object.entries(truth).filter((_, index) => index % 7 === 0)
const previous = process.argv[2] ? (await import(pathToFileURL(resolve(process.argv[2])).href)).recognizeCardTitle : null
const worker = await createWorker(['eng', 'por'], 1, { cachePath: resolve(root, '.qa/ocr') })
const engine = { setParameters: (params) => worker.setParameters(params), recognize: (canvas) => worker.recognize(canvas.toBuffer('image/png')) }
const normalize = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '')
const results = []
try {
  for (const [name, expected] of samples) for (const border of [0, 28]) {
    const image = await loadImage(resolve(root, 'img', `${name}_card.jpg`)), source = createCanvas(630, 880), ctx = source.getContext('2d')
    ctx.fillStyle = '#71654a'; ctx.fillRect(0, 0, 630, 880)
    const side = border * .6
    ctx.drawImage(image, side, border, 630 - side * 2, 880 - border * 2)
    const row = { name, expected, border, located: locateCardTitleRegion(source), variants: {} }
    for (const [label, recognize] of Object.entries({ ...(previous ? { previous } : {}), current: recognizeCardTitle })) {
      const start = performance.now(), readings = await recognize(engine, source, new AbortController().signal)
      const best = readings.find((reading) => reading.names.length && reading.confidence >= 30) ?? readings[0]
      row.variants[label] = { name: best.names[0] ?? '', confidence: best.confidence, exact: normalize(best.names[0] ?? '') === normalize(expected), ms: performance.now() - start, readings }
    }
    const band = row.located
    if (band) { ctx.strokeStyle = '#00ff66'; ctx.lineWidth = 2; ctx.strokeRect(band.x, band.y, band.width, band.height) }
    await writeFile(resolve(output, `${name}-${border}.png`), source.toBuffer('image/png'))
    results.push(row)
  }
} finally { await worker.terminate() }
const summary = { photos: samples.length, derivedImages: results.length, variants: {} }
for (const variant of Object.keys(results[0].variants)) summary.variants[variant] = {
  exactTitlesOriginal: results.filter((row) => row.border === 0 && row.variants[variant].exact).length,
  exactTitlesWithBorder: results.filter((row) => row.border > 0 && row.variants[variant].exact).length,
  meanMs: results.reduce((sum, row) => sum + row.variants[variant].ms, 0) / results.length,
}
await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
