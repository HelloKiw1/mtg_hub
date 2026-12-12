<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Aperture, Camera, CameraOff, Check, LoaderCircle, ScanLine, SwitchCamera, X, Zap, ZapOff } from '@lucide/vue'
import { cameraCrop } from '../services/image'
import { cornerDistance, findCardAtPoint, LiveCardTracker, LiveScanGate } from '../services/liveGeometry'
import type { CardDetection, Point, Quad, ScanState } from '../services/liveGeometry'
import type { PixelFrame } from '../services/cardVision'
import { VisionClient } from '../services/visionClient'
import { CameraSource } from '../services/cameraSource'

const props = defineProps<{ busy: boolean; resultName: string; immersive?: boolean }>()
const emit = defineEmits<{
  capture: [canvas: HTMLCanvasElement, total: HTMLCanvasElement]
  active: [active: boolean]
  starting: [starting: boolean]
  error: [message: string]
  cancel: []
  viewfinder: [open: boolean]
}>()
const video = ref<HTMLVideoElement | null>(null)
const active = ref(false)
const starting = ref(false)
const detectorReady = ref(false)
const detections = ref<CardDetection[]>([])
const currentCorners = ref<Quad | null>(null)
const scanState = ref<ScanState>('searching')
const manualSelection = ref(false)
const manualBusy = ref(false)
const manualSelectionError = ref('')
const manualPreviewUrl = ref('')
const manualPreview = ref<HTMLImageElement | null>(null)
const dragStart = ref<Point | null>(null)
const dragEnd = ref<Point | null>(null)
const cameraCount = ref(0)
const torchAvailable = ref(false)
const torchEnabled = ref(false)
const torchBusy = ref(false)
const torchError = ref('')
const stage = ref<HTMLElement | null>(null)
const viewfinderOpen = computed(() => active.value || starting.value || manualSelection.value)
const fullscreen = computed(() => props.immersive && viewfinderOpen.value)
const gate = new LiveScanGate()
const tracker = new LiveCardTracker()
let cameraSource: CameraSource | null = null
let vision: VisionClient | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let generation = 0
let torchOperation = 0
let sequence = 0
let currentToken: number | null = null
let pendingResult = false
let manualOperation = 0
let manualCanvas: HTMLCanvasElement | null = null
let manualTotal: HTMLCanvasElement | null = null
let manualFrame: PixelFrame | null = null
let destroyed = false
const frameCanvas = document.createElement('canvas')
const context = frameCanvas.getContext('2d', { willReadFrequently: true })!

watch(viewfinderOpen, (open) => emit('viewfinder', open), { flush: 'sync' })
watch(fullscreen, async (open) => { if (open) { await nextTick(); stage.value?.focus() } })

const liveMessage = computed(() => {
  if (props.immersive) {
    if (!detectorReady.value) return 'Preparando câmera…'
    return currentCorners.value ? 'Segure por um instante' : 'Mostre a carta inteira'
  }
  if (!detectorReady.value) return 'Preparando detecção automática…'
  if (props.busy) return 'Captura salva. A identificação continua em Sua carta.'
  if (scanState.value === 'reading') return 'Salvando a captura…'
  if (scanState.value === 'identified') return 'Carta identificada. Mostre a próxima.'
  if (scanState.value === 'retry') return 'Ajuste a luz ou aproxime a carta. Vamos tentar novamente.'
  if (scanState.value === 'paused') return 'Mostre outra carta ou retire esta por um instante.'
  if (currentCorners.value) {
    const tracked = detections.value[0]
    if (tracked?.tracking !== 'optical-flow') return 'Carta localizada. Iniciando acompanhamento…'
    return tracked.inferredCorner !== undefined ? 'Acompanhando o movimento. Amarelo indica canto estimado.' : 'Acompanhando o movimento da carta…'
  }
  return 'Mostre a carta inteira, na vertical, para a câmera.'
})
const badgePosition = computed(() => {
  const corners = currentCorners.value
  if (!corners) return { left: '50%', top: '50%' }
  return { left: `${corners.reduce((sum, p) => sum + p.x * 25, 0)}%`, top: `${corners.reduce((sum, p) => sum + p.y * 25, 0)}%` }
})
const manualSelectionBoxStyle = computed(() => {
  const start = dragStart.value
  const end = dragEnd.value
  const preview = manualPreview.value
  const source = manualCanvas
  if (!start || !end || !preview || !source) return { display: 'none' }
  const bounds = preview.getBoundingClientRect()
  const scale = Math.min(bounds.width / source.width, bounds.height / source.height)
  const width = source.width * scale
  const height = source.height * scale
  return {
    left: `${preview.offsetLeft + (bounds.width - width) / 2 + Math.min(start.x, end.x) * width}px`,
    top: `${preview.offsetTop + (bounds.height - height) / 2 + Math.min(start.y, end.y) * height}px`,
    width: `${Math.abs(end.x - start.x) * width}px`,
    height: `${Math.abs(end.y - start.y) * height}px`,
  }
})

