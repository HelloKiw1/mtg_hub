import type { MagicCard } from '../types'

export interface BinderEntry {
  card: MagicCard
  quantity: number
}

export interface BinderTextEntry {
  id: string
  name: string
  quantity: number
}

export type BinderQuantityMode = 'set' | 'add'
export const BINDER_STORAGE_KEY = 'mtg-hub:binder:v1'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStoredEntry(value: unknown): value is BinderEntry {
  if (!isRecord(value) || !isRecord(value.card)) return false
  const card = value.card
  return typeof card.id === 'string' && typeof card.name === 'string' &&
    typeof card.lang === 'string' && typeof card.set === 'string' &&
    typeof card.set_name === 'string' && typeof card.collector_number === 'string' &&
    typeof card.rarity === 'string' && typeof card.scryfall_uri === 'string' &&
    typeof value.quantity === 'number' && Number.isSafeInteger(value.quantity) && value.quantity > 0
}

function assertQuantity(quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('A quantidade deve ser um número inteiro maior que zero.')
}

export function loadBinder(storage: Storage): BinderEntry[] {
  const saved = storage.getItem(BINDER_STORAGE_KEY)
  if (saved === null) return []
  let parsed: unknown
  try { parsed = JSON.parse(saved) }
  catch { throw new Error('Os dados salvos do fichário estão inválidos. Exporte uma cópia antes de limpar o armazenamento do navegador.') }
  if (!Array.isArray(parsed) || !parsed.every(isStoredEntry)) {
    throw new Error('Os dados salvos do fichário têm um formato inválido e não foram carregados.')
  }
  return parsed
}

export function saveBinder(storage: Storage, entries: BinderEntry[]) {
  entries.forEach(({ quantity }) => assertQuantity(quantity))
  const cleanEntries = entries.map(({ card, quantity }) => {
    const { match: _match, visualSimilarity: _visualSimilarity, ...storedCard } = card
    return { card: storedCard, quantity }
  })
  storage.setItem(BINDER_STORAGE_KEY, JSON.stringify(cleanEntries))
}

export function updateBinderQuantity(
  entries: BinderEntry[],
  card: MagicCard,
  quantity: number,
  mode: BinderQuantityMode,
): BinderEntry[] {
  assertQuantity(quantity)
  const existing = entries.find((entry) => entry.card.id === card.id)
  const nextQuantity = mode === 'add' ? (existing?.quantity ?? 0) + quantity : quantity
  assertQuantity(nextQuantity)
  if (!existing) return [...entries, { card, quantity: nextQuantity }]
  return entries.map((entry) => entry.card.id === card.id ? { card, quantity: nextQuantity } : entry)
}

export function mergeBinder(entries: BinderEntry[], incoming: BinderEntry[]): BinderEntry[] {
  return incoming.reduce(
    (result, entry) => updateBinderQuantity(result, entry.card, entry.quantity, 'add'),
    entries,
  )
}

export function serializeBinder(entries: BinderEntry[]): string {
  const lines = entries.map(({ card, quantity }) => `${quantity}\t${card.id}\t${card.name}`)
  return ['# mtg.hub binder v1', '# quantidade<TAB>scryfall_id<TAB>nome', ...lines].join('\n') + '\n'
}

export function parseBinder(text: string): BinderTextEntry[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trimEnd())
  if (lines[0] !== '# mtg.hub binder v1') throw new Error('Este arquivo não é uma exportação reconhecida do Fichário mtg.hub.')

  const entries = new Map<string, BinderTextEntry>()
  for (const [index, line] of lines.entries()) {
    if (!line || line.startsWith('#')) continue
    const [quantityText, id, ...nameParts] = line.split('\t')
    const quantity = Number(quantityText)
    const name = nameParts.join('\t').trim()
    if (!id || !name || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error(`Linha ${index + 1} inválida no arquivo do fichário.`)
    }
    const previous = entries.get(id)
    if (previous && previous.name !== name) throw new Error(`O ID da carta na linha ${index + 1} está associado a nomes diferentes.`)
    const total = (previous?.quantity ?? 0) + quantity
    assertQuantity(total)
    entries.set(id, { id, name, quantity: total })
  }
  if (!entries.size) throw new Error('O arquivo não contém cartas para importar.')
  return [...entries.values()]
}
