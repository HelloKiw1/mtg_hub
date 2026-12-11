<script setup lang="ts">
import { computed } from 'vue'
import { manaSymbolUrl, parseManaText } from '../services/mana'

const props = defineProps<{ text?: string }>()
const parts = computed(() => parseManaText(props.text ?? ''))
</script>

<template>
  <span class="mana-text">
    <template v-for="(part, index) in parts" :key="index">
      <img
        v-if="part.symbol"
        class="mana-text-symbol"
        :src="manaSymbolUrl(part.symbol)"
        :alt="`Símbolo de mana ${part.symbol}`"
        :title="`{${part.symbol}}`"
      />
      <span v-else>{{ part.text }}</span>
    </template>
  </span>
</template>
