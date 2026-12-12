<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Camera, Check, ExternalLink, Languages, LoaderCircle, RotateCw, Sparkles, ScanLine, X } from '@lucide/vue'
import type { MagicCard } from '../types'
import { translateCardToPortuguese } from '../services/scryfall'
import ManaCost from './ManaCost.vue'
import ManaText from './ManaText.vue'
import QuantityStepper from './QuantityStepper.vue'
import CardReferenceInfo from './CardReferenceInfo.vue'
import CaptureExport from './CaptureExport.vue'
import CardShowcase from './CardShowcase.vue'
import type { CameraCapture } from '../services/capture'

const props = withDefaults(defineProps<{
  card: MagicCard | null
  captured?: string
  capturePair?: CameraCapture | null
  busy?: boolean
  status?: string
  progress?: number
  error?: string
  hasCandidates?: boolean
  canRetry?: boolean
  quantity?: number
  compact?: boolean
}>(), { captured: '', busy: false, status: '', progress: 0, error: '', hasCandidates: false, canRetry: false, quantity: 1 })
const emit = defineEmits<{
  retry: []
  'restart-camera': []
  cancel: []
  'quantity-change': [quantity: number]
  'save-to-binder': []
  back: []
  'go-binder': []
}>()
const badgeLabel = computed(() => props.busy ? 'Identificando…' : props.card ? 'Encontrada' : props.captured ? 'Captura salva' : 'Aguardando leitura')
const faceIndex = ref(0)
const imageFailed = ref(false)
const capturePreviewOpen = ref(false)
const captureLightbox = ref<HTMLElement | null>(null)
const translatedCard = ref<MagicCard | null>(null)
const translated = ref(false)
const translating = ref(false)
const translationError = ref('')
let translationController: AbortController | null = null
watch(() => props.card?.id, () => {
  faceIndex.value = 0
  imageFailed.value = false
  translationController?.abort()
  translationController = null
  translatedCard.value = null
  translated.value = false
  translating.value = false
  translationError.value = ''
})
const face = computed(() => props.card?.card_faces?.[faceIndex.value] ?? props.card)
const image = computed(() => face.value?.image_uris?.normal ?? props.card?.image_uris?.normal)
const translatedFace = computed(() => translatedCard.value?.card_faces?.[faceIndex.value] ?? translatedCard.value)
const displayName = computed(() => translated.value && translatedFace.value
  ? translatedFace.value.printed_name ?? translatedFace.value.name
  : face.value?.printed_name ?? face.value?.name)
const originalName = computed(() => {
  if (translated.value && displayName.value !== (face.value?.printed_name ?? face.value?.name)) {
    return face.value?.printed_name ?? face.value?.name
  }
  return face.value?.printed_name && face.value.printed_name !== face.value.name ? face.value.name : ''
})
const displayTypeLine = computed(() => translated.value && translatedFace.value
  ? translatedFace.value.printed_type_line ?? translatedFace.value.type_line ?? face.value?.printed_type_line ?? face.value?.type_line
  : face.value?.printed_type_line ?? face.value?.type_line)
const displayRulesText = computed(() => translated.value && translatedFace.value
  ? translatedFace.value.printed_text ?? translatedFace.value.oracle_text ?? face.value?.printed_text ?? face.value?.oracle_text
  : face.value?.printed_text ?? face.value?.oracle_text)
const displayFlavorText = computed(() => translated.value && translatedFace.value
  ? translatedFace.value.flavor_text
  : face.value?.flavor_text)
function changeFace() { faceIndex.value = faceIndex.value === 0 ? 1 : 0; imageFailed.value = false }
function openCapturePreview() {
  capturePreviewOpen.value = true
  requestAnimationFrame(() => captureLightbox.value?.focus())
}
async function toggleTranslation() {
  if (translatedCard.value) {
    translated.value = !translated.value
    translationError.value = ''
    return
  }
  const card = props.card
  if (!card || card.lang === 'pt' || translating.value) return

  const controller = new AbortController()
  translationController = controller
  translating.value = true
  translationError.value = ''
  try {
    const result = await translateCardToPortuguese(card, controller.signal)
    if (props.card?.id === card.id) {
      translatedCard.value = result.card
      translated.value = true
    }
  } catch (cause) {
    if (!controller.signal.aborted) {
      translationError.value = cause instanceof Error ? cause.message : 'Não foi possível carregar a tradução para português.'
    }
  } finally {
    if (translationController === controller) {
      translationController = null
      translating.value = false
    }
  }
}
onBeforeUnmount(() => translationController?.abort())
</script>