watch(() => props.busy, (busy, previous) => {
  if (previous && !busy && pendingResult && currentToken !== null) {
    pendingResult = false
    gate.finish(Boolean(props.resultName), performance.now())
    scanState.value = gate.state
  }
}, { flush: 'post' })

function invalidate() {
  // Only reset the live track. A submitted snapshot belongs to the parent
  // and keeps being identified after the card leaves or the camera stops.
  currentToken = null
  pendingResult = false
}

function stop() {
  ++generation
  clearManualSelection()
  if (timer) clearTimeout(timer)
  timer = null
  invalidate()
  vision?.close()
  vision = null
  cameraSource?.stop()
  ++torchOperation
  torchBusy.value = false
  torchAvailable.value = false
  torchEnabled.value = false
  torchError.value = ''
  if (video.value) video.value.srcObject = null
  active.value = false
  starting.value = false
  detectorReady.value = false
  detections.value = []
  currentCorners.value = null
  gate.reset()
  tracker.reset()
  scanState.value = gate.state
  emit('active', false)
  emit('starting', false)
}

function frameToCanvas(frame: PixelFrame): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = frame.width
  canvas.height = frame.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0)
  return canvas
}

function pauseCameraForManualSelection() {
  ++generation
  if (timer) clearTimeout(timer)
  timer = null
  invalidate()
  cameraSource?.stop()
  ++torchOperation
  torchBusy.value = false
  torchAvailable.value = false
  torchEnabled.value = false
  if (video.value) {
    video.value.pause()
    video.value.srcObject = null
  }
  active.value = false
  starting.value = false
  detections.value = []
  currentCorners.value = null
  gate.reset()
  tracker.reset()
  scanState.value = gate.state
  emit('active', false)
  emit('starting', false)
}

function beginManualCapture() {
  if (!active.value || !detectorReady.value || !vision) return
  const snapshot = getSnapshot()
  if (!snapshot) {
    emit('error', 'Não foi possível capturar o vídeo. Tente novamente ou envie uma foto.')
    return
  }
  emit('error', '')
  if (props.busy) emit('cancel')
  manualTotal = snapshot.total
  manualFrame = snapshot.frame
  manualCanvas = frameToCanvas(snapshot.frame)
  manualPreviewUrl.value = manualCanvas.toDataURL('image/jpeg', 0.92)
  manualSelectionError.value = ''
  dragStart.value = null
  dragEnd.value = null
  manualSelection.value = true
  pauseCameraForManualSelection()
}

function handleStageClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('button')) return
  beginManualCapture()
}

function displayedImageRect() {
  const preview = manualPreview.value
  const source = manualCanvas
  if (!preview || !source) return null
  const bounds = preview.getBoundingClientRect()
  const scale = Math.min(bounds.width / source.width, bounds.height / source.height)
  const width = source.width * scale
  const height = source.height * scale
  return {
    left: bounds.left + (bounds.width - width) / 2,
    top: bounds.top + (bounds.height - height) / 2,
    width,
    height,
  }
}

function previewPoint(event: PointerEvent): Point | null {
  const rect = displayedImageRect()
  if (!rect) return null
  const x = (event.clientX - rect.left) / rect.width
  const y = (event.clientY - rect.top) / rect.height
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  return { x, y }
}

