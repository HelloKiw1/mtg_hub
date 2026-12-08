<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Aperture, Camera, CameraOff, Check, LoaderCircle } from '@lucide/vue'
import { cameraCrop } from '../services/image'
import { cornerDistance, LiveScanGate } from '../services/liveGeometry'
import type { CardDetection, Quad, ScanState } from '../services/liveGeometry'
import type { PixelFrame } from '../services/cardVision'
import { VisionClient } from '../services/visionClient'

const props = defineProps<{ busy: boolean; resultName: string }>()
const emit = defineEmits<{
  capture: [canvas: HTMLCanvasElement]
  active: [active: boolean]
  starting: [starting: boolean]
  error: [message: string]
}>()
const video = ref<HTMLVideoElement | null>(null)
const active = ref(false)
const starting = ref(false)
const detectorReady = ref(false)
const detections = ref<CardDetection[]>([])
const currentCorners = ref<Quad | null>(null)
const scanState = ref<ScanState>('searching')
const gate = new LiveScanGate()
let stream: MediaStream | null = null
let vision: VisionClient | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let generation = 0
let sequence = 0
let currentToken: number | null = null
let pendingResult = false
let destroyed = false
const frameCanvas = document.createElement('canvas')
const context = frameCanvas.getContext('2d', { willReadFrequently: true })!

const liveMessage = computed(() => {
  if (!detectorReady.value) return 'Preparando detecção automática…'
  if (props.busy) return 'Captura salva. A identificação continua em Sua carta.'
  if (scanState.value === 'reading') return 'Salvando a captura…'
  if (scanState.value === 'identified') return 'Carta identificada. Mostre a próxima.'
  if (scanState.value === 'retry') return 'Ajuste a luz ou aproxime a carta. Vamos tentar novamente.'
  if (scanState.value === 'paused') return 'Mostre outra carta ou retire esta por um instante.'
  if (currentCorners.value) return 'Carta detectada. Mantenha-a firme por um instante.'
  return 'Mostre a carta inteira, na vertical, para a câmera.'
})
const badgePosition = computed(() => {
  const corners = currentCorners.value
  if (!corners) return { left: '50%', top: '50%' }
  return { left: `${corners.reduce((sum, p) => sum + p.x * 25, 0)}%`, top: `${corners.reduce((sum, p) => sum + p.y * 25, 0)}%` }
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
  if (timer) clearTimeout(timer)
  timer = null
  invalidate()
  vision?.close()
  vision = null
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
  if (video.value) video.value.srcObject = null
  active.value = false
  starting.value = false
  detectorReady.value = false
  detections.value = []
  currentCorners.value = null
  gate.reset()
  scanState.value = gate.state
  emit('active', false)
  emit('starting', false)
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
    const acquired = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
    if (destroyed || generation !== session) { acquired.getTracks().forEach((track) => track.stop()); return }
    stream = acquired
    active.value = true
    emit('active', true)
    await nextTick()
    if (!video.value || generation !== session) return
    video.value.srcObject = stream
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

function schedule(session: number, delay = 125) {
  if (generation !== session || !active.value) return
  timer = setTimeout(() => { void detect(session) }, delay)
}

async function detect(session: number) {
  const client = vision
  if (!client || generation !== session) return
  try {
    const frame = getFrame(640)
    if (!frame) { schedule(session); return }
    const cards = await client.detect(frame)
    if (generation !== session) return
    detections.value = cards
    const previous = currentCorners.value
    const primary = (previous ? cards.find((card) => cornerDistance(previous, card.corners) < 0.12) : null) ?? cards[0] ?? null
    currentCorners.value = primary?.corners ?? null
    const decision = gate.observe(primary, performance.now(), !props.busy && !document.hidden)
    if (decision.lost) invalidate()
    scanState.value = gate.state
    if (decision.scan && primary) {
      invalidate()
      const token = ++sequence
      currentToken = token
      const fullFrame = getFrame(1920)
      if (fullFrame) {
        const rectified = await client.rectify(fullFrame, primary.corners)
        if (generation !== session || currentToken !== token) return
        const canvas = document.createElement('canvas')
        canvas.width = rectified.width
        canvas.height = rectified.height
        canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rectified.data), rectified.width, rectified.height), 0, 0)
        pendingResult = true
        emit('capture', canvas)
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
  <div class="camera-stage" :class="{ 'is-live': active }">
    <video v-show="active" ref="video" autoplay playsinline muted aria-label="Imagem da câmera com detecção automática de cartas" />
    <div v-if="!active" class="camera-empty">
      <div class="camera-illustration" aria-hidden="true"><div class="illustration-card"><Aperture :size="35" :stroke-width="1" /></div><span class="corner tl"></span><span class="corner tr"></span><span class="corner bl"></span><span class="corner br"></span></div>
      <h3>Sua câmera, seu portal.</h3><p v-if="busy">A identificação continua em “Sua carta”.<br />Você não precisa manter a câmera ligada.</p><p v-else>Mostre uma carta de Magic.<br />A captura começa automaticamente.</p>
      <button class="button primary" :disabled="busy || starting" @click="start"><LoaderCircle v-if="starting" :size="17" class="spinning" /><Camera v-else :size="17" />{{ starting ? 'Iniciando câmera…' : 'Ativar câmera' }}</button>
      <span class="camera-permission">O navegador vai pedir sua permissão</span>
    </div>

    <template v-if="active">
      <svg class="card-outlines" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><polygon v-for="(card, index) in detections" :key="index" :points="outline(card)" :class="{ primary: isPrimary(card), reading: isPrimary(card) && scanState === 'reading', identified: isPrimary(card) && scanState === 'identified' }" vector-effect="non-scaling-stroke" /></svg>
      <span class="live-label"><span></span> Scanner automático</span>
      <button class="stop-camera" title="Desligar câmera" aria-label="Desligar câmera" @click="stop"><CameraOff :size="18" /></button>
      <div v-if="!detectorReady" class="detector-starting" role="status"><LoaderCircle :size="24" class="spinning" /><span>Preparando detector de cartas…</span></div>
      <div v-if="currentCorners && scanState === 'reading'" class="live-card-badge" :style="badgePosition"><Check :size="20" /><span>Captura salva</span></div>
      <div v-else-if="currentCorners && scanState === 'identified'" class="live-card-badge identified" :style="badgePosition"><Check :size="20" /><span>{{ resultName || 'Carta identificada' }}</span></div>
      <div class="guide-caption live-caption" role="status" aria-live="polite">{{ liveMessage }}</div>
    </template>

  </div>
</template>
