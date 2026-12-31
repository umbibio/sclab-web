// The installable app (no offline caching yet) in node: an SSR build, so Settings › General renders to HTML; the window
// is a stand-in EventTarget with matchMedia. Checks:
//   the "Install app" row: hidden with no offer from the browser; shown after beforeinstallprompt (its default
//   prevented: no banner), with the exact strings; hidden when running installed (display-mode: standalone), after
//   appinstalled, and once its offer is used (the button calls the saved prompt, once);
//   public/manifest.webmanifest: valid JSON, its fields, each icon a PNG of the size it says (maskable and the
//   apple-touch-icon without transparency); index.html's tags; no service worker beyond the two there were;
//   the theme-color tag follows the picked theme's top bar, and is left alone with data-sclab-fixed;
//   the viewer is no app to install: the viewer tier's build (a real vite build, SCLAB_VIEWER_TIER=1) has no manifest
//   link, apple tags, manifest or icons, and the embed's page and public files have none.
//
//   node scripts/test-install-ui.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'install-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/install-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// the tips' state (the rest of General) reads these as it loads
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, install, INSTALL_TEXT, DEFAULT_THEME, themeVars, theme, GeneralSection } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const section = (s) => console.log(`ok ${s}`);
const html = () =>
  render(GeneralSection)
    .body.replace(/<!--[^>]*-->/g, '')
    .replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ svelte-[a-z0-9]+/g, '');

// ================================================================ the row
/** a window: events, and matchMedia for the display mode */
function fakeWindow(standalone) {
  const win = new EventTarget();
  const mode = Object.assign(new EventTarget(), { matches: standalone });
  win.asked = [];
  win.matchMedia = (q) => (win.asked.push(q), mode);
  win.setStandalone = (v) => {
    mode.matches = v;
    mode.dispatchEvent(Object.assign(new Event('change'), { matches: v }));
  };
  return win;
}
function offer(win) {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompts = 0;
  e.prompt = async () => void e.prompts++;
  win.dispatchEvent(e);
  return e;
}
const shown = () => html().includes('data-install');

eq(INSTALL_TEXT, { label: 'Install app', button: 'Install…', help: 'Opens in its own window · still needs a connection' }, 'the strings');

const win = fakeWindow(false);
install.init(win);
eq(win.asked, ['(display-mode: standalone)'], 'asks for the display mode');
eq([install.offered, shown()], [false, false], 'no offer: no row');
ok(html().includes('Reset tips'), 'the rest of General is there');

let e = offer(win);
ok(e.defaultPrevented, 'the offer\'s default is prevented (no banner)');
eq([install.offered, shown()], [true, true], 'offered: the row');
const row = html().match(/<div class="row install" data-install="">([\s\S]*?<\/button>)/)?.[1] ?? '';
ok(row.includes(`>${INSTALL_TEXT.label}<`), 'its label');
ok(new RegExp(`id="set-install-help">${INSTALL_TEXT.help}<`).test(row), 'its help');
ok(new RegExp(`<button[^>]*data-sc="btn-secondary"[^>]*aria-describedby="set-install-help"[^>]*>${INSTALL_TEXT.button}</button>`).test(row), 'its button');

await install.prompt();
eq(e.prompts, 1, 'the button calls the saved prompt');
eq(shown(), false, 'an offer is used once: the row goes');
await install.prompt();
eq(e.prompts, 1, '…and is not prompted again');

offer(win);
ok(shown(), 'offered again: the row is back');
win.dispatchEvent(new Event('appinstalled'));
eq([install.offered, shown()], [false, false], 'appinstalled: hidden');

offer(win);
win.setStandalone(true);
eq(shown(), false, 'moved into its own window: hidden');
win.setStandalone(false);

const own = fakeWindow(true);
install.init(own);
offer(own);
eq([install.offered, shown()], [false, false], 'running installed: hidden');
section('the Install app row');

// ================================================================ the manifest, the icons, index.html
const pub = join(root, 'public');
const m = JSON.parse(readFileSync(join(pub, 'manifest.webmanifest'), 'utf8'));
eq([m.name, m.short_name, m.display], ['sclab', 'sclab', 'standalone'], 'name, short_name, display');
eq([m.id, m.start_url, m.scope], ['/', '/', '/'], 'id, start_url, scope: one app at the root, whichever copy it is installed from');
const top = themeVars(DEFAULT_THEME)['top-bg'];
eq([m.theme_color, m.background_color], [top, '#F7F8FA'], 'theme_color: the default theme\'s top bar; background_color');
eq(
  m.icons.map((i) => `${i.src} ${i.sizes} ${i.type} ${i.purpose}`),
  [
    'icons/icon-192.png 192x192 image/png any',
    'icons/icon-512.png 512x512 image/png any',
    'icons/icon-maskable-192.png 192x192 image/png maskable',
    'icons/icon-maskable-512.png 512x512 image/png maskable',
  ],
  'the icons (relative to the manifest)',
);
/** width, height, and whether the PNG can be transparent (an alpha colour type, or a tRNS chunk) */
function png(file) {
  ok(existsSync(file), `${file} exists`);
  const b = readFileSync(file);
  eq(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20), b[25] === 4 || b[25] === 6 || b.includes('tRNS')];
}
for (const i of m.icons) {
  const [w, h, alpha] = png(join(pub, i.src));
  eq(`${w}x${h}`, i.sizes, `${i.src}: its size`);
  eq(alpha, i.purpose === 'any', `${i.src}: transparent only when not maskable`);
}
eq(png(join(pub, 'icons/apple-touch-icon.png')), [180, 180, false], 'apple-touch-icon: 180, opaque');

