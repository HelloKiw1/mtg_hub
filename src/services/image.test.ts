import { describe, expect, it } from 'vitest'
import { cardOcrRegions } from './image'

describe('card OCR field regions', () => {
  it('places name, mana, type, rules, and stats in separate areas of a rectified card', () => {
    const regions = cardOcrRegions(630, 880)
    expect(regions.map(({ field }) => field)).toEqual(['name', 'mana', 'type', 'rules', 'stats'])
    const nameRegion = regions.find(({ field }) => field === 'name')!
    expect(nameRegion.x).toBeCloseTo(15.75)
    expect(nameRegion.y + nameRegion.height).toBeLessThan(880 * .08)
    expect(nameRegion.width).toBeGreaterThan(630 * .9)
    const typeRegion = regions.find(({ field }) => field === 'type')!
    const rulesRegion = regions.find(({ field }) => field === 'rules')!
    const statsRegion = regions.find(({ field }) => field === 'stats')!
    expect(typeRegion.y).toBeGreaterThan(880 * .55)
    expect(typeRegion.y + typeRegion.height).toBeLessThan(rulesRegion.y)
    expect(statsRegion.y).toBeGreaterThan(880 * .9)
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
