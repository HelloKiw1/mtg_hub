import { describe, expect, it } from 'vitest'
import type { MagicCard } from '../types'
import { addDeckCard, cardColors, deckAvailability, deckColors, parseDeck, serializeDeck, toDeckItem } from './decks'
const card = { id: '72f9c5e0-cb56-4900-a12a-123456789abc', oracle_id: '00000000-0000-4000-8000-000000000001', name: 'Lightning Bolt', mana_cost: '{R}', color_identity: ['R'] } as MagicCard
describe('decks and ownership', () => {
  it('counts owned copies across printings and leaves the collection unchanged', () => {
    const collection = [{ card: { ...card, id: 'other-printing' }, quantity: 2 }]
    expect(deckAvailability([toDeckItem(card, 4)], collection)[0]).toMatchObject({ owned: 2, missing: 2, absent: false })
    expect(collection[0]!.quantity).toBe(2)
    expect(deckAvailability([toDeckItem(card)], [])[0]).toMatchObject({ owned: 0, missing: 1, absent: true })
    expect(deckAvailability([toDeckItem(card, 2)], [{ card, quantity: 3 }])[0]).toMatchObject({ owned: 3, allocated: 2, missing: 0 })
  })
  it('does not allocate the same physical copy to two rows in one deck', () => {
    const availability = deckAvailability([toDeckItem(card, 2), toDeckItem({ ...card, id: 'other' }, 2)], [{ card, quantity: 3 }])
    expect(availability.map((row) => row.allocated)).toEqual([2, 1])
  })
  it('merges different printings into one requirement and validates total quantity', () => {
    expect(addDeckCard([toDeckItem(card, 2)], { ...card, id: 'other' }, 3)).toMatchObject([{ id: card.id, quantity: 5 }])
    expect(() => addDeckCard([], card, -1)).toThrow()
    expect(() => addDeckCard([toDeckItem(card, 999999)], card)).toThrow()
  })
  it('derives ordered mana colors from identity, hybrid symbols, and both faces', () => {
    expect(cardColors({ mana_cost: '{2/W}{U/B}', card_faces: [{ name: 'Back', mana_cost: '{G}' }] } as MagicCard)).toEqual(['W', 'U', 'B', 'G'])
    expect(deckColors([toDeckItem(card), { ...toDeckItem(card), colors: ['U', 'W'] }])).toEqual(['W', 'U', 'R'])
    expect(cardColors({ mana_cost: '{3}' } as MagicCard)).toEqual([])
  })
  it('round trips name, multiline description, cover and plain quantity/name rows', () => {
    const deck = { name: 'Fogo e “gelo”', description: 'Linha 1\nLinha 2', coverCardId: card.id, entries: [toDeckItem(card, 4)] }
    const text = serializeDeck(deck)
    expect(text).toContain('4 Lightning Bolt')
    expect(text).not.toContain(card.id)
    expect(parseDeck(text)).toMatchObject({ name: deck.name, description: deck.description, coverName: card.name, entries: [{ name: card.name, quantity: 4 }] })
  })
  it('accepts simple lists and legacy binder TXT with IDs and combines duplicate names', () => {
    expect(parseDeck('\uFEFFDeck\n2 Lightning Bolt\n3x lightning bolt\n')).toMatchObject({ entries: [{ name: 'lightning bolt', quantity: 5 }] })
    expect(parseDeck(`# mtg.hub binder v1\n4\t${card.id}\t${card.name}`)).toMatchObject({ entries: [{ id: card.id, name: card.name, quantity: 4 }] })
  })
  it.each(['', '0 Lightning Bolt', '-1 Lightning Bolt', '1.5 Lightning Bolt', '4', 'Sideboard\n1 Lightning Bolt', '# name: nope\n1 Lightning Bolt'])('rejects malformed TXT without partially accepting it: %s', (text) => {
    expect(() => parseDeck(text)).toThrow()
  })
})
