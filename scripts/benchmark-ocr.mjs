import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { createWorker, PSM } from 'tesseract.js'
import { cardOcrRegions, prepareOcrField } from '../src/services/image.ts'
import { recognizeCardTitle } from '../src/services/ocr.ts'

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, '.qa/ocr')
await mkdir(output, { recursive: true })
globalThis.document = { createElement: () => createCanvas(1, 1) }
const truth = JSON.parse(await readFile(resolve(root, 'scripts/ocr-ground-truth.json'), 'utf8'))
const fieldTruth = JSON.parse(await readFile(resolve(root, 'scripts/ocr-fields-ground-truth.json'), 'utf8'))
const normalize = (value) => value.normalize('NFC').toLowerCase().replace(/[’‘]/g, "'").replace(/[—–]/g, '-').replace(/\s+/g, ' ').trim()
const letters = (value) => normalize(value).replace(/[^\p{L}\p{M}\p{N}]/gu, '')
function oldName(text) {
  const ignored = /^(?:creature|instant|sorcery|enchantment|artifact|planeswalker|land|basic|legendary|criatura|mágica|feitiço|encantamento|artefato|terreno|lendári[oa]|token|ficha)\b/i
  return text.split(/\r?\n/).map((line) => line.replace(/\{[^}]*\}/g, '').replace(/\s+\d*[WUBRGCXYZ](?:\s+[WUBRGCXYZ])*\s*$/g, '').replace(/[^\p{L}\p{M}\s,'’:\-\/]/gu, ' ').replace(/\s+/g, ' ').trim()).find((line) => (line.match(/\p{L}/gu)?.length ?? 0) >= 3 && line.length <= 70 && !ignored.test(line)) ?? ''
}
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]
}

// Frozen pre-change title pass, including its original crop, scaling and contrast.
function baseline(source, region = { x: source.width * .045, y: source.height * .025, width: source.width * .91, height: source.height * .085 }) {
  const scale = Math.min(4, 1800 / Math.max(1, Math.round(region.width)))
  const canvas = createCanvas(Math.round(Math.max(1, Math.round(region.width)) * scale) + 36, Math.round(Math.max(1, Math.round(region.height)) * scale) + 36)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, region.x, region.y, region.width, region.height, 18, 18, canvas.width - 36, canvas.height - 36)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = pixels.data[i] * .299 + pixels.data[i + 1] * .587 + pixels.data[i + 2] * .114
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = Math.min(255, Math.max(0, (gray - 128) * 1.35 + 128))
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}

const worker = await createWorker(['eng', 'por'], 1, { cachePath: output })
await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
const rows = []
const previousText = process.env.OCR_BASELINE ? (await readFile(process.env.OCR_BASELINE, 'utf8')).trim() : ''
const previous = previousText.startsWith('[') ? JSON.parse(previousText) : previousText.split(/\r?\n/).filter((line) => line.startsWith('{')).map((line) => JSON.parse(line))
try {
  const files = (await readdir(resolve(root, 'img'))).filter((file) => /_card(?: \(\d+\))?\.jpg$/i.test(file)).sort()
  for (const file of files) {
    if (process.env.OCR_FILTER && !file.toLowerCase().includes(process.env.OCR_FILTER.toLowerCase())) continue
    const image = await loadImage(resolve(root, 'img', file))
    const source = createCanvas(image.width, image.height)
    source.getContext('2d').drawImage(image, 0, 0)
    const key = file.replace(/_card(?: \(\d+\))?\.jpg$/i, '')
    const expected = truth[key]
    if (!expected) throw new Error(`Missing independently reviewed title: ${key}`)
    const row = { file, expected, width: image.width, height: image.height, variants: {} }
    const cached = previous.find((row) => row.file === file)?.variants.baseline
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const before = performance.now()
    const old = cached ?? (await worker.recognize(baseline(source).toBuffer('image/png'))).data
    const oldText = old.text.trim()
    const name = oldName(oldText)
    row.variants.baseline = { text: oldText, name, confidence: old.confidence, errors: distance(letters(name), letters(expected)), rawErrors: distance(normalize(oldText), normalize(expected)), ms: cached?.ms ?? Math.round(performance.now() - before) }
    const started = performance.now()
    const readings = await recognizeCardTitle({
      setParameters: (params) => worker.setParameters(params),
      recognize: (canvas) => worker.recognize(canvas.toBuffer('image/png')),
    }, source, new AbortController().signal)
    const best = readings.find((reading) => reading.names.length && reading.confidence >= 30) ?? readings[0]
    row.variants.current = { text: best.text, name: best.names[0] ?? '', confidence: best.confidence, errors: distance(letters(best.names[0] ?? ''), letters(expected)), rawErrors: distance(normalize(best.text), normalize(expected)), ms: Math.round(performance.now() - started), readings }
    if (fieldTruth[file]) {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
      row.fields = {}
      for (const [field, expectedText] of Object.entries(fieldTruth[file])) {
        const newRegion = cardOcrRegions(source.width, source.height).find((region) => region.field === field)
        const oldRegion = field === 'type'
          ? { x: source.width * .045, y: source.height * .51, width: source.width * .91, height: source.height * .07 }
          : { x: source.width * .72, y: source.height * .84, width: source.width * .24, height: source.height * .105 }
        row.fields[field] = { expected: expectedText }
        for (const [label, canvas] of [['baseline', baseline(source, oldRegion)], ['current', prepareOcrField(source, newRegion)]]) {
          const result = await worker.recognize(canvas.toBuffer('image/png'))
          row.fields[field][label] = { text: result.data.text.trim(), confidence: result.data.confidence, errors: distance(letters(result.data.text), letters(expectedText)) }
        }
      }
    }
    if (process.env.OCR_FILTER) await writeFile(resolve(output, 'current.png'), prepareOcrField(source, cardOcrRegions(source.width, source.height)[0]).toBuffer('image/png'))
    rows.push(row)
    console.log(JSON.stringify(row))
    await writeFile(resolve(output, 'results.json'), JSON.stringify(rows, null, 2))
  }
} finally { await worker.terminate() }
const summary = { images: rows.length, distinctTitles: new Set(rows.map((row) => row.expected)).size, variants: {} }
for (const variant of ['baseline', 'current']) {
  const errors = rows.reduce((sum, row) => sum + row.variants[variant].errors, 0)
  const characters = rows.reduce((sum, row) => sum + letters(row.expected).length, 0)
  const rawErrors = rows.reduce((sum, row) => sum + row.variants[variant].rawErrors, 0)
  const rawCharacters = rows.reduce((sum, row) => sum + normalize(row.expected).length, 0)
  summary.variants[variant] = { exactNormalizedTitles: rows.filter((row) => !row.variants[variant].errors).length, nameCer: errors / characters, rawCer: rawErrors / rawCharacters, meanMs: Math.round(rows.reduce((sum, row) => sum + row.variants[variant].ms, 0) / rows.length) }
  console.log(`${variant}: ${rows.filter((row) => !row.variants[variant].errors).length}/${rows.length} exact normalized titles; name CER ${(100 * errors / characters).toFixed(2)}%; raw CER ${(100 * rawErrors / rawCharacters).toFixed(2)}%; mean time ${Math.round(rows.reduce((sum, row) => sum + row.variants[variant].ms, 0) / rows.length)} ms`)
}
await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2))
