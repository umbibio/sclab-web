# Measurements

For the embed's limits (SPEC.md §2.6, §5), confirmed by the user on 2026-12-27: the cell cap, the gene cap for stores by
cell, the 8 s timeout, 5 s for "Still loading". Measured 2026-12-27 in Node 26 (no browser; the canvas drawing itself is not in these numbers)
with `scripts/measure-embed.mjs`, on synthetic stores from `scripts/gen-zarr-fixtures.py --sizes-only` (2,000 genes,
3% nonzero, 11 obs columns, X_umap and a 20-component X_pca), served by `scripts/zarr-fixture-server.mjs` on this
machine. Rerun: `node --expose-gc scripts/measure-embed.mjs [--sizes …] [--profiles …]`.

Link profiles (one shared link per page, latency per request): local (no limit), fast 50 Mbit/s + 20 ms, 4G
12 Mbit/s + 60 ms, slow 1.6 Mbit/s + 150 ms.

## First plot: an embedding colored by a categorical column

sclab preview stores (`write_web_zarr(x="csc")`). Time from `open()` to the embedding's two components and the color
column decoded (the data the first draw needs; local: median of 5).

| Cells | Metadata | View bytes | Requests | Local | Fast | 4G | Slow | Fetch + decode CPU |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20,000 | 0.05 MB | 0.16 MB | 7 | 15 ms | 106 ms | 333 ms | 1.5 s | 25 ms |
| 100,000 | 0.05 MB | 0.79 MB | 7 | 35 ms | 224 ms | 770 ms | 4.7 s | 51 ms |
| 500,000 | 0.05 MB | 3.97 MB | 9 | 170 ms | 822 ms | 2.9 s | 20.6 s | 226 ms |

The metadata read (`zarr.json` with the consolidated metadata) is one request of about 50 KB at any size: the store's
check (§2.6 checks 2–6) takes one round trip (2 ms local, 30 ms fast, 100 ms 4G, 410 ms slow).

## One gene

| Cells | Gene-major (CSC preview): bytes, requests | Fast | 4G | Slow | By cell (CSR X): first gene | Fast | 4G | Next gene |
| ---: | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 20,000 | 38 KB, 6 | 95 ms | 274 ms | 0.8 s | all of X: 6.1 MB on the wire (9.7 MB decoded) | 1.3 s | 4.5 s | 1 ms |
| 100,000 | 79 KB, 6 | 99 ms | 294 ms | 0.9 s | 30.7 MB on the wire (48 MB decoded) | 6.4 s | 22 s | 6 ms |
| 500,000 | 253 KB, 6 | 135 ms | 419 ms | 1.8 s | 242 MB decoded: refused | – | – | – |

A gene from a gene-major store costs the same few small range reads at any size (the indptr pair, then one range of
`data` and one of `indices`, each in one shard). A store by cell reads all of X for the first gene; the next genes are
then free (kept in memory).

## Compute and memory (local)

Before the first draw: the color encoding (`encode`), the hover grid (`buildGrid`) and a violin model of a number
column by a 12-category column (`distModel`). Memory: ArrayBuffers held for the decoded embedding, the color column and
one gene (process RSS moved too little to read).

| Cells | Encode, categories | Encode, a gene | Hover grid | Violin model | ArrayBuffers |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 20,000 | 2 ms | 2 ms | 3 ms | 7 ms | 1.1 MB |
| 100,000 | 5 ms | 3 ms | 5 ms | 25 ms | 3.1 MB |
| 500,000 | 18 ms | 16 ms | 24 ms | 92 ms | 12.6 MB |

## What the numbers set (limits.ts)

Final, confirmed by the user on 2026-12-27: the cell cap, bytes and decoded bytes per view (per plot), the gene cap,
"Still loading" after 5 s, the 8 s timeout and the 60 s request deadline.

| Value | In the spec | Set | Why |
| --- | --- | --- | --- |
| Cell cap (`maxCells`) | – | 1,000,000 | 500k cells: first plot under 1 s on a fast link, 3 s on 4G, 4 MB per view; 1M about twice that. Over it the embed says "Too large to preview" and offers the viewer |
| Gene cap for stores by cell (`maxCellOrderedGeneBytes`) | – | 16 MB decoded X | 16 MB of X: about 2 s for the first gene on a fast link, 7 s on 4G (the 20k store's 9.7 MB: 1.3 s / 4.5 s). The 100k store's 48 MB took 6 s / 22 s: over the cap, "Gene plots need a gene-indexed copy" |
| Request timeout (`timeoutMs`) | 8 s | 8 s, as a wait for the answer and the longest pause in a body | a whole-response timeout failed the 20k store's CSR X on the slow link (it arrives, slowly); the idle timeout fails a host that stops sending, not one that is slow |
| Still loading | 5 s | 5 s (src/embed/config.ts) | fast and 4G links draw well before it up to 500k cells; on the slow link 100k cells take 4.7 s, 500k 21 s |
| Bytes per view (`maxViewBytes`) | – | 64 MB | 16× the 500k first view; a CSR gene read under the cap fits. The embed starts a view per drawn plot (a field change, a `set` message, a new fragment), so the 64 MB is per plot |
| Decoded bytes per view (`maxViewDecodedBytes`) | – | 256 MB | the 500k first view decodes 4 MB; the 20k CSR X 9.7 MB. Strings count 8 bytes each before the request, then a compressed chunk's decoded bytes before they are allocated (each chunk at most what its strings can hold: 4 + n · (4 + 16,384) bytes) |
| Chunks per read (`maxChunksPerRead`), requests per view (`maxViewRequests`) | – | 4,096, 1,024 | the largest array here has 1,832 inner chunks in all (X/data of the 500k CSC store; a gene reads a few); a first view takes 7–9 requests, a gene 6. Two caps because a sharded read fetches neighbouring inner chunks in one range request: up to 4,096 chunks may cost far fewer requests; an unsharded read is held to the view's requests left before it starts |
| Requests in flight (`maxConcurrentRequests`) | – | 8 | the timings above did not move with it (rerun 2026-12-27: within 5% everywhere) |
| Request deadline (`requestDeadlineMs`) | – | 60 s | the longest single request measured: the 20k CSR X on the slow link, 31 s. What it implies: a response at the 64 MB request cap needs about 1.1 MB/s (9 Mbit/s) to arrive in time; on a slower link the largest chunks fail with a timeout |
| Bytes per response (`maxRequestBytes`), per chunk (`maxChunkBytes`) | – | 64 MB each | larger than any shard run the reader asks for at 1M cells |
| Metadata (`maxMetadataBytes`) | – | 16 MB | the consolidated metadata is 50 KB here; anndata stores with many columns stay far under it |

Not measured here: the canvas draw (the app's own scatter code, measured in the app), a browser's fetch overhead, and
HTTP/2 on a real host (the local server is HTTP/1.1; the reader's requests are few and sequential per array, so the
latency rows above are the useful ones).
