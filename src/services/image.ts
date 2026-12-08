export interface Rect { x: number; y: number; width: number; height: number }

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
