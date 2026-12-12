import { describe, expect, it } from 'vitest'
import { cardAbilityPanels, paginateAbilityPanels } from './cardPresentation'

describe('card preview panels', () => {
  it('explains standalone English and Portuguese keywords without changing conditional rules', () => {
    const panels = cardAbilityPanels('Flying, vigilance\nAlcance\nOther creatures you control have flying.\nVoar enquanto você controlar um artefato.')
    expect(panels.map(panel => panel.kind)).toEqual(['keyword', 'keyword', 'keyword', 'rules', 'rules'])
    expect(panels.slice(0, 3).map(panel => panel.title)).toEqual(['Voar', 'Vigilância', 'Alcance'])
    expect(panels[3]!.text).toBe('Other creatures you control have flying.')
    expect(panels[4]!.text).toBe('Voar enquanto você controlar um artefato.')
  })
  it('preserves unknown abilities, mana punctuation and flavor across small pages', () => {
    const rules = 'Pay {2}, sacrifice a Food: Draw a card. Then gain 2 life and discard a card.'
    const panels = paginateAbilityPanels(cardAbilityPanels(rules, 'The story continues.'), 28)
    expect(panels.filter(panel => panel.kind === 'rules').map(panel => panel.text).join(' ')).toBe(rules)
    expect(panels.at(-1)?.kind).toBe('flavor')
    expect(panels.at(-1)?.text).toBe('The story continues.')
    expect(panels.some(panel => panel.continuation)).toBe(true)
    expect(panels.map(panel => panel.text).join(' ')).toContain('{2},')
  })
  it('does not omit an ability just because it is outside the small glossary', () => {
    expect(cardAbilityPanels('Flying, ward {2}')[0]).toMatchObject({ kind: 'rules', text: 'Flying, ward {2}' })
    expect(cardAbilityPanels('')).toEqual([])
  })
})
