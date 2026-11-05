import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// base: '/crhrbu/' เมื่อ build (Production บน IIS) และ '/' ตอน dev
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/crhrbu/' : '/',
}))
