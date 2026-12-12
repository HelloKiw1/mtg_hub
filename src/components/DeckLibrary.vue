<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Check, ChevronLeft, ChevronRight, Layers, LoaderCircle, MoreHorizontal, Plus, Search, Star, Trash2, X } from '@lucide/vue'
import type { MagicCard } from '../types'
import type { BinderEntry } from '../services/binder'
import type { DeckItem, DeckSummary, StoredDeck } from '../services/decks'
import { addDeckCard, deckAvailability, deckColors, normalizedCardName, parseDeck, sameDeckCard, serializeDeck, toDeckItem } from '../services/decks'
import { AccountError, accountRequest } from '../services/account'
import { lookupCards, lookupCardsByIds } from '../services/scryfall'
import ManaCost from './ManaCost.vue'
import QuantityStepper from './QuantityStepper.vue'

const props = defineProps<{ decks: DeckSummary[]; collection: BinderEntry[]; compact: boolean; busy: boolean }>()
const emit = defineEmits<{ updated: [decks: DeckSummary[]]; sessionExpired: [] }>()
const page = ref(0), entryPage = ref(0), searchPage = ref(0)
const pageSize = computed(() => props.compact ? 4 : 8)
const pages = computed(() => Math.max(1, Math.ceil(props.decks.length / pageSize.value)))
const visibleDecks = computed(() => props.decks.slice(page.value * pageSize.value, (page.value + 1) * pageSize.value))
const cards = shallowRef(new Map<string, MagicCard>())
const active = ref<StoredDeck | null>(null)
const baseline = ref(''), error = ref(''), notice = ref(''), loading = ref(false), saving = ref(false)
const editor = ref<HTMLDialogElement | null>(null), options = ref<HTMLDialogElement | null>(null)
const metadata = ref<HTMLDialogElement | null>(null), adding = ref<HTMLDialogElement | null>(null), confirmation = ref<HTMLDialogElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const confirmAction = ref<'discard' | 'delete'>('discard')
const nameDraft = ref(''), descriptionDraft = ref(''), query = ref(''), source = ref<'owned' | 'search'>('owned')
const searchResults = ref<MagicCard[]>([]), searching = ref(false), searchMessage = ref('')
const lifetime = new AbortController()
const shortQuery = window.matchMedia('(orientation: portrait) and (max-height: 700px), (orientation: landscape) and (max-width: 740px)')
const shortPortrait = ref(shortQuery.matches)
const viewportHeight = ref(window.innerHeight), landscape = ref(window.innerWidth > window.innerHeight)
const updateShortViewport = () => { shortPortrait.value = shortQuery.matches; viewportHeight.value = window.innerHeight; landscape.value = window.innerWidth > window.innerHeight }
shortQuery.addEventListener('change', updateShortViewport)
window.addEventListener('resize', updateShortViewport)
let disposed = false
const locked = computed(() => props.busy || loading.value || saving.value)
const signal = () => AbortSignal.any([lifetime.signal, AbortSignal.timeout(30000)])
const snapshot = (deck: StoredDeck) => JSON.stringify([deck.name, deck.description, deck.coverCardId, deck.entries])
const dirty = computed(() => Boolean(active.value && snapshot(active.value) !== baseline.value))
const availability = computed(() => deckAvailability(active.value?.entries ?? [], props.collection))
const entrySize = computed(() => props.compact ? shortPortrait.value ? 2 : 3 : viewportHeight.value < 600 ? 2 : viewportHeight.value < 780 ? 4 : 6)
const entryPages = computed(() => Math.max(1, Math.ceil(availability.value.length / entrySize.value)))
const visibleEntries = computed(() => availability.value.slice(entryPage.value * entrySize.value, (entryPage.value + 1) * entrySize.value))
const missingCount = computed(() => availability.value.reduce((total, row) => total + row.missing, 0))
const totalCount = computed(() => active.value?.entries.reduce((total, row) => total + row.quantity, 0) ?? 0)
const colors = computed(() => deckColors(active.value?.entries ?? []))
const availableSearch = computed(() => source.value === 'search' ? searchResults.value : props.collection.map((entry) => entry.card).filter((card) =>
  [card.name, card.printed_name].some((name) => normalizedCardName(name ?? '').includes(normalizedCardName(query.value)))))
