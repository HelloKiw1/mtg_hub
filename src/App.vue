<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Camera, Check, ChevronDown, Diamond, ImagePlus, Info, ScanLine, Search, ShieldCheck, Sparkles, X } from '@lucide/vue'
import type { Worker } from 'tesseract.js'
import type { MagicCard } from './types'
import CardDetails from './components/CardDetails.vue'
import LiveCamera from './components/LiveCamera.vue'
import { decodeImage, prepareOcr } from './services/image'
import { extractCardClues, extractNames, lookupCards, lookupCardsByClues, LookupError } from './services/scryfall'
import { compareCardImages } from './services/visualMatch'

const liveCamera = ref<InstanceType<typeof LiveCamera> | null>(null)
const upload = ref<HTMLInputElement | null>(null)
const cameraActive = ref(false)
const cameraStarting = ref(false)
const busy = ref(false)
const status = ref('')
const progress = ref(0)
const error = ref('')
const captured = ref('')
const manualName = ref('')
const recognizedText = ref('')
const visualMessage = ref('')
const selected = ref<MagicCard | null>(null)
const candidates = ref<MagicCard[]>([])
const hasScanned = ref(false)
let worker: Worker | null = null
let workerLoading: Promise<Worker> | null = null
let controller: AbortController | null = null
let disposed = false
let operation = 0
let workerGeneration = 0
let lastCanvas: HTMLCanvasElement | null = null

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
  const activeController = new AbortController()
  controller = activeController
  selected.value = null
  candidates.value = []
  error.value = ''
  visualMessage.value = ''
  busy.value = true
  progress.value = 0
  return { signal: activeController.signal, id: ++operation, abort: () => activeController.abort() }
}

function showCards(cards: MagicCard[]) {
  candidates.value = cards
  // A name lookup identifies the card, not its exact physical printing.
  selected.value = cards.find((card) => card.match === 'visual') ?? (cards.length === 1 ? cards[0]! : null)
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

async function identify(canvas: HTMLCanvasElement) {
  const { signal, id, abort } = beginLookup()
  hasScanned.value = true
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
    const ratio = canvas.width / canvas.height
    const passes = ratio > 0.6 && ratio < 0.85 ? [true, false] : [false]
    const tried = new Set<string>()
    let approximateCards: MagicCard[] = []
    for (const titleOnly of passes) {
      status.value = 'Lendo o nome da carta…'
      const { PSM } = await import('tesseract.js')
      await engine.setParameters({ tessedit_pageseg_mode: titleOnly ? PSM.SINGLE_LINE : PSM.AUTO })
      const result = await engine.recognize(prepareOcr(canvas, titleOnly))
      signal.throwIfAborted()
      recognizedText.value = result.data.text.trim()
      if (result.data.confidence >= 45) {
        const names = extractNames(result.data.text)
        if (names[0]) manualName.value = names[0]
        status.value = 'Procurando pelo nome no Scryfall…'
        for (const name of names) {
          if (tried.has(name)) continue
          tried.add(name)
          const cards = await lookupCards(name, signal)
          signal.throwIfAborted()
          if (cards.length && !cards.every((card) => card.match === 'approximate')) { await showMatches(cards, canvas, signal); return }
          if (cards.length) approximateCards = cards
        }
      }
    }
    const clues = extractCardClues(recognizedText.value)
    if (clues.types.length || clues.manaCost || clues.rulesTerms.length >= 2) {
      status.value = 'Comparando custo, tipo e texto da carta…'
      const cards = await lookupCardsByClues(clues, signal)
      signal.throwIfAborted()
      if (cards.length) { await showMatches(cards, canvas, signal); return }
    }
    if (approximateCards.length) { showCards(approximateCards); return }
    error.value = 'Não consegui identificar a carta. Tente outra foto com o nome nítido ou corrija o nome abaixo.'
  } catch (cause) {
    if (operation !== id || disposed) return
    if (signal.aborted) error.value = 'A leitura foi interrompida. Você pode tentar novamente ou buscar pelo nome.'
    else error.value = cause instanceof LookupError ? cause.message : 'Não foi possível ler a imagem. Confira sua conexão e tente novamente, ou digite o nome da carta.'
  } finally {
    clearTimeout(timeout)
    if (id === operation) { busy.value = false; status.value = '' }
  }
}

function handleLiveCapture(canvas: HTMLCanvasElement) {
  lastCanvas = canvas
  captured.value = canvas.toDataURL('image/jpeg', 0.9)
  void identify(canvas)
}

function acceptImage(canvas: HTMLCanvasElement) {
  liveCamera.value?.stop()
  lastCanvas = canvas
  captured.value = canvas.toDataURL('image/jpeg', 0.9)
  void identify(canvas)
}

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
  disposed = true
  cancelLookup()
  liveCamera.value?.stop()
})
</script>

