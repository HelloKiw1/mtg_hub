import { describe, expect, it } from 'vitest'
import { cardOcrRegions } from './image'

describe('card OCR field regions', () => {
  it('places name, mana, type, rules, and stats in separate areas of a rectified card', () => {
    const regions = cardOcrRegions(630, 880)
    expect(regions.map(({ field }) => field)).toEqual(['name', 'mana', 'type', 'rules', 'stats'])
    const nameRegion = regions.find(({ field }) => field === 'name')!
    expect(nameRegion.x).toBeCloseTo(28.35)
    expect(nameRegion.y).toBe(22)
    expect(nameRegion.width).toBeCloseTo(573.3)
    expect(nameRegion.height).toBeCloseTo(74.8)
    expect(regions.find(({ field }) => field === 'type')?.y).toBeCloseTo(448.8)
    expect(regions.find(({ field }) => field === 'rules')?.y).toBeCloseTo(514.8)
    expect(regions.find(({ field }) => field === 'stats')?.y).toBeCloseTo(739.2)
  })

  it('keeps every OCR region inside the source image at other resolutions', () => {
    for (const region of cardOcrRegions(1280, 960)) {
      expect(region.x).toBeGreaterThanOrEqual(0)
      expect(region.y).toBeGreaterThanOrEqual(0)
      expect(region.x + region.width).toBeLessThanOrEqual(1280)
      expect(region.y + region.height).toBeLessThanOrEqual(960)
    }
  })
})
