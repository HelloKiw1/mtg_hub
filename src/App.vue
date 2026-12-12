<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { BookOpen, Camera, Check, ChevronDown, Diamond, ImagePlus, Info, ScanLine, Search, ShieldCheck, Sparkles, UserRound, X } from '@lucide/vue'
import type { Worker } from 'tesseract.js'
import type { MagicCard } from './types'
import type { CameraCapture } from './services/capture'
import CardDetails from './components/CardDetails.vue'
import CardBinder from './components/CardBinder.vue'
import LiveCamera from './components/LiveCamera.vue'
import CardCandidates from './components/CardCandidates.vue'
import { alignCardForOcr, cardOcrRegions, decodeImage, prepareOcr, prepareOcrField } from './services/image'
import { extractOcrNames, recognizeCardTitle } from './services/ocr'
import { extractCardClues, lookupCards, lookupCardsByClues, lookupCardsByIds, LookupError } from './services/scryfall'
import { compareCardImages } from './services/visualMatch'
import { BINDER_STORAGE_KEY, loadBinder, mergeBinder, parseBinder, serializeBinder, updateBinderQuantity } from './services/binder'
import type { BinderEntry, BinderQuantityMode } from './services/binder'
import AccountDialog from './components/AccountDialog.vue'
import { AccountError, accountRequest } from './services/account'
import type { AccountState, AccountUser } from './services/account'
import DeckLibrary from './components/DeckLibrary.vue'
import type { DeckSummary } from './services/decks'

const liveCamera = ref<InstanceType<typeof LiveCamera> | null>(null)
const upload = ref<HTMLInputElement | null>(null)
const manualSearch = ref<HTMLDetailsElement | null>(null)
const activePage = ref<'scanner' | 'binder'>('scanner')
const cameraActive = ref(false)
const cameraStarting = ref(false)
const mobileQuery = window.matchMedia('(max-width: 1024px)')
const mobileLayout = ref(mobileQuery.matches)
const cameraViewfinder = ref(false)
const mobileSearchOpen = ref(false)
const busy = ref(false)
const binderBusy = ref(false)
const status = ref('')
const progress = ref(0)
const error = ref('')
const identificationNotice = ref('')
const successMessage = ref('')
const captured = ref('')
const capturePair = shallowRef<CameraCapture | null>(null)
const manualName = ref('')
const recognizedText = ref('')
const visualMessage = ref('')
const binder = ref<BinderEntry[]>([])
const guestBinder = ref<BinderEntry[]>([])
const binderTab = ref<'cards' | 'decks'>('cards')
const decks = ref<DeckSummary[]>([])
const accountUser = ref<AccountUser | null>(null)
const accountOpen = ref(false)
const accountLoading = ref(true)
const accountNotice = ref('')
let collectionVersion = 0
let accountGeneration = 0
const selected = ref<MagicCard | null>(null)
const candidates = ref<MagicCard[]>([])
const cardQuantity = ref(1)
const saveDialogOpen = ref(false)
const saveQuantity = ref(1)
const importPreview = ref<BinderEntry[] | null>(null)
const hasScanned = ref(false)
const mobileCameraOpen = computed(() => mobileLayout.value && cameraViewfinder.value)
const hasMobileOutcome = computed(() => Boolean(captured.value || selected.value || busy.value || candidates.value.length))
function updateMobileLayout() { mobileLayout.value = mobileQuery.matches }
watch(mobileCameraOpen, (open) => { document.body.classList.toggle('mobile-camera-open', open) })
watch(mobileLayout, (mobile) => { document.body.classList.toggle('mobile-layout', mobile) }, { immediate: true })
watch(selected, (card) => { if (mobileLayout.value && card) liveCamera.value?.stop() })
watch(mobileLayout, (mobile) => { if (mobile && (busy.value || selected.value)) liveCamera.value?.stop() })
let worker: Worker | null = null
let workerLoading: Promise<Worker> | null = null
let controller: AbortController | null = null
let disposed = false
let operation = 0
let workerGeneration = 0
let lastCanvas: HTMLCanvasElement | null = null
let identificationNoticeTimer: ReturnType<typeof setTimeout> | null = null
const existingBinderEntry = computed(() => binder.value.find((entry) => entry.card.id === selected.value?.id) ?? null)
const futureBinderQuantity = computed(() => (existingBinderEntry.value?.quantity ?? 0) + saveQuantity.value)
const importCopyCount = computed(() => importPreview.value?.reduce((sum, entry) => sum + entry.quantity, 0) ?? 0)
const importExistingCount = computed(() => importPreview.value?.reduce(
  (sum, entry) => sum + (binder.value.find((saved) => saved.card.id === entry.card.id)?.quantity ?? 0),
  0,
) ?? 0)

