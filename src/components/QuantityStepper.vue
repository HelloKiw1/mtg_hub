<script setup lang="ts">
import { ref, watch } from 'vue'
import { Minus, Plus } from '@lucide/vue'

const props = withDefaults(defineProps<{ quantity: number; label?: string; disabled?: boolean; min?: number; max?: number }>(), { label: 'Quantidade', disabled: false, min: 1, max: Number.MAX_SAFE_INTEGER })
const emit = defineEmits<{ change: [quantity: number] }>()
const draft = ref(String(props.quantity))

watch(() => props.quantity, (quantity) => { draft.value = String(quantity) })

function adjust(delta: number) { if (!props.disabled) emit('change', Math.min(props.max, Math.max(props.min, props.quantity + delta))) }
function commit() {
  if (props.disabled) return
  const quantity = Number(draft.value)
  if (draft.value.trim() && Number.isSafeInteger(quantity) && quantity >= props.min && quantity <= props.max) emit('change', quantity)
  else draft.value = String(props.quantity)
}
function commitAndBlur(event: KeyboardEvent) {
  commit()
  ;(event.currentTarget as HTMLInputElement).blur()
}
</script>

<template>
  <div class="quantity-stepper" :aria-label="label">
    <button :aria-label="`Diminuir ${label.toLocaleLowerCase()}`" :disabled="disabled || quantity <= min" @click="adjust(-1)"><Minus :size="16" /></button>
    <input v-model="draft" :disabled="disabled" type="text" inputmode="numeric" pattern="[0-9]*" :aria-label="label" @blur="commit" @keydown.enter.prevent="commitAndBlur" />
    <button :aria-label="`Aumentar ${label.toLocaleLowerCase()}`" :disabled="disabled || quantity >= max" @click="adjust(1)"><Plus :size="16" /></button>
  </div>
</template>
