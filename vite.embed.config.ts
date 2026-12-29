// The embed host's build (SPEC.md §2): embed.html + src/embed/ into dist-embed/ (the page as index.html), and the host
// script src/embed/host.ts as dist-embed/embed.js (a classic script, `--mode host`). No Pyodide, no worker, no app
// shell; public-embed/ holds the response headers (_headers) a static host can use.
//
//   npm run build:embed          both builds
//   npm run dev:embed            dev server; fixtures (scripts/gen-zarr-fixtures.py) at https://data.example.org/…
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const OUT = 'dist-embed'

/** The page is the host's root: embed.html is written as index.html. */
function asIndex(): Plugin {
  return {
    name: 'sclab-embed-index',
    enforce: 'post',
    generateBundle(_, bundle) {
      const page = bundle['embed.html']
      if (page) page.fileName = 'index.html'
    },
  }
}

/** The CSP of public-embed/_headers (for /*) without frame-ancestors, which a meta tag can't set. */
export function metaCsp(headers: string): string {
  const m = /^\/\*\s*$([\s\S]*?)^\S/m.exec(headers + '\n.')
  const line = m && /^\s+Content-Security-Policy:\s*(.+)$/m.exec(m[1])
  if (!line) throw new Error('public-embed/_headers: no Content-Security-Policy for /*')
  return line[1]
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/.test(d))
    .join('; ')
}

/** Build only: the same CSP as a meta tag, first in <head>, for a host that doesn't send _headers (the dev server
 *  injects styles and a websocket the policy would block). */
function cspMeta(): Plugin {
  return {
    name: 'sclab-embed-csp-meta',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: metaCsp(readFileSync(resolve('public-embed/_headers'), 'utf8')) }, injectTo: 'head-prepend' }],
    },
  }
}

/** Dev only: the fixtures dir at /@fixtures/, with Range (as a data host would serve it). */
export function fixtures(dir: string): Plugin {
  return {
    name: 'sclab-embed-fixtures',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        if (!url.startsWith('/@fixtures/')) return next()
        const rel = normalize(decodeURIComponent(url.slice('/@fixtures/'.length)))
        const file = join(dir, rel)
        if (rel.startsWith('..') || !file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404
          return res.end()
        }
        const size = statSync(file).size
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
        if (m && (m[1] || m[2])) {
          const start = m[1] ? +m[1] : Math.max(0, size - +m[2])
          const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1
          res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' })
          return createReadStream(file, { start, end }).pipe(res)
        }
        res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' })
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  if (mode === 'host') {
    return {
      publicDir: false,
      build: {
        outDir: OUT,
        emptyOutDir: false,
        target: 'es2020',
        lib: { entry: resolve('src/embed/host.ts'), formats: ['iife'], name: 'sclabEmbedHost', fileName: () => 'embed.js' },
      },
    }
  }
  const dir = resolve(process.env.SCLAB_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures')
  return {
    plugins: [svelte(), asIndex(), cspMeta(), fixtures(dir)],
    publicDir: 'public-embed',
    base: './',
    // e.g. http://localhost:5175/embed.html#src=https://data.example.org/small-csc.zarr&color=cell_type&start=now
    server: { port: 5175 },
    build: {
      outDir: OUT,
      emptyOutDir: true,
      target: 'es2022',
      assetsInlineLimit: 0,
      rollupOptions: { input: { embed: resolve('embed.html') } },
    },
  }
})
