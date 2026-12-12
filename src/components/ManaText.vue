<script setup lang="ts">
import { computed } from 'vue'
import { parseManaText } from '../services/mana'
import ManaSymbol from './ManaSymbol.vue'

const props = defineProps<{ text?: string }>()
const parts = computed(() => parseManaText(props.text ?? ''))
</script>

<template>
  <span class="mana-text">
    <template v-for="(part, index) in parts" :key="index">
      <ManaSymbol
        v-if="part.symbol"
        class="mana-text-symbol"
        :symbol="part.symbol"
      />
      <span v-else>{{ part.text }}</span>
    </template>
  </span>
</template>
