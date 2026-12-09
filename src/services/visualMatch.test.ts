import { describe, expect, it } from 'vitest'
import { hasConfidentVisualMatch, hashSimilarity, perceptualHash } from './visualMatch'

function splitPattern(vertical: boolean, invert = false): Uint8Array {
  const pixels = new Uint8Array(32 * 32)
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const firstHalf = vertical ? x < 16 : y < 16
    const light = firstHalf !== invert
    pixels[y * 32 + x] = light ? 220 : 35
  }
  return pixels
}

describe('visual card comparison', () => {
  it('creates a perceptual signature that tolerates brightness changes', () => {
    const original = perceptualHash(splitPattern(true))
    const brighter = perceptualHash(Uint8Array.from(splitPattern(true), (pixel) => Math.min(255, pixel + 25)))
    expect(hashSimilarity(original, brighter)).toBeGreaterThan(0.9)
  })

  it('distinguishes different artwork structure and requires a clear lead', () => {
    const vertical = perceptualHash(splitPattern(true))
    const horizontal = perceptualHash(splitPattern(false))
    expect(hashSimilarity(vertical, horizontal)).toBeLessThan(0.8)
    expect(hasConfidentVisualMatch([0.84, 0.66])).toBe(true)
    expect(hasConfidentVisualMatch([0.84, 0.78])).toBe(false)
    expect(hasConfidentVisualMatch([0.65, 0.3])).toBe(false)
  })
})
