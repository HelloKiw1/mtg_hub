export interface AbilityPanel {
  kind: 'keyword' | 'rules' | 'flavor'
  title: string
  text: string
  icon: string
  continuation?: boolean
}

// Short explanations; only exact, standalone keyword lines use this glossary.
// https://magic.wizards.com/en/keyword-glossary
const keywords: Record<string, [string, string, string]> = {
  flying: ['Voar', 'Só pode ser bloqueada por criaturas com voar ou alcance.', 'flying'],
  vigilance: ['Vigilância', 'Atacar não faz esta criatura virar.', 'vigilance'],
  reach: ['Alcance', 'Pode bloquear criaturas com voar.', 'reach'],
  lifelink: ['Vínculo com a vida', 'O dano causado por esta criatura também faz seu controlador ganhar a mesma quantidade de pontos de vida.', 'lifelink'],
  deathtouch: ['Toque mortífero', 'Qualquer quantidade de dano que causa a uma criatura é considerada letal.', 'deathtouch'],
}
const aliases: Record<string, string> = { voar: 'flying', vigilancia: 'vigilance', alcance: 'reach', 'vinculo com a vida': 'lifelink', 'toque mortifero': 'deathtouch' }
const key = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\.$/, '')

export function cardAbilityPanels(rules = '', flavor = ''): AbilityPanel[] {
  const panels: AbilityPanel[] = []
  for (const paragraph of rules.split(/\n+/).map(line => line.trim()).filter(Boolean)) {
    const names = paragraph.replace(/\s*\([^)]*\)\s*$/, '').split(/,\s*/).map(name => aliases[key(name)] ?? key(name))
    if (names.length && names.every(name => keywords[name])) {
      for (const name of names) {
        const [title, text, icon] = keywords[name]!
        panels.push({ kind: 'keyword', title, text, icon })
      }
    } else panels.push({ kind: 'rules', title: 'Habilidade', text: paragraph, icon: 'rules' })
  }
  if (flavor.trim()) panels.push({ kind: 'flavor', title: 'Ambientação', text: flavor.trim(), icon: 'flavor' })
  return panels
}

export function paginateAbilityPanels(panels: AbilityPanel[], limit: number): AbilityPanel[] {
  const result: AbilityPanel[] = []
  for (const panel of panels) {
    const words = panel.text.match(/\S+/gu) ?? []
    let text = '', continuation = false
    for (const word of words) {
      if (text && text.length + word.length + 1 > limit) {
        result.push({ ...panel, text, continuation })
        continuation = true
        text = ''
      }
      text += (text ? ' ' : '') + word
    }
    if (text) result.push({ ...panel, text, continuation })
  }
  return result
}
