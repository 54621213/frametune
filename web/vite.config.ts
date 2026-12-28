import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Relative base so the same build works at /, /frametune/ (GitHub Pages project site)
  // and any other sub-path without rewriting asset URLs.
  base: './',
  // Build straight into docs/, which GitHub Pages serves from the main branch.
  build: { outDir: '../docs', emptyOutDir: true },
})
