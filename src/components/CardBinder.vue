<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowDownToLine, ArrowUpFromLine, BookOpen, ChevronLeft, ChevronRight, LoaderCircle, X } from '@lucide/vue'
import type { BinderEntry } from '../services/binder'
import type { MagicCard } from '../types'
import ManaCost from './ManaCost.vue'
import ManaText from './ManaText.vue'
import QuantityStepper from './QuantityStepper.vue'
import CardReferenceInfo from './CardReferenceInfo.vue'
import CardShowcase from './CardShowcase.vue'

const props = withDefaults(defineProps<{ entries: BinderEntry[]; busy?: boolean; compact?: boolean }>(), { busy: false })
const emit = defineEmits<{
  importFile: [file: File]
  exportFile: []
  quantityChange: [id: string, quantity: number]
  goScanner: []
}>()
const importInput = ref<HTMLInputElement | null>(null)
const selectedId = ref<string | null>(null)
const faceIndex = ref(0)
const page = ref(0)
const pages = computed(() => Math.max(1, Math.ceil(props.entries.length / 4)))
const visibleEntries = computed(() => props.compact ? props.entries.slice(page.value * 4, page.value * 4 + 4) : props.entries)
const failedImages = ref(new Set<string>())
const selectedEntry = computed(() => props.entries.find((entry) => entry.card.id === selectedId.value) ?? null)
const cardCount = computed(() => props.entries.reduce((sum, entry) => sum + entry.quantity, 0))
const selectedFace = computed(() => selectedEntry.value?.card.card_faces?.[faceIndex.value] ?? selectedEntry.value?.card)
const selectedImage = computed(() => selectedFace.value?.image_uris?.normal ?? selectedEntry.value?.card.image_uris?.normal ?? '')
function cardImage(card: MagicCard) {
  return card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? ''
}
function openEntry(id: string) { selectedId.value = id; faceIndex.value = 0 }
function closeDetails() { selectedId.value = null }
function selectImport(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('importFile', file)
}
function setQuantity(quantity: number) {
  if (selectedEntry.value && !props.busy) emit('quantityChange', selectedEntry.value.card.id, quantity)
}
function flipFace() {
  faceIndex.value = faceIndex.value === 0 ? 1 : 0
  if (selectedEntry.value) failedImages.value = new Set([...failedImages.value].filter((id) => id !== selectedEntry.value!.card.id))
}
function imageFailed() {
  if (selectedEntry.value) failedImages.value = new Set([...failedImages.value, selectedEntry.value.card.id])
}
watch(() => props.entries, (entries) => {
  page.value = Math.min(page.value, pages.value - 1)
  if (selectedId.value && !entries.some((entry) => entry.card.id === selectedId.value)) closeDetails()
})
</script>

