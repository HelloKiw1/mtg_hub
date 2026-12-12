import { describe, expect, it } from 'vitest'
import type { MagicCard } from '../types'
import { mergeBinder, parseBinder, serializeBinder, updateBinderQuantity } from './binder'

const card: MagicCard = {
  id: 'card-1',
  name: 'Lightning Bolt',
  lang: 'en',
  set: 'lea',
  set_name: 'Limited Edition Alpha',
  collector_number: '161',
  rarity: 'common',
  scryfall_uri: 'https://scryfall.com/card/lea/161',
  match: 'visual',
  visualSimilarity: 0.9,
}

describe('binder quantities and text format', () => {
  it('exports tab-separated quantities and parses duplicate card IDs into one entry', () => {
    const text = serializeBinder([{ card, quantity: 2 }])
    expect(parseBinder(text)).toEqual([{ id: card.id, name: card.name, quantity: 2 }])
    expect(parseBinder(`# mtg.hub binder v1\n1\t${card.id}\t${card.name}\n2\t${card.id}\t${card.name}\n`))
      .toEqual([{ id: card.id, name: card.name, quantity: 3 }])
  })

  it('rejects invalid quantities', () => {
    expect(() => updateBinderQuantity([], card, 0, 'set')).toThrow('número inteiro maior que zero')
    expect(() => parseBinder('# mtg.hub binder v1\n0\tcard-1\tLightning Bolt')).toThrow('Linha 2 inválida')
  })

  it('sets, adds, and merges positive quantities by Scryfall ID', () => {
    const initial = [{ card, quantity: 2 }]
    expect(updateBinderQuantity(initial, card, 4, 'set')[0]?.quantity).toBe(4)
    expect(updateBinderQuantity(initial, card, 3, 'add')[0]?.quantity).toBe(5)
    expect(mergeBinder(initial, [{ card, quantity: 2 }])[0]?.quantity).toBe(4)
  })
})
