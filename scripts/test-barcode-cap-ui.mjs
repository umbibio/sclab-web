// The size check's Barcodes control (designer 2026-12-17) over the mock backend, in node: Vite bundles the stores and
// SizeCheck.svelte as a server (SSR) build; the control's state (barcodeCap.svelte.ts) is driven the way the slider,
// the field and the keys drive it, and the dialog renders to HTML with it. No DOM, no Python. Checks:
//   - a raw 10x .h5: "Barcodes", "Top by counts" | "All", Top and 50,000 by default, the slider (aria-label, value
//     text), the field, "of 1,146,696 in file"; no share of counts (not built: dataset.inspect reads headers only);
//   - dragging: the stops, the value bubble and the field live, the verdict unchanged until release;
//   - typing: exact and clamped, the slider follows at once, the verdict 300 ms after the last key;
//   - keys: the next / previous / first / last stop, committed at once; the last stop switches to All;
//   - dragging to the last stop switches to All on release: no slider row, "1,146,696 barcodes · includes empty
//     droplets", max_barcodes null, the verdict for all barcodes;
//   - the last choice kept for the same file (back at the size check), another file at the default; an h5ad: no control.
//
//   node scripts/test-barcode-cap-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'barcode-cap-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/barcode-cap-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, addEventListener() {}, removeEventListener() {} };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, barcodeCap, TYPE_DEBOUNCE_MS, capPos, DEFAULT_MAX_BARCODES, SizeCheck } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 6000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const section = (s) => console.log(`ok ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const html = () => render(SizeCheck).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
/** the tag of the element whose attributes include `attr` */
const tag = (h, attr) => {
  const i = h.indexOf(attr);
  if (i < 0) throw new Error(`no ${attr} in\n${h.slice(0, 6000)}`);
  return h.slice(h.lastIndexOf('<', i), h.indexOf('>', i) + 1);
};
const segOn = (h) => [...h.matchAll(/<button[^>]*role="radio"[^>]*aria-checked="(true|false)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[2], m[1] === 'true']);
const slider = (h) => tag(h, 'name="size-cap-slider"');
const field = (h) => tag(h, 'name="size-cap"');
const fieldValue = (h) => field(h).match(/value="([^"]*)"/)?.[1];
const sliderValue = (h) => Number(slider(h).match(/value="([^"]*)"/)?.[1]);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timeout: ${what}`);
};

await runtime.boot();
await until(() => runtime.status === 'ready', 'mock ready');

// ---------------------------------------------------------------- a raw 10x .h5: the default
const URL_RAW = 'http://example.test/raw.h5';
await dataset.prepare({ kind: 'url', url: URL_RAW });
eq([dataset.pending.phase, dataset.pending.info.format, dataset.pending.info.n_obs], ['check', '10x-h5', 1_146_696], 'the mock raw 10x waits at the size check');
const T = 1_146_696;
const cap = barcodeCap(`raw.h5|${dataset.pending.info.bytes}`, T);
let h = html();
has(h, '<span id="sc-bc-label" class="bc-label">Barcodes</span>', 'the label "Barcodes"');
eq(segOn(h), [['Top by counts', true], ['All', false]], 'segmented control: Top by counts (on) | All');
eq(DEFAULT_MAX_BARCODES, 50_000, 'the default');
eq([cap.mode, cap.value, cap.committed, cap.maxBarcodes], ['top', 50_000, 50_000, 50_000], 'Top with 50,000 by default');
has(slider(h), 'type="range"', 'the slider');
has(slider(h), 'aria-label="Barcodes to keep"', 'the slider has an aria-label');
has(slider(h), 'aria-valuetext="50,000 barcodes"', 'the slider has a value text');
eq(sliderValue(h), capPos(50_000, T) * 1000, 'the thumb at 50,000 on the log scale');
eq(fieldValue(h), '50,000', 'the field: 50,000');
has(field(h), 'inputmode="numeric"', 'the field: numeric keyboard');
has(h, '<span class="cap">of 1,146,696 in file</span>', 'muted: of N in file');
hasnt(h, '% of counts', 'no share of counts (not built)');
hasnt(h, 'includes empty droplets', 'not the All line');
hasnt(h, 'bc-bubble', 'no bubble at rest');
has(h, 'top 50,000 barcodes', 'the verdict for the top 50,000');
hasnt(h, 'Keep top', 'the old number field is gone');
section('default: Top by counts, 50,000, slider and field');