async function getWorker(): Promise<Worker> {
  if (worker) return worker
  if (!workerLoading) {
    const generation = workerGeneration
    workerLoading = import('tesseract.js').then(({ createWorker }) => createWorker(['eng', 'por'], 1, {
      logger(message) {
        if (!busy.value) return
        if (message.status === 'recognizing text') progress.value = Math.round(message.progress * 100)
        else if (message.status.includes('loading')) status.value = 'Preparando a leitura da imagem…'
      },
    })).then(async (created) => {
      if (disposed || generation !== workerGeneration) { await created.terminate(); throw new Error('Leitura encerrada.') }
      worker = created
      return created
    }).catch((cause) => { if (generation === workerGeneration) workerLoading = null; throw cause })
  }
  return workerLoading
}

function beginLookup() {
  controller?.abort()
  clearIdentificationNoticeTimer()
  identificationNotice.value = ''
  const activeController = new AbortController()
  controller = activeController
  selected.value = null
  candidates.value = []
  error.value = ''
  successMessage.value = ''
  visualMessage.value = ''
  busy.value = true
  progress.value = 0
  return { signal: activeController.signal, id: ++operation, abort: () => activeController.abort() }
}

function clearIdentificationNoticeTimer() {
  if (identificationNoticeTimer !== null) clearTimeout(identificationNoticeTimer)
  identificationNoticeTimer = null
}

function showIdentificationNotice(message: string) {
  clearIdentificationNoticeTimer()
  identificationNotice.value = message
  identificationNoticeTimer = setTimeout(() => {
    identificationNotice.value = ''
    identificationNoticeTimer = null
  }, 3000)
}

function showCards(cards: MagicCard[]) {
  candidates.value = cards
  // A name lookup identifies the card, not its exact physical printing.
  selected.value = cards.find((card) => card.match === 'visual') ?? (cards.length === 1 ? cards[0]! : null)
  if (selected.value && manualSearch.value) manualSearch.value.open = false
}

function selectCandidate(card: MagicCard) {
  selected.value = card
  if (manualSearch.value) manualSearch.value.open = false
}

async function showMatches(cards: MagicCard[], canvas: HTMLCanvasElement | null, signal: AbortSignal) {
  if (cards.length < 2 || !canvas) { showCards(cards); return }
  status.value = 'Comparando a arte das possíveis correspondências…'
  const comparison = await compareCardImages(canvas, cards, signal)
  signal.throwIfAborted()
  if (!comparison.compared) {
    visualMessage.value = 'Não foi possível comparar visualmente esta captura; as opções abaixo não foram ordenadas pela imagem.'
  } else if (comparison.unavailable) {
    visualMessage.value = `Comparação visual parcial: ${comparison.compared} de ${cards.length} imagens disponíveis.`
  } else if (comparison.confident) {
    visualMessage.value = 'A primeira opção teve forte semelhança visual e foi selecionada. Confira a imagem para confirmar.'
  } else {
    visualMessage.value = 'Opções ordenadas pela semelhança visual. A comparação não foi conclusiva; confira as imagens.'
  }
  showCards(comparison.cards)
}

function goToBinder() {
  liveCamera.value?.stop()
  activePage.value = 'binder'
}

function goToScanner() {
  if (mobileLayout.value) resetScan()
  else activePage.value = 'scanner'
}

function resetScan() {
  if (busy.value) cancelLookup()
  liveCamera.value?.stop()
  activePage.value = 'scanner'
  selected.value = null
  candidates.value = []
  captured.value = ''
  capturePair.value = null
  lastCanvas = null
  recognizedText.value = ''
  manualName.value = ''
  visualMessage.value = ''
  error.value = ''
  hasScanned.value = false
  successMessage.value = ''
  if (manualSearch.value) manualSearch.value.open = false
}

function restartScan() {
  resetScan()
  void liveCamera.value?.start()
}

function openManualSearch() { if (manualSearch.value) manualSearch.value.open = true }

function showGuestBinder() {
  ++accountGeneration
  accountUser.value = null
  collectionVersion = 0
  binder.value = []
  decks.value = []
  binderTab.value = 'cards'
  importPreview.value = null
  saveDialogOpen.value = false
}

async function acceptAccount(state: AccountState, close = true) {
  const generation = ++accountGeneration
  accountLoading.value = true
  accountNotice.value = ''
  accountUser.value = state.user
  collectionVersion = state.collection.version
  decks.value = state.decks ?? []
  if (!state.user) { binder.value = []; accountLoading.value = false; return }
  // Store only identifiers, names and counts in SQLite; fetch public details from Scryfall.
  // Minimal records keep the collection readable even when Scryfall is unavailable.
  binder.value = state.collection.entries.map((entry) => ({ quantity: entry.quantity, card: {
    id: entry.id, name: entry.name, oracle_id: entry.oracleId, lang: 'en', set: '', set_name: '',
    collector_number: '', rarity: '', scryfall_uri: `https://scryfall.com/card/${entry.id}`,
  } }))
  try {
    if (binder.value.length) {
      const cards = await lookupCardsByIds(binder.value.map((entry) => entry.card.id), AbortSignal.timeout(15000))
      if (generation !== accountGeneration) return
      const byId = new Map(cards.map((card) => [card.id, card]))
      binder.value = binder.value.map((entry) => ({ ...entry, card: byId.get(entry.card.id) ?? entry.card }))
    }
  } catch {
    if (generation === accountGeneration) accountNotice.value = 'Sua coleção foi carregada. As imagens e os detalhes estão temporariamente indisponíveis.'
  } finally {
    if (generation === accountGeneration) { accountLoading.value = false; if (close) accountOpen.value = false }
  }
}