<template>
  <section class="binder-page">
    <div class="binder-heading">
      <div>
        <div class="eyebrow"><span></span> SUA COLEÇÃO</div>
        <h1>Meu Fichário<span>.</span></h1>
        <p>{{ entries.length }} {{ entries.length === 1 ? 'carta' : 'cartas' }} · {{ cardCount }} {{ cardCount === 1 ? 'cópia' : 'cópias' }}</p>
      </div>
      <div class="binder-toolbar">
        <button class="button secondary" :disabled="busy" @click="importInput?.click()"><LoaderCircle v-if="busy" :size="17" class="spinning" /><ArrowDownToLine v-else :size="17" />{{ busy ? 'Validando arquivo…' : 'Importar .txt' }}</button>
        <button class="button primary" :disabled="busy || !entries.length" @click="emit('exportFile')"><ArrowUpFromLine :size="17" /> Exportar .txt</button>
        <input ref="importInput" class="sr-only" type="file" accept=".txt,text/plain" aria-label="Importar fichário em arquivo de texto" @change="selectImport" />
      </div>
    </div>

    <div v-if="entries.length" class="binder-grid">
      <button v-for="entry in visibleEntries" :key="entry.card.id" class="binder-card" @click="openEntry(entry.card.id)">
        <div class="binder-card-image">
          <img v-if="cardImage(entry.card) && !failedImages.has(entry.card.id)" :src="cardImage(entry.card)" :alt="entry.card.printed_name ?? entry.card.name" loading="lazy" @error="failedImages = new Set([...failedImages, entry.card.id])" />
          <span v-else class="binder-card-placeholder"><BookOpen :size="26" /></span>
          <span class="binder-quantity">{{ entry.quantity }}×</span>
        </div>
        <span class="binder-card-name">{{ entry.card.printed_name ?? entry.card.name }}</span>
        <span class="binder-card-set">{{ entry.card.set_name }}</span>
      </button>
    </div>
    <nav v-if="compact && entries.length" class="mobile-pagination" aria-label="Páginas do fichário"><button :disabled="page === 0" aria-label="Página anterior do fichário" @click="page--"><ChevronLeft :size="20" /></button><span>{{ page + 1 }} <i>/ {{ pages }}</i></span><button :disabled="page + 1 >= pages" aria-label="Próxima página do fichário" @click="page++"><ChevronRight :size="20" /></button></nav>

    <div v-if="!entries.length" class="binder-empty">
      <BookOpen :size="32" />
      <h2>Seu fichário está vazio</h2>
      <p>Identifique uma carta no scanner e salve-a aqui para começar sua coleção.</p>
      <button class="button primary" @click="emit('goScanner')">Ir para o scanner</button>
    </div>

    <Teleport to="body">
      <div v-if="selectedEntry" class="binder-detail-overlay" role="dialog" aria-modal="true" aria-label="Detalhes da carta no fichário" @click.self="closeDetails" @keydown.esc.stop="closeDetails">
        <CardShowcase v-if="compact" binder :saving="busy" :card="selectedEntry.card" :face="selectedFace" :image="selectedImage" :name="selectedFace?.printed_name ?? selectedFace?.name" :type-line="selectedFace?.printed_type_line ?? selectedFace?.type_line" :rules-text="selectedFace?.printed_text ?? selectedFace?.oracle_text" :flavor-text="selectedFace?.flavor_text" :quantity="selectedEntry.quantity" @back="closeDetails" @scan="closeDetails(); emit('goScanner')" @go-binder="closeDetails" @quantity-change="setQuantity" @flip="flipFace" />
        <section v-else class="binder-detail-dialog">
          <button class="binder-dialog-close" aria-label="Fechar detalhes" @click="closeDetails"><X :size="22" /></button>
          <div class="binder-dialog-image">
            <img v-if="selectedImage && !failedImages.has(selectedEntry.card.id)" :src="selectedImage" :alt="selectedFace?.printed_name ?? selectedFace?.name" @error="imageFailed" />
            <span v-else class="binder-card-placeholder"><BookOpen :size="32" />Imagem indisponível</span>
            <button v-if="selectedEntry.card.card_faces?.length === 2" class="button secondary" @click="flipFace">Virar carta</button>
          </div>
          <div class="binder-dialog-info">
            <p class="eyebrow"><span></span> NO SEU FICHÁRIO</p>
            <div class="card-title-row"><div class="card-title-name"><h2>{{ selectedFace?.printed_name ?? selectedFace?.name }}</h2><CardReferenceInfo :card="selectedEntry.card" /></div><ManaCost :cost="selectedFace?.mana_cost" /></div>
            <p v-if="selectedFace?.printed_name && selectedFace.printed_name !== selectedFace.name" class="original-name">{{ selectedFace.name }}</p>
            <p class="type-line">{{ selectedFace?.printed_type_line ?? selectedFace?.type_line }}</p>
            <p v-if="selectedFace?.printed_text || selectedFace?.oracle_text" class="rules-text"><ManaText :text="selectedFace?.printed_text ?? selectedFace?.oracle_text" /></p>
            <p v-if="selectedFace?.flavor_text" class="flavor-text">{{ selectedFace.flavor_text }}</p>
            <div v-if="selectedFace?.power || selectedFace?.loyalty" class="stats-badge">{{ selectedFace.power ? `${selectedFace.power} / ${selectedFace.toughness}` : `Lealdade: ${selectedFace.loyalty}` }}</div>
            <div class="binder-detail-quantity"><span>Quantidade no fichário</span><QuantityStepper :quantity="selectedEntry.quantity" :disabled="busy" @change="setQuantity" /></div>
            <a class="scryfall-link" :href="selectedEntry.card.scryfall_uri" target="_blank" rel="noopener noreferrer">Ver no Scryfall</a>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>
