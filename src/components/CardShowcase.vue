<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, BookOpen, Camera, Check, ChevronLeft, ChevronRight, Eye, Feather, Heart, Image, Languages, LoaderCircle, MoreHorizontal, Quote, RotateCw, ScrollText, Shield, Skull, Target, X } from '@lucide/vue'
import type { MagicCard, CardFace } from '../types'
import type { CameraCapture } from '../services/capture'
import { cardAbilityPanels, paginateAbilityPanels } from '../services/cardPresentation'
import ManaCost from './ManaCost.vue'
import ManaText from './ManaText.vue'
import CardReferenceInfo from './CardReferenceInfo.vue'
import CaptureExport from './CaptureExport.vue'
import QuantityStepper from './QuantityStepper.vue'

const props = withDefaults(defineProps<{
  card: MagicCard
  face?: CardFace | null
  image?: string
  name?: string
  typeLine?: string
  rulesText?: string
  flavorText?: string
  translating?: boolean
  translated?: boolean
  translationError?: string
  captured?: string
  capturePair?: CameraCapture | null
  binder?: boolean
  quantity?: number
}>(), { quantity: 1 })
const emit = defineEmits<{
  back: []
  scan: []
  save: []
  translate: []
  flip: []
  preview: []
  'go-binder': []
  'quantity-change': [quantity: number]
}>()
const page = ref(0)
const noteStage = ref<HTMLElement | null>(null)
const optionsDialog = ref<HTMLDialogElement | null>(null)
const imageDialog = ref<HTMLDialogElement | null>(null)
const imageFailed = ref(false)
const noteWidth = ref(320), noteHeight = ref(180)
let observer: ResizeObserver | null = null
const icons = { flying: Feather, vigilance: Eye, reach: Target, lifelink: Heart, deathtouch: Skull, rules: ScrollText, flavor: Quote }
const basePanels = computed(() => cardAbilityPanels(props.rulesText, props.flavorText))
const pageSize = computed(() => basePanels.value.length > 1 && (noteHeight.value >= 220 || noteHeight.value >= 200 && basePanels.value.every(panel => panel.kind === 'keyword')) ? 2 : 1)
const characterLimit = computed(() => {
  const lines = Math.max(1, Math.floor((noteHeight.value / pageSize.value - 48) / 20))
  return Math.max(24, Math.floor(lines * Math.max(8, (noteWidth.value - 56) / 7.5) * .9))
})
const panels = computed(() => paginateAbilityPanels(basePanels.value, characterLimit.value))
const pages = computed(() => Math.max(1, Math.ceil(panels.value.length / pageSize.value)))
const visiblePanels = computed(() => panels.value.slice(page.value * pageSize.value, (page.value + 1) * pageSize.value))
const scene = computed(() => props.face?.image_uris?.art_crop ?? props.card.image_uris?.art_crop ?? props.image)
const stats = computed(() => props.face?.power !== undefined ? `${props.face.power} / ${props.face.toughness}` : props.face?.loyalty !== undefined ? `Lealdade ${props.face.loyalty}` : '')
function openOptions() { optionsDialog.value?.showModal() }
function openImage() { imageDialog.value?.showModal() }
function showCapture() { optionsDialog.value?.close(); emit('preview') }
watch(() => [props.card.id, props.image, props.rulesText, props.flavorText], () => { page.value = 0; imageFailed.value = false })
watch(pages, count => { page.value = Math.min(page.value, count - 1) })
onMounted(async () => {
  await nextTick()
  const initialBounds = noteStage.value?.getBoundingClientRect()
  if (initialBounds) { noteWidth.value = initialBounds.width; noteHeight.value = initialBounds.height }
  observer = new ResizeObserver(entries => {
    const bounds = entries[0]?.contentRect
    if (bounds) { noteWidth.value = bounds.width; noteHeight.value = bounds.height }
  })
  if (noteStage.value) observer.observe(noteStage.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <article class="card-showcase" :class="{ 'in-binder': binder }" aria-label="Carta e habilidades">
    <img v-if="scene" class="showcase-scene" :src="scene" alt="" aria-hidden="true" />
    <div class="showcase-shade" aria-hidden="true"></div>
    <header class="showcase-header">
      <button class="showcase-icon" :aria-label="binder ? 'Fechar detalhes' : 'Voltar ao início'" @click="emit('back')"><ArrowLeft :size="21" /></button>
      <span><Check :size="13" /> {{ binder ? 'No fichário' : 'Carta identificada' }}</span>
      <button class="showcase-icon" aria-label="Mais opções da carta" @click="openOptions"><MoreHorizontal :size="22" /></button>
    </header>
    <div class="showcase-layout">
      <div class="showcase-card-column">
        <button class="showcase-card-zoom" :aria-label="`Ampliar ${name ?? card.name}`" @click="openImage">
          <img v-if="image && !imageFailed" :src="image" :alt="name ?? card.name" @error="imageFailed = true" />
          <span v-else class="showcase-image-fallback"><Image :size="32" />Imagem indisponível</span>
        </button>
        <button v-if="card.card_faces?.length === 2" class="showcase-face-button" @click="emit('flip')"><RotateCw :size="15" /> Virar carta</button>
      </div>
      <section class="showcase-information" aria-label="Informações e habilidades">
        <div class="showcase-card-heading"><h1>{{ name ?? card.printed_name ?? card.name }}</h1><ManaCost :cost="face?.mana_cost" /></div>
        <p class="showcase-type">{{ typeLine }}</p>
        <div ref="noteStage" class="showcase-note-stage">
          <div class="showcase-notes" :style="{ gridTemplateRows: `repeat(${pageSize}, minmax(0, 1fr))` }" aria-live="polite" aria-atomic="true">
            <section v-for="(panel, index) in visiblePanels" :key="`${page}-${index}-${panel.text}`" class="ability-note" :class="panel.kind">
              <component :is="icons[panel.icon as keyof typeof icons] ?? ScrollText" :size="24" :stroke-width="1.5" aria-hidden="true" />
              <div><h2>{{ panel.title }}<small v-if="panel.continuation"> · continuação</small></h2><p><ManaText :text="panel.text" /></p></div>
            </section>
            <section v-if="!panels.length" class="ability-note no-abilities"><Shield :size="23" /><div><h2>Sem habilidades de texto</h2><p>Consulte a imagem da carta.</p></div></section>
          </div>
        </div>
        <div class="showcase-note-footer">
          <span v-if="stats" class="showcase-stats">{{ stats }}</span><span v-else class="showcase-rarity">{{ card.set?.toUpperCase() }}</span>
          <nav class="showcase-pager" aria-label="Páginas das habilidades">
            <button :disabled="page === 0" aria-label="Habilidades anteriores" @click="page--"><ChevronLeft :size="19" /></button>
            <span>{{ page + 1 }} <i>/ {{ pages }}</i></span>
            <button :disabled="page + 1 >= pages" aria-label="Próximas habilidades" @click="page++"><ChevronRight :size="19" /></button>
          </nav>
        </div>
      </section>
    </div>
    <footer class="showcase-actions">
      <template v-if="binder"><QuantityStepper :quantity="quantity" @change="emit('quantity-change', $event)" /><button class="button secondary" @click="emit('scan')"><Camera :size="18" /> Escanear</button></template>
      <template v-else><button class="button primary" @click="emit('save')"><BookOpen :size="17" /> Salvar no Fichário</button><button class="button secondary scan-another-button" @click="emit('scan')"><Camera :size="18" /><span>Outra carta</span></button></template>
    </footer>
    <Teleport to="body">
      <dialog ref="optionsDialog" class="app-modal showcase-options" aria-label="Opções da carta">
        <button class="app-modal-close" aria-label="Fechar opções" @click="optionsDialog?.close()"><X :size="21" /></button>
        <h2>Opções da carta</h2>
        <div class="showcase-reference" @click.capture="($event.target as HTMLElement).closest('button') && optionsDialog?.close()"><span>Dados da edição</span><CardReferenceInfo :card="card" /></div>
        <button v-if="!binder" class="button secondary" :disabled="translating || card.lang === 'pt'" @click="emit('translate')"><LoaderCircle v-if="translating" :size="17" class="spinning" /><Languages v-else :size="17" />{{ translating ? 'Traduzindo…' : translated ? 'Ver em inglês' : card.lang === 'pt' ? 'Carta em português' : 'Traduzir para português' }}</button>
        <p v-if="translationError" role="alert">{{ translationError }}</p>
        <button v-if="captured" class="button secondary" @click="showCapture"><Image :size="17" /> Ver captura</button>
        <CaptureExport v-if="capturePair" :capture="capturePair" />
        <button class="button secondary" @click="optionsDialog?.close(); emit('go-binder')"><BookOpen :size="17" /> Abrir Fichário</button>
        <a class="button secondary" :href="card.scryfall_uri" target="_blank" rel="noopener noreferrer">Ver no Scryfall</a>
      </dialog>
      <dialog ref="imageDialog" class="showcase-image-dialog" aria-label="Imagem ampliada da carta" @click.self="imageDialog?.close()"><button class="showcase-icon" aria-label="Fechar imagem ampliada" @click="imageDialog?.close()"><X :size="22" /></button><img v-if="image" :src="image" :alt="name ?? card.name" /></dialog>
    </Teleport>
  </article>
</template>
