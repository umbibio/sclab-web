import { svelte } from '@sveltejs/vite-plugin-svelte'
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import { assetUrl, BUILD_FILES, ENGINE_URL_VAR, PACKAGES_URL_VAR } from './src/lib/backend/pyodide/bases.ts'
import { fixtures } from './vite.embed.config.ts'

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

// The viewer tier (a by_address deployment, SPEC §3.1): no cross-origin isolation. `npm run build:viewer` (SCLAB_VIEWER_TIER=1;
// scripts/deploy-pages.mjs --viewer builds so for a viewer.json with by_address) and `npm run dev:viewer` (its
// viewer.json says by_address) leave out coi-serviceworker (it would install and reload) and the isolation headers.
// Python then runs without SharedArrayBuffer (pyodide/client.ts canInterrupt is false: no Cancel, only Close).
const COI_SCRIPT = /\s*<script src="[^"]*coi-serviceworker\.min\.js"><\/script>/
// the installable-app tags of index.html (the manifest and its icons are public/ files): the full app's only. The viewer
// tier is a read-only page, not an app to install; the kernel build has no app at "/"
const INSTALL_TAGS = /\s*<(?:link rel="(?:manifest|apple-touch-icon)"|meta name="apple-mobile-web-app-title")[^>]*>/g
const devViewerTier = (() => {
  const json = process.env.SCLAB_VIEWER_JSON
  try {
    return !!json && JSON.parse(readFileSync(resolve(json), 'utf8')).by_address === true
  } catch {
    return false
  }
})()
const viewerTier = process.env.SCLAB_VIEWER_TIER === '1' || devViewerTier

function viewerTierPage(): Plugin {
  let outDir = ''
  return {
    name: 'sclab-viewer-tier-page',
    configResolved: (c: ResolvedConfig) => void (outDir = c.build.outDir),
    // no coi-serviceworker and no install tags; no Referer from the page (a signed address in the query form would ride on it, SPEC §3.12)
    transformIndexHtml: (html) => html.replace(COI_SCRIPT, '').replace(INSTALL_TAGS, '').replace(/<meta charset="UTF-8" \/>/, '$&\n    <meta name="referrer" content="no-referrer" />'),
    closeBundle() {
      // public/ is copied as is: its service worker goes, and the installable app's manifest and icons
      for (const f of ['coi-serviceworker.min.js', 'manifest.webmanifest', 'icons']) rmSync(resolve(outDir, f), { recursive: true, force: true })
      // what the tier needs to run on its own (`npm run build:viewer`): a viewer.json with by_address (SCLAB_VIEWER_JSON,
      // else scripts/dev-viewer.json: no listed datasets, no embedding sites, no site link) and the frame rule it implies. The deploy
      // (scripts/deploy-pages.mjs --viewer) puts its own viewer.json, data files and _headers over these.
      if (!existsSync(outDir)) return
      copyFileSync(resolve(process.env.SCLAB_VIEWER_JSON ?? 'scripts/dev-viewer.json'), resolve(outDir, 'viewer.json'))
      const allow = (JSON.parse(readFileSync(resolve(outDir, 'viewer.json'), 'utf8')).embed_allow ?? []) as string[]
      writeFileSync(resolve(outDir, '_headers'), `/*\n  Content-Security-Policy: frame-ancestors ${["'self'", ...allow].join(' ')}\n`)
    },
  }
}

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

/** The kernel build's page: without the cross-origin-isolation service worker and the installable-app tags, with the
 *  favicon from public/. */
function kernelPage(): Plugin {
  return {
    name: 'sclab-kernel-page',
    transformIndexHtml: (html) => html.replace(COI_SCRIPT, '').replace(INSTALL_TAGS, ''),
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

/** Dev only (`npm run dev:viewer`): the viewer tier on the dev server. /viewer.json from SCLAB_VIEWER_JSON (a file;
 *  scripts/dev-viewer.json says `by_address`), and the synthetic fixtures (scripts/gen-zarr-fixtures.py, SCLAB_FIXTURES)
 *  at /@fixtures/, which https://data.example.org/ stands for in dev (src/embed/devFixtures.ts). Unset: nothing. */
function devViewer(): Plugin[] {
  const json = process.env.SCLAB_VIEWER_JSON
  if (!json) return []
  const file = resolve(json)
  return [
    {
      name: 'sclab-dev-viewer-json',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if ((req.url ?? '').split('?')[0] !== '/viewer.json') return next()
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(readFileSync(file))
        })
      },
    },
    fixtures(resolve(process.env.SCLAB_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures')),
  ]
}

export default defineConfig({
  plugins: [svelte(), reachWorker(), ...devViewer(), ...(viewerTier ? [viewerTierPage()] : []), ...(kernelBuild ? [kernelPage()] : [externalRuntime()])],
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
  server: { headers: viewerTier ? {} : isolation },
  preview: { headers: viewerTier ? {} : isolation },
  worker: { format: 'es' },
  // the Pyodide runtime in public/pyodide is loaded at run time, never bundled
  optimizeDeps: { exclude: ['pyodide'] },
  ...(kernelBuild && {
    base: './',
    publicDir: false,
    build: { outDir: fileURLToPath(new URL('./src/py/sclab_web/static', import.meta.url)), emptyOutDir: true },
  }),
})
