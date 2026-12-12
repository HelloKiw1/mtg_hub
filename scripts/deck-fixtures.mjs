export function installDeckFixture(baseCard, picture, mockAccount = true) {
  const cards = [
    { ...baseCard, id: '00000000-0000-4000-8000-000000000101', oracle_id: '00000000-0000-4000-8000-000000000201', name: 'Lightning Bolt', color_identity: ['R'], mana_cost: '{R}', image_uris: { normal: picture, art_crop: picture } },
    { ...baseCard, id: '00000000-0000-4000-8000-000000000102', oracle_id: '00000000-0000-4000-8000-000000000202', name: 'Counterspell', color_identity: ['U'], mana_cost: '{U}{U}', image_uris: { normal: picture, art_crop: picture } },
    { ...baseCard, id: '00000000-0000-4000-8000-000000000103', oracle_id: '00000000-0000-4000-8000-000000000203', name: 'Llanowar Elves', color_identity: ['G'], mana_cost: '{G}', image_uris: { normal: picture, art_crop: picture } },
  ]
  const collection = [{ card: cards[0], quantity: 2 }, { card: cards[2], quantity: 3 }]
  const entries = cards.map((card, index) => ({ id: card.id, name: card.name, oracleId: card.oracle_id, colors: card.color_identity, quantity: index === 0 ? 4 : 1 }))
  const deck = { id: '00000000-0000-4000-8000-000000000301', name: 'Fogo, mar e floresta', description: 'Um plano para minhas próximas partidas.', coverCardId: cards[0].id, colors: ['U', 'R', 'G'], cardCount: 6, entryCount: 3, version: 1, updatedAt: '2026-12-12T12:00:00.000Z', entries }
  const decks = Array.from({ length: 5 }, (_, index) => ({ ...deck, id: `00000000-0000-4000-8000-00000000030${index + 1}`, name: index ? ['A força da floresta', 'Magias do oceano', 'O último dragão', 'Cartas para descobrir'][index - 1] : deck.name, coverCardId: cards[index % 3].id, colors: [cards[index % 3].color_identity[0]], entries: undefined }))
  const actualFetch = globalThis.fetch
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.hostname === 'api.scryfall.com') {
      if (url.pathname === '/cards/collection') {
        const identifiers = JSON.parse(init.body).identifiers
        return json({ data: identifiers.map(({ id }) => cards.find((card) => card.id === id)).filter(Boolean) })
      }
      const query = (url.searchParams.get('q') ?? url.searchParams.get('fuzzy') ?? '').toLowerCase()
      const result = cards.filter((card) => query.includes(card.name.toLowerCase()))
      return url.pathname === '/cards/named' ? json(result[0] ?? {}, result.length ? 200 : 404) : json({ data: result })
    }
    if (mockAccount && url.pathname === '/api/account') {
      const action = JSON.parse(init.body).action
      if (action === 'session') return json({ user: null, collection: { version: 0, entries: [] }, decks: [] })
      if (action === 'deck-get') return json({ user: { id: 'layout-user', username: 'layout' }, collection: { version: 0, entries: [] }, decks, deck })
    }
    return actualFetch(input, init)
  }
  return { cards, collection, deck, decks, restore() { globalThis.fetch = actualFetch } }
}
