<script setup lang="ts">
import { Diamond, Droplet, Flame, Skull, Sun, TreePine, X } from '@lucide/vue'

defineProps<{ captured?: string; status?: string; compact?: boolean }>()
const emit = defineEmits<{ cancel: [] }>()
const manas = [
  { color: 'white', icon: Sun, x: '50%', y: '8%' },
  { color: 'blue', icon: Droplet, x: '90%', y: '37%' },
  { color: 'black', icon: Skull, x: '75%', y: '84%' },
  { color: 'red', icon: Flame, x: '25%', y: '84%' },
  { color: 'green', icon: TreePine, x: '10%', y: '37%' },
]
</script>

<template>
  <section class="card-identification" :class="{ 'is-compact': compact, 'without-capture': !captured }" aria-label="Identificação da carta">
    <header class="identification-title" role="status" aria-live="polite"><h2>Identificando carta…</h2><p v-if="!compact && status">{{ status }}</p></header>
    <figure v-if="captured" class="identification-capture"><img :src="captured" alt="Captura da carta usada na identificação" /></figure>
    <div class="identification-loading" aria-hidden="true">
      <div class="mtg-loading">
        <div class="mtg-loading-ring"></div>
        <div class="mtg-loading-card"><Diamond :size="21" :stroke-width="1.3" /><span></span><span></span></div>
        <span v-for="(mana, index) in manas" :key="mana.color" class="mtg-loading-mana" :class="mana.color" :style="{ left: mana.x, top: mana.y, '--mana-delay': `${index * .32}s` }"><component :is="mana.icon" :size="15" :stroke-width="1.8" /></span>
      </div>
    </div>
    <footer class="identification-cancel"><button class="button secondary" @click="emit('cancel')"><X :size="17" /> Cancelar identificação</button></footer>
  </section>
</template>