function beginPreviewPointer(event: PointerEvent) {
  if (manualBusy.value) return
  const point = previewPoint(event)
  if (!point) return
  manualSelectionError.value = ''
  dragStart.value = point
  dragEnd.value = point
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function movePreviewPointer(event: PointerEvent) {
  if (!dragStart.value) return
  dragEnd.value = previewPoint(event) ?? dragEnd.value
}

function clearManualSelection() {
  ++manualOperation
  manualSelection.value = false
  manualBusy.value = false
  manualSelectionError.value = ''
  manualPreviewUrl.value = ''
  manualPreview.value = null
  dragStart.value = null
  dragEnd.value = null
  manualCanvas = null
  manualTotal = null
  manualFrame = null
}

function submitManualCapture(canvas: HTMLCanvasElement) {
  const total = manualTotal
  if (!total) return
  clearManualSelection()
  emit('capture', canvas, total)
}

function cropManualRegion(start: Point, end: Point) {
  if (!manualCanvas) return
  const left = Math.round(Math.min(start.x, end.x) * manualCanvas.width)
  const top = Math.round(Math.min(start.y, end.y) * manualCanvas.height)
  const width = Math.round(Math.abs(end.x - start.x) * manualCanvas.width)
  const height = Math.round(Math.abs(end.y - start.y) * manualCanvas.height)
  if (width < 45 || height < 60) {
    manualSelectionError.value = 'A seleção ficou pequena. Arraste em volta de toda a carta para recortá-la.'
    return
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(manualCanvas, left, top, width, height, 0, 0, width, height)
  submitManualCapture(canvas)
}

async function selectDetectedCard(point: Point) {
  const source = manualCanvas
  const frame = manualFrame
  const client = vision
  if (!source || !frame || !client) return
  const operation = ++manualOperation
  manualBusy.value = true
  manualSelectionError.value = ''
  try {
    const scale = Math.min(1, 960 / source.width, 640 / source.height)
    const width = Math.round(source.width * scale)
    const height = Math.round(source.height * scale)
    const detectionCanvas = document.createElement('canvas')
    detectionCanvas.width = width
    detectionCanvas.height = height
    const detectionContext = detectionCanvas.getContext('2d', { willReadFrequently: true })!
    detectionContext.drawImage(source, 0, 0, width, height)
    const pixels = detectionContext.getImageData(0, 0, width, height)
    const cards = await client.detect({ width, height, data: pixels.data })
    if (operation !== manualOperation || !manualSelection.value) return
    const selected = findCardAtPoint(cards, point)
    if (!selected) {
      manualSelectionError.value = 'Não encontrei o contorno nesse ponto. Tente clicar no centro da carta ou arraste para selecionar a área.'
      return
    }
    const rectified = await client.rectify(frame, selected.corners)
    if (operation !== manualOperation || !manualSelection.value) return
    submitManualCapture(frameToCanvas(rectified))
  } catch (cause) {
    if (operation === manualOperation) manualSelectionError.value = cause instanceof Error ? cause.message : 'Não foi possível analisar essa seleção.'
  } finally {
    if (operation === manualOperation) manualBusy.value = false
  }
}

function finishPreviewPointer(event: PointerEvent) {
  const start = dragStart.value
  const end = previewPoint(event) ?? dragEnd.value
  dragStart.value = null
  dragEnd.value = null
  if (!start || !end) return
  if (Math.hypot(end.x - start.x, end.y - start.y) > 0.018) cropManualRegion(start, end)
  else void selectDetectedCard(end)
}

function cancelManualCapture() {
  clearManualSelection()
  if (!props.busy) void start()
}

async function start() {
  if (starting.value || props.busy) return
  stop()
  const session = generation
  starting.value = true
  emit('starting', true)
  emit('error', '')
  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('A câmera precisa de HTTPS ou localhost. Você também pode enviar uma foto.')
    cameraSource ??= new CameraSource(navigator.mediaDevices)
    const acquired = await cameraSource.open()
    if (!acquired) return
    if (destroyed || generation !== session) { acquired.getTracks().forEach((track) => track.stop()); return }
    cameraCount.value = cameraSource.devices.length
    torchAvailable.value = cameraSource.torchSupported
    active.value = true
    emit('active', true)
    await nextTick()
    if (!video.value || generation !== session) return
    video.value.srcObject = acquired
    await video.value.play()
    if (generation !== session) return
    const client = new VisionClient()
    vision = client
    await client.ready()
    if (generation !== session) return
    detectorReady.value = true
    starting.value = false
    emit('starting', false)
    schedule(session, 0)
  } catch (cause) {
    if (generation !== session || destroyed) return
    stop()
    const messages: Record<string, string> = {
      NotAllowedError: 'O acesso à câmera não foi permitido. Libere o acesso no navegador ou envie uma foto.',
      NotFoundError: 'Nenhuma câmera foi encontrada. Conecte uma câmera ou envie uma foto.',
      NotReadableError: 'A câmera está ocupada ou indisponível. Feche outros aplicativos que estejam usando a câmera.',
    }
    emit('error', cause instanceof DOMException ? messages[cause.name] ?? 'Não foi possível iniciar a câmera.' : cause instanceof Error ? cause.message : 'Não foi possível iniciar a câmera.')
  }
}

async function switchCamera() {
  if (starting.value || props.busy || !cameraSource?.selectNext()) return
  await start()
}

async function toggleTorch() {
  const source = cameraSource
  if (!source || torchBusy.value || starting.value || !active.value) return
  torchBusy.value = true
  const operation = ++torchOperation
  torchError.value = ''
  try {
    if (await source.setTorch(!torchEnabled.value) && operation === torchOperation) torchEnabled.value = source.torchEnabled
  } catch {
    if (active.value && source === cameraSource && operation === torchOperation) torchError.value = 'Não foi possível alterar o flash nesta câmera.'
  } finally { if (operation === torchOperation) torchBusy.value = false }
}

function getFrame(maxWidth: number): PixelFrame | null {
  const source = video.value
  if (!source?.videoWidth || source.readyState < 2) return null
  const bounds = source.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return null
  const rect = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  const crop = cameraCrop(source.videoWidth, source.videoHeight, rect, rect)
  const scale = Math.min(1, maxWidth / crop.width, 1200 / crop.height)
  frameCanvas.width = Math.round(crop.width * scale)
  frameCanvas.height = Math.round(crop.height * scale)
  context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, frameCanvas.width, frameCanvas.height)
  const image = context.getImageData(0, 0, frameCanvas.width, frameCanvas.height)
  return { width: image.width, height: image.height, data: image.data }
}

