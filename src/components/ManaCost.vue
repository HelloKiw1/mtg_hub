<script setup lang="ts">
import { computed } from 'vue'
import { manaSymbolUrl, parseManaSymbols } from '../services/mana'

const props = defineProps<{ cost?: string }>()
const symbols = computed(() => parseManaSymbols(props.cost ?? ''))
</script>

<template>
  <span v-if="symbols.length" class="mana-cost" role="img" :aria-label="`Custo de mana ${cost}`">
    <img v-for="(symbol, index) in symbols" :key="`${symbol}-${index}`" class="mana-symbol" :src="manaSymbolUrl(symbol)" alt="" aria-hidden="true" />
  </span>
</template>