async function refreshAccount() {
  if (binderBusy.value || accountLoading.value) return
  accountLoading.value = true
  try { await acceptAccount(await accountRequest(), false) }
  catch (cause) { accountNotice.value = cause instanceof Error ? cause.message : 'Não foi possível atualizar a conta.' }
  finally { accountLoading.value = false }
}

function loggedOut() {
  showGuestBinder()
  accountOpen.value = false
  successMessage.value = 'Você saiu. O fichário da conta continua salvo no servidor.'
}

async function importGuestBinder() {
  if (!accountUser.value || !guestBinder.value.length || binderBusy.value || accountLoading.value) return
  if (await persistBinder(mergeBinder(binder.value, guestBinder.value))) {
    guestBinder.value = []
    try { window.localStorage.removeItem(BINDER_STORAGE_KEY); accountNotice.value = 'Transferência concluída. A cópia antiga do navegador foi removida.' }
    catch { accountNotice.value = 'Transferência concluída. O navegador impediu a remoção da cópia antiga.' }
  } else accountNotice.value = error.value
}

async function persistBinder(entries: BinderEntry[]): Promise<boolean> {
  if (binderBusy.value || accountLoading.value) return false
  if (!accountUser.value) { accountNotice.value = 'Entre para salvar seu fichário na conta.'; accountOpen.value = true; return false }
  const generation = accountGeneration
  binderBusy.value = true
  try {
    if (accountUser.value) {
      const state = await accountRequest('collection', { version: collectionVersion, entries: entries.map(({ card, quantity }) => ({
        id: card.id, name: card.name, oracleId: card.oracle_id, quantity,
      })) })
      if (generation !== accountGeneration) return false
      collectionVersion = state.collection.version
    }
    binder.value = entries
    return true
  } catch (cause) {
    if (cause instanceof AccountError && cause.status === 401) { showGuestBinder(); accountOpen.value = true }
    error.value = cause instanceof Error ? `Não foi possível salvar o fichário: ${cause.message}` : 'Não foi possível salvar o fichário neste navegador.'
    if (cause instanceof AccountError && cause.status === 409) {
      accountNotice.value = cause.message
      accountOpen.value = true
    }
    return false
  } finally { binderBusy.value = false }
}

function updateCardQuantity(quantity: number) {
  cardQuantity.value = Number.isSafeInteger(quantity) ? Math.max(1, quantity) : 1
}

function openSaveDialog() {
  if (!selected.value) return
  if (!accountUser.value) { accountNotice.value = 'Entre ou crie uma conta para salvar esta carta.'; accountOpen.value = true; return }
  saveQuantity.value = cardQuantity.value
  saveDialogOpen.value = true
}

function editSaveQuantity(event: Event) {
  const input = event.target as HTMLInputElement
  const value = Number(input.value)
  saveQuantity.value = value
  if (Number.isSafeInteger(value) && value >= 1) {
    cardQuantity.value = value
  }
}

async function saveSelectedCard(mode: BinderQuantityMode) {
  if (!selected.value || !Number.isSafeInteger(saveQuantity.value) || saveQuantity.value < 1) return
  try {
    const { match: _match, visualSimilarity: _visualSimilarity, ...card } = selected.value
    const updated = updateBinderQuantity(binder.value, card, saveQuantity.value, mode)
    if (!await persistBinder(updated)) return
    const total = updated.find((entry) => entry.card.id === card.id)!.quantity
    successMessage.value = `${card.printed_name ?? card.name} salvo no Fichário (${total} ${total === 1 ? 'cópia' : 'cópias'}).`
    saveDialogOpen.value = false
    activePage.value = 'scanner'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível salvar esta carta no fichário.'
  }
}

async function changeBinderQuantity(id: string, quantity: number) {
  const entry = binder.value.find((item) => item.card.id === id)
  if (!entry || !Number.isSafeInteger(quantity) || quantity < 1) return
  try {
    await persistBinder(updateBinderQuantity(binder.value, entry.card, quantity, 'set'))
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível atualizar a quantidade.'
  }
}

