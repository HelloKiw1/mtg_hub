import type { PSM, Worker } from 'tesseract.js'
import { cardOcrRegions, locateCardTitleRegion, prepareOcrField } from './image.ts'
import { extractNames } from './scryfall.ts'

export interface TitleReading {
  text: string
  confidence: number
  names: string[]
  pass: string
}

export function extractOcrNames(text: string): string[] {
  return extractNames(text).filter((name) => {
    const words = name.match(/[\p{L}\p{M}]+(?:[.'’][\p{L}\p{M}]+)*\.?/gu) ?? []
    const fragments = words.filter((word) => word.length === 1 && !/^[aeoi]$/i.test(word)).length
    const isolatedPunctuation = name.match(/(?:^|\s)[.,:!?/\-]+(?=\s|$)/g)?.length ?? 0
    return words.some((word) => word.length >= 3) && fragments < 3 && isolatedPunctuation < 3
  })
}

export async function recognizeCardTitle(engine: Pick<Worker, 'recognize' | 'setParameters'>, source: HTMLCanvasElement, signal: AbortSignal): Promise<TitleReading[]> {
  const region = cardOcrRegions(source.width, source.height).find((item) => item.field === 'name')!
  const located = locateCardTitleRegion(source)
  const wideTitle = { ...region, y: source.height * .035, height: source.height * .085 }
  const passes = [
    { label: 'contrast', region, contrast: 'stretch', mode: '7' },
    { label: 'lighting', region, contrast: 'local', mode: '7' },
    { label: 'margin', region: { ...region, y: source.height * .018, height: source.height * .068 }, contrast: 'stretch', mode: '7' },
    { label: located ? 'located' : 'complete-line', region: located ?? wideTitle, contrast: located ? 'stretch' : 'local', mode: '7' },
    // A wider block lets Tesseract separate the title from leftover frame
    // fragments instead of forcing every mark into the same line.
    { label: 'complete-lighting', region: wideTitle, contrast: 'local', mode: '6' },
    { label: 'complete-contrast', region: wideTitle, contrast: 'stretch', mode: '6' },
  ] as const
  const readings: TitleReading[] = []
  let mode = ''
  for (const pass of passes) {
    signal.throwIfAborted()
    if (mode !== pass.mode) { await engine.setParameters({ tessedit_pageseg_mode: pass.mode as PSM }); mode = pass.mode }
    signal.throwIfAborted()
    const result = await engine.recognize(prepareOcrField(source, pass.region, pass.contrast))
    signal.throwIfAborted()
    const text = result.data.text.trim()
    readings.push({ text, names: extractOcrNames(text), confidence: result.data.confidence, pass: pass.label })
  }
  const key = (reading: TitleReading) => reading.names[0]?.normalize('NFC').toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  const score = (reading: TitleReading) => reading.names.length ? reading.confidence + 12 * readings.filter((other) => other !== reading && key(other) === key(reading)).length : -1
  return readings.sort((a, b) => score(b) - score(a))
}
