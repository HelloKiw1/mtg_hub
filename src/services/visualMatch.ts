import type { MagicCard } from '../types'

const SAMPLE_SIZE = 32
const HASH_SIZE = 8
const imageHashCache = new Map<string, number[]>()

interface ImageReference { url: string; artCrop: boolean }
interface ScoredCard { card: MagicCard; similarity: number | null }

export interface VisualComparison {
  cards: MagicCard[]
  compared: number
  unavailable: number
  confident: boolean
}

export function perceptualHash(gray: ArrayLike<number>): number[] {
  if (gray.length !== SAMPLE_SIZE * SAMPLE_SIZE) throw new Error('A imagem precisa ter 32 por 32 pixels.')
  const cells: number[] = []
  const cellSize = SAMPLE_SIZE / HASH_SIZE
  for (let cellY = 0; cellY < HASH_SIZE; cellY++) {
    for (let cellX = 0; cellX < HASH_SIZE; cellX++) {
      let sum = 0
      for (let y = 0; y < cellSize; y++) {
        for (let x = 0; x < cellSize; x++) {
          sum += gray[(cellY * cellSize + y) * SAMPLE_SIZE + cellX * cellSize + x]!
        }
      }
      cells.push(sum / (cellSize * cellSize))
    }
  }
  const sorted = [...cells].sort((a, b) => a - b)
  const middle = sorted.length / 2
  const median = (sorted[middle - 1]! + sorted[middle]!) / 2
  return cells.map((cell) => Number(cell > median + 1e-7))
}

export function hashSimilarity(left: number[], right: number[]): number {
  if (!left.length || left.length !== right.length) throw new Error('As assinaturas visuais precisam ter o mesmo tamanho.')
  const matchingBits = left.reduce((matches, bit, index) => matches + Number(bit === right[index]), 0)
  return matchingBits / left.length
}

export function hasConfidentVisualMatch(similarities: number[]): boolean {
  const ranked = [...similarities].sort((a, b) => b - a)
  return ranked.length > 1 && ranked[0]! >= 0.68 && ranked[0]! - ranked[1]! >= 0.1
}

function cardImageReferences(card: MagicCard): ImageReference[] {
  const faces = card.card_faces?.length ? card.card_faces : [card]
  return faces.flatMap<ImageReference>((face) => {
    const images = face.image_uris ?? card.image_uris
    if (images?.art_crop) return [{ url: images.art_crop, artCrop: true }]
    const url = images?.normal ?? images?.large
    return url ? [{ url, artCrop: false }] : []
  })
}

function hashCanvasRegion(source: CanvasImageSource, width: number, height: number, artCrop: boolean): number[] {
  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_SIZE
  canvas.height = SAMPLE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Não foi possível preparar a imagem para comparação visual.')
  const x = artCrop ? 0 : width * 0.08
  const y = artCrop ? 0 : height * 0.19
  const cropWidth = artCrop ? width : width * 0.84
  const cropHeight = artCrop ? height : height * 0.43
  context.drawImage(source, x, y, cropWidth, cropHeight, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data
  const gray = new Uint8Array(SAMPLE_SIZE * SAMPLE_SIZE)
  for (let i = 0; i < gray.length; i++) {
    const pixel = i * 4
    gray[i] = Math.round(pixels[pixel]! * 0.299 + pixels[pixel + 1]! * 0.587 + pixels[pixel + 2]! * 0.114)
  }
  return perceptualHash(gray)
}

async function loadImageHash(reference: ImageReference, signal: AbortSignal): Promise<number[]> {
  const key = `${reference.artCrop ? 'art' : 'card'}:${reference.url}`
  const cached = imageHashCache.get(key)
  if (cached) return cached
  const response = await fetch(reference.url, { signal })
  if (!response.ok) throw new Error(`Não foi possível carregar a imagem de referência (${response.status}).`)
  const bitmap = await createImageBitmap(await response.blob())
  try {
    const hash = hashCanvasRegion(bitmap, bitmap.width, bitmap.height, reference.artCrop)
    imageHashCache.set(key, hash)
    if (imageHashCache.size > 128) imageHashCache.delete(imageHashCache.keys().next().value!)
    return hash
  } finally { bitmap.close() }
}

export async function compareCardImages(
  capture: HTMLCanvasElement,
  cards: MagicCard[],
  signal: AbortSignal,
): Promise<VisualComparison> {
  const ratio = capture.width / capture.height
  if (ratio < 0.58 || ratio > 0.88 || cards.length < 2) {
    return { cards, compared: 0, unavailable: cards.length, confident: false }
  }

  const captureHash = hashCanvasRegion(capture, capture.width, capture.height, false)
  const references = cards.map(cardImageReferences)
  const uniqueReferences = new Map<string, ImageReference>()
  for (const reference of references.flat()) {
    uniqueReferences.set(`${reference.artCrop ? 'art' : 'card'}:${reference.url}`, reference)
  }
  const urls = [...uniqueReferences.keys()]
  const loaded = await Promise.allSettled(urls.map((key) => loadImageHash(uniqueReferences.get(key)!, signal)))
  signal.throwIfAborted()
  const hashes = new Map<string, number[]>()
  loaded.forEach((result, index) => { if (result.status === 'fulfilled') hashes.set(urls[index]!, result.value) })

  const scored: ScoredCard[] = cards.map((card, index) => {
    const matches = references[index]!
      .map((reference) => hashes.get(`${reference.artCrop ? 'art' : 'card'}:${reference.url}`))
      .filter((hash): hash is number[] => Boolean(hash))
    const similarity = matches.length ? Math.max(...matches.map((hash) => hashSimilarity(captureHash, hash))) : null
    return { card, similarity }
  }).sort((a, b) => (b.similarity ?? -1) - (a.similarity ?? -1))

  const similarities = scored.flatMap(({ similarity }) => similarity === null ? [] : [similarity])
  const confident = hasConfidentVisualMatch(similarities)
  const rankedCards = scored.map(({ card, similarity }, index) => ({
    ...card,
    ...(similarity === null ? {} : { visualSimilarity: similarity }),
    ...(confident && index === 0 ? { match: 'visual' as const } : {}),
  }))
  const compared = similarities.length
  return { cards: rankedCards, compared, unavailable: cards.length - compared, confident }
}