// ---------------------------------------------------------------- dragging: stops, bubble, field live; the verdict on release
eq(cap.stops.slice(0, 4), [1000, 2000, 5000, 10_000], 'the stops start 1,000, 2,000, 5,000, 10,000');
eq(cap.stops.at(-1), T, 'the file total is the last stop');
for (const v of [12_000, 17_000, 23_000]) cap.drag(capPos(v, T)); // drag frames
eq([cap.value, cap.dragging, cap.committed], [20_000, true, 50_000], 'dragging snaps to 20,000; nothing committed');
h = html();
has(h, '<span class="bc-bubble" aria-hidden="true"', 'the value bubble while dragging');
has(h, '>20,000</span>', 'the bubble reads 20,000');
eq(fieldValue(h), '20,000', 'the field updates live');
has(slider(h), 'aria-valuetext="20,000 barcodes"', 'the value text follows');
eq(sliderValue(h), capPos(20_000, T) * 1000, 'the thumb on the 20,000 stop');
has(h, 'top 50,000 barcodes', 'the verdict waits for release');
cap.release();
h = html();
eq([cap.dragging, cap.committed, cap.maxBarcodes, cap.mode], [false, 20_000, 20_000, 'top'], 'release commits 20,000');
hasnt(h, 'bc-bubble', 'no bubble after release');
has(h, 'top 20,000 barcodes', 'the verdict recomputes on release');
cap.release();
eq(cap.committed, 20_000, 'a second release (pointerup after change) changes nothing');
section('drag: 1-2-5 stops, bubble, live field, verdict on release');

// ---------------------------------------------------------------- typing: exact, clamped, debounced verdict
cap.type('3712');
eq([cap.value, cap.committed], [3712, 20_000], 'typed: exact, not snapped; not committed yet');
eq(sliderValue(html()), capPos(3712, T) * 1000, 'the slider follows typed values at once');
await sleep(200);
cap.type('37,123');
eq(fieldValue(html()), '37,123', 'the field keeps what was typed');
await sleep(200);
eq(cap.committed, 20_000, '400 ms after the first key, 200 ms after the last: not yet');
has(html(), 'top 20,000 barcodes', 'the verdict waits while typing');
await sleep(TYPE_DEBOUNCE_MS - 200 + 60);
eq([cap.committed, cap.maxBarcodes], [37_123, 37_123], '300 ms after typing stops: committed, exact');
h = html();
has(h, 'top 37,123 barcodes', 'the verdict recomputes after the pause');
eq(sliderValue(h), capPos(37_123, T) * 1000, 'the thumb between stops at the typed value');
cap.type('5000000');
eq([cap.value, cap.mode], [T, 'top'], 'over the total: clamped to the total, still Top');
eq(sliderValue(html()), 1000, 'the thumb at the end');
cap.flush();
eq([cap.text, cap.committed, cap.maxBarcodes], ['1,146,696', T, null], 'Enter: committed at once, formatted; every barcode: max_barcodes null');
cap.type('0');
cap.flush();
eq([cap.value, cap.text, cap.maxBarcodes], [1, '1', 1], 'clamped to at least 1');
has(slider(html()), 'aria-valuetext="1 barcodes · below 1,000"', 'a typed value below the first stop: the thumb stays left, the value text says the exact value');
eq(sliderValue(html()), 0, '…the thumb at the left end');
cap.type('abc');
eq(cap.value, 1, 'not a number: the value stays');
cap.flush();
eq(cap.text, '1', 'leaving the field: back to the value');
section('type: exact, clamped, slider follows, verdict 300 ms after typing');

// ---------------------------------------------------------------- keys
cap.type('50000');
cap.flush();
eq([cap.key('next'), cap.committed], [false, 100_000], 'Arrow right / up: the next stop, committed');
eq([cap.key('prev'), cap.committed], [false, 50_000], 'Arrow left / down: the previous stop');
cap.type('37123');
cap.flush();
eq([cap.key('prev'), cap.value], [false, 20_000], 'from a typed value: the stop below');
eq([cap.key('first'), cap.value], [false, 1000], 'Home: 1,000');
has(slider(html()), 'aria-valuetext="1,000 barcodes"', 'the value text after a key');
eq([cap.key('last'), cap.mode, cap.maxBarcodes], [true, 'all', null], 'End: the last stop switches to All');
section('keys: 1-2-5 stops, the last stop → All');

