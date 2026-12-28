// Every cap the reader applies, in one place. The embed's limits (cells, bytes and decoded bytes per plot, the gene cap,
// the zarr.json timeout, the request deadline) were confirmed by the user on 2026-12-27 (embed spec,
// sclab-web-mockups/embed-viewer/SPEC.md §4), measured on synthetic stores in MEASUREMENTS.md. A caller may pass its own
// (open(url, { limits })); anything left out keeps the default.

export interface Limits {
  /** cells (the obs index's length): over this a store is "too large to preview" (open() still answers, flagged) */
  maxCells: number;
  /** genes (the var index's length) whose names may be read */
  maxGenes: number;
  /** elements an array may declare in all (its shape's product): over this the array is refused at open */
  maxArrayElements: number;
  /** decoded bytes of one chunk (one inner chunk of a shard): over this the array is refused at open */
  maxChunkBytes: number;
  /** bytes of one HTTP response body (a chunk, a run of a shard's chunks, a shard index) */
  maxRequestBytes: number;
  /** bytes of the metadata document (zarr.json, .zmetadata) */
  maxMetadataBytes: number;
  /** decoded bytes of one read (an array, or the part of it asked for) */
  maxReadBytes: number;
  /** bytes received over the network for one view (Dataset.newView() starts a new count) */
  maxViewBytes: number;
  /** decoded bytes of one view: every chunk a read touches, whole (strings: 8 bytes each plus their UTF-8 bytes) */
  maxViewDecodedBytes: number;
  /** chunks (inner chunks of a shard) one read may touch: refused before any request */
  maxChunksPerRead: number;
  /** requests of one view (a chunk that is not there, a 404, counts too) */
  maxViewRequests: number;
  /** requests in flight at once (per dataset) */
  maxConcurrentRequests: number;
  /** a categorical column's categories, a string column's distinct values */
  maxCategories: number;
  /** UTF-8 bytes of one string (a category, a name) */
  maxStringBytes: number;
  /** decoded bytes a gene read may fetch from a store without a gene-major X (all of a CSR X, or a dense X's column
   *  of chunks): the gene cap; over it, genes need a gene-indexed copy */
  maxCellOrderedGeneBytes: number;
  /** a request's wait for its answer, and the longest pause in its body (ms) */
  timeoutMs: number;
  /** a request's whole time, from asking to its last byte (ms): a host that drips its answer fails here */
  requestDeadlineMs: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  maxCells: 1_000_000,
  maxGenes: 200_000,
  maxArrayElements: 2_000_000_000,
  maxChunkBytes: 64_000_000,
  maxRequestBytes: 64_000_000,
  maxMetadataBytes: 16_000_000,
  maxReadBytes: 256_000_000,
  maxViewBytes: 64_000_000,
  maxViewDecodedBytes: 256_000_000,
  maxChunksPerRead: 4096,
  maxViewRequests: 1024,
  maxConcurrentRequests: 8,
  maxCategories: 10_000,
  maxStringBytes: 16_384,
  maxCellOrderedGeneBytes: 16_000_000,
  timeoutMs: 8_000,
  requestDeadlineMs: 60_000,
});

/** `over` on top of the defaults; values that are not positive finite numbers are ignored. */
export function limitsWith(over: Partial<Limits> | undefined): Limits {
  const out: Limits = { ...DEFAULT_LIMITS };
  if (over)
    for (const k of Object.keys(DEFAULT_LIMITS) as (keyof Limits)[]) {
      const v = over[k];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
    }
  return out;
}
