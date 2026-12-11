import { describe, expect, it, vi } from 'vitest'
import { extractOcrNames, recognizeCardTitle } from './ocr'

vi.mock('./image.ts', () => ({
  cardOcrRegions: () => [{ field: 'name', x: 0, y: 0, width: 600, height: 40 }],
  locateCardTitleRegion: () => null,
  prepareOcrField: () => ({}),
}))

describe('title recognition passes', () => {
  it('prefers a name supported by two treatments while retaining an alternative for lookup', async () => {
    const recognize = vi.fn()
      .mockResolvedValueOnce({ data: { text: 'Auramancer', confidence: 65 } })
      .mockResolvedValueOnce({ data: { text: '|Auramancer —', confidence: 68 } })
      .mockResolvedValueOnce({ data: { text: 'Auranancer', confidence: 75 } })
      .mockResolvedValueOnce({ data: { text: 'Auramancer', confidence: 62 } })
      .mockResolvedValueOnce({ data: { text: 'Auranancer', confidence: 60 } })
      .mockResolvedValueOnce({ data: { text: 'Auramancer', confidence: 65 } })
    const readings = await recognizeCardTitle({ recognize, setParameters: vi.fn() }, { width: 630, height: 880 } as HTMLCanvasElement, new AbortController().signal)
    expect(readings[0]?.names).toEqual(['Auramancer'])
    expect(readings.some((reading) => reading.names[0] === 'Auranancer')).toBe(true)
    expect(recognize).toHaveBeenCalledTimes(6)
  })

  it('prioritizes the complete title over confident frame fragments', async () => {
    const recognize = vi.fn()
      .mockResolvedValueOnce({ data: { text: 'hapa ST . fo AR i A. Ap - - J', confidence: 85 } })
      .mockResolvedValueOnce({ data: { text: 'ST . AR - - J', confidence: 80 } })
      .mockResolvedValueOnce({ data: { text: '| -', confidence: 35 } })
      .mockResolvedValueOnce({ data: { text: 'Helicarrier Strike', confidence: 73 } })
      .mockResolvedValueOnce({ data: { text: 'Helicarrier Strike', confidence: 76 } })
      .mockResolvedValueOnce({ data: { text: 'Helicarrier Strike', confidence: 70 } })
    const readings = await recognizeCardTitle({ recognize, setParameters: vi.fn() }, { width: 630, height: 880 } as HTMLCanvasElement, new AbortController().signal)
    expect(readings[0]?.names).toEqual(['Helicarrier Strike'])
    expect(readings.find((reading) => reading.text.startsWith('hapa'))?.names).toEqual([])
  })

  it('keeps real punctuation and accents while filtering fragmented OCR', () => {
    expect(extractOcrNames('hapa ST . fo AR i A. Ap - - J')).toEqual([])
    expect(extractOcrNames('Agents of S.H.I.E.L.D.\nHULK SMASH!\nCapelã do Raiar do Dia')).toEqual(['Agents of S.H.I.E.L.D.', 'HULK SMASH!', 'Capelã do Raiar do Dia'])
  })

  it('does not schedule another pass after cancellation', async () => {
    const controller = new AbortController()
    const recognize = vi.fn().mockImplementation(async () => {
      controller.abort()
      return { data: { text: 'Forest', confidence: 90 } }
    })
    await expect(recognizeCardTitle({ recognize, setParameters: vi.fn() }, { width: 630, height: 880 } as HTMLCanvasElement, controller.signal)).rejects.toThrow()
    expect(recognize).toHaveBeenCalledTimes(1)
  })
})
