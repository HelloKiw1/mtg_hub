import { afterEach, describe, expect, it, vi } from 'vitest'
import { cameraCrop } from './image'
import { applyMtgTranslationGlossary, extractCardClues, extractNames, lookupCards, lookupCardsByClues, lookupCardsByIds, lookupPortugueseCard, similarName, translateCardToPortuguese } from './scryfall'
import type { MagicCard } from '../types'

afterEach(() => vi.unstubAllGlobals())

describe('OCR names', () => {
  it('preserves abbreviation punctuation and accents while removing frame and mana noise', () => {
    expect(extractNames('|Agents of S.H.I.E.L.D. —\n[HULK SMASH! 1X8,\n_Capelã do Raiar do Dia')).toEqual(['Agents of S.H.I.E.L.D.', 'HULK SMASH!', 'Capelã do Raiar do Dia'])
  })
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
  it('extracts mana, card type, and distinctive rules words as fallback clues', () => {
    expect(extractCardClues('Lightning Strike\n1R\nInstant\nLightning Strike deals 3 damage to any target.')).toEqual({
      manaCost: '1r',
      types: ['instant'],
      rulesTerms: ['lightning', 'strike', 'deals', 'damage'],
    })
    const portuguese = extractCardClues('Contramágica\nUU\nMágica Instantânea\nAnule a mágica alvo.')
    expect(portuguese.types).toEqual(['instant'])
    expect(portuguese.rulesTerms).toEqual(['anule'])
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
  it('uses mana, type, and recognized rules text to rank fallback candidates', async () => {
    const fetcher = vi.fn().mockImplementation(() => new Response(JSON.stringify({ data: [{
      id: 'lightning-strike',
      name: 'Lightning Strike',
      mana_cost: '{1}{R}',
      type_line: 'Instant',
      oracle_text: 'Lightning Strike deals 3 damage to any target.',
    }] })))
    vi.stubGlobal('fetch', fetcher)
    const clues = extractCardClues('Lightning Strike\n1R\nInstant\nLightning Strike deals 3 damage to any target.')
    const cards = await lookupCardsByClues(clues, new AbortController().signal)
    expect(cards.map((card) => [card.name, card.match])).toEqual([['Lightning Strike', 'clue']])
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('q')).toContain('m:1r t:instant')
  })
  it('maps common Portuguese rules text to searchable Oracle terms', async () => {
    const fetcher = vi.fn().mockImplementation(() => new Response(JSON.stringify({ data: [{
      id: 'counterspell',
      name: 'Counterspell',
      mana_cost: '{U}{U}',
      type_line: 'Instant',
      oracle_text: 'Counter target spell.',
    }] })))
    vi.stubGlobal('fetch', fetcher)
    const clues = extractCardClues('Contramágica\nUU\nMágica Instantânea\nAnule a mágica alvo.')
    expect(await lookupCardsByClues(clues, new AbortController().signal)).toHaveLength(1)
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('q')).toContain('o:counter')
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
  it('resolves imported cards by Scryfall ID using the collection endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'card-1', name: 'Lightning Bolt' }] })))
    vi.stubGlobal('fetch', fetcher)

    expect(await lookupCardsByIds(['card-1'], new AbortController().signal)).toEqual([{ id: 'card-1', name: 'Lightning Bolt' }])
    expect(fetcher.mock.calls[0]![0]).toContain('/cards/collection')
    expect(fetcher.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ identifiers: [{ id: 'card-1' }] }),
    })
  })
  it('spaces concurrent collection and deck requests instead of sending them in a burst', async () => {
    const starts: number[] = []
    vi.stubGlobal('fetch', vi.fn(async () => {
      starts.push(Date.now())
      return new Response(JSON.stringify({ data: [{ id: 'sample', name: 'Sample' }] }))
    }))
    await Promise.all([1, 2, 3].map((index) => lookupCardsByIds([String(index)], new AbortController().signal)))
    expect(starts).toHaveLength(3)
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(100)
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(100)
  })
  it('looks up the Portuguese printing for the same Oracle card', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{
      id: 'translated-card',
      oracle_id: 'translation-test-oracle-id',
      lang: 'pt',
      name: 'Relâmpago',
      printed_text: 'Relâmpago causa 3 pontos de dano a qualquer alvo.',
    }] })))
    vi.stubGlobal('fetch', fetcher)
    const card = {
      id: 'english-card',
      oracle_id: 'translation-test-oracle-id',
      name: 'Lightning Bolt',
      lang: 'en',
      set: 'lea',
      set_name: 'Limited Edition Alpha',
      collector_number: '161',
      rarity: 'common',
      scryfall_uri: 'https://scryfall.com/card/lea/161/lightning-bolt',
    } satisfies MagicCard
    const translated = await lookupPortugueseCard(card, new AbortController().signal)
    expect(translated.name).toBe('Relâmpago')
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('q')).toContain('oracleid:translation-test-oracle-id lang:pt')
  })
  it('automatically translates with MTG terminology when Scryfall has no Portuguese printing', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Relâmpago' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Mágica Instantânea' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Vire a criatura alvo. Anule o feitiço alvo. ZZZMTGMANA0ZZZ' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'A cidade nunca dorme.' } })))
    vi.stubGlobal('fetch', fetcher)
    const card = {
      id: 'automatic-translation-card',
      oracle_id: 'automatic-translation-oracle-id',
      name: 'Lightning Bolt',
      lang: 'en',
      set: 'lea',
      set_name: 'Limited Edition Alpha',
      collector_number: '161',
      rarity: 'common',
      scryfall_uri: 'https://scryfall.com/card/lea/161/lightning-bolt',
      mana_cost: '{R}',
      type_line: 'Instant',
      oracle_text: 'Tap target creature. Counter target spell. {T}',
      flavor_text: 'The city never sleeps.',
    } satisfies MagicCard

    const result = await translateCardToPortuguese(card, new AbortController().signal)
    expect(result.automatic).toBe(true)
    expect(result.card.name).toBe('Relâmpago')
    expect(result.card.oracle_text).toBe('Vire a criatura alvo. Anule a mágica alvo. {T}')
    expect(result.card.flavor_text).toBe('A cidade nunca dorme.')
    expect(new URL(fetcher.mock.calls[1]![0]).searchParams.get('langpair')).toBe('en|pt-BR')
  })
  it('maps library, spell, and tap translations to MTG wording', () => {
    expect(applyMtgTranslationGlossary('Toque na criatura alvo. Procure uma carta na sua biblioteca e anule o feitiço alvo.'))
      .toBe('Vire a criatura alvo. Procure uma carta no seu grimório e anule a mágica alvo.')
  })
  it('rejects imports when a Scryfall ID is unavailable', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [], not_found: [{ id: 'missing' }] })))
    vi.stubGlobal('fetch', fetcher)
    await expect(lookupCardsByIds(['missing'], new AbortController().signal)).rejects.toThrow('não foram encontradas')
  })
})
