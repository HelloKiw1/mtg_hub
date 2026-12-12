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
function assertQuantity(quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('A quantidade deve ser um número inteiro maior que zero.')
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
