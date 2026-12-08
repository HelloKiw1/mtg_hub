import { afterEach, describe, expect, it, vi } from 'vitest'
import { cameraCrop } from './image'
import { extractNames, lookupCards, similarName } from './scryfall'

afterEach(() => vi.unstubAllGlobals())

describe('OCR names', () => {
  it('allows small OCR mistakes but rejects unrelated names', () => {
    expect(similarName('Lightnlng Bolt', 'Lightning Bolt')).toBe(true)
    expect(similarName('TERESA', 'Selfless Exorcist')).toBe(false)
  })
  it('preserves accents and removes mana noise and card type lines', () => {
    expect(extractNames('Relâmpago {R}\nMágica Instantânea\nRelâmpago {R}\nLightning Bolt 1R')).toEqual(['Relâmpago', 'Lightning Bolt'])
  })
  it('ignores blank and numeric noise and limits requests from rules text', () => {
    expect(extractNames('12\n\nA\n: |,\n')).toEqual([])
    expect(extractNames('Black Lotus\nOne line\nTwo lines\nThree lines\nFourth line')).toHaveLength(4)
  })
})

describe('camera guide mapping', () => {
  it('accounts for horizontal cropping in a cover-fitted wide video', () => {
    const crop = cameraCrop(1920, 1080, { x: 100, y: 200, width: 600, height: 400 }, { x: 300, y: 250, width: 200, height: 300 })
    expect(crop.x).toBeCloseTo(690)
    expect(crop.y).toBeCloseTo(135)
    expect(crop.width).toBeCloseTo(540)
    expect(crop.height).toBeCloseTo(810)
  })
  it('accounts for vertical cropping in a portrait source', () => {
    const crop = cameraCrop(1080, 1920, { x: 0, y: 0, width: 600, height: 400 }, { x: 200, y: 50, width: 200, height: 300 })
    expect(crop.x).toBeCloseTo(360)
    expect(crop.y).toBeCloseTo(690)
    expect(crop.width).toBeCloseTo(360)
    expect(crop.height).toBeCloseTo(540)
  })
})

describe('Scryfall lookup', () => {
  it('searches localized printed names and returns candidates', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'pt-card', name: 'Counterspell' }] })))
    vi.stubGlobal('fetch', fetcher)
    expect(await lookupCards('Contramágica', new AbortController().signal)).toHaveLength(1)
    const url = new URL(fetcher.mock.calls[0]![0])
    expect(url.searchParams.get('include_multilingual')).toBe('true')
    expect(url.searchParams.get('q')).toContain('Contramágica')
  })
  it('falls back to fuzzy matching only after an empty name search', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(new Response(JSON.stringify({ id: 'bolt', name: 'Lightning Bolt' })))
    vi.stubGlobal('fetch', fetcher)
    expect((await lookupCards('Lightnlng Bolt', new AbortController().signal))[0]?.name).toBe('Lightning Bolt')
    expect(fetcher.mock.calls[1]![0]).toContain('/cards/named?fuzzy=')
  })
  it('does not retry a rate-limit response', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 429 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(lookupCards('Rate limit test', new AbortController().signal)).rejects.toThrow('muitas consultas')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('does not send a request when cancelled', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    controller.abort()
    await expect(lookupCards('Cancelled card', controller.signal)).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
