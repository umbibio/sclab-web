// An AnnData Zarr v3 store in memory, with a fetch that serves it (Range, 404 for a missing key), for the reader's
// guardrail tests (scripts/test-anndata-zarr-guards.mjs): stores no writer makes, built byte by byte.
//   const S = memoryStore(); anndataBase(S, nObs, nVars); S.arr(...); S.put(key, bytes); S.finish(rootAttrs);
//   open(STORE_URL, { fetch: S.fetch }); S.stats() → { calls, maxInflight, keys }
export const STORE_URL = 'https://data.example.org/s.zarr';

const BYTES = [{ name: 'bytes', configuration: { endian: 'little' } }];

export function memoryStore() {
  const files = new Map();
  const meta = {};
  let calls = 0;
  let inflight = 0;
  let maxInflight = 0;
  const keys = [];
  /** per key: a function (bytes, init) → Response, instead of the plain answer (a slow host) */
  const answers = new Map();
  const S = {
    arr(path, dtype, shape, chunks, codecs = BYTES, fill = 0) {
      meta[path] = {
        zarr_format: 3,
        node_type: 'array',
        data_type: dtype,
        shape,
        chunk_grid: { name: 'regular', configuration: { chunk_shape: chunks } },
        chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
        fill_value: fill,
        codecs,
        attributes: {},
      };
    },
    grp(path, attributes = {}) {
      meta[path] = { zarr_format: 3, node_type: 'group', attributes };
    },
    put(key, bytes) {
      files.set(key, bytes);
    },
    answer(key, f) {
      answers.set(key, f);
    },
    vlen(strs) {
      const enc = strs.map((s) => new TextEncoder().encode(s));
      const out = new Uint8Array(4 + enc.reduce((a, b) => a + 4 + b.length, 0));
      const dv = new DataView(out.buffer);
      dv.setUint32(0, strs.length, true);
      let p = 4;
      for (const e of enc) {
        dv.setUint32(p, e.length, true);
        out.set(e, p + 4);
        p += 4 + e.length;
      }
      return out;
    },
    finish(rootAttrs = { 'encoding-type': 'anndata', 'encoding-version': '0.1.0' }) {
      const doc = { zarr_format: 3, node_type: 'group', attributes: rootAttrs, consolidated_metadata: { kind: 'inline', must_understand: false, metadata: meta } };
      files.set('zarr.json', new TextEncoder().encode(JSON.stringify(doc)));
    },
    async fetch(url, init) {
      calls++;
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        await new Promise((r) => setTimeout(r, 1));
        const key = url.startsWith(STORE_URL + '/') ? url.slice(STORE_URL.length + 1) : url;
        keys.push(key);
        const b = files.get(key);
        if (answers.has(key)) return answers.get(key)(b, init);
        if (!b) return new Response(null, { status: 404 });
        const r = init.headers?.Range;
        if (r) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(r);
          const s = m[1] === '' ? b.length - +m[2] : +m[1];
          const e = m[1] === '' ? b.length - 1 : Math.min(+m[2], b.length - 1);
          return new Response(b.slice(s, e + 1), { status: 206 });
        }
        return new Response(b, { status: 200 });
      } finally {
        inflight--;
      }
    },
    stats: () => ({ calls, maxInflight, keys: [...keys] }),
    reset() {
      calls = 0;
      maxInflight = 0;
      keys.length = 0;
    },
  };
  S.fetch = S.fetch.bind(S);
  return S;
}

/** obs and var dataframes with string indexes (`c0…`, `g0…`), no columns. */
export function anndataBase(S, nObs, nVars) {
  S.grp('obs', { 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': [] });
  S.arr('obs/_index', 'string', [nObs], [Math.max(1, nObs)], [{ name: 'vlen-utf8' }], '');
  S.put('obs/_index/c/0', S.vlen(Array.from({ length: nObs }, (_, i) => 'c' + i)));
  S.grp('var', { 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': [] });
  S.arr('var/_index', 'string', [nVars], [Math.max(1, nVars)], [{ name: 'vlen-utf8' }], '');
  S.put('var/_index/c/0', S.vlen(Array.from({ length: nVars }, (_, i) => 'g' + i)));
}

/** obs columns (their names in column-order; the arrays are the caller's). */
export function obsColumns(S, nObs, names) {
  S.grp('obs', { 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': names });
}

export const f64 = (a) => new Uint8Array(new Float64Array(a).buffer);
export const f32 = (a) => new Uint8Array(new Float32Array(a).buffer);
export const i32 = (a) => new Uint8Array(new Int32Array(a).buffer);