function getSnapshot(): { total: HTMLCanvasElement; frame: PixelFrame } | null {
  const source = video.value
  if (!source?.videoWidth || source.readyState < 2) return null
  const bounds = source.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return null
  // Freeze the entire sensor image once. The selection and full photo must
  // share this exact frame, even if the hand moves while rectification runs.
  const total = document.createElement('canvas')
  total.width = source.videoWidth
  total.height = source.videoHeight
  total.getContext('2d')!.drawImage(source, 0, 0)
  const rect = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  const crop = cameraCrop(total.width, total.height, rect, rect)
  const visible = document.createElement('canvas')
  visible.width = Math.max(1, Math.round(crop.width))
  visible.height = Math.max(1, Math.round(crop.height))
  const visibleContext = visible.getContext('2d', { willReadFrequently: true })!
  visibleContext.drawImage(total, crop.x, crop.y, crop.width, crop.height, 0, 0, visible.width, visible.height)
  const pixels = visibleContext.getImageData(0, 0, visible.width, visible.height)
  return { total, frame: { width: pixels.width, height: pixels.height, data: pixels.data } }
}

function schedule(session: number, delay = 16) {
  if (generation !== session || !active.value) return
  timer = setTimeout(() => { void detect(session) }, delay)
}

async function detect(session: number) {
  const client = vision
  if (!client || generation !== session) return
  try {
    const frame = getFrame(640)
    if (!frame) { schedule(session); return }
    const cards = await client.detect(frame, true)
    if (generation !== session) return
    const now = performance.now()
    const primary = tracker.update(cards, now)
    const tracked = primary
    currentCorners.value = tracked?.corners ?? null
    detections.value = tracked ? [tracked, ...cards.filter((card) => card !== tracker.observed)] : cards
    const decision = gate.observe(primary, now, !props.busy && !document.hidden && !tracker.moving)
    if (decision.lost) invalidate()
    scanState.value = gate.state
    if (decision.scan && primary) {
      invalidate()
      const token = ++sequence
      currentToken = token
      const snapshot = getSnapshot()
      if (snapshot) {
        const rectified = await client.rectify(snapshot.frame, primary.corners)
        if (generation !== session || currentToken !== token) return
        const canvas = document.createElement('canvas')
        canvas.width = rectified.width
        canvas.height = rectified.height
        canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rectified.data), rectified.width, rectified.height), 0, 0)
        pendingResult = true
        emit('capture', canvas, snapshot.total)
      } else gate.finish(false, performance.now())
    }
    schedule(session)
  } catch (cause) {
    if (generation !== session) return
    stop()
    emit('error', cause instanceof Error ? cause.message : 'Não foi possível analisar o vídeo. Reinicie a câmera.')
  }
}