const searchSize = computed(() => props.compact && (shortPortrait.value || landscape.value) ? 2 : 3)
const searchPages = computed(() => Math.max(1, Math.ceil(availableSearch.value.length / searchSize.value)))
const visibleSearch = computed(() => availableSearch.value.slice(searchPage.value * searchSize.value, (searchPage.value + 1) * searchSize.value))
const cost = (values: string[]) => values.length ? values.map((value) => `{${value}}`).join('') : '{C}'
const image = (id: string | null | undefined) => id ? cards.value.get(id)?.image_uris?.normal ?? cards.value.get(id)?.card_faces?.[0]?.image_uris?.normal ?? '' : ''
const art = (id: string | null) => id ? cards.value.get(id)?.image_uris?.art_crop ?? image(id) : ''
function remember(incoming: MagicCard[]) { cards.value = new Map([...cards.value, ...incoming.map((card) => [card.id, card] as const)]) }
async function hydrate(ids: string[]) {
  const missing = [...new Set(ids)].filter((id) => !image(id))
  if (missing.length) { const result = await lookupCardsByIds(missing, signal()); if (!disposed) remember(result) }
}
watch(() => props.collection, (entries) => remember(entries.map((entry) => entry.card).filter((card) => Boolean(card.image_uris || card.card_faces))), { immediate: true })
watch(() => props.decks, (decks) => {
  page.value = Math.min(page.value, pages.value - 1)
  void hydrate(decks.map((deck) => deck.coverCardId).filter((id): id is string => Boolean(id))).catch(() => {})
}, { immediate: true })
watch([query, source], () => { searchPage.value = 0; searchMessage.value = '' })
watch(entryPages, (count) => { entryPage.value = Math.min(entryPage.value, count - 1) })
watch(searchPages, (count) => { searchPage.value = Math.min(searchPage.value, count - 1) })
function report(cause: unknown) {
  if (disposed) return
  error.value = cause instanceof Error ? cause.message : 'Não foi possível concluir a operação.'
  if (cause instanceof AccountError && cause.status === 401) emit('sessionExpired')
}
async function showEditor(deck: StoredDeck, saved: boolean) {
  active.value = structuredClone(deck); baseline.value = saved ? snapshot(deck) : ''
  entryPage.value = 0; error.value = ''; notice.value = ''
  await nextTick(); editor.value?.showModal()
  try { await hydrate(deck.entries.map((entry) => entry.id)) }
  catch { if (!disposed) notice.value = 'Os nomes foram carregados; algumas imagens estão indisponíveis.' }
}
async function openDeck(deck: DeckSummary) {
  if (locked.value) return
  loading.value = true; error.value = ''
  try {
    const result = await accountRequest('deck-get', { id: deck.id })
    if (!disposed && result.deck) await showEditor(result.deck, true)
  } catch (cause) { report(cause) }
  finally { loading.value = false }
}
async function createDeck() {
  if (locked.value) return
  await showEditor({ id: crypto.randomUUID(), name: 'Novo deck', description: '', coverCardId: null, colors: [], cardCount: 0, entryCount: 0, entries: [], version: 0, updatedAt: '' }, false)
  editMetadata()
}
function editMetadata() {
  if (!active.value) return
  options.value?.close(); nameDraft.value = active.value.name; descriptionDraft.value = active.value.description
  metadata.value?.showModal()
}
function applyMetadata() {
  if (!active.value || !nameDraft.value.trim()) return
  active.value.name = nameDraft.value.trim(); active.value.description = descriptionDraft.value
  metadata.value?.close()
}
function closeEditor() { editor.value?.close(); active.value = null; error.value = ''; notice.value = '' }
function requestClose() {
  if (locked.value) return
  if (dirty.value) { confirmAction.value = 'discard'; confirmation.value?.showModal() }
  else closeEditor()
}
async function save() {
  if (!active.value || locked.value) return
  saving.value = true; error.value = ''; notice.value = ''
  try {
    const result = await accountRequest('deck-save', { ...active.value })
    if (disposed || !result.deck) return
    active.value = result.deck; baseline.value = snapshot(result.deck)
    emit('updated', result.decks); notice.value = 'Deck salvo na sua conta.'
  } catch (cause) { report(cause) }
  finally { saving.value = false }
}
function cover(id: string) { if (active.value && !locked.value) { active.value.coverCardId = id; notice.value = 'Capa escolhida. Salve para confirmar.' } }
function quantity(id: string, value: number) {
  if (!active.value || locked.value || !Number.isSafeInteger(value) || value < 1 || value > 999999) return
  active.value.entries = active.value.entries.map((entry) => entry.id === id ? { ...entry, quantity: value } : entry)
}
function remove(id: string) {
  if (!active.value || locked.value) return
  active.value.entries = active.value.entries.filter((entry) => entry.id !== id)
  if (active.value.coverCardId === id) active.value.coverCardId = active.value.entries[0]?.id ?? null
}
function openAdd() {
  query.value = ''; searchResults.value = []; searchMessage.value = ''; source.value = props.collection.length ? 'owned' : 'search'
  adding.value?.showModal()
}
async function search() {
  if (searching.value || query.value.trim().length < 3) return
  searching.value = true; searchMessage.value = ''
  try { searchResults.value = await lookupCards(query.value, signal()); remember(searchResults.value); searchPage.value = 0; if (!searchResults.value.length) searchMessage.value = 'Nenhuma carta encontrada.' }
  catch (cause) { searchMessage.value = cause instanceof Error ? cause.message : 'A busca falhou.' }
  finally { searching.value = false }
}
function selectedEntry(card: MagicCard) { return active.value?.entries.find((entry) => sameDeckCard(entry, toDeckItem(card))) }
function selectedQuantity(card: MagicCard) { return selectedEntry(card)?.quantity ?? 0 }
function selectQuantity(card: MagicCard, value: number) {
  if (!active.value || locked.value || !Number.isSafeInteger(value) || value < 0 || value > 999999) return
  try {
    const existing = selectedEntry(card)
    if (value === 0) { if (existing) remove(existing.id) }
    else if (existing) quantity(existing.id, value)
    else active.value.entries = addDeckCard(active.value.entries, card, value)
    remember([card]); active.value.coverCardId ??= active.value.entries[0]?.id ?? null
    searchMessage.value = `${card.printed_name ?? card.name}: ${value} ${value === 1 ? 'cópia' : 'cópias'} no deck.`
  } catch (cause) { searchMessage.value = cause instanceof Error ? cause.message : 'Não foi possível adicionar.' }
}
function exportTxt() {
  if (!active.value) return
  const url = URL.createObjectURL(new Blob([serializeDeck(active.value)], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a'); link.href = url
  link.download = `${active.value.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 70) || 'deck'}.txt`
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); options.value?.close()
}
async function importTxt(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = ''
  if (!file || locked.value) return
  loading.value = true; error.value = ''; notice.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('O arquivo deve ter até 2 MB.')
    const parsed = parseDeck(await file.text())
    let entries: DeckItem[] = []
    for (const [index, row] of parsed.entries.entries()) {
      if (disposed) return
      notice.value = `Importando ${index + 1} de ${parsed.entries.length}…`
      let found: MagicCard | undefined
      if (row.id) { await hydrate([row.id]); found = cards.value.get(row.id) }
      else found = props.collection.map((entry) => entry.card).find((card) => [card.name, card.printed_name].some((name) => normalizedCardName(name ?? '') === normalizedCardName(row.name)))
      if (!found) {
        const results = await lookupCards(row.name, signal())
        const exact = results.filter((card) => [card.name, card.printed_name].some((name) => normalizedCardName(name ?? '') === normalizedCardName(row.name)))
        if (new Set(exact.map((card) => card.oracle_id ?? card.name)).size > 1) throw new Error(`O nome “${row.name}” é ambíguo. Informe o nome completo.`)
        found = exact[0]
      }
      if (!found || row.id && normalizedCardName(found.name) !== normalizedCardName(row.name)) throw new Error(`Não encontrei exatamente “${row.name}”. Confira o nome no TXT; nenhuma carta foi importada.`)
      entries = addDeckCard(entries, found, row.quantity); remember([found])
    }
    const coverCardId = entries.find((entry) => normalizedCardName(entry.name) === normalizedCardName(parsed.coverName))?.id ?? entries[0]?.id ?? null
    if (!disposed) await showEditor({ id: crypto.randomUUID(), name: (parsed.name || file.name.replace(/\.txt$/i, '')).slice(0, 80) || 'Deck importado', description: parsed.description.slice(0, 2000), coverCardId, entries, colors: deckColors(entries), cardCount: entries.reduce((sum, row) => sum + row.quantity, 0), entryCount: entries.length, version: 0, updatedAt: '' }, false)
  } catch (cause) { report(cause) }
  finally { loading.value = false }
}
function askDelete() { options.value?.close(); confirmAction.value = 'delete'; confirmation.value?.showModal() }
async function confirm() {
  if (confirmAction.value === 'discard') { confirmation.value?.close(); closeEditor(); return }
  if (!active.value || locked.value) return
  saving.value = true
  try {
    if (active.value.version) { const result = await accountRequest('deck-delete', { id: active.value.id, version: active.value.version }); if (disposed) return; emit('updated', result.decks) }
    confirmation.value?.close(); closeEditor()
  } catch (cause) { confirmation.value?.close(); report(cause) }
  finally { saving.value = false }
}
onBeforeUnmount(() => { disposed = true; lifetime.abort(); shortQuery.removeEventListener('change', updateShortViewport); window.removeEventListener('resize', updateShortViewport) })
</script>

