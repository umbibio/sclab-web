import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// Cross-origin isolation (SharedArrayBuffer for Cancel). The dev/preview servers send the
// headers themselves; static hosting without them relies on public/coi-serviceworker.min.js.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [svelte()],
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  // the Pyodide runtime in public/pyodide is loaded at run time, never bundled
  optimizeDeps: { exclude: ['pyodide'] },
})
