<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Camera, Check, ExternalLink, LoaderCircle, RotateCw, Sparkles, ScanLine, X } from '@lucide/vue'
import type { MagicCard } from '../types'

const props = withDefaults(defineProps<{
  card: MagicCard | null
  captured?: string
  busy?: boolean
  status?: string
  progress?: number
  error?: string
  hasCandidates?: boolean
  canRetry?: boolean
}>(), { captured: '', busy: false, status: '', progress: 0, error: '', hasCandidates: false, canRetry: false })
defineEmits<{ retry: []; cancel: [] }>()
const badgeLabel = computed(() => props.busy ? 'Identificando…' : props.card?.match === 'visual' ? 'Semelhança visual' : props.card?.match === 'clue' ? 'Confira as pistas' : props.card?.match === 'approximate' ? 'Confira o resultado' : props.card ? 'Encontrada' : props.captured ? 'Captura salva' : 'Aguardando leitura')
const faceIndex = ref(0)
const imageFailed = ref(false)
watch(() => props.card?.id, () => { faceIndex.value = 0; imageFailed.value = false })
const face = computed(() => props.card?.card_faces?.[faceIndex.value] ?? props.card)
const image = computed(() => face.value?.image_uris?.normal ?? props.card?.image_uris?.normal)
const rarity: Record<string, string> = { common: 'Comum', uncommon: 'Incomum', rare: 'Rara', mythic: 'Mítica', special: 'Especial', bonus: 'Bônus' }
const legalities = computed(() => Object.entries(props.card?.legalities ?? {}).filter(([key]) => ['standard', 'pioneer', 'modern', 'commander', 'legacy', 'vintage'].includes(key)))
const legalityLabels: Record<string, string> = { legal: 'Permitida', not_legal: 'Não permitida', banned: 'Banida', restricted: 'Restrita' }
function changeFace() { faceIndex.value = faceIndex.value === 0 ? 1 : 0; imageFailed.value = false }
</script>