function exportBinder() {
  if (!accountUser.value) { accountOpen.value = true; return }
  try {
    const url = URL.createObjectURL(new Blob([serializeBinder(binder.value)], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'mtg-hub-fichario.txt'
    link.click()
    URL.revokeObjectURL(url)
  } catch (cause) {
    error.value = cause instanceof Error ? `Não foi possível exportar o fichário: ${cause.message}` : 'Não foi possível exportar o fichário.'
  }
}

async function prepareBinderImport(file: File) {
  if (!accountUser.value) { accountOpen.value = true; return }
  binderBusy.value = true
  error.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('O arquivo deve ter até 2 MB.')
    const records = parseBinder(await file.text())
    const cards = await lookupCardsByIds(records.map((record) => record.id), new AbortController().signal)
    const byId = new Map(cards.map((card) => [card.id, card]))
    importPreview.value = records.map((record) => {
      const card = byId.get(record.id)
      if (!card || card.name !== record.name) throw new Error(`O nome no arquivo não corresponde ao ID Scryfall de “${record.name}”.`)
      return { card, quantity: record.quantity }
    })
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível importar o arquivo do fichário.'
  } finally {
    binderBusy.value = false
  }
}

async function applyBinderImport(mode: 'merge' | 'replace') {
  if (!importPreview.value) return
  try {
    const updated = mode === 'merge' ? mergeBinder(binder.value, importPreview.value) : importPreview.value
    if (!await persistBinder(updated)) return
    successMessage.value = `Fichário importado: ${updated.length} cartas e ${updated.reduce((sum, entry) => sum + entry.quantity, 0)} cópias.`
    importPreview.value = null
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível aplicar a importação.'
  }
}

async function identify(canvas: HTMLCanvasElement) {
  const { signal, id, abort } = beginLookup()
  hasScanned.value = true
  cardQuantity.value = 1
  recognizedText.value = ''
  manualName.value = ''
  status.value = 'Preparando a leitura da imagem…'
  const timeout = setTimeout(() => {
    abort()
    if (operation === id) { cancelLookup(); error.value = 'A leitura demorou demais. Tente novamente ou busque pelo nome.' }
  }, 90000)
  try {
    const engine = await getWorker()
    signal.throwIfAborted()
    status.value = 'Alinhando a carta para leitura…'
    const ocrCanvas = await alignCardForOcr(canvas)
    signal.throwIfAborted()
    const { PSM } = await import('tesseract.js')
    const regions = cardOcrRegions(ocrCanvas.width, ocrCanvas.height)
    const tried = new Set<string>()
    let approximateCards: MagicCard[] = []
    const recognizedFields: string[] = []
    const searchNames = async (text: string, confidence: number) => {
      if (confidence < 30) return false
      const names = extractOcrNames(text)
      if (names[0] && !manualName.value) manualName.value = names[0]
      status.value = 'Procurando pelo nome no Scryfall…'
      for (const name of names) {
        if (tried.has(name)) continue
        tried.add(name)
        const cards = await lookupCards(name, signal)
        signal.throwIfAborted()
        if (cards.length && !cards.every((card) => card.match === 'approximate')) {
          await showMatches(cards, canvas, signal)
          return true
        }
        if (cards.length && !approximateCards.length) approximateCards = cards
      }
      return false
    }

    status.value = 'Lendo nome, custo, tipo e regras…'
    status.value = 'Lendo o título com ajustes de contraste e iluminação…'
    const titleReadings = await recognizeCardTitle(engine, ocrCanvas, signal)
    recognizedFields.push(...titleReadings.map((reading) => reading.text))
    recognizedText.value = [...new Set(recognizedFields.filter(Boolean))].join('\n')
    for (const reading of titleReadings) {
      if (await searchNames(reading.text, reading.confidence)) return
    }

    const fieldPasses = [
      { field: 'mana', mode: PSM.SINGLE_LINE },
      { field: 'type', mode: PSM.SINGLE_LINE },
      { field: 'rules', mode: PSM.AUTO },
      { field: 'stats', mode: PSM.SINGLE_LINE },
    ] as const
    for (const pass of fieldPasses) {
      const region = regions.find((item) => item.field === pass.field)!
      await engine.setParameters({ tessedit_pageseg_mode: pass.mode })
      const result = await engine.recognize(prepareOcrField(ocrCanvas, region))
      signal.throwIfAborted()
      const text = result.data.text.trim()
      if (text) recognizedFields.push(text)
      recognizedText.value = recognizedFields.filter(Boolean).join('\n')
    }

    let clues = extractCardClues(recognizedText.value)
    if (clues.types.length || clues.manaCost || clues.rulesTerms.length >= 2) {
      status.value = 'Comparando custo, tipo e texto da carta…'
      const cards = await lookupCardsByClues(clues, signal)
      signal.throwIfAborted()
      if (cards.length) { await showMatches(cards, canvas, signal); return }
    }

    status.value = 'Tentando ler a carta inteira…'
    await engine.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
    const fullResult = await engine.recognize(prepareOcr(ocrCanvas, false))
    signal.throwIfAborted()
    const fullText = fullResult.data.text.trim()
    if (fullText) {
      recognizedFields.push(fullText)
      recognizedText.value = recognizedFields.filter(Boolean).join('\n')
      if (await searchNames(fullText, fullResult.data.confidence)) return

      clues = extractCardClues(recognizedText.value)
      if (clues.types.length || clues.manaCost || clues.rulesTerms.length >= 2) {
        status.value = 'Comparando custo, tipo e texto da carta…'
        const cards = await lookupCardsByClues(clues, signal)
        signal.throwIfAborted()
        if (cards.length) { await showMatches(cards, canvas, signal); return }
      }
    }
    if (approximateCards.length) { showCards(approximateCards); return }
    showIdentificationNotice('Não consegui identificar a carta. Tente outra foto com o nome nítido ou corrija o nome abaixo.')
  } catch (cause) {
    if (operation !== id || disposed) return
    if (signal.aborted) error.value = 'A leitura foi interrompida. Você pode tentar novamente ou buscar pelo nome.'
    else error.value = cause instanceof LookupError ? cause.message : 'Não foi possível ler a imagem. Confira sua conexão e tente novamente, ou digite o nome da carta.'
  } finally {
    clearTimeout(timeout)
    if (id === operation) { busy.value = false; status.value = '' }
  }
}

function handleLiveCapture(canvas: HTMLCanvasElement, total: HTMLCanvasElement) {
  if (busy.value || mobileLayout.value && selected.value) return
  capturePair.value = { total, card: canvas }
  lastCanvas = canvas
  captured.value = canvas.toDataURL('image/jpeg', 0.9)
  // A mobile scan owns one snapshot. Release hardware and the detector before OCR.
  if (mobileLayout.value) liveCamera.value?.stop()
  void identify(canvas)
}

function acceptImage(canvas: HTMLCanvasElement) {
  capturePair.value = null
  liveCamera.value?.stop()
  lastCanvas = canvas
  captured.value = canvas.toDataURL('image/jpeg', 0.9)
  void identify(canvas)
}

onMounted(async () => {
  mobileQuery.addEventListener('change', updateMobileLayout)
  try { guestBinder.value = loadBinder(window.localStorage) }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível carregar o fichário salvo.' }
  try { const state = await accountRequest(); if (state.user) await acceptAccount(state, false) }
  catch { /* A guest can keep scanning while the account server is unavailable. */ }
  finally { accountLoading.value = false }
})

async function handleUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  liveCamera.value?.stop()
  error.value = ''
  busy.value = true
  status.value = 'Abrindo imagem…'
  try { acceptImage(await decodeImage(file)) }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível abrir a imagem.'; busy.value = false; status.value = '' }
}

