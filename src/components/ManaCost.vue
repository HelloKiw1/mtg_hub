<script setup lang="ts">
import { computed } from 'vue'
import { parseManaSymbols } from '../services/mana'
import ManaSymbol from './ManaSymbol.vue'

const props = defineProps<{ cost?: string }>()
const symbols = computed(() => parseManaSymbols(props.cost ?? ''))
</script>

<template>
  <span v-if="symbols.length" class="mana-cost" role="img" :aria-label="`Custo de mana ${cost}`">
    <ManaSymbol v-for="(symbol, index) in symbols" :key="`${symbol}-${index}`" class="mana-symbol" :symbol="symbol" decorative />
  </span>
</template>
