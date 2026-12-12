import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { capturesPlugin } from './server/captures.ts'

export default defineConfig({
  plugins: [vue(), capturesPlugin()],
  server: {
    watch: { ignored: ['**/.qa/**', '**/.private/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.private/**'] },
  },
})
