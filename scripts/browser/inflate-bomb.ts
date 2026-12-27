// See inflate-bomb.html. The page checks what it can see (a large gzip decodes right; the bomb is refused for its
// decoded bytes); whether memory stayed low is the runner's verdict (npm run browser:inflate-bomb, scripts/test-inflate-bomb-browser.mjs: the
// browser's processes' RSS, sampled), since a page can't see the memory its streams hold. The title says the phase:
// "bomb made" (the runner's baseline), then "done · checks ok" or "done · checks FAILED".
import { inflate } from '../../packages/anndata-zarr/src/codecs';

const q = new URLSearchParams(location.search);
const mode = q.get('mode') === 'old' ? 'old' : 'new';
const gb = Math.min(4, Math.max(0.25, Number(q.get('gb')) || 1));
const CAP = 64_000_000;
const out = document.getElementById('out')!;
const say = (o: unknown) => (out.textContent += JSON.stringify(o) + '\n');

async function gzip(parts: () => Iterable<Uint8Array>): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const w = cs.writable.getWriter();
  const done = (async () => {
    for (const p of parts()) {
      await w.ready;
      await w.write(p as Uint8Array<ArrayBuffer>);
    }
    await w.close();
  })();
  const chunks: Uint8Array[] = [];
  const r = cs.readable.getReader();
  for (;;) {
    const { done: d, value } = await r.read();
    if (d) break;
    chunks.push(value);
  }
  await done;
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return all;
}

/** The decoder this replaced: the whole input in one write. */
async function oneWrite(b: Uint8Array, cap: number): Promise<number> {
  const ds = new DecompressionStream('gzip');
  const w = ds.writable.getWriter();
  w.write(b as Uint8Array<ArrayBuffer>).catch(() => {});
  w.close().catch(() => {});
  const r = ds.readable.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) return n;
    n += value.length;
    if (n > cap) {
      await r.cancel();
      throw new Error('over the cap');
    }
  }
}

const heap = () => {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? Math.round(m.usedJSHeapSize / 1e6) : null;
};

async function main() {
  let pass = true;
  // a gzip that spans many slices decodes right
  const data = new Uint8Array(3_000_000);
  for (let i = 0; i < data.length; i++) data[i] = (Math.imul(i, 2654435761) >>> 13) & 0xff;
  const z = await gzip(() => [data]);
  const back = await inflate(z, 'gzip', data.length, CAP);
  const same = back.length === data.length && back.every((v, i) => v === data[i]);
  pass &&= same;
  say({ check: 'a 3 MB gzip chunk decodes', slices: Math.ceil(z.length / 8192), ok: same });
  // the bomb
  const MB = new Uint8Array(1 << 20);
  const bomb = await gzip(function* () {
    for (let i = 0; i < gb * 1024; i++) yield MB;
  });
  say({ check: 'bomb made', compressedBytes: bomb.length, decodesTo: `${gb} GB`, heapMB: heap() });
  document.title = `inflate bomb (${mode}): bomb made`;
  await new Promise((r) => setTimeout(r, 2000)); // a quiet moment to read the memory before
  const t0 = performance.now();
  let result = '';
  try {
    if (mode === 'old') await oneWrite(bomb, CAP);
    else await inflate(bomb, 'gzip', CAP, CAP);
    result = 'decoded (not refused)';
    if (mode === 'new') pass = false;
  } catch (e) {
    const z = e as { name?: string; code?: string; reason?: string; message?: string };
    result = `${z.name} ${z.code ?? ''} ${z.reason ?? ''} ${z.message ?? ''}`.trim();
    if (mode === 'new') pass &&= z.name === 'ZarrError' && z.reason === 'decoded-bytes';
  }
  say({ check: `bomb through the ${mode} decoder`, result, ms: Math.round(performance.now() - t0), heapMB: heap() });
  await new Promise((r) => setTimeout(r, 3000)); // and after
  document.title = `inflate bomb (${mode}): done · checks ${pass ? 'ok' : 'FAILED'}`;
  say({ done: true, pass });
}
main().catch((e) => {
  say({ error: String(e) });
  document.title = 'inflate bomb: done · checks FAILED';
});
