import { describe, expect, it } from 'vitest'
import { cleanTitlePixels, locateTitleBand, normalizeOcrPixels } from './ocrPixels'

function raster(width: number, height: number, value = 255) {
  const data = new Uint8ClampedArray(width * height * 4).fill(value)
  for (let i = 3; i < data.length; i += 4) data[i] = 255
  return data
}
function rectangle(data: Uint8ClampedArray, width: number, x: number, y: number, w: number, h: number, value: number) {
  for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
    const i = (row * width + col) * 4
    data[i] = data[i + 1] = data[i + 2] = value
  }
}

describe('photo text preprocessing', () => {
  it.each([15, 50, 75])('locates the whole printed line at y=%i instead of clipping it to one fixed band', (top) => {
    const width = 500, height = 110, data = raster(width, height)
    for (let x = 20; x < 240; x += 16) {
      rectangle(data, width, x, top, 2, 22, 0)
      rectangle(data, width, x + 8, top, 2, 22, 0)
      rectangle(data, width, x, top + 9, 10, 2, 0)
    }
    rectangle(data, width, 0, 3, width, 2, 0)
    cleanTitlePixels(data, width, height)
    const band = locateTitleBand(data, width, height, 880)!
    expect(band).not.toBeNull()
    expect(band.top).toBeLessThan(top)
    expect(band.bottom).toBeGreaterThanOrEqual(top + 22)
    expect(band.bottom - band.top).toBeLessThan(45)
  })

  it('does not locate text in a blank strip or a border alone', () => {
    const data = raster(500, 110)
    expect(locateTitleBand(data, 500, 110, 880)).toBeNull()
    rectangle(data, 500, 0, 50, 500, 3, 0)
    expect(locateTitleBand(data, 500, 110, 880)).toBeNull()
  })
  it('increases the separation of dark letters from a dim label without modifying alpha', () => {
    const data = raster(100, 40, 140)
    rectangle(data, 100, 20, 10, 20, 20, 80)
    normalizeOcrPixels(data, 100, 40)
    expect(data[(15 * 100 + 25) * 4]).toBeLessThan(30)
    expect(data[0]).toBeGreaterThan(240)
    expect(data[3]).toBe(255)
  })

  it('keeps a blank light label blank instead of creating ink', () => {
    const data = raster(100, 40)
    normalizeOcrPixels(data, 100, 40)
    expect([...data].every((value) => value === 255)).toBe(true)
  })

  it('separates letters from local shadows even on a small image', () => {
    const data = raster(20, 20, 110)
    rectangle(data, 20, 6, 6, 5, 8, 50)
    normalizeOcrPixels(data, 20, 20, 'local')
    expect(data[(10 * 20 + 8) * 4]).toBeLessThan(data[(10 * 20 + 18) * 4]!)
  })

  it('removes a long frame rule but retains disconnected letter strokes and accents', () => {
    const data = raster(200, 40)
    rectangle(data, 200, 0, 36, 200, 2, 0)
    rectangle(data, 200, 10, 8, 4, 20, 0)
    rectangle(data, 200, 22, 8, 4, 20, 0)
    rectangle(data, 200, 22, 4, 3, 2, 0)
    cleanTitlePixels(data, 200, 40)
    expect(data[(36 * 200 + 80) * 4]).toBe(255)
    expect(data[(10 * 200 + 10) * 4]).toBe(0)
    expect(data[(4 * 200 + 22) * 4]).toBe(0)
  })

  it('cuts across a large blank gap before mana, without cutting spaces in a long name', () => {
    const short = raster(200, 40)
    for (let x = 4; x <= 50; x += 10) rectangle(short, 200, x, 8, 5, 23, 0)
    rectangle(short, 200, 180, 8, 12, 23, 0)
    expect(cleanTitlePixels(short, 200, 40)).toBeLessThan(100)
    const long = raster(200, 40)
    for (let x = 4; x < 195; x += 10) rectangle(long, 200, x, 8, 5, 23, 0)
    expect(cleanTitlePixels(long, 200, 40)).toBe(200)
  })
})
