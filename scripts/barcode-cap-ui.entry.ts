// Entry for scripts/test-barcode-cap-ui.mjs: the size check (SizeCheck.svelte) and its Barcodes control over the mock
// backend, bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { barcodeCap, BarcodeCap } from '../src/lib/ui/sizecheck/barcodeCap.svelte';
export { TYPE_DEBOUNCE_MS, capPos } from '../src/lib/ui/sizecheck/barcodes';
export { DEFAULT_MAX_BARCODES } from '../src/lib/sizing';
export { default as SizeCheck } from '../src/lib/ui/sizecheck/SizeCheck.svelte';
