import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// the app's own version (package.json), shown in Settings > About
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Cross-origin isolation (SharedArrayBuffer for Cancel). The dev/preview servers send the
// headers themselves; static hosting without them relies on public/coi-serviceworker.min.js.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  // the Pyodide runtime in public/pyodide is loaded at run time, never bundled
  optimizeDeps: { exclude: ['pyodide'] },
})