<template>
  <section class="deck-library" aria-label="Meus decks">
    <header class="deck-library-heading"><div><h1>Meus decks<span>.</span></h1><p>{{ decks.length }} {{ decks.length === 1 ? 'deck' : 'decks' }}</p></div><div class="deck-library-actions"><button class="button secondary" :disabled="locked" @click="fileInput?.click()"><ArrowDownToLine :size="17" /> Importar TXT</button><button class="button primary" :disabled="locked" @click="createDeck"><Plus :size="18" /> Novo deck</button></div></header>
    <input ref="fileInput" class="sr-only" type="file" accept=".txt,text/plain" aria-label="Importar deck em TXT" @change="importTxt" />
    <p v-if="error && !active" class="deck-notice deck-error" role="alert">{{ error }}</p>
    <p v-if="loading && !active" class="deck-notice" role="status"><LoaderCircle :size="16" class="spinning" />{{ notice || 'Carregando deck…' }}</p>
    <div v-if="decks.length" class="deck-grid">
      <button v-for="deck in visibleDecks" :key="deck.id" class="deck-box" :disabled="locked" @click="openDeck(deck)">
        <span class="deck-box-glow" :style="art(deck.coverCardId) ? { backgroundImage: `url('${art(deck.coverCardId)}')` } : undefined"></span>
        <span class="deck-fan"><span></span><span></span><img v-if="image(deck.coverCardId)" :src="image(deck.coverCardId)" alt="" /><Layers v-else :size="48" /></span>
        <span class="deck-box-front"><ManaCost :cost="cost(deck.colors)" /><strong>{{ deck.name }}</strong><span>{{ deck.cardCount }} cartas</span><small v-if="deck.description">{{ deck.description }}</small></span>
      </button>
    </div>
    <div v-else class="deck-empty"><Layers :size="40" /><h2>Monte seu próximo deck</h2><p>Use cartas da sua coleção ou planeje as que ainda faltam.</p></div>
    <nav v-if="decks.length" class="mobile-pagination" aria-label="Páginas de decks"><button :disabled="page === 0" aria-label="Decks anteriores" @click="page--"><ChevronLeft :size="20" /></button><span>{{ page + 1 }} / {{ pages }}</span><button :disabled="page + 1 >= pages" aria-label="Próximos decks" @click="page++"><ChevronRight :size="20" /></button></nav>
  </section>
  <Teleport to="body">
    <dialog ref="editor" class="deck-editor" :class="{ compact }" aria-label="Editar deck" @cancel.prevent="requestClose">
      <section v-if="active" class="deck-editor-content">
        <header class="deck-editor-heading"><button class="deck-icon" :disabled="locked" aria-label="Voltar aos decks" @click="requestClose"><ArrowLeft :size="21" /></button><div><h2>{{ active.name }}</h2><p v-if="active.description">{{ active.description }}</p></div><button class="deck-icon" :disabled="locked" aria-label="Opções do deck" @click="options?.showModal()"><MoreHorizontal :size="22" /></button></header>
        <div class="deck-stats"><ManaCost :cost="cost(colors)" /><span>{{ totalCount }} cartas</span><span :class="{ 'deck-shortage': missingCount > 0 }">{{ missingCount ? `${missingCount} faltando` : totalCount ? 'Todas no fichário' : 'Deck vazio' }}</span></div>
        <p v-if="error" class="deck-notice deck-error" role="alert">{{ error }}</p><p v-else-if="notice" class="deck-notice" role="status">{{ notice }}</p>
        <div v-if="active.entries.length" class="deck-entry-list" :style="{ '--deck-entry-rows': compact ? entrySize : Math.ceil(entrySize / 2), '--deck-entry-columns': entrySize }">
          <article v-for="row in visibleEntries" :key="row.entry.id" class="deck-entry" :class="{ 'deck-card-absent': row.absent, 'deck-card-short': row.missing > 0 }">
            <div class="deck-entry-image"><span class="deck-image-frame"><img v-if="image(row.entry.id)" :src="image(row.entry.id)" :alt="row.entry.name" /><Layers v-else :size="28" /></span></div>
            <div class="deck-entry-info"><strong :title="row.entry.name">{{ cards.get(row.entry.id)?.printed_name ?? row.entry.name }}</strong><span class="deck-owned" :class="{ 'deck-shortage': row.missing > 0 }" :aria-label="`${row.owned} de ${row.entry.quantity} cópias disponíveis no fichário`">{{ row.owned }} / {{ row.entry.quantity }} no fichário</span><QuantityStepper :quantity="row.entry.quantity" :max="999999" :disabled="locked" :label="`Quantidade de ${row.entry.name} no deck`" @change="quantity(row.entry.id, $event)" /></div>
            <div class="deck-entry-actions"><button class="deck-icon" :class="{ 'deck-is-cover': active.coverCardId === row.entry.id }" :disabled="locked" :aria-label="`Usar ${row.entry.name} como capa`" :aria-pressed="active.coverCardId === row.entry.id" @click="cover(row.entry.id)"><Star :size="18" /></button><button class="deck-icon" :disabled="locked" :aria-label="`Remover ${row.entry.name} do deck`" @click="remove(row.entry.id)"><Trash2 :size="17" /></button></div>
          </article>
        </div>
        <div v-else class="deck-empty"><Layers :size="38" /><p>Adicione cartas para começar. Você pode incluir cartas que ainda não tem.</p></div>
        <nav v-if="active.entries.length" class="mobile-pagination" aria-label="Cartas do deck"><button :disabled="entryPage === 0" aria-label="Cartas anteriores do deck" @click="entryPage--"><ChevronLeft :size="20" /></button><span>{{ entryPage + 1 }} / {{ entryPages }}</span><button :disabled="entryPage + 1 >= entryPages" aria-label="Próximas cartas do deck" @click="entryPage++"><ChevronRight :size="20" /></button></nav>
        <footer class="deck-editor-footer"><button class="button secondary" :disabled="locked" @click="openAdd"><Plus :size="18" /> Adicionar cartas</button><button class="button primary" :disabled="locked || !dirty" @click="save"><LoaderCircle v-if="saving" :size="18" class="spinning" /><Check v-else :size="18" />{{ saving ? 'Salvando…' : 'Salvar deck' }}</button></footer>
      </section>
    </dialog>
    <dialog ref="options" class="deck-popup" aria-label="Opções do deck"><div><header><h2>Seu deck</h2><button class="deck-icon" aria-label="Fechar opções do deck" @click="options?.close()"><X :size="20" /></button></header><button class="button secondary" @click="editMetadata">Editar nome e descrição</button><button class="button secondary" @click="exportTxt"><ArrowUpFromLine :size="18" /> Exportar TXT</button><p class="account-hint">Use a estrela de uma carta para torná-la a capa.</p><button class="button secondary deck-delete" @click="askDelete"><Trash2 :size="18" /> Excluir deck</button></div></dialog>
    <dialog ref="metadata" class="deck-popup" aria-labelledby="deck-metadata-title"><form @submit.prevent="applyMetadata"><header><h2 id="deck-metadata-title">Sobre o deck</h2><button type="button" class="deck-icon" aria-label="Fechar edição do deck" @click="metadata?.close()"><X :size="20" /></button></header><label for="deck-name">Nome<input id="deck-name" v-model="nameDraft" maxlength="80" required /></label><label for="deck-description">Descrição<textarea id="deck-description" v-model="descriptionDraft" maxlength="2000" rows="3"></textarea></label><button class="button primary">Confirmar</button></form></dialog>
    <dialog ref="adding" class="deck-add-dialog" :class="{ compact }" aria-label="Adicionar cartas ao deck">
      <section>
        <header><h2>Adicionar cartas</h2><button class="deck-icon" aria-label="Fechar busca de cartas" @click="adding?.close()"><X :size="20" /></button></header>
        <nav class="binder-tabs" aria-label="Origem das cartas"><button :class="{ active: source === 'owned' }" @click="source = 'owned'">No fichário</button><button :class="{ active: source === 'search' }" @click="source = 'search'">Buscar carta</button></nav>
        <form class="deck-card-search" @submit.prevent="search"><label class="sr-only" for="deck-card-query">Nome da carta para o deck</label><input id="deck-card-query" v-model="query" placeholder="Nome em português ou inglês" maxlength="120" /><button v-if="source === 'search'" class="deck-icon" :disabled="searching || query.trim().length < 3" aria-label="Buscar carta para adicionar" type="submit"><LoaderCircle v-if="searching" :size="20" class="spinning" /><Search v-else :size="20" /></button></form>
        <p class="deck-search-message" role="status">{{ searchMessage || 'Ajuste a quantidade de cópias no deck.' }}</p>
        <div class="deck-search-results" :style="{ '--deck-search-rows': searchSize }">
          <article v-for="card in visibleSearch" :key="card.id" class="deck-search-card">
            <img v-if="image(card.id)" :src="image(card.id)" alt="" />
            <Layers v-else :size="30" />
            <div class="deck-search-info"><strong :title="card.printed_name ?? card.name">{{ card.printed_name ?? card.name }}</strong><small :title="card.type_line">{{ card.type_line }}</small><QuantityStepper :quantity="selectedQuantity(card)" :min="0" :max="999999" :disabled="locked" :label="`Quantidade de ${card.printed_name ?? card.name} no deck`" @change="selectQuantity(card, $event)" /></div>
          </article>
          <p v-if="!visibleSearch.length && source === 'owned'" class="account-hint">Nenhuma carta no fichário com esse nome. Use Buscar carta.</p>
        </div>
        <nav class="mobile-pagination" aria-label="Resultados da busca de cartas"><button :disabled="searchPage === 0" aria-label="Resultados anteriores" @click="searchPage--"><ChevronLeft :size="20" /></button><span>{{ searchPage + 1 }} / {{ searchPages }}</span><button :disabled="searchPage + 1 >= searchPages" aria-label="Próximos resultados" @click="searchPage++"><ChevronRight :size="20" /></button></nav>
      </section>
    </dialog>
    <dialog ref="confirmation" class="deck-popup" aria-labelledby="deck-confirm-title" @cancel.prevent="!saving && confirmation?.close()"><div><h2 id="deck-confirm-title">{{ confirmAction === 'delete' ? 'Excluir este deck?' : 'Sair sem salvar?' }}</h2><p>{{ confirmAction === 'delete' ? 'As cartas do seu fichário serão preservadas.' : 'As alterações feitas desde o último salvamento serão descartadas.' }}</p><button class="button secondary" :disabled="saving" @click="confirmation?.close()">Continuar editando</button><button class="button primary" :disabled="saving" @click="confirm">{{ confirmAction === 'delete' ? 'Excluir deck' : 'Descartar alterações' }}</button></div></dialog>
  </Teleport>
</template>
