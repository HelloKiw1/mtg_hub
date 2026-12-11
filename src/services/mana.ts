export function parseManaSymbols(cost: string): string[] {
  const symbols = [...cost.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]!.toUpperCase())
  return symbols.length ? symbols : cost.match(/(?:\d+|[WUBRGCXYZ])/gi)?.map((symbol) => symbol.toUpperCase()) ?? []
}

export function manaSymbolUrl(symbol: string): string {
  const code = symbol.toUpperCase()
  const filename = code === '½' ? 'HALF' : code === '∞' ? 'INFINITY' : code.replace(/[^A-Z0-9]/g, '')
  return `https://svgs.scryfall.io/card-symbols/${filename}.svg`
}

export function parseManaText(text: string): Array<{ text?: string; symbol?: string }> {
  const parts: Array<{ text?: string; symbol?: string }> = []
  const symbolPattern = /\{([^}]+)\}/g
  let cursor = 0

  for (const match of text.matchAll(symbolPattern)) {
    const index = match.index ?? cursor
    if (index > cursor) parts.push({ text: text.slice(cursor, index) })
    parts.push({ symbol: match[1]! })
    cursor = index + match[0].length
  }

  if (cursor < text.length || parts.length === 0) parts.push({ text: text.slice(cursor) })
  return parts
}
