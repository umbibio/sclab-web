import { svelte } from '@sveltejs/vite-plugin-svelte'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import { assetUrl, BUILD_FILES, ENGINE_URL_VAR, PACKAGES_URL_VAR } from './src/lib/backend/pyodide/bases.ts'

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

// The kernel connection's reach probe (src/lib/backend/kernel/diagnose.ts) runs in a worker served with COEP
// credentialless instead: there an opaque answer from a Jupyter server isn't blocked as under require-corp. The
// dev/preview servers serve it themselves with that header; the pages build's service worker sets it.
const REACH_WORKER = 'kernel-reach-worker.js'

function reachWorker(): Plugin {
  const source = () => readFileSync(new URL(`./public/${REACH_WORKER}`, import.meta.url))
  const serve = (req: { url?: string }, res: import('node:http').ServerResponse, next: () => void) => {
    if (!(req.url ?? '').split('?')[0].endsWith(`/${REACH_WORKER}`)) return next()
    res.writeHead(200, {
      'Content-Type': 'text/javascript',
      'Cache-Control': 'no-cache',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Opener-Policy': 'same-origin',
    })
    res.end(source())
  }
  return {
    name: 'sclab-kernel-reach-worker',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  }
}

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

// With VITE_SCLAB_ENGINE_URL and VITE_SCLAB_PACKAGES_URL both set (docs/contracts/runtime-assets.md), the app loads the
// Pyodide engine and the package files from those addresses, and the build leaves them out: dist/pyodide/ keeps only
// BUILD_FILES. A value that is not an absolute http(s) URL fails the build.
function externalRuntime(): Plugin {
  let config: ResolvedConfig
  let external = false
  return {
    name: 'sclab-external-runtime',
    apply: 'build',
    configResolved(c) {
      config = c
      const urls = [ENGINE_URL_VAR, PACKAGES_URL_VAR].map((name) => assetUrl(c.env[name], name))
      external = urls.every(Boolean)
    },
    buildStart() {
      const missing = external ? BUILD_FILES.filter((f) => !existsSync(join(config.publicDir, 'pyodide', f))) : []
      if (missing.length) this.error(`no Pyodide bundle (${missing.join(', ')}): run npm run build:pyodide first`)
    },
    closeBundle() {
      const dir = resolve(config.root, config.build.outDir, 'pyodide')
      if (!external || !existsSync(dir)) return
      for (const f of readdirSync(dir)) {
        if (!(BUILD_FILES as readonly string[]).includes(f)) rmSync(join(dir, f), { recursive: true })
      }
    },
  }
}

export default defineConfig({
  plugins: [svelte(), reachWorker(), ...(kernelBuild ? [kernelPage()] : [externalRuntime()])],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // the live address (scripts/deploy-pages.mjs sets VITE_SCLAB_LIVE_URL for its build), the report page and the
    // runtime addresses: never in the kernel build
    ...(kernelBuild && {
      'import.meta.env.VITE_SCLAB_LIVE_URL': '""',
      // the report page of "Report a problem" (docs/contracts/report-problem.md): Copy report only
      'import.meta.env.VITE_SCLAB_REPORT_URL': '""',
      [`import.meta.env.${ENGINE_URL_VAR}`]: '""',
      [`import.meta.env.${PACKAGES_URL_VAR}`]: '""',
    }),
  },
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