<template>
  <div class="app-shell">
    <header class="site-header">
      <a href="/" class="brand" aria-label="mtg.hub, início"><span class="brand-symbol"><Diamond :size="25" :stroke-width="1.5" /></span><span>mtg<span class="brand-dot">.</span>hub</span></a>
      <div class="header-divider"></div>
      <div class="current-section"><ScanLine :size="16" /> Scanner</div>
      <span class="version-label">PRIMEIRO CAPÍTULO <span>v0.1</span></span>
    </header>

    <main>
      <section class="page-intro">
        <div><div class="eyebrow"><span></span> SEU PRÓXIMO ACHADO COMEÇA AQUI</div><h1>Conheça cada carta<span>.</span></h1><p>Aponte a câmera. Descubra os detalhes. Simples assim.</p></div>
        <span class="source-pill"><span class="source-orbit"></span> Catálogo Scryfall</span>
      </section>

      <div class="workspace-grid">
        <section class="scanner-panel" aria-labelledby="scanner-title">
          <div class="panel-heading"><div class="heading-with-icon"><ScanLine :size="18" /><h2 id="scanner-title">Scanner de cartas</h2></div><span class="small-badge">Uma carta por vez</span></div>

          <LiveCamera ref="liveCamera" :busy="busy" :result-name="selected?.printed_name ?? selected?.name ?? ''" @capture="handleLiveCapture" @active="cameraActive = $event" @starting="cameraStarting = $event" @error="error = $event" />

          <div class="scanner-controls">
            <div class="automatic-mode" :class="{ enabled: cameraActive }"><ScanLine :size="21" /><div><strong>{{ cameraActive ? 'Detecção automática ativada' : 'Leitura automática pela câmera' }}</strong><p>{{ busy && captured ? 'Captura salva. Você já pode retirar a carta da câmera.' : cameraActive ? 'Mostre a carta e mantenha-a firme. Não precisa clicar.' : 'O contorno acompanha a carta e a captura começa sozinha.' }}</p></div></div>
            <div class="secondary-actions"><button class="button secondary" :disabled="busy || cameraStarting" @click="upload?.click()"><ImagePlus :size="17" /> Enviar foto</button><span v-if="!cameraActive" class="upload-formats">JPG, PNG ou WebP · até 15 MB</span></div>
            <input ref="upload" class="sr-only" type="file" accept="image/*" aria-label="Enviar foto de uma carta" @change="handleUpload" />
          </div>

          <div class="capture-tip"><Info :size="17" /><p>Uma boa luz faz toda a diferença. Deixe o nome visível e evite reflexos no plástico.</p></div>
        </section>

        <CardDetails :card="selected" :captured="captured" :busy="busy" :status="status" :progress="progress" :error="error" :has-candidates="candidates.length > 1" :can-retry="Boolean(lastCanvas)" @retry="lastCanvas && identify(lastCanvas)" @cancel="cancelLookup" />
      </div>

      <div v-if="error" class="error-message" role="alert"><Info :size="19" /><p>{{ error }}</p><button aria-label="Fechar aviso" @click="error = ''"><X :size="17" /></button></div>

      <section v-if="candidates.length > 1" class="candidate-panel" aria-labelledby="candidate-title"><h2 id="candidate-title">Qual destas é a sua carta?</h2><p>{{ visualMessage || (candidates[0]?.match === 'clue' ? 'Comparamos as pistas visíveis da carta. Escolha a correspondência correta.' : 'O nome lido corresponde a mais de uma carta. Escolha para ver os detalhes.') }}</p><div class="candidate-list"><button v-for="card in candidates" :key="card.id" :class="{ active: selected?.id === card.id }" @click="selected = card"><Check v-if="selected?.id === card.id" :size="16" /><span>{{ card.printed_name ?? card.name }}</span><small v-if="card.visualSimilarity !== undefined">{{ Math.round(card.visualSimilarity * 100) }}% visual</small></button></div></section>

      <details class="manual-search" :open="hasScanned && !selected && !busy || undefined">
        <summary><span><Search :size="17" /> Quer procurar pelo nome?</span><ChevronDown :size="17" /></summary>
        <form @submit.prevent="searchByName"><label for="card-name">Nome da carta em português ou inglês</label><div class="search-row"><input id="card-name" v-model="manualName" maxlength="120" placeholder="Ex.: Raio ou Lightning Bolt" autocomplete="off" :disabled="busy" /><button class="button secondary" :disabled="busy || manualName.trim().length < 3"><Search :size="17" /> Buscar carta</button></div><p>Útil para conferir uma leitura ou quando a câmera não estiver disponível.</p></form>
        <details v-if="recognizedText" class="ocr-text"><summary>Ver texto lido da imagem</summary><pre>{{ recognizedText }}</pre><button v-if="lastCanvas" class="button secondary" :disabled="busy" @click="identify(lastCanvas)">Tentar ler novamente</button></details>
      </details>

      <div class="how-it-works"><div><span class="step-icon"><Camera :size="19" /></span><div><h3>Mostre sua carta</h3><p>O contorno aparece automaticamente.</p></div></div><div><span class="step-icon"><ScanLine :size="19" /></span><div><h3>Segure por um instante</h3><p>A leitura começa sem precisar clicar.</p></div></div><div><span class="step-icon"><Sparkles :size="19" /></span><div><h3>Explore os detalhes</h3><p>Imagem, habilidades e formatos.</p></div></div></div>
    </main>

    <footer><span class="footer-brand">mtg<span>.</span>hub</span><p>Feito para quem tem sempre mais uma carta para descobrir.</p><span class="privacy-note"><ShieldCheck :size="15" /> A foto é processada no seu navegador.</span></footer>
  </div>
</template>

