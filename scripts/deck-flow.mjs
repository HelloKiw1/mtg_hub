import { nextTick } from 'vue'
export async function runDeckFlow(app, fixture) {
  const state = app._instance.setupState, checks = []
  const wait = ms => new Promise(done => setTimeout(done, ms))
  async function until(predicate, label) {
    for (let i = 0; i < 1500; i++) { await nextTick(); if (predicate()) return; await wait(10) }
    throw new Error(label + ' ' + JSON.stringify({ error: state.error, text: document.querySelector('.deck-editor')?.textContent?.slice(0, 800) }))
  }
  const assert = (value, label) => { if (!value) throw new Error(label); checks.push(label) }
  function component(vnode) {
    if (vnode?.component) { if (vnode.component.type.__name === 'DeckLibrary') return vnode.component; const match = component(vnode.component.subTree); if (match) return match }
    for (const child of Array.isArray(vnode?.children) ? vnode.children : []) { const match = component(child); if (match) return match }
  }
  const click = async (selector) => { const el = document.querySelector(selector); if (!el) throw new Error('Missing ' + selector); el.click(); await nextTick() }
  const textClick = async (root, text) => {
    const button = [...document.querySelectorAll(root + ' button')].find(el => el.textContent.trim() === text)
    if (!button) throw new Error('Missing button ' + text); button.click(); await nextTick()
  }
  const input = async (selector, value) => { const el = document.querySelector(selector); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); await nextTick() }
  const api = async (action, fields = {}) => {
    const response = await fetch('/api/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...fields }) })
    const data = await response.json(); if (!response.ok) throw new Error(data.error); return data
  }
  await until(() => !state.accountLoading, 'Initial session did not finish')
  const registered = await api('register', { username: 'qa_deck_' + crypto.randomUUID().slice(0, 8), password: 'senha de teste para deck 123' })
  await state.acceptAccount(registered, false)
  assert(await state.persistBinder(fixture.collection), 'Collection saved to isolated real API')
  state.activePage = 'binder'; state.binderTab = 'decks'; await nextTick()
  const library = component(app._instance.subTree).setupState
  library.remember(fixture.cards)
  await textClick('.deck-library', 'Novo deck')
  await until(() => document.querySelector('.deck-popup form')?.closest('dialog').open, 'Deck metadata did not open')
  await input('#deck-name', 'Meu deck de teste'); await input('#deck-description', 'Planejando cartas que ainda faltam.\nSegunda linha.')
  document.querySelector('#deck-name').form.requestSubmit(); await nextTick()
  await textClick('.deck-editor', 'Adicionar cartas')
  const pickerQuantity = name => `.deck-add-dialog input[aria-label="Quantidade de ${name} no deck"]`
  assert(document.querySelector(pickerQuantity(fixture.cards[0].name)).value === '0', 'Picker shows zero copies before adding a card')
  await click(`.deck-add-dialog [aria-label="Aumentar quantidade de ${fixture.cards[0].name.toLocaleLowerCase()} no deck"]`)
  await input(pickerQuantity(fixture.cards[0].name), '4')
  document.querySelector(pickerQuantity(fixture.cards[0].name)).dispatchEvent(new Event('blur')); await nextTick()
  assert(library.active.entries[0].quantity === 4 && document.querySelector(pickerQuantity(fixture.cards[0].name)).value === '4', 'Picker accepts a typed quantity and displays the copies in the deck')
  await textClick('.deck-add-dialog', 'Buscar carta'); await input('#deck-card-query', fixture.cards[1].name)
  document.querySelector('.deck-card-search').requestSubmit()
  await until(() => library.searchResults.length > 0 && !library.searching, 'Search for unowned card failed')
  await click(`.deck-add-dialog [aria-label="Aumentar quantidade de ${fixture.cards[1].name.toLocaleLowerCase()} no deck"]`)
  await click(`.deck-add-dialog [aria-label="Diminuir quantidade de ${fixture.cards[1].name.toLocaleLowerCase()} no deck"]`)
  assert(!library.active.entries.some(entry => entry.id === fixture.cards[1].id) && document.querySelector(pickerQuantity(fixture.cards[1].name)).value === '0', 'Decreasing to zero removes a card from the deck')
  await click(`.deck-add-dialog [aria-label="Aumentar quantidade de ${fixture.cards[1].name.toLocaleLowerCase()} no deck"]`)
  await textClick('.deck-add-dialog', 'No fichário'); await input('#deck-card-query', '')
  assert(document.querySelector(pickerQuantity(fixture.cards[0].name)).value === '4', 'Picker keeps quantities when changing search source')
  await click(`.deck-add-dialog [aria-label="Aumentar quantidade de ${fixture.cards[2].name.toLocaleLowerCase()} no deck"]`)
  await click('[aria-label="Fechar busca de cartas"]')
  assert(library.active.entries.length === 3, 'Owned and unowned cards can be added to the same deck')
  assert(document.querySelectorAll('.deck-card-short').length === 2, 'Insufficient quantities are marked')
  const absent = document.querySelector('.deck-card-absent')
  assert(absent && getComputedStyle(absent.querySelector('img')).filter.includes('grayscale'), 'Unowned image is grayscale')
  assert(getComputedStyle(absent.querySelector('.deck-image-frame')).borderTopColor === 'rgb(228, 108, 100)', 'Unowned image frame has a red outline outside the grayscale filter')
  const thumbnailBounds = absent.querySelector('.deck-image-frame').getBoundingClientRect()
  assert(Math.abs(thumbnailBounds.width / thumbnailBounds.height - 63 / 88) < .03, 'Red outline follows the card aspect ratio')
  assert(document.querySelectorAll('.deck-owned.deck-shortage').length === 2, 'Missing quantities use red numbers')
  await click(`[aria-label="Usar ${fixture.cards[1].name} como capa"]`)
  await textClick('.deck-editor', 'Salvar deck')
  await until(() => library.active?.version === 1 && !library.saving, 'Deck save failed')
  const originalId = library.active.id
  assert(state.decks.length === 1 && state.decks[0].colors.join('') === 'URG', 'Saved deck summary includes mana colors')
  const saved = await api('deck-get', { id: originalId })
  assert(saved.deck.coverCardId === fixture.cards[1].id && saved.deck.entries[0].quantity === 4, 'Cover and required quantities persist in SQLite')
  assert(saved.collection.entries.reduce((sum, row) => sum + row.quantity, 0) === 5, 'Building a deck does not change collection ownership')
  let exported
  const actualCreate = URL.createObjectURL, actualClick = HTMLAnchorElement.prototype.click
  URL.createObjectURL = blob => { exported = blob; return actualCreate(blob) }
  HTMLAnchorElement.prototype.click = function () { if (!this.download) actualClick.call(this) }
  try { await click('[aria-label="Opções do deck"]'); await textClick('.deck-popup[open]', 'Exportar TXT') }
  finally { URL.createObjectURL = actualCreate; HTMLAnchorElement.prototype.click = actualClick }
  const text = await exported.text()
  assert(text.includes('4 Lightning Bolt') && !text.includes(fixture.cards[0].id), 'TXT exports quantities and names without requiring card IDs')
  await click('[aria-label="Voltar aos decks"]'); await until(() => !library.active, 'Saved deck did not close')
  const transfer = new DataTransfer(); transfer.items.add(new File([text], 'importado.txt', { type: 'text/plain' }))
  const upload = document.querySelector('[aria-label="Importar deck em TXT"]'); upload.files = transfer.files; upload.dispatchEvent(new Event('change', { bubbles: true }))
  await until(() => library.active?.version === 0 && !library.loading, 'TXT import failed')
  assert(library.active.name === 'Meu deck de teste' && library.active.description.includes('\n') && library.active.coverCardId === fixture.cards[1].id, 'TXT import restores name, description and cover')
  await textClick('.deck-editor', 'Salvar deck'); await until(() => library.active?.version === 1 && !library.saving, 'Imported deck did not save')
  assert(state.decks.length === 2, 'Imported deck is saved as a separate deck')
  await click('[aria-label="Opções do deck"]'); await textClick('.deck-popup[open]', 'Excluir deck')
  await textClick('.deck-popup[open]', 'Excluir deck'); await until(() => !library.active && !library.saving, 'Delete did not finish')
  const remaining = await api('session')
  assert(remaining.decks.length === 1 && remaining.decks[0].id === originalId && remaining.collection.entries.length === 2, 'Deleting one deck preserves the other deck and owned cards')
  await api('logout'); state.loggedOut(); await nextTick()
  assert(state.binder.length === 0 && state.decks.length === 0 && localStorage.getItem('mtg-hub:binder:v1') === null, 'Logout clears account data and creates no browser collection cache')
  state.activePage = 'scanner'; await nextTick()
  return checks
}
