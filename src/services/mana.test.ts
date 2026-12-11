import { describe, expect, it } from 'vitest'
import { manaSymbolUrl, parseManaSymbols, parseManaText } from './mana'

describe('mana symbol parsing', () => {
  it('parses standard, hybrid, and special symbols', () => {
    expect(parseManaSymbols('{3}{W}{U/R}{T}')).toEqual(['3', 'W', 'U/R', 'T'])
  })

  it('accepts costs without brace delimiters', () => {
    expect(parseManaSymbols('2W')).toEqual(['2', 'W'])
  })

  it('uses Scryfall symbol artwork for generic, colored, hybrid, and special mana', () => {
    expect(manaSymbolUrl('3')).toBe('https://svgs.scryfall.io/card-symbols/3.svg')
    expect(manaSymbolUrl('R')).toBe('https://svgs.scryfall.io/card-symbols/R.svg')
    expect(manaSymbolUrl('U/R')).toBe('https://svgs.scryfall.io/card-symbols/UR.svg')
    expect(manaSymbolUrl('½')).toBe('https://svgs.scryfall.io/card-symbols/HALF.svg')
  })

  it('splits mana icons from rules text without losing punctuation or spacing', () => {
    expect(parseManaText('{2}, {T}: Draw a card.')).toEqual([
      { symbol: '2' },
      { text: ', ' },
      { symbol: 'T' },
      { text: ': Draw a card.' },
    ])
  })
})