const index = readFileSync(join(root, 'index.html'), 'utf8');
ok(index.includes('<link rel="manifest" href="%BASE_URL%manifest.webmanifest" />'), 'index.html links the manifest');
ok(index.includes('<link rel="apple-touch-icon" href="%BASE_URL%icons/apple-touch-icon.png" />'), 'the apple-touch-icon');
ok(index.includes('<meta name="apple-mobile-web-app-title" content="sclab" />'), 'the iOS title');
eq(index.match(/<meta name="theme-color"[^>]*>/g), [`<meta name="theme-color" content="${top}" />`], 'one theme-color tag, the default theme\'s top bar');
eq(readdirSync(pub).filter((f) => f.endsWith('.js')).sort(), ['coi-serviceworker.min.js', 'kernel-reach-worker.js'], 'no new service worker');
section('the manifest, the icons, index.html');

// ================================================================ the title bar follows the theme
/** a page: the root element's custom properties (also its computed style) and the theme-color tag */
function fakeDocument() {
  const attrs = new Map([['content', top]]);
  const meta = { hasAttribute: (k) => attrs.has(k), getAttribute: (k) => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k, v) };
  const props = {};
  const doc = {
    meta,
    querySelector: (s) => (s === 'meta[name="theme-color"]' ? meta : null),
    defaultView: { getComputedStyle: (el) => ({ getPropertyValue: (k) => (el === doc.documentElement ? (props[k] ?? '') : '') }) },
  };
  doc.documentElement = { ownerDocument: doc, dataset: {}, style: { setProperty: (k, v) => void (props[k] = v) } };
  return doc;
}
const doc = fakeDocument();
globalThis.document = doc;
const barOf = (id) => themeVars(id)['top-bg'];
const title = () => doc.meta.getAttribute('content');

for (const id of ['graphite', 'spruce', DEFAULT_THEME]) {
  theme.set(id);
  eq(title(), barOf(id), `picked ${id}: theme-color is its top bar`);
}
ok(barOf('graphite') !== barOf('spruce') && barOf('spruce') !== top, 'the three top bars differ');
globalThis.window = { localStorage: { getItem: () => 'plum', setItem() {} } };
theme.init();
eq(title(), barOf('plum'), 'the saved theme at start');

doc.meta.setAttribute('data-sclab-fixed', '');
doc.meta.setAttribute('content', '#F0A92E');
theme.set('graphite');
theme.init();
eq(title(), '#F0A92E', 'data-sclab-fixed: left alone');
eq(doc.documentElement.dataset.theme, 'plum', '…while the theme itself still applies');
section('theme-color follows the theme');

// ================================================================ the viewer and the embed
const INSTALL = /rel="manifest"|apple-touch-icon|apple-mobile-web-app-title|manifest\.webmanifest/;
const viewer = join(out, 'viewer');
const env = { ...process.env, SCLAB_VIEWER_TIER: '1' };
delete env.SCLAB_VIEWER_JSON; // the build's own default (scripts/dev-viewer.json)
delete env.SCLAB_KERNEL_BUILD;
execFileSync('npx', ['vite', 'build', '--base', './', '--outDir', viewer, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: root,
  env,
  stdio: ['ignore', 'ignore', 'inherit'],
});
const page = readFileSync(join(viewer, 'index.html'), 'utf8');
ok(page.includes('<div id="app">'), 'the viewer tier built its page');
eq(page.match(INSTALL)?.[0] ?? null, null, 'viewer page: no manifest link, no apple tags');
eq(['manifest.webmanifest', 'icons'].filter((f) => existsSync(join(viewer, f))), [], 'viewer build: no manifest, no icons');
eq(readFileSync(join(root, 'embed.html'), 'utf8').match(INSTALL)?.[0] ?? null, null, 'embed page: no manifest link, no apple tags');
eq(readdirSync(join(root, 'public-embed')).filter((f) => /manifest|icon/.test(f)), [], 'embed: no manifest, no icons');
ok(/publicDir: 'public-embed'/.test(readFileSync(join(root, 'vite.embed.config.ts'), 'utf8')), 'the embed build copies public-embed only');
section('the viewer and the embed: not installable');

console.log(`${n} checks passed`);
process.exit(0);
