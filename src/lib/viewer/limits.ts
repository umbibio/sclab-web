// The viewer tier's caps on what Python reads (SPEC §3.1, security review 2026-12-28). No imports: the worker reads
// them too.

/** The `.h5ad` cap of the viewer (SPEC §3.1: about 1 GB; proposed, decimal): the HEAD's size is asked first, and the
 *  worker stops a download past it whatever the HEAD said (fetchGuard.ts). */
export const H5AD_MAX_BYTES = 1e9;
