# @sclab/anndata-zarr

A read-only AnnData Zarr reader for browsers: one request for the metadata, then only the arrays a plot needs, by
HTTP Range. No Python, no WebAssembly. Used by the embed (`embed.html`, `src/embed/`); it imports nothing from the app.

## API

```ts
import { open, checkAddress, DEFAULT_LIMITS, ZarrError } from '@sclab/anndata-zarr';

const chk = checkAddress(src, blockedHosts); // no request: https, a public host, not .h5ad / .h5
const r = await open(src, { limits, blocked, fetch, signal }); // throws ZarrError (network, refused address)
if (!r.ok) r.why; // 'not-zarr' | 'not-consolidated' | 'not-anndata'
const d = r.dataset;
d.summary; // nObs, nVars, tooLarge, obs (columns and kinds), embeddings, preview flag, x, genes, layers, refused
d.newView(signal); // a new view: its budget (bytes, decoded bytes, requests), its requests aborted by signal
await d.embedding('X_umap', [0, 1]); // { x, y }: Float32Array
await d.embedding('X_umap3d', [0, 1, 2]); // { x, y, z }: three components (3D)
await d.column('cell_type'); // { kind: 'category', codes: Int32Array (-1 missing), categories } | { kind: 'number', values: Float32Array (NaN missing) }
await d.findGene('CD3E'); // index: the ID first, then a unique symbol
await d.gene(j, layer?); // Float32Array of nObs
d.viewStats(); d.totals; // bytes, requests (and the view's decoded bytes)
```

`summary.genes` says how a gene is read:

| Value | Store | A gene costs |
| --- | --- | --- |
| `gene-major` | sclab preview `x="csc"` (X is a csc_matrix), full store with `X/csc`, anndata CSC X | the indptr pair, then that gene's `data` / `indices` range: about 5 range requests |
| `cell-ordered` | CSR X (anndata's default) or dense X under `maxCellOrderedGeneBytes` | the first gene reads all of a CSR X (kept), a dense X a column of chunks |
| `over-cap` | the same over the cap | refused: the store needs a gene-indexed copy |
| `none` | sclab preview `x="none"`, no X | – |

The preview flag is the root attributes' `sclab: {preview: true, x: "csc" | "none"}` (sclab 0.5.0.dev101 `write_web_zarr`).

## Formats

- Zarr v3 with consolidated metadata in the root `zarr.json` (anndata, sclab); Zarr v2 with `.zmetadata`. A store
  without consolidated metadata answers `not-consolidated` (its arrays can't be listed; the embed says "Not readable
  here · the store has no consolidated metadata"). The fix, on the store: `zarr.consolidate_metadata(path)`.
- Codecs (the allowlist; anything else refuses that array at open, and it is never requested): `sharding_indexed`
  (index with `crc32c`, checked), `bytes` (either endian), `vlen-utf8`, `zstd`, `gzip`, `crc32c`, `blosc` (v1 frames
  with lz4, zstd or zlib, byte shuffle; v2 stores from anndata). v2: compressors `zstd`, `gzip`, `zlib`, `blosc`;
  the only filter `vlen-utf8` on object arrays. Object arrays with any other filter (pickle, JSON) are refused.
- Encodings: `anndata`, `dataframe`, `categorical`, `array`, `string-array`, `nullable-integer`, `nullable-boolean`,
  `nullable-string-array`, `csr_matrix`, `csc_matrix`, `dict`.

## Requests

Every request: `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `cache: 'no-cache'`, `redirect: 'error'`,
`mode: 'cors'`, no header but `Range`. The package refuses a redirected answer; the app passes a `fetch` that follows
a listed host's redirect and checks where it ended (`docs/contracts/url-args.md`, Redirects). A shard's index is a suffix range (`bytes=-n`), which browsers preflight; a host
whose preflight doesn't allow `Range` gets a `HEAD` (for the size) and a plain range instead. A host that ignores
`Range` and answers 200 is read whole within the request cap.

## Guardrails

All caps are in `src/limits.ts` (`DEFAULT_LIMITS`); [MEASUREMENTS.md](MEASUREMENTS.md) has the numbers behind them.

- Addresses: https only; public host names only (no IP literal in any form, no localhost, no single-label or
  special-use names, no credentials in the address); the wildcard DNS services that answer with loopback or private
  addresses (`DEFAULT_BLOCKED`: nip.io, sslip.io, xip.io, traefik.me, localtest.me, lvh.me, localho.st, lacolhost.com,
  localhost.direct, local.gd, backname.io, 1u.ms, rbndr.us, `.svc`; each with its subdomains); the caller's blocklist.
  Any other name a domain owner points at a private address passes: the browser's own private-network checks are the
  guard there.
- Sizes checked at open: the cell count, each array's declared size, each chunk's decoded size (a string: 8 bytes at
  least), a shard index's size; arrays over a cap are refused (listed in `summary.refused`).
- Before a read's first request: the chunks it touches (`maxChunksPerRead`), their decoded size, whole
  (`maxReadBytes`), and the view's decoded bytes (`maxViewDecodedBytes`) and requests (`maxViewRequests`). A missing
  chunk fills only the part read.
- While reading: a response's `Content-Length`, then its bytes as they arrive; the bytes received per view
  (`maxViewBytes`); at most `maxConcurrentRequests` in flight, and a read never fetches more than that many chunks
  ahead of decoding them; two chunks decoded at once per store. A read stops at its first failure: the chunks not yet
  asked for are not asked for, and the ones not yet decoded are not decoded.
- Strings: a compressed string chunk decodes to at most min(`maxChunkBytes`, 4 + n · (4 + `maxStringBytes`), what is
  left of the view's decoded bytes); its output is counted against the view before it is allocated (zstd and Blosc:
  the size they declare; gzip: piece by piece as it arrives, nothing allocated up front). An uncompressed one counts
  its UTF-8 bytes.
- Time: a request fails when its answer doesn't start within `timeoutMs`, when its body stops for that long, or when
  it isn't done within `requestDeadlineMs` (60 s: a 64 MB response needs about 1.1 MB/s).
- Two request caps: `maxChunksPerRead` bounds the chunks one read decodes; `maxViewRequests` the requests of a view. A
  sharded read fetches neighbouring chunks in one range request, so it may touch many more chunks than it makes
  requests.
- Codecs: one compressor per chunk at most (zstd, gzip, zlib or Blosc; v2 has one by its format), one crc32c at most;
  a chain with more is refused at open (a stage further out would decode up to the chunk cap before anything counts
  it). A stage of unknown size is counted against the view before it is allocated, whatever it is.
- Caches across views: reads kept by the embed (`READ_CACHE_BYTES`, 256 MB) and shard indexes
  (`SHARD_INDEX_CACHE_BYTES`, 16 MB per store), each the most recently used within its byte cap (`ByteLru`).
- Decompression: a zstd frame must declare its content size and it must equal what the metadata says the chunk holds;
  the output is allocated at that size only. gzip goes to DecompressionStream in 8 KB slices (a browser inflates each
  write whole) and is cut off at the chunk's size; Blosc frames are checked (block size, block starts) before
  anything is allocated. Bytes that don't decode are `malformed`, never a network failure.
- Sparse X: a CSR X's indptr (integers from 0, in order, ending at the values' count) and indices (within n_vars) are
  checked when read; a CSC column's indptr pair and cell indices likewise.
- Strings: at most `maxStringBytes` each, at most `maxCategories` distinct values in a column. Strings are returned as
  data; rendering them as text is the caller's job.

## Why not zarrita

zarrita (MIT) reads Zarr v3 with sharding, but its zstd is numcodecs' WebAssembly build (a CSP with
`'wasm-unsafe-eval'`, a bigger bundle), and its stores and codecs leave no place for the caps above: a decoded chunk
is allocated at whatever size the frame declares, and response sizes are the store's business. The subset AnnData
writes is small (two chunk layouts, six codecs), so the reader is written here with one dependency: fzstd 0.1.1 (MIT,
pure JS zstd decoding, pinned).

## Tests

`npm run test:anndata-zarr` (scripts/test-anndata-zarr.mjs): the address guard, parity with Python
(`anndata.read_zarr`, `sclab.io.gene_values`) on synthetic stores of every kind, request options, Range and CORS edge
cases, the malicious set. Fixtures: `scripts/gen-zarr-fixtures.py` (written to `/tmp/claude-1001/zarr-fixtures`, never
to the repo).

`npm run test:anndata-zarr-guards` (scripts/test-anndata-zarr-guards.mjs): stores built byte by byte in memory
(scripts/zarr-memory-store.mjs) to break each guardrail: a gzip bomb, lying indptr / indices, reads that amplify,
very many chunks, bad Blosc frames, huge string and fill chunks, an aborted view, a host that drips, string chunks that
decode to 64 MB each (gzip, zstd, Blosc), a read whose first chunk fails, stacked compressors. The gzip bomb in browsers, judged by the browser's memory:
`npm run browser:inflate-bomb` (scripts/test-inflate-bomb-browser.mjs, Playwright; the page is
`scripts/browser/inflate-bomb.html`, `?mode=old` for the one-write decoder, the run's control).
