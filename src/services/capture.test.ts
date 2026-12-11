import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureNameError, saveCaptureImages } from './capture'

afterEach(() => vi.unstubAllGlobals())

describe('saving a camera pair', () => {
  it('keeps accents, spaces and underscores in the chosen basename', () => {
    expect(captureNameError('Dragão mão_01')).toBe('')
  })

  it('sends the two frozen images together', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ files: ['img/dragão_total.jpg', 'img/dragão_card.jpg'] }), { status: 201 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(saveCaptureImages('dragão', { total: 'full frame', card: 'crop' })).resolves.toHaveLength(2)
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({ name: 'dragão', total: 'full frame', card: 'crop' })
  })

  it('reports name conflicts without claiming success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Escolha outro nome.' }), { status: 409 })))
    await expect(saveCaptureImages('dragão', { total: '', card: '' })).rejects.toThrow('Escolha outro nome.')
  })

  it('explains that a local server is needed on a static host', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>SPA fallback</html>')))
    await expect(saveCaptureImages('dragão', { total: '', card: '' })).rejects.toThrow('npm run dev')
  })
})