async function searchByName() {
  if (busy.value || manualName.value.trim().length < 3) return
  liveCamera.value?.stop()
  const { signal, id, abort } = beginLookup()
  status.value = 'Procurando no Scryfall…'
  const timeout = setTimeout(abort, 20000)
  try {
    const cards = await lookupCards(manualName.value, signal)
    signal.throwIfAborted()
    await showMatches(cards, lastCanvas, signal)
    if (!cards.length) error.value = 'Nenhuma carta encontrada com esse nome. Confira a escrita em português ou inglês.'
  } catch (cause) {
    if (id === operation) error.value = signal.aborted ? 'A consulta demorou demais. Tente novamente.' : cause instanceof Error ? cause.message : 'A consulta falhou.'
  } finally { clearTimeout(timeout); if (id === operation) { busy.value = false; status.value = '' } }
}

function cancelLookup() {
  ++operation
  liveCamera.value?.pause()
  ++workerGeneration
  controller?.abort()
  busy.value = false
  status.value = ''
  // Terminate the running OCR so a new scan never queues behind a cancelled scan.
  const pending = workerLoading
  worker = null
  workerLoading = null
  if (pending) void pending.then((engine) => engine.terminate()).catch(() => {})
}

onBeforeUnmount(() => {
  mobileQuery.removeEventListener('change', updateMobileLayout)
  document.body.classList.remove('mobile-camera-open')
  document.body.classList.remove('mobile-layout')
  disposed = true
  clearIdentificationNoticeTimer()
  cancelLookup()
  liveCamera.value?.stop()
})
</script>

