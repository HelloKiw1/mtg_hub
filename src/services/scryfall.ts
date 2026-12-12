import type { MagicCard } from '../types'
import type { CardFace } from '../types'

const API = 'https://api.scryfall.com'
const TRANSLATION_API = 'https://api.mymemory.translated.net/get'
let lastRequest = 0
let requestTurn = Promise.resolve()
const cache = new Map<string, MagicCard[]>()
const portugueseCache = new Map<string, MagicCard>()
const automaticTranslationCache = new Map<string, MagicCard>()

export class LookupError extends Error {}
export class NoPortuguesePrintingError extends LookupError {}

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

async function request(path: string, signal: AbortSignal, options: Pick<RequestInit, 'method' | 'body'> = {}): Promise<unknown> {
  // Collection, deck covers and searches can run together. Space their starts
  // through one queue so concurrent views still respect the API rate limit.
  const turn = requestTurn.then(async () => {
    signal.throwIfAborted()
    const delay = Math.max(0, 120 - (Date.now() - lastRequest))
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    signal.throwIfAborted()
    lastRequest = Date.now()
  })
  requestTurn = turn.catch(() => {})
  await turn
  let response: Response
  try {
    const headers = new Headers({ Accept: 'application/json' })
    if (options.method === 'POST') headers.set('Content-Type', 'application/json')
    response = await fetch(`${API}${path}`, {
      ...options,
      headers,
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

export async function lookupCardsByIds(ids: string[], signal: AbortSignal): Promise<MagicCard[]> {
  const cards: MagicCard[] = []
  for (let offset = 0; offset < ids.length; offset += 75) {
    const batch = ids.slice(offset, offset + 75)
    const result = await request('/cards/collection', signal, {
      method: 'POST',
      body: JSON.stringify({ identifiers: batch.map((id) => ({ id })) }),
    }) as { data: MagicCard[]; not_found?: unknown[] } | null
    const found = result?.data ?? []
    if (found.length !== batch.length || result?.not_found?.length) {
      throw new LookupError('Uma ou mais cartas do arquivo não foram encontradas no Scryfall. O fichário não foi alterado.')
    }
    cards.push(...found)
  }
  return cards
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

export async function lookupPortugueseCard(card: MagicCard, signal: AbortSignal): Promise<MagicCard> {
  if (card.lang === 'pt') return card
  const key = card.oracle_id ?? card.id
  const cached = portugueseCache.get(key)
  if (cached) return cached

  const query = card.oracle_id
    ? `oracleid:${card.oracle_id} lang:pt game:paper`
    : `!"${card.name.replace(/["\\]/g, '').slice(0, 120)}" lang:pt game:paper`
  const result = await request(`/cards/search?${new URLSearchParams({ q: query, unique: 'cards' })}`, signal) as { data: MagicCard[] } | null
  const localized = result?.data.find((candidate) => candidate.lang === 'pt')
  if (!localized) throw new NoPortuguesePrintingError('Ainda não há uma versão oficial em português disponível para esta carta.')

  portugueseCache.set(key, localized)
  return localized
}

export interface PortugueseCardTranslation {
  card: MagicCard
  automatic: boolean
}

const translationLanguageCodes: Record<string, string> = {
  en: 'en', es: 'es', fr: 'fr', de: 'de', it: 'it',
  ja: 'ja', ko: 'ko', ru: 'ru', pt: 'pt-BR',
  zhs: 'zh-CN', zht: 'zh-TW',
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function splitTranslationLine(line: string, limit = 450): string[] {
  const chunks: string[] = []
  let current = ''
  for (const token of line.match(/\s+|\S+/g) ?? []) {
    if (byteLength(token) > limit) {
      if (current.trim()) chunks.push(current.trim())
      current = ''
      let segment = ''
      for (const character of Array.from(token)) {
        if (segment && byteLength(segment + character) > limit) {
          chunks.push(segment)
          segment = ''
        }
        segment += character
      }
      current = segment
    } else if (current && byteLength(current + token) > limit) {
      chunks.push(current.trim())
      current = token.trimStart()
    } else {
      current += token
    }
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks.length ? chunks : [line]
}

function preserveCase(match: string, replacement: string): string {
  return /^[A-ZÁÂÃÉÊÍÓÔÕÚÇ]/.test(match)
    ? replacement[0]!.toLocaleUpperCase() + replacement.slice(1)
    : replacement
}

export function applyMtgTranslationGlossary(text: string): string {
  return text
    .replace(/\b(o|a|os|as)\s+feitiço(s?)\b/gi, (match, _article: string, plural: string) => {
      const replacement = plural ? 'as mágicas' : 'a mágica'
      return preserveCase(match, replacement)
    })
    .replace(/\bfeitiço(s?)\b/gi, (match, plural: string) => preserveCase(match, plural ? 'mágicas' : 'mágica'))
    .replace(/\bna sua biblioteca\b/gi, (match) => preserveCase(match, 'no seu grimório'))
    .replace(/\bda sua biblioteca\b/gi, (match) => preserveCase(match, 'do seu grimório'))
    .replace(/\bna biblioteca\b/gi, (match) => preserveCase(match, 'no grimório'))
    .replace(/\bda biblioteca\b/gi, (match) => preserveCase(match, 'do grimório'))
    .replace(/\b(biblioteca)(s?)\b/gi, (match, _word: string, plural: string) => preserveCase(match, plural ? 'grimórios' : 'grimório'))
    .replace(/\b(cartão)(s?)\b/gi, (match, _word: string, plural: string) => preserveCase(match, plural ? 'cartas' : 'carta'))
    .replace(/\btoque\s+(em|na|no|a|o)\b/gi, (match, preposition: string) => {
      const article = preposition.toLocaleLowerCase() === 'na' ? 'a'
        : preposition.toLocaleLowerCase() === 'no' ? 'o'
          : preposition.toLocaleLowerCase() === 'a' ? 'a'
            : preposition.toLocaleLowerCase() === 'o' ? 'o' : ''
      return `${preserveCase(match, 'vire')}${article ? ` ${article}` : ''}`
    })
    .replace(/\btocar\b/gi, (match) => preserveCase(match, 'virar'))
}

async function translateChunk(text: string, sourceLanguage: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const params = new URLSearchParams({ q: text, langpair: `${sourceLanguage}|pt-BR` })
  let response: Response
  try {
    response = await fetch(`${TRANSLATION_API}?${params}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
  } catch (cause) {
    if (signal.aborted) throw cause
    throw new LookupError('O serviço de tradução automática não está disponível. Tente novamente.')
  }

  if (response.status === 429) throw new LookupError('O serviço de tradução automática recebeu muitas consultas. Tente novamente mais tarde.')
  if (!response.ok) throw new LookupError('O serviço de tradução automática não está disponível. Tente novamente.')
  const result = await response.json() as {
    responseStatus?: number
    responseDetails?: string
    quotaFinished?: boolean
    responseData?: { translatedText?: string }
  }
  if (result.quotaFinished) throw new LookupError('A cota diária de tradução automática foi atingida. Tente novamente amanhã.')
  if (result.responseStatus !== 200 || !result.responseData?.translatedText) {
    throw new LookupError('Não foi possível traduzir este trecho. Tente novamente mais tarde.')
  }
  signal.throwIfAborted()
  return result.responseData.translatedText
}

async function translateMtgText(text: string, sourceLanguage: string, signal: AbortSignal): Promise<string> {
  const manaSymbols: string[] = []
  const protectedText = text.replace(/\{[^}]+\}/g, (symbol) => `ZZZMTGMANA${manaSymbols.push(symbol) - 1}ZZZ`)
  const translatedLines: string[] = []
  for (const line of protectedText.split(/\r?\n/)) {
    if (!line.trim()) {
      translatedLines.push('')
      continue
    }
    const translatedChunks: string[] = []
    for (const chunk of splitTranslationLine(line)) {
      translatedChunks.push(await translateChunk(chunk, sourceLanguage, signal))
    }
    translatedLines.push(translatedChunks.join(' '))
  }
  const restored = translatedLines.join('\n').replace(/ZZZMTGMANA(\d+)ZZZ/gi, (placeholder, index: string) => manaSymbols[Number(index)] ?? placeholder)
  return applyMtgTranslationGlossary(restored)
}

async function translateFace(face: CardFace, sourceLanguage: string, signal: AbortSignal): Promise<CardFace> {
  const [name, typeLine, rulesText, flavorText] = await Promise.all([
    translateMtgText(face.printed_name ?? face.name, sourceLanguage, signal),
    translateMtgText(face.printed_type_line ?? face.type_line ?? '', sourceLanguage, signal),
    translateMtgText(face.printed_text ?? face.oracle_text ?? '', sourceLanguage, signal),
    translateMtgText(face.flavor_text ?? '', sourceLanguage, signal),
  ])
  return {
    ...face,
    name: name || face.name,
    printed_name: name || face.printed_name,
    type_line: typeLine || face.type_line,
    printed_type_line: typeLine || face.printed_type_line,
    oracle_text: rulesText || face.oracle_text,
    printed_text: rulesText || face.printed_text,
    flavor_text: flavorText || face.flavor_text,
  }
}

export async function translateCardToPortuguese(card: MagicCard, signal: AbortSignal): Promise<PortugueseCardTranslation> {
  try {
    return { card: await lookupPortugueseCard(card, signal), automatic: false }
  } catch (cause) {
    if (!(cause instanceof NoPortuguesePrintingError)) throw cause
  }

  const cacheKey = `${card.id}:${card.lang}`
  const cached = automaticTranslationCache.get(cacheKey)
  if (cached) return { card: cached, automatic: true }
  const sourceLanguage = translationLanguageCodes[card.lang]
  if (!sourceLanguage) throw new LookupError(`A tradução automática não oferece suporte ao idioma "${card.lang}" desta carta.`)

  const translatedFaces = card.card_faces
    ? await Promise.all(card.card_faces.map((face) => translateFace(face, sourceLanguage, signal)))
    : undefined
  const translatedCard = translatedFaces
    ? { ...card, card_faces: translatedFaces, lang: 'pt' }
    : { ...card, ...(await translateFace(card, sourceLanguage, signal)), lang: 'pt' }

  signal.throwIfAborted()
  automaticTranslationCache.set(cacheKey, translatedCard)
  return { card: translatedCard, automatic: true }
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
    .map((line) => line.normalize('NFC').replace(/\{[^}]*\}/g, '').replace(/\s+\d*[WUBRGCXYZ](?:\s+[WUBRGCXYZ])*\s*$/g, '').replace(/\s+\d+(?:\s*[\dWUBRGCXYZ{}+\/&%º°©®.,()\-])*\s*$/gu, '').replace(/[^\p{L}\p{M}\s,'’:.!?:\-\/]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^[\s,:'’./—–\-]+|[\s,:'’/—–\-]+$/gu, ''))
    .filter((line) => (line.match(/\p{L}/gu)?.length ?? 0) >= 3 && line.length <= 70 && !ignored.test(line)))]
    .slice(0, 4)
}
