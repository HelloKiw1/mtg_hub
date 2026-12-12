<script setup lang="ts">
import { ref, watch } from 'vue'
import { manaSymbolUrl } from '../services/mana'

const props = defineProps<{ symbol: string; decorative?: boolean }>()
const failed = ref(false)
watch(() => props.symbol, () => { failed.value = false })
</script>

<template>
  <span v-if="failed" class="mana-fallback" :class="`mana-color-${symbol.toLowerCase()}`" :aria-hidden="decorative || undefined" :aria-label="decorative ? undefined : `Símbolo de mana ${symbol}`" :title="`{${symbol}}`">{{ symbol }}</span>
  <img v-else :src="manaSymbolUrl(symbol)" :alt="decorative ? '' : `Símbolo de mana ${symbol}`" :aria-hidden="decorative || undefined" :title="`{${symbol}}`" @error="failed = true" />
</template>
