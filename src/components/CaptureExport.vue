<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download, LoaderCircle, X } from '@lucide/vue'
import { captureNameError, saveCaptureImages } from '../services/capture'
import type { CameraCapture, CaptureImages } from '../services/capture'
import { cardOcrRegions } from '../services/image'

const props = defineProps<{ capture: CameraCapture }>()
const dialog = ref<HTMLDialogElement | null>(null)
const name = ref('')
const saving = ref(false)
const error = ref('')
const message = ref('')
const images = ref<CaptureImages | null>(null)
const showRegions = ref(false)
const validation = computed(() => captureNameError(name.value))
const regionLabels = { name: 'Título', mana: 'Mana', type: 'Tipo', rules: 'Regras', stats: 'P/R' }
const regions = cardOcrRegions(100, 100)

watch(() => props.capture, () => { message.value = '' })

function openDialog() {
  error.value = ''
  message.value = ''
  name.value = ''
  showRegions.value = false
  // Freeze the chosen pair while the user names it, independent of later scans.
  try {
    images.value = {
      total: props.capture.total.toDataURL('image/jpeg', 0.95),
      card: props.capture.card.toDataURL('image/jpeg', 0.95),
    }
    dialog.value?.showModal()
  } catch {
    error.value = 'Não foi possível preparar as imagens. Tente capturar a carta novamente.'
  }
}

function closeDialog() {
  if (saving.value) return
  dialog.value?.close()
  images.value = null
}

async function save() {
  if (saving.value || !images.value || validation.value) return
  saving.value = true
  error.value = ''
  try {
    const files = await saveCaptureImages(name.value, images.value)
    message.value = `Imagens salvas: ${files.join(' e ')}.`
    saving.value = false
    closeDialog()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível salvar as imagens.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="capture-export">
    <button class="button secondary" @click="openDialog"><Download :size="16" /> Salvar imagens em img</button>
    <p v-if="message" class="capture-export-success" role="status">{{ message }}</p>
    <p v-if="error && !images" class="capture-export-error" role="alert">{{ error }}</p>
    <Teleport to="body">
      <dialog ref="dialog" class="app-modal capture-export-dialog" aria-labelledby="capture-export-title" @cancel.prevent="closeDialog" @click="($event.target === dialog) && closeDialog()">
        <form @submit.prevent="save">
          <button type="button" class="app-modal-close" aria-label="Fechar" :disabled="saving" @click="closeDialog"><X :size="20" /></button>
          <p class="eyebrow"><span></span> CAPTURA PARA TESTES</p>
          <h2 id="capture-export-title">Salvar as duas imagens</h2>
          <div v-if="images" class="capture-export-previews">
            <figure><div class="capture-export-total"><img :src="images.total" alt="Quadro completo da câmera no instante da captura" /></div><figcaption>Foto total da câmera</figcaption></figure>
            <figure><div class="capture-export-card"><img :src="images.card" alt="Recorte da carta selecionada" /><div v-if="showRegions" class="capture-anatomy" aria-hidden="true"><span v-for="region in regions" :key="region.field" :class="`anatomy-${region.field}`" :style="{ left: `${region.x}%`, top: `${region.y}%`, width: `${region.width}%`, height: `${region.height}%` }">{{ regionLabels[region.field] }}</span></div></div><figcaption>Apenas a carta selecionada</figcaption></figure>
          </div>
          <label class="capture-anatomy-toggle"><input v-model="showRegions" type="checkbox" /> Mostrar regiões atuais do OCR</label>
          <p v-if="showRegions" class="capture-export-note">Referência para carta vertical alinhada: título e mana no topo, tipo abaixo da arte e poder/resistência no canto inferior direito. Confira o alinhamento; molduras diferentes podem deslocar os campos. As marcações não aparecem no JPG.</p>
          <label for="capture-export-name">Nome das imagens</label>
          <input id="capture-export-name" v-model="name" autofocus maxlength="100" placeholder="Ex.: elfo_mao_luz_natural_01" autocomplete="off" :disabled="saving" :aria-invalid="Boolean(name && validation)" aria-describedby="capture-export-files" />
          <p id="capture-export-files" class="capture-export-note">Destino: mtg_hub/img<br /><strong>{{ name || '[nome]' }}_total.jpg</strong><br /><strong>{{ name || '[nome]' }}_card.jpg</strong></p>
          <p v-if="name && validation" class="capture-export-error">{{ validation }}</p>
          <p v-if="error" class="capture-export-error" role="alert">{{ error }}</p>
          <div class="app-modal-actions">
            <button type="button" class="button secondary" :disabled="saving" @click="closeDialog">Cancelar</button>
            <button class="button primary" :disabled="saving || Boolean(validation)"><LoaderCircle v-if="saving" :size="16" class="spinning" /><Download v-else :size="16" />{{ saving ? 'Salvando…' : 'Salvar as duas imagens' }}</button>
          </div>
        </form>
      </dialog>
    </Teleport>
  </div>
</template>
