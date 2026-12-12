import { describe, expect, it } from 'vitest'
import { cardAbilityPanels } from './cardPresentation'

describe('card preview panels', () => {
  it('explains standalone English and Portuguese keywords without changing conditional rules', () => {
    const panels = cardAbilityPanels('Flying, vigilance\nAlcance\nOther creatures you control have flying.\nVoar enquanto você controlar um artefato.')
    expect(panels.map(panel => panel.kind)).toEqual(['keyword', 'keyword', 'keyword', 'rules', 'rules'])
    expect(panels.slice(0, 3).map(panel => panel.title)).toEqual(['Voar', 'Vigilância', 'Alcance'])
    expect(panels[3]!.text).toBe('Other creatures you control have flying.')
    expect(panels[4]!.text).toBe('Voar enquanto você controlar um artefato.')
  })
  it('keeps a long ability intact with its mana punctuation and separates flavor', () => {
    const rules = 'Pay {2}, sacrifice a Food: Draw a card. Then gain 2 life and discard a card.'
    const panels = cardAbilityPanels(rules, 'The story continues.')
    expect(panels).toHaveLength(2)
    expect(panels[0]!.text).toBe(rules)
    expect(panels.at(-1)?.kind).toBe('flavor')
    expect(panels.at(-1)?.text).toBe('The story continues.')
    expect(panels.map(panel => panel.text).join(' ')).toContain('{2},')
  })
  it('does not omit an ability just because it is outside the small glossary', () => {
    expect(cardAbilityPanels('Flying, ward {2}')[0]).toMatchObject({ kind: 'rules', text: 'Flying, ward {2}' })
    expect(cardAbilityPanels('')).toEqual([])
  })
  it('groups Atlantis Attacks into teamwork and one complete modal ability', () => {
    const teamwork = 'Teamwork 4 (As an additional cost to cast this spell, you may tap any number of creatures you control with total power 4 or more.)'
    const modal = 'Choose one. If this spell was cast using teamwork, choose both instead.\n• Target player creates a 6/5 blue Leviathan creature token with hexproof.\n• Return one or two target nonland permanents to their owners’ hands.'
    expect(cardAbilityPanels(teamwork + '\n' + modal).map(panel => panel.text)).toEqual([teamwork, modal])
  })
  it('preserves the same modal grouping in Portuguese and keeps the next independent ability separate', () => {
    const intro = 'Escolha um. Se esta mágica foi conjurada usando trabalho em equipe, escolha ambos.'
    const choices = '• Crie uma ficha de criatura.\n• Retorne até dois permanentes alvo.'
    const next = 'Quando esta criatura morrer, compre um card.'
    expect(cardAbilityPanels(intro + '\n' + choices + '\n' + next).map(panel => panel.text)).toEqual([intro + '\n' + choices, next])
  })
  it('keeps multiline reminder text and a related follow-up with the same ability', () => {
    const rules = 'Teamwork 4 (As an additional cost,\ntap creatures with total power 4 or more.)\nDraw a card.\nThen discard a card.\nFlying'
    const panels = cardAbilityPanels(rules)
    expect(panels).toHaveLength(3)
    expect(panels[0]!.text).toContain('cost,\ntap creatures')
    expect(panels[1]!.text).toBe('Draw a card.\nThen discard a card.')
    expect(panels[2]!.kind).toBe('keyword')
  })
  it('groups additional-cost options without combining unrelated activated abilities or saga chapters', () => {
    const modal = 'Spree (Choose one or more additional costs.)\n+ {1} — Draw a card.\n+ {2} — Gain 3 life.'
    expect(cardAbilityPanels(modal)).toHaveLength(1)
    expect(cardAbilityPanels('{T}: Add {U}.\n{2}, {T}: Draw a card.')).toHaveLength(2)
    expect(cardAbilityPanels('I — Draw a card.\nII, III — Gain 2 life.')).toHaveLength(2)
  })
})