<template>
  <section class="details-panel" :class="{ 'details-minimal': compact }" :aria-labelledby="compact ? undefined : 'details-title'" :aria-label="compact ? 'Resultado da leitura' : undefined">
    <CardShowcase v-if="compact && card && !busy" :card="card" :face="face" :image="image" :name="displayName" :type-line="displayTypeLine" :rules-text="displayRulesText" :flavor-text="displayFlavorText" :translating="translating" :translated="translated" :translation-error="translationError" :captured="captured" :capture-pair="capturePair" @back="emit('back')" @scan="emit('restart-camera')" @save="emit('save-to-binder')" @translate="toggleTranslation" @flip="changeFace" @preview="openCapturePreview" @go-binder="emit('go-binder')" />
    <template v-else>
    <div v-if="!compact" class="panel-heading">
      <div class="heading-with-icon"><Sparkles :size="18" /><h2 id="details-title">Sua carta</h2></div>
      <span class="small-badge" :class="{ found: card }">{{ badgeLabel }}</span>
    </div>

    <figure v-if="captured && !compact" class="saved-capture" :class="{ compact: card }">
      <button class="saved-capture-image" aria-label="Ampliar captura salva da carta" @click="openCapturePreview"><img :src="captured" alt="" /></button>
      <figcaption><button class="capture-preview-link" @click="openCapturePreview"><Camera :size="15" /> Sua captura</button><p><Check :size="14" /> Imagem salva para identificação</p></figcaption>
    </figure>

    <CaptureExport v-if="capturePair && !compact" :capture="capturePair" />
    <img v-if="compact && captured" class="compact-state-art" :src="captured" alt="Captura em análise" />

    <div v-if="busy" class="identification-process" role="status" aria-live="polite">
      <div class="identification-process-heading"><LoaderCircle :size="22" class="spinning" /><strong>{{ compact ? 'Identificando carta…' : status || 'Identificando a carta…' }}</strong></div>
      <p v-if="!compact">{{ captured ? 'Pode retirar a carta da câmera. A leitura continua usando esta captura.' : 'Consultando o catálogo de cartas.' }}</p>
      <div v-if="progress > 0" class="identification-progress"><span>Leitura da imagem</span><span>{{ progress }}%</span></div>
      <div class="progress-track" :class="{ indeterminate: progress === 0 }" role="progressbar" aria-label="Leitura da carta" :aria-valuenow="progress > 0 ? progress : undefined" :aria-valuemin="0" :aria-valuemax="100"><div :style="{ width: progress ? `${progress}%` : '35%' }"></div></div>
      <button class="button secondary" @click="$emit('cancel')"><X :size="15" /> Cancelar identificação</button>
    </div>

    <div v-else-if="!card && captured" class="capture-outcome">
      <h3>{{ hasCandidates ? 'Escolha sua carta abaixo' : compact ? 'Não foi possível identificar' : error ? 'Vamos tentar de novo?' : 'Sua captura está salva' }}</h3>
      <p v-if="!compact">{{ hasCandidates ? 'Escolha uma das cartas abaixo para ver os detalhes. A captura continua salva aqui.' : error || 'Você pode identificar esta imagem novamente sem mostrar a carta para a câmera.' }}</p>
      <div class="capture-outcome-actions">
        <button v-if="canRetry" class="button secondary" @click="$emit('retry')"><RotateCw :size="16" /> Tentar identificar captura</button>
        <button class="button primary" @click="$emit('restart-camera')"><Camera :size="16" /> Apresentar carta novamente</button>
      </div>
    </div>

    <div v-else-if="!card" class="empty-result">
      <div class="empty-cards" aria-hidden="true">
        <div class="empty-card back-card"></div>
        <div class="empty-card front-card"><div class="empty-card-art"><Sparkles :size="34" :stroke-width="1" /></div><i></i><i></i><i></i></div>
      </div>
      <h3>Uma carta, todas as informações.</h3>
      <p>Escaneie uma carta para ver a imagem,<br class="desktop-break" /> os detalhes e o texto das habilidades.</p>
      <div class="empty-caption"><ScanLine :size="15" /> O resultado aparece aqui</div>
    </div>

    <div v-if="card && !busy" class="card-result" :key="card.id">
      <div class="result-image-area">
        <img v-if="image && !imageFailed" class="card-image" :src="image" :alt="face?.printed_name ?? face?.name" @error="imageFailed = true" />
        <div v-else class="image-fallback">Imagem indisponível</div>
        <button v-if="card.card_faces?.length === 2" class="button flip-button" @click="changeFace"><RotateCw :size="15" /> Virar carta</button>
      </div>
      <div class="card-info">
        <div class="card-title-row"><div class="card-title-name"><h3>{{ displayName }}</h3><CardReferenceInfo :card="card" /></div><ManaCost :cost="face?.mana_cost" /></div>
        <component :is="compact ? 'details' : 'div'" class="card-text-details">
          <summary v-if="compact">Detalhes da carta</summary>
          <p v-if="originalName" class="original-name">{{ originalName }}</p>
          <p class="type-line">{{ displayTypeLine }}</p>
          <p v-if="displayRulesText" class="rules-text"><ManaText :text="displayRulesText" /></p>
          <p v-if="displayFlavorText" class="flavor-text">{{ displayFlavorText }}</p>
          <div v-if="face?.power || face?.loyalty" class="stats-badge">{{ face.power ? `${face.power} / ${face.toughness}` : `Lealdade: ${face.loyalty}` }}</div>
        </component>
        <div class="card-actions">
          <div class="card-actions-buttons">
            <QuantityStepper v-if="!compact" :quantity="quantity" label="Quantidade a salvar" @change="emit('quantity-change', $event)" />
            <div class="card-action-controls">
              <button class="button primary binder-save-button" @click="emit('save-to-binder')">Salvar no Fichário</button>
              <button
                class="button secondary translation-button"
                :aria-label="translating ? 'Buscando tradução' : card.lang === 'pt' ? 'A carta já está em português' : translated ? 'Ver carta em inglês' : 'Traduzir para português brasileiro'"
                :title="translating ? 'Buscando tradução' : card.lang === 'pt' ? 'A carta já está em português' : translated ? 'Ver carta em inglês' : 'Traduzir para português brasileiro'"
                :disabled="translating || card.lang === 'pt'"
                @click="toggleTranslation"
              >
                <LoaderCircle v-if="translating" :size="16" class="spinning" />
                <Languages v-else :size="16" />
                {{ translating ? '…' : translated ? 'EN' : 'PT' }}
              </button>
            </div>
          </div>
          <p v-if="translationError" class="translation-error" role="alert">{{ translationError }}</p>
          <a v-if="!compact" class="scryfall-link" :href="card.scryfall_uri" target="_blank" rel="noopener noreferrer">Ver no Scryfall <ExternalLink :size="14" /></a>
        </div>
        <button v-if="compact" class="button secondary scan-another-button" @click="emit('restart-camera')"><Camera :size="18" /> Escanear outra carta</button>
      </div>
    </div>

    <details v-if="compact && !busy && (capturePair || card)" class="mobile-result-tools">
      <summary>Mais opções</summary>
      <button v-if="captured" class="button secondary" @click="openCapturePreview"><Camera :size="16" /> Ver captura</button>
      <CaptureExport v-if="capturePair" :capture="capturePair" />
      <a v-if="card" class="scryfall-link" :href="card.scryfall_uri" target="_blank" rel="noopener noreferrer">Ver no Scryfall <ExternalLink :size="14" /></a>
    </details>
    </template>

    <Teleport to="body">
      <div v-if="capturePreviewOpen" ref="captureLightbox" class="capture-lightbox" role="dialog" aria-modal="true" aria-label="Captura salva da carta" tabindex="-1" @click.self="capturePreviewOpen = false" @keydown.esc.stop="capturePreviewOpen = false">
        <button class="capture-lightbox-close" aria-label="Fechar captura ampliada" @click="capturePreviewOpen = false"><X :size="22" /></button>
        <img :src="captured" alt="Captura da carta usada para identificação" />
      </div>
    </Teleport>
  </section>
</template>

