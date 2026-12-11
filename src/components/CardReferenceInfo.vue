<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Info, X } from '@lucide/vue'
import type { MagicCard } from '../types'

const props = defineProps<{ card: MagicCard }>()
const open = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
const legalities = Object.entries(props.card.legalities ?? {}).filter(([format]) =>
  ['standard', 'pioneer', 'modern', 'commander', 'legacy', 'vintage'].includes(format),
)
const rarityLabels: Record<string, string> = {
  common: 'Comum',
  uncommon: 'Incomum',
  rare: 'Rara',
  mythic: 'Mítica',
  special: 'Especial',
  bonus: 'Bônus',
}
const formatLabels: Record<string, string> = {
  standard: 'Standard',
  pioneer: 'Pioneer',
  modern: 'Modern',
  commander: 'Commander',
  legacy: 'Legacy',
  vintage: 'Vintage',
}
const legalityLabels: Record<string, string> = {
  legal: 'Permitida',
  not_legal: 'Não permitida',
  banned: 'Banida',
  restricted: 'Restrita',
}

watch(open, async (isOpen) => {
  await nextTick()
  if (isOpen) dialog.value?.focus()
  else trigger.value?.focus()
})
</script>

<template>
  <button
    ref="trigger"
    class="card-info-button"
    type="button"
    aria-label="Informações da edição e legalidade da carta"
    :aria-expanded="open"
    aria-haspopup="dialog"
    :aria-controls="open ? `card-info-dialog-${card.id}` : undefined"
    @click="open = true"
  >
    <Info :size="16" />
  </button>

  <Teleport to="body">
    <div v-if="open" class="card-info-backdrop" @click.self="open = false" @keydown.esc.stop="open = false">
      <section :id="`card-info-dialog-${card.id}`" ref="dialog" class="card-info-dialog" role="dialog" aria-modal="true" aria-labelledby="card-info-title" tabindex="-1">
        <button class="card-info-close" type="button" aria-label="Fechar informações" @click="open = false"><X :size="20" /></button>
        <p class="eyebrow"><span></span> REFERÊNCIA DA CARTA</p>
        <h2 id="card-info-title">Informações da carta</h2>
        <dl class="card-metadata">
          <div><dt>Edição da referência</dt><dd>{{ card.set_name }}</dd></div>
          <div><dt>Número</dt><dd>{{ card.set.toUpperCase() }} · {{ card.collector_number }}</dd></div>
          <div><dt>Raridade</dt><dd>{{ rarityLabels[card.rarity] ?? card.rarity }}</dd></div>
          <div><dt>Idioma da referência</dt><dd>{{ ({ en: 'Inglês', pt: 'Português', ja: 'Japonês', es: 'Espanhol' } as Record<string, string>)[card.lang] ?? card.lang.toUpperCase() }}</dd></div>
        </dl>
        <div v-if="legalities.length" class="card-info-legalities">
          <h3>Legalidade por formato</h3>
          <ul>
            <li v-for="[format, state] in legalities" :key="format" :class="{ legal: state === 'legal' }">
              <span>{{ formatLabels[format] ?? format }}</span>
              <strong>{{ legalityLabels[state] ?? state }}</strong>
            </li>
          </ul>
        </div>
      </section>
    </div>
  </Teleport>
</template>
