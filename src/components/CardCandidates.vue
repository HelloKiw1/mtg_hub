<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowLeft, Camera, ChevronLeft, ChevronRight, Image, Search } from '@lucide/vue'
import type { MagicCard } from '../types'

const props = defineProps<{ cards: MagicCard[] }>()
const emit = defineEmits<{ select: [card: MagicCard]; scan: []; search: []; back: [] }>()
const page = ref(0)
const pages = computed(() => Math.max(1, Math.ceil(props.cards.length / 4)))
const visibleCards = computed(() => props.cards.slice(page.value * 4, page.value * 4 + 4))
const failed = ref(new Set<string>())
watch(() => props.cards, () => { page.value = 0; failed.value = new Set() })
</script>

<template>
  <section class="mobile-candidates" aria-label="Escolher a carta identificada">
    <header><button class="showcase-icon" aria-label="Voltar ao início" @click="emit('back')"><ArrowLeft :size="21" /></button><h1>Qual é a sua carta?</h1><span>{{ cards.length }} opções</span></header>
    <div class="candidate-image-grid">
      <button v-for="card in visibleCards" :key="card.id" :aria-label="`Selecionar ${card.printed_name ?? card.name}`" @click="emit('select', card)">
        <img v-if="!failed.has(card.id) && (card.image_uris?.normal || card.card_faces?.[0]?.image_uris?.normal)" :src="card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal" alt="" @error="failed = new Set([...failed, card.id])" />
        <span v-else class="candidate-image-placeholder"><Image :size="27" /></span>
        <span class="candidate-image-name">{{ card.printed_name ?? card.name }}</span>
      </button>
    </div>
    <nav class="mobile-pagination" aria-label="Páginas das cartas sugeridas"><button :disabled="page === 0" aria-label="Sugestões anteriores" @click="page--"><ChevronLeft :size="20" /></button><span>{{ page + 1 }} <i>/ {{ pages }}</i></span><button :disabled="page + 1 >= pages" aria-label="Próximas sugestões" @click="page++"><ChevronRight :size="20" /></button></nav>
    <div class="candidate-bottom-actions"><button class="button secondary" @click="emit('search')"><Search :size="17" /> Buscar nome</button><button class="button primary" @click="emit('scan')"><Camera :size="17" /> Nova captura</button></div>
  </section>
</template>
