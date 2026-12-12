<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Expand, Eye, Feather, Heart, Quote, ScrollText, Skull, Target, X } from '@lucide/vue'
import type { AbilityPanel } from '../services/cardPresentation'
import ManaText from './ManaText.vue'

const props = defineProps<{ panel: AbilityPanel; cardName: string }>()
const text = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const icons = { flying: Feather, vigilance: Eye, reach: Target, lifelink: Heart, deathtouch: Skull, rules: ScrollText, flavor: Quote }
let observer: ResizeObserver | null = null
let scheduled = false, disposed = false

function fitText() {
  const element = text.value
  if (!element?.clientHeight || !element.clientWidth) return
  element.style.fontSize = '16px'
  if (element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1) return
  let lower = 8, upper = 16, best = 8
  // Measure the rendered paragraph, including line breaks and mana symbols.
  while (upper - lower >= .2) {
    const size = (lower + upper) / 2
    element.style.fontSize = `${size}px`
    if (element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1) {
      best = size; lower = size
    } else upper = size
  }
  element.style.fontSize = `${Math.floor(best * 4) / 4}px`
}
function openDialog() {
  trigger.value?.focus({ preventScroll: true })
  dialog.value?.showModal()
}
function scheduleFit() {
  if (scheduled || disposed) return
  scheduled = true
  void nextTick(() => { scheduled = false; if (!disposed) fitText() })
}
watch(() => props.panel, () => { dialog.value?.close(); scheduleFit() })
onMounted(() => {
  observer = new ResizeObserver(scheduleFit)
  if (text.value) observer.observe(text.value)
  document.fonts?.addEventListener('loadingdone', scheduleFit)
  scheduleFit()
})
onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  document.fonts?.removeEventListener('loadingdone', scheduleFit)
})
</script>

<template>
  <button ref="trigger" type="button" class="ability-note" :class="panel.kind" :aria-label="`Ampliar ${panel.title}: ${panel.text}`" aria-haspopup="dialog" @click="openDialog" @load.capture="scheduleFit" @error.capture="scheduleFit">
    <component :is="icons[panel.icon as keyof typeof icons] ?? ScrollText" :size="24" :stroke-width="1.5" aria-hidden="true" />
    <span class="ability-note-copy"><span class="ability-note-heading"><span>{{ panel.title }}</span><Expand :size="16" aria-hidden="true" /></span><span ref="text" class="ability-note-text"><ManaText :text="panel.text" /></span></span>
  </button>
  <Teleport to="body">
    <dialog ref="dialog" class="ability-text-dialog" :aria-label="`${panel.title} de ${cardName}`">
      <header><div><p>{{ cardName }}</p><h2>{{ panel.title }}</h2></div><button class="showcase-icon" aria-label="Fechar texto ampliado" autofocus @click="dialog?.close()"><X :size="23" /></button></header>
      <div class="ability-text-content" :class="panel.kind"><ManaText :text="panel.text" /></div>
    </dialog>
  </Teleport>
</template>