<template>
  <section class="details-panel" aria-labelledby="details-title">
    <div class="panel-heading">
      <div class="heading-with-icon"><Sparkles :size="18" /><h2 id="details-title">Sua carta</h2></div>
      <span class="small-badge" :class="{ found: card }">{{ badgeLabel }}</span>
    </div>

    <figure v-if="captured" class="saved-capture" :class="{ compact: card }">
      <img :src="captured" alt="Captura salva da sua carta" />
      <figcaption><span><Camera :size="15" /> Sua captura</span><p><Check :size="14" /> Imagem salva para identificação</p></figcaption>
    </figure>

    <div v-if="busy" class="identification-process" role="status" aria-live="polite">
      <div class="identification-process-heading"><LoaderCircle :size="22" class="spinning" /><strong>{{ status || 'Identificando a carta…' }}</strong></div>
      <p>{{ captured ? 'Pode retirar a carta da câmera. A leitura continua usando esta captura.' : 'Consultando o catálogo de cartas.' }}</p>
      <div v-if="progress > 0" class="identification-progress"><span>Leitura da imagem</span><span>{{ progress }}%</span></div>
      <div class="progress-track" :class="{ indeterminate: progress === 0 }" role="progressbar" aria-label="Leitura da carta" :aria-valuenow="progress > 0 ? progress : undefined" :aria-valuemin="0" :aria-valuemax="100"><div :style="{ width: progress ? `${progress}%` : '35%' }"></div></div>
      <button class="button secondary" @click="$emit('cancel')"><X :size="15" /> Cancelar identificação</button>
    </div>

    <div v-else-if="!card && captured" class="capture-outcome">
      <h3>{{ hasCandidates ? 'Encontramos possíveis correspondências' : error ? 'Vamos tentar de novo?' : 'Sua captura está salva' }}</h3>
      <p>{{ hasCandidates ? 'Escolha uma das cartas abaixo para ver os detalhes. A captura continua salva aqui.' : error || 'Você pode identificar esta imagem novamente sem mostrar a carta para a câmera.' }}</p>
      <button v-if="canRetry" class="button secondary" @click="$emit('retry')"><RotateCw :size="16" /> Tentar identificar captura</button>
    </div>

    <div v-else-if="!card" class="empty-result">
      <div class="empty-cards" aria-hidden="true">
        <div class="empty-card back-card"></div>
        <div class="empty-card front-card"><div class="empty-card-art"><Sparkles :size="34" :stroke-width="1" /></div><i></i><i></i><i></i></div>
      </div>
      <h3>Uma carta, todas as informações.</h3>
      <p>Escaneie uma carta para ver a imagem,<br class="desktop-break" /> os detalhes e o texto das habilidades.</p>
      <div class="empty-caption"><ScanLine :size="15" /> O resultado aparece aqui</div>
    </div>

    <div v-if="card && !busy" class="card-result" :key="card.id">
      <div class="result-image-area">
        <img v-if="image && !imageFailed" class="card-image" :src="image" :alt="face?.printed_name ?? face?.name" @error="imageFailed = true" />
        <div v-else class="image-fallback">Imagem indisponível</div>
        <button v-if="card.card_faces?.length === 2" class="button flip-button" @click="changeFace"><RotateCw :size="15" /> Virar carta</button>
      </div>
      <div class="card-info">
        <p v-if="card.match === 'visual'" class="reference-note">A arte desta carta foi comparada visualmente com a captura e teve forte semelhança. Confira a imagem; isso não confirma edição ou autenticidade.</p>
        <p v-if="card.match === 'clue'" class="reference-note">Resultado sugerido pela comparação de custo de mana, tipo e texto reconhecido. Confira a imagem para confirmar.</p>
        <p v-else-if="card.match === 'approximate'" class="reference-note">Encontramos um nome parecido com o texto lido. Confira a imagem para confirmar a carta.</p>
        <div class="card-title-row"><h3>{{ face?.printed_name ?? face?.name }}</h3><span v-if="face?.mana_cost" class="mana-cost">{{ face.mana_cost }}</span></div>
        <p v-if="face?.printed_name && face.printed_name !== face.name" class="original-name">{{ face.name }}</p>
        <p class="type-line">{{ face?.printed_type_line ?? face?.type_line }}</p>
        <p v-if="face?.printed_text || face?.oracle_text" class="rules-text">{{ face?.printed_text ?? face?.oracle_text }}</p>
        <div v-if="face?.power || face?.loyalty" class="stats-badge">{{ face.power ? `${face.power} / ${face.toughness}` : `Lealdade: ${face.loyalty}` }}</div>
        <dl class="card-metadata">
          <div><dt>Edição da referência</dt><dd>{{ card.set_name }}</dd></div>
          <div><dt>Número</dt><dd>{{ card.set.toUpperCase() }} · {{ card.collector_number }}</dd></div>
          <div><dt>Raridade</dt><dd>{{ rarity[card.rarity] ?? card.rarity }}</dd></div>
          <div><dt>Idioma da referência</dt><dd>{{ ({ en: 'Inglês', pt: 'Português', ja: 'Japonês', es: 'Espanhol' } as Record<string, string>)[card.lang] ?? card.lang.toUpperCase() }}</dd></div>
        </dl>
        <div v-if="legalities.length" class="format-list" aria-label="Legalidade por formato"><span v-for="[format, state] in legalities" :key="format" :class="{ legal: state === 'legal' }" :title="legalityLabels[state] ?? state">{{ format }}<span class="sr-only">: {{ legalityLabels[state] ?? state }}</span></span></div>
        <p class="reference-note">O nome identifica a carta. Edição, idioma e acabamento da sua cópia precisam de confirmação.</p>
        <a class="scryfall-link" :href="card.scryfall_uri" target="_blank" rel="noopener noreferrer">Ver no Scryfall <ExternalLink :size="14" /></a>
      </div>
    </div>
  </section>
</template>

