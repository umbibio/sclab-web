// Entry for scripts/test-embed.mjs (SSR build): the embed's pure modules and two components rendered to HTML.
export { render } from 'svelte/server';
export * from '../src/embed/params';
export * from '../src/embed/messages';
export * from '../src/embed/resolve';
export * from '../src/embed/session';
export { toPlotColor } from '../src/embed/color';
export { EMBED_TEXT } from '../src/embed/text';
export { default as Picker } from '../src/embed/Picker.svelte';
export { default as Legend } from '../src/embed/Legend.svelte';
export { default as Embed } from '../src/embed/Embed.svelte';
export { encodeFragment } from '../src/lib/state/viewLink';
export { DEFAULT_LIMITS, ByteLru, SHARD_INDEX_CACHE_BYTES } from '../packages/anndata-zarr/src/index';
export { cutLabel } from '../src/lib/plot/dist1dDraw';
export { dismissOn } from '../src/embed/dismiss';
export { changesLater } from '../src/embed/defer';
export * from '../src/embed/cam';
export { scatter3Model } from '../src/embed/draw';
export { Scatter3D, webgl2Available } from '../src/lib/plot/gl3d';
