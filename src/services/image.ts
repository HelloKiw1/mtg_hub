import { VisionClient } from './visionClient'

export interface Rect { x: number; y: number; width: number; height: number }
export interface CardOcrRegion extends Rect { field: 'name' | 'mana' | 'type' | 'rules' | 'stats' }

export function cardOcrRegions(width: number, height: number): CardOcrRegion[] {
  return [
    { field: 'name', x: width * 0.045, y: height * 0.025, width: width * 0.91, height: height * 0.085 },
    { field: 'mana', x: width * 0.69, y: height * 0.025, width: width * 0.27, height: height * 0.085 },
    { field: 'type', x: width * 0.045, y: height * 0.51, width: width * 0.91, height: height * 0.07 },
    { field: 'rules', x: width * 0.045, y: height * 0.585, width: width * 0.91, height: height * 0.28 },
    { field: 'stats', x: width * 0.72, y: height * 0.84, width: width * 0.24, height: height * 0.105 },
  ]
}

export function prepareOcrField(source: HTMLCanvasElement, region: CardOcrRegion): HTMLCanvasElement {
  const width = Math.max(1, Math.round(region.width))
  const height = Math.max(1, Math.round(region.height))
  const scale = Math.min(4, 1800 / width)
  const padding = 18
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale) + padding * 2
  canvas.height = Math.round(height * scale) + padding * 2
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, region.x, region.y, region.width, region.height, padding, padding, canvas.width - padding * 2, canvas.height - padding * 2)

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = pixels.data[i]! * 0.299 + pixels.data[i + 1]! * 0.587 + pixels.data[i + 2]! * 0.114
    const contrast = Math.min(255, Math.max(0, (gray - 128) * 1.35 + 128))
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = contrast
  }
  context.putImageData(pixels, 0, 0)
  return canvas
}

export async function alignCardForOcr(source: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const ratio = source.width / source.height
  if (Math.abs(ratio - 630 / 880) < 0.006) return source

  const scale = Math.min(1, 1280 / source.width, 1280 / source.height)
  const detectionCanvas = document.createElement('canvas')
  detectionCanvas.width = Math.max(1, Math.round(source.width * scale))
  detectionCanvas.height = Math.max(1, Math.round(source.height * scale))
  const detectionContext = detectionCanvas.getContext('2d', { willReadFrequently: true })!
  detectionContext.drawImage(source, 0, 0, detectionCanvas.width, detectionCanvas.height)
  const detectionPixels = detectionContext.getImageData(0, 0, detectionCanvas.width, detectionCanvas.height)

  const client = new VisionClient()
  try {
    const cards = await client.detect({
      width: detectionCanvas.width,
      height: detectionCanvas.height,
      data: detectionPixels.data,
    })
    const selected = cards[0]
    if (!selected || selected.area < 0.02) return source

    const sourceContext = source.getContext('2d', { willReadFrequently: true })!
    const sourcePixels = sourceContext.getImageData(0, 0, source.width, source.height)
    const rectified = await client.rectify({
      width: source.width,
      height: source.height,
      data: sourcePixels.data,
    }, selected.corners)
    const aligned = document.createElement('canvas')
    aligned.width = rectified.width
    aligned.height = rectified.height
    aligned.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rectified.data), rectified.width, rectified.height), 0, 0)
    return aligned
  } finally {
    client.close()
  }
}

// Translate the visible guide into source pixels, accounting for object-fit: cover.
export function cameraCrop(sourceWidth: number, sourceHeight: number, viewport: Rect, guide: Rect): Rect {
  const scale = Math.max(viewport.width / sourceWidth, viewport.height / sourceHeight)
  const offsetX = (sourceWidth * scale - viewport.width) / 2
  const offsetY = (sourceHeight * scale - viewport.height) / 2
  const x = Math.max(0, (guide.x - viewport.x + offsetX) / scale)
  const y = Math.max(0, (guide.y - viewport.y + offsetY) / scale)
  return { x, y, width: Math.min(guide.width / scale, sourceWidth - x), height: Math.min(guide.height / scale, sourceHeight - y) }
}

export async function decodeImage(file: File): Promise<HTMLCanvasElement> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem, como JPG, PNG ou WebP.')
  if (file.size > 15 * 1024 * 1024) throw new Error('A imagem deve ter até 15 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => { throw new Error('Não foi possível abrir esta imagem. Tente salvar como JPG ou PNG.') })
    const scale = Math.min(1, 2200 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally { URL.revokeObjectURL(url) }
}

export function prepareOcr(source: HTMLCanvasElement, titleOnly: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  // Standard card title band; full-image pass handles photos with backgrounds and unusual frames.
  const x = titleOnly ? source.width * 0.08 : 0
  const y = titleOnly ? source.height * 0.052 : 0
  const width = titleOnly ? source.width * 0.72 : source.width
  const height = titleOnly ? source.height * 0.045 : source.height
  const scale = Math.min(3, 1600 / width)
  const padding = titleOnly ? 24 : 0
  canvas.width = Math.round(width * scale) + padding * 2
  canvas.height = Math.round(height * scale) + padding * 2
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, x, y, width, height, padding, padding, canvas.width - padding * 2, canvas.height - padding * 2)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = pixels.data[i]! * 0.299 + pixels.data[i + 1]! * 0.587 + pixels.data[i + 2]! * 0.114
    const contrast = Math.min(255, Math.max(0, (gray - 128) * 1.25 + 128))
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = contrast
  }
  context.putImageData(pixels, 0, 0)
  return canvas
}
