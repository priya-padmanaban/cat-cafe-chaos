import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Use a relative base so assets work on GitHub Pages project pages
export default defineConfig({
  plugins: [react()],
  base: './',
})
