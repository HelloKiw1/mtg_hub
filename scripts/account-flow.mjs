import { nextTick } from 'vue'

// Runs against the real account API in an isolated TCG_DATA_ROOT, never production.
export async function runAccountFlow(app, fixture) {
  const state = app._instance.setupState, checks = []
  const wait = ms => new Promise(done => setTimeout(done, ms))
  async function until(predicate, label) {
    for (let i = 0; i < 1400; i++) { await nextTick(); if (predicate()) return; await wait(10) }
    throw new Error(label + ' ' + JSON.stringify({ notice: state.accountNotice, error: state.error, text: document.querySelector('.account-dialog')?.textContent }))
  }
  const assert = (value, label) => { if (!value) throw new Error(label); checks.push(label) }
  const actualFetch = globalThis.fetch
  const card = { ...fixture, id: '72f9c5e0-cb56-4900-a12a-123456789abc', name: 'Lightning Bolt' }
  globalThis.fetch = async (input, options) => {
    if (String(input).startsWith('https://api.scryfall.com/cards/collection')) return new Response(JSON.stringify({ object: 'list', data: [card] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    return actualFetch(input, options)
  }
  const input = async (selector, value) => {
    const control = document.querySelector(selector); if (!control) throw new Error('Missing ' + selector)
    control.value = value; control.dispatchEvent(new Event('input', { bubbles: true })); await nextTick()
  }
  const clickText = async (text) => {
    const button = [...document.querySelectorAll('.account-dialog button')].find(el => el.textContent.trim() === text)
    if (!button) throw new Error('Missing button ' + text)
    button.click(); await nextTick()
  }
  const open = async () => { state.accountOpen = true; await nextTick(); await until(() => document.querySelector('.account-dialog')?.open, 'Account dialog did not open') }
  const submit = async (name, secret, register) => {
    await input('#account-username', name); await input('#account-password', secret)
    if (register) await input('#account-confirmation', secret)
    const form = document.querySelector('.account-dialog form')
    if (!form.checkValidity()) throw new Error('Invalid auth form')
    form.requestSubmit()
    await until(() => state.accountUser?.username === name && !state.accountLoading && !state.accountOpen, 'Authentication did not finish')
  }
  const suffix = crypto.randomUUID().slice(0, 8), first = 'qa_a_' + suffix, second = 'qa_b_' + suffix
  const secret = 'aB3!x9'
  try {
    await until(() => !state.accountLoading, 'Initial session did not finish')
    assert(localStorage.getItem('mtg-hub:binder:v1') === null && state.binder.length === 0, 'Old browser collection is removed without being loaded')
    await open(); await clickText('Ainda não tenho conta'); await submit(first, secret, true)
    assert(state.binder.length === 0, 'New account does not inherit browser collection')
    await open()
    assert(!document.querySelector('.account-dialog').textContent.includes('Transferir fichário antigo'), 'Account has no old collection transfer option')
    document.querySelector('[aria-label="Fechar conta"]').click(); await nextTick()
    state.selected = card; state.cardQuantity = 2; state.openSaveDialog(); await nextTick()
    await state.saveSelectedCard('set')
    assert(state.binder[0]?.quantity === 2 && !state.binderBusy && !state.saveDialogOpen, 'Card is saved directly to the account')
    await open()
    await clickText('Sair da conta'); await until(() => !state.accountUser && !state.accountOpen, 'Logout did not finish')
    assert(state.binder.length === 0, 'Logout clears private collection from memory')
    await open(); await clickText('Ainda não tenho conta'); await submit(second, secret, true)
    assert(state.binder.length === 0, 'Second account cannot see first account collection')
    await open(); await clickText('Sair da conta'); await until(() => !state.accountUser && !state.accountOpen, 'Second logout failed')
    await open(); await submit(first, secret, false)
    assert(state.binder[0]?.quantity === 2, 'Login restores collection from real SQLite API')
    state.activePage = 'binder'; await nextTick()
    await state.changeBinderQuantity(card.id, 5)
    assert(state.binder[0]?.quantity === 5 && !state.binderBusy, 'Quantity update is confirmed by server')
    const stale = await actualFetch('/api/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'collection', version: 0, entries: [] }) })
    assert(stale.status === 409, 'Stale collection cannot overwrite newer changes')
    await open(); await clickText('Atualizar fichário'); await until(() => !state.accountLoading, 'Refresh failed')
    assert(state.binder[0]?.quantity === 5, 'Refresh preserves confirmed quantity')
    await clickText('Sair da conta'); await until(() => !state.accountUser && !state.accountOpen, 'Final logout failed')
    assert(localStorage.getItem('mtg-hub:binder:v1') === null, 'No collection is persisted in browser storage')
    state.activePage = 'scanner'; await nextTick()
    return checks
  } finally { globalThis.fetch = actualFetch }
}