// ---------------------------------------------------------------- segmented control and the last stop → All
cap.setMode('top');
eq([cap.mode, cap.value, cap.committed], ['top', 50_000, 50_000], 'back to Top from the last stop: the default');
cap.drag(1);
eq([cap.mode, cap.value, cap.dragging], ['top', T, true], 'dragged to the last stop: Top while held');
has(html(), `>${'1,146,696'}</span>`, 'the bubble reads the total');
cap.release();
eq([cap.mode, cap.maxBarcodes], ['all', null], 'released at the last stop: All, max_barcodes null');
h = html();
eq(segOn(h), [['Top by counts', false], ['All', true]], 'All is on');
hasnt(h, 'size-cap-slider', 'All hides the slider row');
hasnt(h, 'name="size-cap"', 'All hides the field');
hasnt(h, 'of 1,146,696 in file', 'no "of N in file"');
has(h, '<span class="cap">1,146,696 barcodes · includes empty droplets</span>', 'the All line');
hasnt(h, 'top 1,146,696', 'the verdict for every barcode');
has(h, 'Peak · full pipeline (est.)', 'the verdict without a cap');
cap.setMode('top');
cap.type('20000');
cap.flush();
cap.setMode('all');
eq(cap.maxBarcodes, null, 'All: max_barcodes null');
cap.setMode('top');
eq([cap.mode, cap.value, cap.maxBarcodes], ['top', 20_000, 20_000], 'Top again: the last Top value back');
has(html(), 'top 20,000 barcodes', 'the verdict for it');
section('segmented control, last stop → All, the All line');

// ---------------------------------------------------------------- remembered for the same file, the default for another
dataset.pending = null;
await dataset.prepare({ kind: 'url', url: URL_RAW });
h = html();
eq(fieldValue(h), '20,000', 'the same file again: the last choice');
const p = dataset.pending;
dataset.pending = { ...p, source: { kind: 'url', url: 'http://example.test/other.h5' }, info: { ...p.info, n_obs: 737_280, bytes: 20_000_000 } };
h = html();
eq(segOn(h), [['Top by counts', true], ['All', false]], 'another file: Top');
eq(fieldValue(h), '50,000', 'another file: the default');
has(h, '<span class="cap">of 737,280 in file</span>', 'its total');
const other = barcodeCap('other.h5|20000000', 737_280);
eq(other.stops.slice(-3), [200_000, 500_000, 737_280], 'its stops end at its total');
other.setMode('all');
has(html(), '<span class="cap">737,280 barcodes · includes empty droplets</span>', 'the All line for it');
// a file with no more barcodes than the default cap: All (Top at the total is All); Top starts below the total
const small = barcodeCap('small.h5|1', 30_000);
eq([small.mode, small.value, small.maxBarcodes], ['all', 30_000, null], 'a file of at most the default: opens in All');
small.setMode('top');
eq([small.mode, small.value, small.committed, small.maxBarcodes], ['top', 20_000, 20_000, 20_000], 'Top from All: the largest 1-2-5 stop below the total');
small.setMode('all');
small.setMode('top');
eq(small.value, 20_000, 'All and Top again: the same');
eq(barcodeCap('exact.h5|1', 50_000).mode, 'all', 'a total equal to the default: All');
const exact = barcodeCap('exact.h5|1', 50_000);
exact.setMode('top');
eq(exact.value, 20_000, '…and Top below it');
eq(barcodeCap('big.h5|1', 50_001).mode, 'top', 'one above the default: Top');
dataset.pending = { ...p, source: { kind: 'url', url: 'http://example.test/small.h5' }, info: { ...p.info, n_obs: 30_000, bytes: 1_000_000 } };
h = html();
eq(segOn(h), [['Top by counts', false], ['All', true]], 'the dialog of a small file: All is on');
hasnt(h, 'size-cap-slider', '…no slider row');
eq(store.size === 0 || ![...store.keys()].some((k) => /barcode|cap/i.test(k)), true, 'nothing stored: this page session only');
dataset.pending = null;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
h = html();
hasnt(h, 'Top by counts', 'an h5ad: no Barcodes control');
hasnt(h, 'size-cap', 'an h5ad: no slider, no field');
section('remembered per file for the session, default for a new file, none for an h5ad');

console.log(`ok barcode cap UI · ${n} checks`);
process.exit(0);