function pause() {
  gate.pause()
  scanState.value = gate.state
  pendingResult = false
}

function outline(card: CardDetection) { return card.corners.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ') }
function isPrimary(card: CardDetection) { return currentCorners.value && cornerDistance(card.corners, currentCorners.value) < 0.01 }

defineExpose({ start, stop, pause })
onBeforeUnmount(() => { destroyed = true; stop() })
</script>

<template>
  <div ref="stage" class="camera-stage" :class="{ 'is-live': active, 'manual-selecting': manualSelection, 'camera-fullscreen': fullscreen, 'camera-minimal': immersive }" :role="fullscreen ? 'dialog' : undefined" :aria-modal="fullscreen ? true : undefined" :aria-label="fullscreen ? 'Escanear carta' : undefined" tabindex="-1" @keydown.esc.stop="stop" @click="handleStageClick">
    <video v-show="active" ref="video" autoplay playsinline muted aria-label="Imagem da câmera com detecção automática de cartas" />
    <div v-if="manualSelection" class="manual-selection-surface">
      <img
        ref="manualPreview"
        class="manual-selection-preview"
        :src="manualPreviewUrl"
        alt="Captura da câmera. Clique em uma carta para detectá-la ou arraste para recortar."
        @pointerdown.prevent="beginPreviewPointer"
        @pointermove="movePreviewPointer"
        @pointerup="finishPreviewPointer"
        @pointercancel="dragStart = null; dragEnd = null"
      />
      <div v-if="dragStart && dragEnd" class="manual-selection-box" :style="manualSelectionBoxStyle"></div>
      <div class="manual-selection-help">
        <p v-if="manualSelectionError" role="alert">{{ manualSelectionError }}</p>
        <p v-else>{{ manualBusy ? 'Analisando o ponto selecionado…' : 'Toque na carta. Se o contorno não for encontrado, arraste para recortá-la.' }}</p>
        <button class="button secondary" :disabled="manualBusy" @click.stop="cancelManualCapture">Voltar à câmera</button>
      </div>
      <div v-if="manualBusy" class="manual-selection-loading" role="status"><LoaderCircle :size="23" class="spinning" /> Encontrando a carta…</div>
    </div>
    <div v-else-if="!active" class="camera-empty">
      <div v-if="immersive && !fullscreen" class="mobile-camera-emblem" aria-hidden="true"><ScanLine :size="58" :stroke-width="1.1" /><span></span></div>
      <p v-if="immersive && !fullscreen" class="mobile-camera-prompt">Uma carta. Uma descoberta.</p>
      <div v-if="!immersive" class="camera-illustration" aria-hidden="true"><div class="illustration-card"><Aperture :size="35" :stroke-width="1" /></div><span class="corner tl"></span><span class="corner tr"></span><span class="corner bl"></span><span class="corner br"></span></div>
      <h3 v-if="!immersive">Sua câmera, seu portal.</h3><p v-if="!immersive && busy">A identificação continua em “Sua carta”.<br />Você não precisa manter a câmera ligada.</p><p v-else-if="!immersive">Mostre uma carta de Magic.<br />A captura começa automaticamente.</p>
      <button class="button primary" :disabled="busy || starting" @click="start"><LoaderCircle v-if="starting" :size="17" class="spinning" /><Camera v-else :size="17" />{{ starting ? 'Iniciando câmera…' : 'Ativar câmera' }}</button>
      <slot v-if="immersive && !fullscreen" name="home-actions"></slot>
      <span v-if="!immersive" class="camera-permission">O navegador vai pedir sua permissão</span>
    </div>

    <template v-else>
      <div v-if="immersive && !currentCorners && detectorReady" class="camera-framing-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <svg class="card-outlines" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <g v-for="(card, index) in detections" :key="index">
          <polygon :points="outline(card)" :class="{ primary: isPrimary(card), reading: isPrimary(card) && scanState === 'reading', identified: isPrimary(card) && scanState === 'identified' }" vector-effect="non-scaling-stroke" />
          <circle v-for="(point, corner) in card.corners" :key="corner" :cx="point.x * 1000" :cy="point.y * 1000" r="7" class="card-corner" :class="{ estimated: card.inferredCorner === corner || card.inferredCorners?.some(index => index === corner) }" vector-effect="non-scaling-stroke" />
        </g>
      </svg>
      <span v-if="!immersive" class="live-label"><span></span> Scanner automático</span>
      <button class="manual-capture-button" :disabled="!detectorReady" aria-label="Capturar e escolher" title="Capturar e escolher" @click.stop="beginManualCapture"><Camera :size="16" /></button>
      <div v-if="!detectorReady" class="detector-starting" role="status"><LoaderCircle :size="24" class="spinning" /><span>Preparando detector de cartas…</span></div>
      <div v-if="currentCorners && scanState === 'reading'" class="live-card-badge" :style="badgePosition"><Check :size="20" /><span>Captura salva</span></div>
      <div v-else-if="currentCorners && scanState === 'identified'" class="live-card-badge identified" :style="badgePosition"><Check :size="20" /><span>{{ resultName || 'Carta identificada' }}</span></div>
      <div class="guide-caption live-caption" role="status" aria-live="polite">{{ liveMessage }}</div>
      <span v-if="immersive" class="shutter-label">Capturar</span>
    </template>

    <div v-if="viewfinderOpen" class="camera-toolbar">
      <button class="stop-camera" :title="immersive ? 'Sair da câmera' : 'Desligar câmera'" :aria-label="immersive ? 'Sair da câmera' : 'Desligar câmera'" @click.stop="stop"><X v-if="immersive" :size="22" /><CameraOff v-else :size="18" /></button>
      <button v-if="!manualSelection" class="switch-camera" :disabled="starting || busy || cameraCount < 2" :title="cameraCount < 2 ? 'Somente uma câmera disponível' : 'Trocar câmera'" aria-label="Trocar câmera" @click.stop="switchCamera"><SwitchCamera :size="22" /></button>
      <button v-if="!manualSelection && active" class="flash-camera" :class="{ 'is-on': torchEnabled }" :disabled="starting || torchBusy || !torchAvailable" :aria-pressed="torchEnabled" :aria-label="torchAvailable ? torchEnabled ? 'Desligar flash' : 'Ligar flash' : 'Flash indisponível nesta câmera'" :title="torchAvailable ? torchEnabled ? 'Desligar flash' : 'Ligar flash' : 'Flash indisponível nesta câmera'" @click.stop="toggleTorch"><Zap v-if="torchEnabled" :size="21" /><ZapOff v-else :size="21" /></button>
    </div>
    <p v-if="torchError" class="camera-tool-notice" role="status">{{ torchError }}</p>
    <div v-if="fullscreen && !active && !manualSelection" class="detector-starting" role="status"><LoaderCircle :size="24" class="spinning" /><span>Abrindo câmera…</span></div>

  </div>
</template>
