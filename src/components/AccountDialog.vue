<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BookOpen, LogOut, UserRound, X } from '@lucide/vue'
import { accountRequest } from '../services/account'
import type { AccountState, AccountUser } from '../services/account'

const props = defineProps<{ user: AccountUser | null; loading: boolean; guestCount: number; notice: string }>()
const emit = defineEmits<{ close: []; authenticated: [state: AccountState]; loggedOut: []; importGuest: []; refresh: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const mode = ref<'login' | 'register' | 'password'>('login')
const username = ref(''), password = ref(''), confirmation = ref(''), currentPassword = ref('')
const pending = ref(false), error = ref(''), message = ref(''), confirmImport = ref(false)
const locked = computed(() => pending.value || props.loading)
onMounted(() => { dialog.value?.showModal() })
function changeMode(next: 'login' | 'register' | 'password') {
  mode.value = next; password.value = ''; confirmation.value = ''; currentPassword.value = ''; error.value = ''; message.value = ''
}
async function submit() {
  if (locked.value) return
  error.value = ''; message.value = ''
  if (mode.value !== 'login' && password.value !== confirmation.value) { error.value = 'As senhas não conferem.'; return }
  pending.value = true
  try {
    const result = await accountRequest(mode.value, { username: username.value, password: password.value, currentPassword: currentPassword.value })
    password.value = ''; confirmation.value = ''; currentPassword.value = ''
    if (mode.value === 'password') { changeMode('login'); message.value = 'Senha alterada. As outras sessões foram encerradas.' }
    else emit('authenticated', result)
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível entrar.' }
  finally { pending.value = false }
}
async function logout() {
  pending.value = true; error.value = ''
  try { await accountRequest('logout'); emit('loggedOut') }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível sair.' }
  finally { pending.value = false }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="account-dialog" aria-labelledby="account-title" @cancel.prevent="!locked && emit('close')" @click="($event.target === dialog && !locked) && emit('close')">
      <div class="account-dialog-content">
        <header><span class="account-symbol"><UserRound :size="23" /></span><button class="icon-button" aria-label="Fechar conta" :disabled="locked" @click="emit('close')"><X :size="21" /></button></header>
        <h2 id="account-title">{{ user ? `Olá, ${user.username}` : mode === 'register' ? 'Criar sua conta' : 'Entre na sua conta' }}</h2>
        <p class="account-caption">{{ user ? 'Seu fichário fica salvo no servidor.' : 'Leve seu fichário para qualquer dispositivo.' }}</p>
        <p v-if="error || notice" class="account-message" role="alert">{{ error || notice }}</p>
        <p v-if="message" class="account-message" role="status">{{ message }}</p>
        <template v-if="user && mode !== 'password'">
          <button class="button secondary" :disabled="locked" @click="emit('refresh')">{{ loading ? 'Atualizando…' : 'Atualizar fichário' }}</button>
          <div v-if="guestCount" class="account-local-import">
            <p>{{ guestCount }} cartas estão na cópia antiga deste navegador. Transfira para sua conta para remover essa cópia local.</p>
            <template v-if="confirmImport"><p>Somar as cartas antigas à conta? A cópia local será removida depois do salvamento.</p><button class="button primary" :disabled="locked" @click="confirmImport = false; emit('importGuest')"><BookOpen :size="17" /> Confirmar transferência</button><button class="button secondary" :disabled="locked" @click="confirmImport = false">Voltar</button></template>
            <button v-else class="button secondary" :disabled="locked" @click="confirmImport = true"><BookOpen :size="17" /> Transferir fichário antigo</button>
          </div>
          <button class="button secondary" :disabled="locked" @click="changeMode('password')">Alterar senha</button>
          <button class="button secondary" :disabled="locked" @click="logout"><LogOut :size="18" /> {{ pending ? 'Saindo…' : 'Sair da conta' }}</button>
        </template>
        <form v-else @submit.prevent="submit">
          <label v-if="mode !== 'password'" for="account-username">Usuário<input id="account-username" v-model="username" name="username" autocomplete="username" autocapitalize="none" :spellcheck="false" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{2,31}" minlength="3" maxlength="32" required :disabled="locked" /></label>
          <label v-if="mode === 'password'" for="account-current">Senha atual<input id="account-current" v-model="currentPassword" type="password" autocomplete="current-password" required maxlength="256" :disabled="locked" /></label>
          <label for="account-password">{{ mode === 'password' ? 'Nova senha' : 'Senha' }}<input id="account-password" v-model="password" name="password" type="password" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" minlength="12" maxlength="256" required :disabled="locked" /></label>
          <label v-if="mode !== 'login'" for="account-confirmation">Confirme a senha<input id="account-confirmation" v-model="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="256" required :disabled="locked" /></label>
          <p v-if="mode !== 'login'" class="account-hint">Use ao menos 12 caracteres. Guarde sua senha: ainda não há recuperação por e-mail.</p>
          <button class="button primary" :disabled="locked">{{ locked ? 'Aguarde…' : mode === 'register' ? 'Criar conta' : mode === 'password' ? 'Salvar nova senha' : 'Entrar' }}</button>
          <button v-if="user" type="button" class="button secondary" :disabled="locked" @click="changeMode('login')">Voltar</button>
          <button v-else type="button" class="button secondary" :disabled="locked" @click="changeMode(mode === 'login' ? 'register' : 'login')">{{ mode === 'login' ? 'Ainda não tenho conta' : 'Já tenho conta' }}</button>
        </form>
      </div>
    </dialog>
  </Teleport>
</template>
