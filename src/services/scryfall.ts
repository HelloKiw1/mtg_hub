import type { MagicCard } from '../types'

const API = 'https://api.scryfall.com'
let lastRequest = 0
const cache = new Map<string, MagicCard[]>()

export class LookupError extends Error {}

export interface CardClues {
  manaCost: string
  types: string[]
  rulesTerms: string[]
}

function comparable(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function words(value: string): string[] {
  const normalized = value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
  return [...new Set(normalized.match(/[a-z0-9]+/g) ?? [])]
}

export function similarName(input: string, candidate: string): boolean {
  const a = comparable(input)
  const b = comparable(candidate)
  if (!a || !b) return false
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = row
  }
  return previous[b.length]! <= Math.max(1, Math.floor(Math.max(a.length, b.length) * 0.25))
}

async function request(path: string, signal: AbortSignal): Promise<unknown> {
  // One lookup runs at a time in the UI; leave room under Scryfall's rate limit.
  const delay = Math.max(0, 120 - (Date.now() - lastRequest))
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
  signal.throwIfAborted()
  lastRequest = Date.now()
  let response: Response
  try {
    response = await fetch(`${API}${path}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new LookupError('Não foi possível conectar ao Scryfall. Verifique sua conexão e tente novamente.')
  }
  if (response.status === 404) return null
  if (response.status === 429) throw new LookupError('O Scryfall recebeu muitas consultas. Aguarde alguns segundos e tente novamente.')
  if (!response.ok) throw new LookupError('O Scryfall está indisponível no momento. Tente novamente em instantes.')
  return response.json()
}

export async function lookupCards(name: string, signal: AbortSignal): Promise<MagicCard[]> {
  const query = name.replace(/["\\]/g, '').trim().slice(0, 120)
  if ((query.match(/\p{L}/gu)?.length ?? 0) < 3) return []
  const key = query.toLocaleLowerCase()
  if (cache.has(key)) return cache.get(key)!

  // Search first: Scryfall name searches also match localized printed names.
  const results = await request(`/cards/search?${new URLSearchParams({
    q: `!"${query}" game:paper`, unique: 'cards', include_multilingual: 'true',
  })}`, signal) as { data: MagicCard[] } | null
  let cards = results?.data ?? []
  const normalized = query.toLocaleLowerCase()
  const exact = cards.filter((card) => [card.name, card.printed_name].some((value) => value?.toLocaleLowerCase() === normalized))
  if (exact.length) cards = exact
  cards = cards.slice(0, 8)
  if (!cards.length) {
    // Fuzzy lookup is useful for small OCR errors in English names.
    const fuzzy = await request(`/cards/named?${new URLSearchParams({ fuzzy: query })}`, signal) as MagicCard | null
    if (fuzzy && [fuzzy.name, fuzzy.printed_name, ...(fuzzy.card_faces?.map((face) => face.name) ?? [])].some((value) => value && similarName(query, value))) cards = [{ ...fuzzy, match: 'approximate' }]
  }
  cache.set(key, cards)
  return cards
}

const typeAliases: Array<[RegExp, string]> = [
  [/\b(?:creature|criatura)\b/i, 'creature'],
  [/\b(?:instant|instantanea|magica instantanea)\b/i, 'instant'],
  [/\b(?:sorcery|feiti[cç]o)\b/i, 'sorcery'],
  [/\b(?:artifact|artefato)\b/i, 'artifact'],
  [/\b(?:enchantment|encantamento)\b/i, 'enchantment'],
  [/\bplaneswalker\b/i, 'planeswalker'],
  [/\b(?:land|terreno)\b/i, 'land'],
  [/\bbattle\b/i, 'battle'],
]

const ruleStopWords = new Set([
  'about', 'after', 'again', 'also', 'another', 'any', 'are', 'because', 'been', 'before', 'being', 'choose',
  'cada', 'card', 'cards', 'cause', 'como', 'com', 'could', 'depois', 'does', 'each', 'either', 'else', 'enchanted',
  'enters', 'for', 'from', 'have', 'into', 'its', 'less', 'mais', 'may', 'menos', 'move', 'must', 'not', 'other',
  'que', 'remove', 'return', 'target', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they',
  'alvo', 'alvos', 'magica', 'this', 'those', 'through', 'until', 'when', 'where', 'which', 'while', 'with', 'would',
])

const oracleTermAliases: Record<string, string> = {
  anule: 'counter', anular: 'counter', anula: 'counter',
  dano: 'damage', danos: 'damage',
  destrua: 'destroy', destruir: 'destroy', destroi: 'destroy',
  compre: 'draw', comprar: 'draw',
  crie: 'create', criar: 'create',
  ganhe: 'gain', ganha: 'gain',
  perca: 'lose', perder: 'lose',
  procure: 'search', procurar: 'search',
  devolva: 'return', devolver: 'return',
}

export function extractCardClues(text: string): CardClues {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const normalizeTypeLine = (line: string) => line.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
  let manaCost = ''
  for (const line of lines.slice(0, 6)) {
    const match = line.match(/(?:^|\s)((?:\{[WUBRGCXYZ0-9/]+\}|(?:\d+|X|[WUBRGC])){1,8})\s*$/i)
    if (match) {
      manaCost = (match[1]!.match(/\{[WUBRGCXYZ0-9/]+\}|\d+|X|[WUBRGC]/gi) ?? [])
        .map((symbol) => symbol.replace(/[{}]/g, ''))
        .join('')
        .toLocaleLowerCase()
      break
    }
  }

  const typeIndex = lines.findIndex((line) => typeAliases.some(([pattern]) => pattern.test(normalizeTypeLine(line))))
  const typeLine = typeIndex >= 0 ? lines[typeIndex]! : ''
  const normalizedTypeLine = normalizeTypeLine(typeLine)
  const types = [...new Set(typeAliases.filter(([pattern]) => pattern.test(normalizedTypeLine)).map(([, type]) => type))]
  const rulesText = lines.slice(typeIndex >= 0 ? typeIndex + 1 : 1).join(' ')
  const rulesTerms = words(rulesText)
    .filter((word) => word.length >= 4 && !ruleStopWords.has(word))
    .slice(0, 8)

  return { manaCost, types, rulesTerms }
}

function clueQueries(clues: CardClues): string[] {
  const mana = clues.manaCost ? `m:${clues.manaCost}` : ''
  const types = clues.types.map((type) => `t:${type}`).join(' ')
  const searchTerms = [...new Set(clues.rulesTerms.map((term) => oracleTermAliases[term] ?? term))]
  const terms = searchTerms.slice(0, 2).map((term) => `o:${term}`).join(' ')
  const queries = [
    [mana, types, terms].filter(Boolean).join(' '),
    [mana, types].filter(Boolean).join(' '),
    [mana, terms].filter(Boolean).join(' '),
    [types, terms].filter(Boolean).join(' '),
    terms,
  ]
  return [...new Set(queries.filter((query) => query && query.split(/\s+/).length >= 2))]
}

function candidateScore(card: MagicCard, clues: CardClues): number | null {
  const faces = card.card_faces ?? []
  const manaCosts = [card.mana_cost, ...faces.map((face) => face.mana_cost)]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.replace(/[{}]/g, '').toLocaleLowerCase())
  const manaMatch = Boolean(clues.manaCost && manaCosts.includes(clues.manaCost))

  const typeText = [card.type_line, card.printed_type_line, ...faces.flatMap((face) => [face.type_line, face.printed_type_line])]
    .filter(Boolean).join(' ').toLocaleLowerCase()
  const typeMatches = clues.types.filter((type) => typeText.includes(type)).length
  const typeRatio = clues.types.length ? typeMatches / clues.types.length : 0

  const cardRules = words([
    card.oracle_text, card.printed_text,
    ...faces.flatMap((face) => [face.oracle_text, face.printed_text]),
  ].filter(Boolean).join(' '))
  const searchTerms = [...new Set(clues.rulesTerms.map((term) => oracleTermAliases[term] ?? term))]
  const ruleMatches = searchTerms.filter((term) => cardRules.includes(term)).length
  const ruleRatio = searchTerms.length ? ruleMatches / searchTerms.length : 0
  const evidenceCount = Number(manaMatch) + Number(typeRatio >= 0.5) + Number(ruleMatches >= 2 && ruleRatio >= 0.25)
  if (evidenceCount < 2) return null

  return Number(manaMatch) * 0.35 + typeRatio * 0.25 + ruleRatio * 0.4
}

export async function lookupCardsByClues(clues: CardClues, signal: AbortSignal): Promise<MagicCard[]> {
  const queries = clueQueries(clues)
  if (!queries.length) return []

  const candidates = new Map<string, MagicCard>()
  for (const query of queries) {
    const key = `clue:${query}`
    let cards = cache.get(key)
    if (!cards) {
      const results = await request(`/cards/search?${new URLSearchParams({
        q: `${query} game:paper`, unique: 'cards', include_multilingual: 'true',
      })}`, signal) as { data: MagicCard[] } | null
      cards = results?.data ?? []
      cache.set(key, cards)
    }
    for (const card of cards) candidates.set(card.id, card)
    if (candidates.size >= 80) break
  }

  return [...candidates.values()]
    .map((card) => ({ card, score: candidateScore(card, clues) }))
    .filter((match): match is { card: MagicCard; score: number } => match.score !== null && match.score >= 0.32)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ card }) => ({ ...card, match: 'clue' }))
}

export function extractNames(text: string): string[] {
  const ignored = /^(?:creature|instant|sorcery|enchantment|artifact|planeswalker|land|basic|legendary|criatura|mágica|feitiço|encantamento|artefato|terreno|lendári[oa]|token|ficha)\b/i
  return [...new Set(text.split(/\r?\n/)
    .map((line) => line.replace(/\{[^}]*\}/g, '').replace(/\s+\d*[WUBRGCXYZ](?:\s+[WUBRGCXYZ])*\s*$/g, '').replace(/[^\p{L}\p{M}\s,'’:\-\/]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => (line.match(/\p{L}/gu)?.length ?? 0) >= 3 && line.length <= 70 && !ignored.test(line)))]
    .slice(0, 4)
}
