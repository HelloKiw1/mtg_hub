import type { MagicCard } from '../types'
import type { BinderEntry } from './binder'

export const MANA_COLORS = ['W', 'U', 'B', 'R', 'G'] as const
export interface DeckItem { id: string; name: string; oracleId?: string; quantity: number; colors: string[] }
export interface DeckSummary {
  id: string; name: string; description: string; coverCardId: string | null
  colors: string[]; cardCount: number; entryCount: number; version: number; updatedAt: string
}
export interface StoredDeck extends DeckSummary { entries: DeckItem[] }
export interface DeckText { name: string; description: string; coverName: string; entries: { name: string; quantity: number; id?: string }[] }
export function cardColors(card: MagicCard): string[] {
  return MANA_COLORS.filter((color) => card.color_identity?.includes(color) ||
    new RegExp(`[\\{/ ]${color}[\\}/ ]`).test([card.mana_cost, ...(card.card_faces?.map((face) => face.mana_cost) ?? [])].join(' ')))
}
export function toDeckItem(card: MagicCard, quantity = 1): DeckItem {
  return { id: card.id, name: card.name, oracleId: card.oracle_id, quantity, colors: cardColors(card) }
}
export const normalizedCardName = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
export function sameDeckCard(a: { id: string; name: string; oracleId?: string }, b: { id: string; name: string; oracleId?: string }) {
  if (a.id === b.id) return true
  if (a.oracleId && b.oracleId) return a.oracleId === b.oracleId
  return a.id === b.id || normalizedCardName(a.name) === normalizedCardName(b.name)
}
export function addDeckCard(entries: DeckItem[], card: MagicCard, quantity = 1): DeckItem[] {
  const item = toDeckItem(card, quantity), existing = entries.find((entry) => sameDeckCard(entry, item))
  const total = (existing?.quantity ?? 0) + quantity
  if (!Number.isSafeInteger(total) || total < 1 || total > 999999) throw new Error('Quantidade inválida para o deck.')
  return existing ? entries.map((entry) => entry === existing ? { ...entry, quantity: total } : entry) : [...entries, item]
}
export function deckColors(entries: DeckItem[]): string[] { return MANA_COLORS.filter((color) => entries.some((item) => item.colors.includes(color))) }
export function deckAvailability(entries: DeckItem[], collection: BinderEntry[]) {
  // Allocate inventory once within this deck, even if a file contains two printings.
  // Different decks each compare with the collection independently.
  const remaining = collection.map(({ card, quantity }) => ({ ...toDeckItem(card, quantity) }))
  return entries.map((entry) => {
    const owned = remaining.filter((available) => sameDeckCard(entry, available)).reduce((sum, available) => sum + available.quantity, 0)
    let allocated = 0
    for (const available of remaining) {
      if (!sameDeckCard(entry, available)) continue
      const amount = Math.min(available.quantity, entry.quantity - allocated)
      allocated += amount; available.quantity -= amount
    }
    return { entry, owned, allocated, missing: Math.max(0, entry.quantity - owned), absent: owned === 0 }
  })
}
export function serializeDeck(deck: Pick<StoredDeck, 'name' | 'description' | 'coverCardId' | 'entries'>): string {
  const cover = deck.entries.find((entry) => entry.id === deck.coverCardId)?.name ?? ''
  return ['# mtg.hub deck v1', `# name: ${JSON.stringify(deck.name)}`, `# description: ${JSON.stringify(deck.description)}`,
    `# cover: ${JSON.stringify(cover)}`, '', ...deck.entries.map((entry) => `${entry.quantity} ${entry.name}`)].join('\n') + '\n'
}
export function parseDeck(text: string): DeckText {
  if (text.length > 2 * 1024 * 1024) throw new Error('O arquivo deve ter até 2 MB.')
  const result: DeckText = { name: '', description: '', coverName: '', entries: [] }
  const byName = new Map<string, DeckText['entries'][number]>()
  for (const [index, raw] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line === 'Deck') continue
    const metadata = line.match(/^# (name|description|cover): (.*)$/)
    if (metadata) {
      let value: unknown
      try { value = JSON.parse(metadata[2]!) } catch { throw new Error(`Metadados inválidos na linha ${index + 1}.`) }
      if (typeof value !== 'string') throw new Error(`Metadados inválidos na linha ${index + 1}.`)
      if (metadata[1] === 'name') result.name = value
      else if (metadata[1] === 'description') result.description = value
      else result.coverName = value
      continue
    }
    if (line.startsWith('#')) continue
    const tab = line.match(/^(\d+)\t([a-f0-9-]{36})\t(.+)$/i)
    const simple = line.match(/^(\d+)\s*x?\s+(.+)$/i)
    const quantity = Number(tab?.[1] ?? simple?.[1]), name = (tab?.[3] ?? simple?.[2] ?? '').trim()
    if (!name || name.length > 300 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999999) throw new Error(`Linha ${index + 1} inválida. Use quantidade e nome, por exemplo: 4 Lightning Bolt.`)
    const key = normalizedCardName(name), previous = byName.get(key)
    const total = quantity + (previous?.quantity ?? 0)
    if (total > 999999) throw new Error(`Quantidade grande demais na linha ${index + 1}.`)
    byName.set(key, { name, quantity: total, id: tab?.[2] ?? previous?.id })
    if (byName.size > 500) throw new Error('Um deck pode ter até 500 cartas diferentes.')
  }
  result.entries = [...byName.values()]
  if (result.name.length > 80 || /[\u0000-\u001f]/.test(result.name) || result.description.length > 2000 || result.coverName.length > 300) throw new Error('Nome, descrição ou capa ultrapassam o limite permitido.')
  if (!result.entries.length) throw new Error('O arquivo não contém cartas. Use quantidade e nome em cada linha.')
  return result
}
