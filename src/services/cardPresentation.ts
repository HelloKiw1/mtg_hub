export interface AbilityPanel {
  kind: 'keyword' | 'rules' | 'flavor'
  title: string
  text: string
  icon: string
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

// Scryfall puts modal options on separate lines. Their introduction, options
// and reminder text still describe a single ability, regardless of screen size.
function abilityParagraphs(rules: string): string[] {
  const paragraphs: string[] = []
  let openParentheses = 0
  for (const line of rules.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    const option = /^(?:[•●▪‣·*]\s*|[-–—]\s+|\d+[.)]\s+|\+\s*\{)/u.test(line)
    const continuation = /^(?:then\b|if you do\b|if you don't\b|otherwise\b|em seguida\b|depois disso\b|se fizer isso\b|se não fizer isso\b|caso contrário\b)/iu.test(line)
    if (paragraphs.length && (option || openParentheses > 0 || line.startsWith('(') || continuation)) {
      paragraphs[paragraphs.length - 1] += '\n' + line
    } else paragraphs.push(line)
    openParentheses = Math.max(0, openParentheses + [...line.matchAll(/\(/g)].length - [...line.matchAll(/\)/g)].length)
  }
  return paragraphs
}

export function cardAbilityPanels(rules = '', flavor = ''): AbilityPanel[] {
  const panels: AbilityPanel[] = []
  for (const paragraph of abilityParagraphs(rules)) {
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
