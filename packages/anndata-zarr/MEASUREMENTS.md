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

## Gene plots: Violins by group (was Box), Trend, Dot plot

After the first plot, as the embed draws a gene plot (a view of its own; the group, split and x columns already read):
the gene reads (the view's bytes and requests, time per link), then the compute in `src/embed/genes.ts` and the app's
drawing model (`catModel`, `numModel`, `dotMatrix`; from the fast link's run: the first, local, run includes the JIT's
warm-up). Box: a gene by
`cell_type` (12 groups); with Split by `sample` (4 values). Trend: a gene along `pseudotime`, 20 bins, the LOESS with
its band (sclab's: 100 grid points and 500 cells, each a local line through 30% of the cells). Dot plot: 12 genes
(the cap) by `cell_type`. Measured 2026-12-27.

| Cells | Plot | Bytes, requests | Local | Fast | 4G | Slow | Compute |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 20,000 | Box | 38 KB, 6 | 15 ms | 96 ms | 270 ms | 0.8 s | 2 ms |
| 20,000 | Box, split | 29 KB, 3 | 5 ms | 49 ms | 144 ms | 0.4 s | 3 ms |
| 20,000 | Trend | 51 KB, 3 | 5 ms | 52 ms | 158 ms | 0.6 s | 20 ms |
| 20,000 | Dot plot, 12 genes | 391 KB, 36 | 40 ms | 129 ms | 388 ms | 2.1 s | 3 ms |
| 100,000 | Box | 79 KB, 6 | 6 ms | 99 ms | 293 ms | 0.9 s | 6 ms |
| 100,000 | Box, split | 58 KB, 3 | 4 ms | 55 ms | 162 ms | 0.6 s | 6 ms |
| 100,000 | Trend | 58 KB, 3 | 11 ms | 55 ms | 163 ms | 0.6 s | 82 ms |
| 100,000 | Dot plot, 12 genes | 591 KB, 36 | 49 ms | 137 ms | 489 ms | 3.1 s | 9 ms |
| 500,000 | Box | 253 KB, 6 | 19 ms | 130 ms | 410 ms | 1.8 s | 38 ms |
| 500,000 | Box, split | 114 KB, 3 | 11 ms | 65 ms | 202 ms | 0.9 s | 35 ms |
| 500,000 | Trend | 221 KB, 3 | 10 ms | 83 ms | 275 ms | 1.4 s | 470 ms |
| 500,000 | Dot plot, 12 genes | 2.6 MB, 36 | 129 ms | 452 ms | 1.8 s | 12.9 s | 40 ms |

A gene costs what "One gene" says (the first of a view 6 requests, the next 3: the shard indexes are kept); a dot plot
is 12 of them. From the 20k store by cell (CSR X, under the gene cap) the first gene reads all of X (6.1 MB, 1.3 s
fast) and every gene plot after it reads nothing (a 12-gene dot plot: 16 ms of scans). The 12 genes of a dot plot hold
12 × 4 bytes per cell (24 MB at 500k, 48 MB at the 1M cell cap), within the 256 MB decoded per view.

The Trend's compute is the LOESS: 600 local lines through 30% of the cells each, sclab's own method and numbers (2 s
at 1M cells would be the slowest compute in the embed; under 100 ms to 100k). Without a fit (`Fit` None) the trend at
500k takes 100 ms, mostly the sort by x. The Box's violins are exact up to 2^20 expressing cells × grid points per
group, binned above (sclab's rule), so a group costs at most about 1M kernel evaluations beyond its sort.

Follow-up, not done: the LOESS on the main thread blocks the page about 1 s at 1M cells (a Trend with Fit LOESS; the
frame stays still meanwhile). A worker would take it off the thread, and the CSP allows one as it is (no `worker-src`:
`script-src 'self'` covers it). It isn't cheap enough for step 2: the embed's build is checked to hold no worker
(test:embed, from the security review), the values and x are the view's cached arrays (copied to a worker, 8 MB at 1M),
and a view change must cancel a fit in flight. Fewer than 50 cells: no fit, the bins with the note "Fit needs 50 or more
cells · showing bins only".

Parity with sclab (`npm run test:embed-genes`, a 30,000-cell synthetic store from `scripts/gen-genes-parity.py`, read
through the reader): every statistic within 1e-9 relative, densities within 5e-8 of the largest (stored as float32, as
the app's buffers), the LOESS and its band within 1e-11 of the y range.

## 3D embeddings (SPEC §2.11)

Measured 2026-12-28 with `scripts/measure-embed-3d.mjs` on `size-1000000-3d` (`gen-zarr-fixtures.py --size3d
1000000`: a sclab preview store, X_umap3d of 3 float32 components, 12 cell types, 200 genes).

The read: three components and the color column, a view of its own, through the reader and its caps.

| Cells | View bytes | Requests | Local | Fast | 4G |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000,000 | 11.6 MB | 10 | 0.4 s | 2.2 s | 8.1 s |

Within the view's 64 MB and 256 MB decoded: a third more than the same plot in 2D (12 bytes a cell for the positions,
4 for the color codes).

The drawing: the app's Scatter3D (gl3d.ts) on those arrays in a headless Chromium. This machine has no GPU, so WebGL
ran on SwiftShader (ANGLE over Vulkan on the CPU): the frame times below are what software WebGL gives, an upper bound
for any GPU (one `drawArrays` of point sprites; the frame is timed to the GPU's end with a 1-pixel `readPixels`). The
CPU steps (encode, style, normalize, pick) are the same with a GPU. Turning: 90 frames, each a new camera; ms, median of
the frames.

| Cells | Frame | Encode + style | Points set | First frame | Turn frame, median (p95) | Gene recolor + frame | Hover pick |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 720 × 480 | 11 ms | 20 ms | 260 ms | 34 ms (46) | 13 + 125 ms | 0.7 ms |
| 250,000 | 720 × 480 | 32 ms | 20 ms | 247 ms | 93 ms (123) | 18 + 185 ms | 1.2 ms |
| 500,000 | 720 × 480 | 45 ms | 34 ms | 321 ms | 178 ms (213) | 63 + 270 ms | 2.2 ms |
| 1,000,000 | 720 × 480 | 86 ms | 48 ms | 520 ms | 394 ms (1,047) | 42 + 469 ms | 4.9 ms |
| 1,000,000 | 1200 × 800, 2× | 37 ms | 42 ms | 636 ms | 401 ms (519) | 46 + 532 ms | 5.2 ms |

Measured again after the shared point sizing (2D base size, depth cue 0.8–1.2×, layouts HANDOFF "App 3D scatter:
smaller points"): the same order (1M cells at 720 × 480: first frame 462 ms, turn 361 ms median, 458 p95; 100k: 48 ms).

Software WebGL costs about 0.4 µs a cell a frame whatever the frame's size (the vertices, not the pixels): 1M cells
turn at about 2.5 frames a second there, 100k at 30. A GPU draws a million point sprites in a few ms; that was not
measured here (no GPU on this machine). Chrome no longer falls back to SwiftShader by itself (it needs
`--enable-unsafe-swiftshader`), so a browser without GPU WebGL usually has no WebGL2 at all: the embed then draws 1 and 2
in 2D with the note.

No lower cap for 3D is set: the cell cap (1M) stays. The read and the CPU steps fit the 2D numbers, and the frame time
depends on the reader's GPU, not on the cap. Open: a measurement on real GPUs (an integrated laptop GPU and a phone)
before deciding whether 3D needs a cap of its own (e.g. 500k: 5.6 frames a second on SwiftShader).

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
| Genes of a dot plot (`GENES_MAX`, src/embed/config.ts) | 12 | 12 | the spec's; 12 genes are 36 requests and 2.6 MB at 500k cells (1.8 s on 4G) |
| Groups of a plot by groups: Box, Dot plot, Violin, Strip, Density (`GENE_GROUPS_MAX`, config.ts) | – | 100 | the compute stays small (one sort per group); 100 Box slots are 3,400 px or more wide, 100 dot plot rows 2,200 px high, both scrolled. With Split by the app's own limits: 8 values, 60 groups × values. Counted on the columns as read (categories with cells, text columns included), before a gene is read (bounds.ts) |

Not measured here: the canvas draw (the app's own scatter code, measured in the app), a browser's fetch overhead, and
HTTP/2 on a real host (the local server is HTTP/1.1; the reader's requests are few and sequential per array, so the
latency rows above are the useful ones).