<template>
  <div class="app-shell" :class="{ 'scanner-active': activePage === 'scanner', 'mobile-app': mobileLayout, 'mobile-scanner': mobileLayout && activePage === 'scanner', 'mobile-result': mobileLayout && hasMobileOutcome, 'mobile-viewfinder': mobileCameraOpen, 'mobile-choosing': mobileLayout && !selected && candidates.length > 1 }">
    <header v-show="!mobileCameraOpen && (!mobileLayout || !hasMobileOutcome || activePage === 'binder')" class="site-header">
      <a href="/" class="brand" aria-label="mtg.hub, início"><span class="brand-symbol"><Diamond :size="25" :stroke-width="1.5" /></span><span>mtg<span class="brand-dot">.</span>hub</span></a>
      <div class="header-divider"></div>
      <div class="current-section"><ScanLine v-if="activePage === 'scanner'" :size="16" /><BookOpen v-else :size="16" />{{ activePage === 'scanner' ? 'Scanner' : 'Fichário' }}</div>
      <button v-if="!mobileLayout" class="header-nav" @click="activePage === 'scanner' ? goToBinder() : goToScanner()">{{ activePage === 'scanner' ? 'Fichário' : 'Voltar ao scanner' }}</button>
      <button class="account-trigger" :disabled="binderBusy || accountLoading" :aria-label="accountUser ? `Conta de ${accountUser.username}` : 'Entrar ou criar conta'" @click="accountOpen = true"><UserRound :size="19" /><span>{{ accountUser ? accountUser.username : 'Entrar' }}</span></button>
      <span class="version-label">PRIMEIRO CAPÍTULO <span>v0.1</span></span>
    </header>

    <main>
      <div v-if="error" v-show="!mobileCameraOpen && (!mobileLayout || candidates.length < 2)" class="error-message" role="alert"><Info :size="19" /><p>{{ error }}</p><button aria-label="Fechar aviso" @click="error = ''"><X :size="17" /></button></div>
      <div v-if="successMessage" v-show="!mobileCameraOpen" class="success-message" role="status"><Check :size="17" /><p>{{ successMessage }}</p><button aria-label="Fechar aviso" @click="successMessage = ''"><X :size="17" /></button></div>

      <template v-if="activePage === 'scanner'">
        <section v-show="!mobileLayout" class="page-intro">
          <div><div class="eyebrow"><span></span> SEU PRÓXIMO ACHADO COMEÇA AQUI</div><h1>Conheça cada carta<span>.</span></h1><p>Aponte a câmera. Descubra os detalhes. Simples assim.</p></div>
          <span class="source-pill"><span class="source-orbit"></span> Catálogo Scryfall</span>
        </section>
        <h1 v-if="mobileLayout && !cameraViewfinder && !hasMobileOutcome" class="mobile-scanner-title">Escanear carta</h1>

        <div class="workspace-grid">
          <section v-show="!mobileLayout || cameraViewfinder || !hasMobileOutcome" class="scanner-panel" aria-label="Scanner de cartas">
            <div v-if="!mobileLayout" class="panel-heading"><div class="heading-with-icon"><ScanLine :size="18" /><h2 id="scanner-title">Scanner de cartas</h2></div><span class="small-badge">Uma carta por vez</span></div>

            <LiveCamera ref="liveCamera" :busy="busy" :immersive="mobileLayout" :result-name="selected?.printed_name ?? selected?.name ?? ''" @capture="handleLiveCapture" @active="cameraActive = $event" @starting="cameraStarting = $event" @viewfinder="cameraViewfinder = $event" @error="error = $event" @cancel="cancelLookup">
              <template #home-actions><button class="button secondary home-upload-button" :disabled="busy || cameraStarting" @click="upload?.click()"><ImagePlus :size="17" /> Enviar foto</button></template>
            </LiveCamera>

            <div v-if="!mobileLayout" v-show="!mobileCameraOpen" class="scanner-controls">
              <div v-if="!mobileLayout" class="automatic-mode" :class="{ enabled: cameraActive }"><ScanLine :size="21" /><div><strong>{{ cameraActive ? 'Detecção automática ativada' : 'Leitura automática pela câmera' }}</strong><p v-if="busy && captured">Captura salva. Você já pode retirar a carta da câmera.</p><p v-else-if="!cameraActive">O contorno acompanha a carta e a captura começa sozinha.</p></div></div>
              <div class="secondary-actions"><button class="button secondary" :disabled="busy || cameraStarting" @click="upload?.click()"><ImagePlus :size="17" /> Enviar foto</button><span v-if="!cameraActive" class="upload-formats">JPG, PNG ou WebP · até 15 MB</span></div>
            </div>
            <input ref="upload" class="sr-only" type="file" accept="image/*" aria-label="Enviar foto de uma carta" @change="handleUpload" />

            <div v-if="!mobileLayout" class="capture-tip"><Info :size="17" /><p>Uma boa luz faz toda a diferença. Deixe o nome visível e evite reflexos no plástico.</p></div>
          </section>

          <CardDetails v-show="!mobileLayout || !cameraViewfinder && hasMobileOutcome && !(candidates.length > 1 && !selected && !busy)" :compact="mobileLayout" :card="selected" :captured="captured" :capture-pair="capturePair" :busy="busy" :status="status" :progress="progress" :error="error" :has-candidates="candidates.length > 1" :can-retry="Boolean(lastCanvas)" :quantity="cardQuantity" @retry="lastCanvas && identify(lastCanvas)" @restart-camera="restartScan" @cancel="cancelLookup" @quantity-change="updateCardQuantity" @save-to-binder="openSaveDialog" @back="resetScan" @go-binder="goToBinder" />
        </div>

        <CardCandidates v-if="mobileLayout && candidates.length > 1 && !selected && !cameraViewfinder && !busy" :cards="candidates" @select="selectCandidate" @scan="restartScan" @search="openManualSearch" @back="resetScan" />
        <section v-else-if="!mobileLayout && candidates.length > 1" class="candidate-panel" aria-labelledby="candidate-title"><h2 id="candidate-title">Qual destas é a sua carta?</h2><p>{{ visualMessage || (candidates[0]?.match === 'clue' ? 'Comparamos as pistas visíveis da carta. Escolha a correspondência correta.' : 'O nome lido corresponde a mais de uma carta. Escolha para ver os detalhes.') }}</p><div class="candidate-list"><button v-for="card in candidates" :key="card.id" :class="{ active: selected?.id === card.id }" @click="selectCandidate(card)"><Check v-if="selected?.id === card.id" :size="16" /><span>{{ card.printed_name ?? card.name }}</span><small v-if="card.visualSimilarity !== undefined">{{ Math.round(card.visualSimilarity * 100) }}% visual</small></button></div></section>

        <details v-show="!mobileLayout || !cameraViewfinder && !selected && !busy" ref="manualSearch" class="manual-search" :class="{ 'mobile-search-open': mobileLayout && mobileSearchOpen }" :role="mobileLayout && mobileSearchOpen ? 'dialog' : undefined" :aria-modal="mobileLayout && mobileSearchOpen ? true : undefined" :open="!mobileLayout && hasScanned && !selected && !busy || undefined" @toggle="mobileSearchOpen = manualSearch?.open ?? false" @keydown.esc.stop="manualSearch && (manualSearch.open = false)">
          <summary><span><Search :size="17" /> {{ mobileLayout ? 'Buscar pelo nome' : 'Quer procurar pelo nome?' }}</span><X v-if="mobileLayout && mobileSearchOpen" :size="20" /><ChevronDown v-else :size="17" /></summary>
          <form @submit.prevent="searchByName"><label for="card-name">Nome da carta em português ou inglês</label><div class="search-row"><input id="card-name" v-model="manualName" maxlength="120" placeholder="Ex.: Raio ou Lightning Bolt" autocomplete="off" :disabled="busy" /><button class="button secondary" :disabled="busy || manualName.trim().length < 3"><Search :size="17" /> Buscar carta</button></div><p>Útil para conferir uma leitura ou quando a câmera não estiver disponível.</p></form>
          <details v-if="recognizedText" class="ocr-text"><summary>Ver texto lido da imagem</summary><pre>{{ recognizedText }}</pre><button v-if="lastCanvas" class="button secondary" :disabled="busy" @click="identify(lastCanvas)">Tentar ler novamente</button></details>
        </details>

        <div v-if="!mobileLayout" class="how-it-works"><div><span class="step-icon"><Camera :size="19" /></span><div><h3>Mostre sua carta</h3><p>O contorno aparece automaticamente.</p></div></div><div><span class="step-icon"><ScanLine :size="19" /></span><div><h3>Segure por um instante</h3><p>A leitura começa sem precisar clicar.</p></div></div><div><span class="step-icon"><Sparkles :size="19" /></span><div><h3>Explore os detalhes</h3><p>Imagem, habilidades e formatos.</p></div></div></div>
      </template>
      <section v-else class="binder-hub">
        <div v-if="!accountUser" class="binder-login">
          <BookOpen :size="36" /><h1>Seu fichário, sua conta</h1><p>Entre para guardar suas cartas e montar seus decks.</p>
          <p v-if="guestBinder.length" class="account-hint">Há cartas antigas neste aparelho. Após entrar, você poderá transferi-las para sua conta.</p>
          <button class="button primary" :disabled="accountLoading" @click="accountOpen = true">{{ accountLoading ? 'Carregando…' : 'Entrar ou criar conta' }}</button>
        </div>
        <template v-else>
        <nav class="binder-tabs" aria-label="Áreas do fichário"><button :class="{ active: binderTab === 'cards' }" :aria-current="binderTab === 'cards' ? 'page' : undefined" @click="binderTab = 'cards'">Minhas cartas <span>{{ binder.length }}</span></button><button :class="{ active: binderTab === 'decks' }" :aria-current="binderTab === 'decks' ? 'page' : undefined" @click="binderTab = 'decks'">Decks <span>{{ decks.length }}</span></button></nav>
        <CardBinder v-if="binderTab === 'cards'" :key="accountUser.id" :entries="binder" :compact="mobileLayout" :busy="binderBusy || accountLoading" @import-file="prepareBinderImport" @export-file="exportBinder" @quantity-change="changeBinderQuantity" @go-scanner="goToScanner" />
        <DeckLibrary v-else :key="accountUser.id" :decks="decks" :collection="binder" :compact="mobileLayout" :busy="accountLoading || binderBusy" @updated="decks = $event" @session-expired="showGuestBinder(); accountOpen = true" />
        </template>
      </section>
    </main>
    <nav v-if="mobileLayout && !mobileCameraOpen && (activePage === 'binder' || !hasMobileOutcome)" class="mobile-tabbar" aria-label="Navegação principal"><button :class="{ active: activePage === 'scanner' }" :aria-current="activePage === 'scanner' ? 'page' : undefined" @click="goToScanner"><ScanLine :size="21" /><span>Scanner</span></button><button :class="{ active: activePage === 'binder' }" :aria-current="activePage === 'binder' ? 'page' : undefined" @click="goToBinder"><BookOpen :size="21" /><span>Fichário</span></button></nav>

    <footer v-if="!mobileLayout"><span class="footer-brand">mtg<span>.</span>hub</span><p>Feito para quem tem sempre mais uma carta para descobrir.</p><span class="privacy-note"><ShieldCheck :size="15" /> A foto é processada no seu navegador.</span></footer>

    <AccountDialog v-if="accountOpen" :user="accountUser" :loading="accountLoading || binderBusy" :guest-count="guestBinder.length" :notice="accountNotice" @close="accountOpen = false" @authenticated="acceptAccount" @logged-out="loggedOut" @import-guest="importGuestBinder" @refresh="refreshAccount" />
    <Teleport to="body">
      <div v-if="saveDialogOpen && selected" class="app-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="save-dialog-title" @click.self="saveDialogOpen = false" @keydown.esc.stop="saveDialogOpen = false">
        <section class="app-modal">
          <button class="app-modal-close" aria-label="Fechar" @click="saveDialogOpen = false"><X :size="20" /></button>
          <p class="eyebrow"><span></span> FICHÁRIO</p>
          <h2 id="save-dialog-title">Salvar {{ selected.printed_name ?? selected.name }}</h2>
          <label for="save-quantity">Quantas cópias desta carta você tem?</label>
          <input id="save-quantity" :disabled="binderBusy || accountLoading" type="number" min="1" step="1" :value="saveQuantity || ''" @input="editSaveQuantity" />
          <p v-if="existingBinderEntry" class="modal-quantity-note">Você já tem {{ existingBinderEntry.quantity }} {{ existingBinderEntry.quantity === 1 ? 'cópia' : 'cópias' }} registrada(s). Se adicionar {{ saveQuantity }}, ficará com {{ futureBinderQuantity }}.</p>
          <div class="app-modal-actions">
            <button class="button secondary" @click="saveDialogOpen = false">Cancelar</button>
            <template v-if="existingBinderEntry">
              <button class="button secondary" :disabled="binderBusy || accountLoading || !Number.isSafeInteger(saveQuantity) || saveQuantity < 1" @click="saveSelectedCard('set')">Definir como {{ saveQuantity }}</button>
              <button class="button primary" :disabled="binderBusy || accountLoading || !Number.isSafeInteger(saveQuantity) || saveQuantity < 1" @click="saveSelectedCard('add')">Adicionar {{ saveQuantity }} (total {{ futureBinderQuantity }})</button>
            </template>
            <button v-else class="button primary" :disabled="binderBusy || accountLoading || !Number.isSafeInteger(saveQuantity) || saveQuantity < 1" @click="saveSelectedCard('set')">Salvar {{ saveQuantity }} no Fichário</button>
          </div>
        </section>
      </div>

      <div v-if="importPreview" class="app-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="import-dialog-title" @click.self="importPreview = null" @keydown.esc.stop="importPreview = null">
        <section class="app-modal">
          <button class="app-modal-close" aria-label="Fechar" @click="importPreview = null"><X :size="20" /></button>
          <p class="eyebrow"><span></span> IMPORTAÇÃO</p>
          <h2 id="import-dialog-title">Importar fichário?</h2>
          <p class="modal-quantity-note">O arquivo contém {{ importPreview.length }} cartas e {{ importCopyCount }} cópias. {{ importExistingCount ? `Já existem ${importExistingCount} cópias dessas cartas neste fichário.` : 'Nenhuma carta do arquivo está salva neste fichário.' }}</p>
          <div class="app-modal-actions">
            <button class="button secondary" @click="importPreview = null">Cancelar</button>
            <button class="button secondary" :disabled="binderBusy || accountLoading" @click="applyBinderImport('replace')">Substituir fichário</button>
            <button class="button primary" :disabled="binderBusy || accountLoading" @click="applyBinderImport('merge')">Somar quantidades</button>
          </div>
        </section>
      </div>
    </Teleport>
    <Transition name="identification-notice">
      <div v-if="identificationNotice && !mobileCameraOpen" class="identification-notice" role="status" aria-live="polite">
        <Info :size="16" />
        <span>{{ identificationNotice }}</span>
      </div>
    </Transition>
  </div>
</template>

