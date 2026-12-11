export type OcrContrast = 'stretch' | 'local' | 'original'

/** Find a line of letter-sized components in a cleaned, binarized title strip. */
export function locateTitleBand(data: Uint8ClampedArray, width: number, height: number, cardHeight: number): { top: number; bottom: number } | null {
  const visited = new Uint8Array(width * height), queue = new Int32Array(width * height)
  const components: { left: number; right: number; top: number; bottom: number; ink: number }[] = []
  const minHeight = Math.max(5, cardHeight * .008), maxHeight = cardHeight * .065
  for (let start = 0; start < visited.length; start++) {
    if (visited[start] || data[start * 4]! >= 130) continue
    let head = 0, tail = 1, left = width, right = 0, top = height, bottom = 0
    queue[0] = start; visited[start] = 1
    while (head < tail) {
      const pixel = queue[head++]!, x = pixel % width, y = Math.floor(pixel / width)
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, index = ny * width + nx
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || visited[index] || data[index * 4]! >= 130) continue
        visited[index] = 1; queue[tail++] = index
      }
    }
    const w = right - left + 1, h = bottom - top + 1
    if (top > 0 && bottom < height - 1 && h >= minHeight && h <= maxHeight && w <= width * .24 && h / w < 9 && tail >= 8 && tail / (w * h) < .85) components.push({ left, right, top, bottom, ink: tail })
  }
  let best: { top: number; bottom: number; score: number } | null = null
  for (const anchor of components) {
    const ah = anchor.bottom - anchor.top + 1, center = (anchor.top + anchor.bottom) / 2
    const line = components.filter((c) => {
      const h = c.bottom - c.top + 1
      return Math.max(h, ah) / Math.min(h, ah) < 2 && Math.abs((c.top + c.bottom) / 2 - center) < Math.max(h, ah) * .5
    })
    if (line.length < 4) continue
    const left = Math.min(...line.map((c) => c.left)), right = Math.max(...line.map((c) => c.right))
    const top = Math.min(...line.map((c) => c.top)), bottom = Math.max(...line.map((c) => c.bottom))
    const ink = line.reduce((sum, c) => sum + c.ink, 0)
    if (left > width * .3 || right - left < width * .1 || bottom - top > maxHeight || ink < width * .3) continue
    const score = ink + (right - left) * .5
    if (!best || score > best.score) best = { top, bottom, score }
  }
  if (!best) return null
  const margin = Math.max(3, Math.round((best.bottom - best.top) * .2))
  return { top: Math.max(0, best.top - margin), bottom: Math.min(height, best.bottom + margin + 1) }
}

/** Normalize the photographed label before adding the white OCR margin. */
export function normalizeOcrPixels(data: Uint8ClampedArray, width: number, height: number, mode: OcrContrast = 'stretch'): void {
  const gray = new Uint8Array(width * height)
  const histogram = new Uint32Array(256)
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4
    gray[i] = Math.round(data[p]! * .299 + data[p + 1]! * .587 + data[p + 2]! * .114)
    histogram[gray[i]!]!++
  }
  let low = 0, high = 255, count = 0
  for (let i = 0; i < 256; i++) {
    count += histogram[i]!
    if (count < gray.length * .03) low = i
    if (count < gray.length * .9) high = i
  }
  // Low-contrast fields need a bounded stretch: never amplify sensor noise
  // into letters on a blank label.
  const range = Math.max(40, high - low)
  const stride = width + 1
  const integral = mode === 'local' ? new Float64Array(stride * (height + 1)) : null
  if (integral) for (let y = 0; y < height; y++) {
    let sum = 0
    for (let x = 0; x < width; x++) {
      sum += gray[y * width + x]!
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + sum
    }
  }
  const radius = Math.max(10, Math.round(Math.min(width, height) * .45))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    let value = gray[i]!
    if (mode === 'stretch') value = (value - (high - range)) * 255 / range
    if (integral) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1)
      const y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1)
      const mean = (integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!) / ((x1 - x0) * (y1 - y0))
      value = 255 - (mean - value) * 5
    }
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = value
    data[i * 4 + 3] = 255
  }
}

/** Remove frame rules, then trim mana only across a large empty title gap. */
export function cleanTitlePixels(data: Uint8ClampedArray, width: number, height: number): number {
  const threshold = 130
  const rules: [number, number, number][] = []
  for (let y = 0; y < height; y++) {
    let start = 0
    for (let x = 0; x <= width; x++) {
      if (x < width && data[(y * width + x) * 4]! < threshold) continue
      if (x - start > width * .15) rules.push([y, start, x])
      start = x + 1
    }
  }
  for (const [row, left, right] of rules) for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y++) for (let x = left; x < right; x++) {
    const i = (y * width + x) * 4
    data[i] = data[i + 1] = data[i + 2] = 255
  }
  for (let y = 0; y < height; y++) {
    let ink = 0
    for (let x = 0; x < width; x++) if (data[(y * width + x) * 4]! < threshold) ink++
    if (ink > width * .65) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      data[i] = data[i + 1] = data[i + 2] = 255
    }
  }
  let gapStart = 0
  let right = width
  for (let x = 0; x < width; x++) {
    let ink = 0
    for (let y = Math.floor(height * .15); y < height * .85; y++) if (data[(y * width + x) * 4]! < threshold) ink++
    if (ink < Math.max(2, height * .1)) continue
    if (x > width * .35 && gapStart > width * .12 && x - gapStart > width * .1) {
      right = Math.round(gapStart + Math.min((x - gapStart) / 4, height * .2))
      break
    }
    gapStart = x + 1
  }
  if (right === width && gapStart > width * .08 && gapStart < width * .7) right = Math.min(width, Math.round(gapStart + height * .2))
  return right
}
