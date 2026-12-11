import { describe, expect, it, vi } from 'vitest'
import type { MagicCard } from '../types'
import { BINDER_STORAGE_KEY, loadBinder, mergeBinder, parseBinder, saveBinder, serializeBinder, updateBinderQuantity } from './binder'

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

function makeStorage(initial: string | null = null) {
  let value = initial
  const storage = {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, next: string) => { value = next }),
  } as unknown as Storage
  return { storage, read: () => value }
}

describe('binder storage and text format', () => {
  it('stores cards locally without transient match metadata and loads them back', () => {
    const { storage, read } = makeStorage()
    saveBinder(storage, [{ card, quantity: 2 }])

    expect(storage.setItem).toHaveBeenCalledWith(BINDER_STORAGE_KEY, expect.any(String))
    expect(read()).not.toContain('visualSimilarity')
    const loaded = loadBinder(storage)
    expect(loaded[0]).toMatchObject({ card: { id: card.id, name: card.name }, quantity: 2 })
    expect(loaded[0]?.card.match).toBeUndefined()
    expect(loaded[0]?.card.visualSimilarity).toBeUndefined()
  })

  it('exports tab-separated quantities and parses duplicate card IDs into one entry', () => {
    const text = serializeBinder([{ card, quantity: 2 }])
    expect(parseBinder(text)).toEqual([{ id: card.id, name: card.name, quantity: 2 }])
    expect(parseBinder(`# mtg.hub binder v1\n1\t${card.id}\t${card.name}\n2\t${card.id}\t${card.name}\n`))
      .toEqual([{ id: card.id, name: card.name, quantity: 3 }])
  })

  it('rejects invalid quantities and malformed stored data', () => {
    const { storage } = makeStorage()
    expect(() => updateBinderQuantity([], card, 0, 'set')).toThrow('número inteiro maior que zero')
    expect(() => parseBinder('# mtg.hub binder v1\n0\tcard-1\tLightning Bolt')).toThrow('Linha 2 inválida')

    const invalidStorage = makeStorage(JSON.stringify([{ card, quantity: '2' }]))
    expect(() => loadBinder(invalidStorage.storage)).toThrow('formato inválido')
    expect(storage.getItem).not.toHaveBeenCalled()
  })

  it('sets, adds, and merges positive quantities by Scryfall ID', () => {
    const initial = [{ card, quantity: 2 }]
    expect(updateBinderQuantity(initial, card, 4, 'set')[0]?.quantity).toBe(4)
    expect(updateBinderQuantity(initial, card, 3, 'add')[0]?.quantity).toBe(5)
    expect(mergeBinder(initial, [{ card, quantity: 2 }])[0]?.quantity).toBe(4)
  })
})
