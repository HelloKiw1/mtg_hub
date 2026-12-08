import type { MagicCard } from '../types'

const API = 'https://api.scryfall.com'
let lastRequest = 0
const cache = new Map<string, MagicCard[]>()

export class LookupError extends Error {}

function comparable(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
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

export function extractNames(text: string): string[] {
  const ignored = /^(?:creature|instant|sorcery|enchantment|artifact|planeswalker|land|basic|legendary|criatura|mágica|feitiço|encantamento|artefato|terreno|lendári[oa]|token|ficha)\b/i
  return [...new Set(text.split(/\r?\n/)
    .map((line) => line.replace(/\{[^}]*\}/g, '').replace(/\s+\d*[WUBRGCXYZ](?:\s+[WUBRGCXYZ])*\s*$/g, '').replace(/[^\p{L}\p{M}\s,'’:\-\/]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => (line.match(/\p{L}/gu)?.length ?? 0) >= 3 && line.length <= 70 && !ignored.test(line)))]
    .slice(0, 4)
}
