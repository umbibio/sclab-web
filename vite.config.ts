import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// the app's own version (package.json), shown in Settings > About
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Cross-origin isolation (SharedArrayBuffer for Cancel). The dev/preview servers send the
// headers themselves; static hosting without them relies on public/coi-serviceworker.min.js.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// `npm run build:kernel` (SCLAB_KERNEL_BUILD=1): the build the sclab-web PyPI package serves from {base_url}sclab/.
// Relative asset URLs (the mount point is only known to the server), no public/pyodide, no coi-serviceworker (the
// Python runs in a kernel), written to src/py/sclab_web/static for the wheel.
const kernelBuild = process.env.SCLAB_KERNEL_BUILD === '1'

/** The kernel build's page: without the cross-origin-isolation service worker, with the favicon from public/. */
function kernelPage(): Plugin {
  return {
    name: 'sclab-kernel-page',
    transformIndexHtml: (html) => html.replace(/\s*<script src="[^"]*coi-serviceworker\.min\.js"><\/script>/, ''),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: readFileSync(new URL('./public/favicon.svg', import.meta.url)) })
    },
  }
}

export default defineConfig({
  plugins: [svelte(), ...(kernelBuild ? [kernelPage()] : [])],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  // the Pyodide runtime in public/pyodide is loaded at run time, never bundled
  optimizeDeps: { exclude: ['pyodide'] },
  ...(kernelBuild && {
    base: './',
    publicDir: false,
    build: { outDir: fileURLToPath(new URL('./src/py/sclab_web/static', import.meta.url)), emptyOutDir: true },
  }),
})
